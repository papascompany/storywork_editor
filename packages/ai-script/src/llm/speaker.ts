/**
 * speaker.ts — 3층 Claude 화자·청자 폴백 (SCRIPT-KO-02)
 *
 * 한국어 화자귀속 3단 하이브리드(research 2026-07-21 §4.1)의 3층:
 *   1층 룰(ko-speech) 이 확신하지 못한 대사(화자 없음 · 행동/교대 귀속)가 있을 때만 호출한다.
 *   한 번의 호출로 대본의 모든 대사에 화자·청자를 묻되,
 *   - 화자: 1층이 확신한 대사(발화동사 명시)는 그대로 두고, 저신뢰 대사만 LLM 판정으로 바꾼다
 *   - 청자: 1층은 청자를 내지 않으므로 모든 대사에 LLM 판정을 채운다(말풍선 꼬리 방향 후속 입력)
 *   confidence + alternatives[] 계약을 유지한다(CLAUDE.md §5.1).
 *
 * 비용 보호: analyze.ts 가 llmEnabled(STORYWORK_LLM) 일 때만 부른다. 파일 캐시는 enhance 와 같은 규칙
 * (STORYWORK_LLM_CACHE=1 → 캐시 우선, '0' → 쓰지도 않음).
 */

import { createHash } from 'node:crypto'

import { generateObject } from 'ai'
import { z } from 'zod'

import type { AnalyzedScene, DetectedCharacter, LlmUsage } from '../types.js'

import { addLlmUsage, EMPTY_LLM_USAGE } from './cost.js'
import { toLlmUsage } from './enhance.js'
import {
  cacheModelPart,
  chunk,
  createLlmProvider,
  mapSettled,
  readJsonCache,
  resolveLlmModelId,
  samplingOptions,
  writeJsonCache,
} from './shared.js'
import { SPEAKER_SYSTEM_PROMPT } from './speaker-system-prompt.js'

// ─────────────────────────────────────────────
// 상수
// ─────────────────────────────────────────────

/** 프롬프트·입력 형식 버전 — 캐시 키에 포함 */
const SPEAKER_PROMPT_VERSION = 's1'

/** 이 신뢰도 미만이면 1층 화자를 LLM 판정으로 바꿀 수 있다 (anaphoric 0.7 이상은 유지) */
export const SPEAKER_LOW_CONFIDENCE = 0.65

/** 한 호출에 담는 장면 수 — 긴 대본은 나눠 병렬 */
const SCENES_PER_CALL = 12

const MAX_CONCURRENCY = 4
const CALL_TIMEOUT_MS = 40_000

// ─────────────────────────────────────────────
// 스키마
// ─────────────────────────────────────────────

// 관용 파싱 — null·범위 밖 값은 그 필드만 기본값으로(enhance.ts 의 lenient 와 같은 이유: Claude 5 세대 출력 차이)
const SpeakerItemSchema = z.object({
  id: z.string(),
  speaker: z.string().optional().catch(undefined),
  confidence: z.number().min(0).max(1).catch(0),
  alternatives: z.array(z.string()).max(3).catch([]),
  addressees: z.array(z.string()).catch([]),
})

const SpeakerResponseSchema = z.object({
  quotes: z.array(SpeakerItemSchema),
})

type SpeakerItem = z.infer<typeof SpeakerItemSchema>

// ─────────────────────────────────────────────
// 대상 선별 · 입력 구성
// ─────────────────────────────────────────────

/** 1층이 확신한 화자인가 */
function isConfidentRule(line: AnalyzedScene['lines'][number]): boolean {
  return line.speaker !== undefined && (line.speakerConfidence ?? 0) >= SPEAKER_LOW_CONFIDENCE
}

/** 3층 폴백이 필요한가 — 저신뢰(화자 없음 포함) 대사가 하나라도 있으면 */
export function needsSpeakerFallback(scenes: AnalyzedScene[]): boolean {
  return scenes.some((s) => s.lines.some((l) => l.kind === 'dialogue' && !isConfidentRule(l)))
}

export interface QuoteRef {
  id: string
  scene: number
  line: number
}

/**
 * 장면들을 LLM 입력 transcript 로 만든다. 대사는 `[Qn]`, 1층이 확신한 대사는 `[Qn 화자=이름]`.
 * id 는 대본 전체에서 대사 순서대로 매긴다(묶음이 달라도 겹치지 않게 startIndex 를 받는다)
 */
export function buildSpeakerTranscript(
  scenes: AnalyzedScene[],
  startIndex = 0,
): { transcript: string; refs: QuoteRef[] } {
  const refs: QuoteRef[] = []
  let n = startIndex
  const parts: string[] = []
  for (const scene of scenes) {
    parts.push(`--- 장면 ${scene.index + 1} ---`)
    for (const line of scene.lines) {
      if (line.kind !== 'dialogue') {
        parts.push(line.text)
        continue
      }
      n++
      const id = `Q${n}`
      refs.push({ id, scene: scene.index, line: line.index })
      const label = isConfidentRule(line) ? `${id} 화자=${line.speaker ?? ''}` : id
      parts.push(`[${label}] "${line.text}"`)
    }
  }
  return { transcript: parts.join('\n'), refs }
}

function countDialogue(scenes: AnalyzedScene[]): number {
  return scenes.reduce((n, s) => n + s.lines.filter((l) => l.kind === 'dialogue').length, 0)
}

// ─────────────────────────────────────────────
// 병합
// ─────────────────────────────────────────────

export interface SpeakerPatch {
  scene: number
  line: number
  /** 화자를 바꿀 때만 */
  speaker?: string
  speakerConfidence?: number
  speakerAlternatives?: string[]
  addressees: string[]
}

/**
 * LLM 판정 → 라인 패치. 1층이 확신한 화자는 유지하고 청자만 채운다.
 * 저신뢰 화자는 LLM 화자가 있고 그 신뢰도가 1층 신뢰도보다 높을 때 바꾼다
 */
export function toSpeakerPatches(
  scenes: AnalyzedScene[],
  refs: QuoteRef[],
  items: SpeakerItem[],
): SpeakerPatch[] {
  const byId = new Map(items.map((it) => [it.id, it]))
  const lineAt = new Map(
    scenes.flatMap((s) => s.lines.map((l) => [`${s.index}:${l.index}`, l] as const)),
  )
  const patches: SpeakerPatch[] = []
  for (const ref of refs) {
    const it = byId.get(ref.id)
    const line = lineAt.get(`${ref.scene}:${ref.line}`)
    if (!it || !line) continue
    const speaker = it.speaker?.trim()
    const replace =
      !isConfidentRule(line) && !!speaker && it.confidence > (line.speakerConfidence ?? 0)
    // 청자에서 빼는 화자는 패치 후 실제로 남는 화자다 (1층 유지면 1층 화자)
    const finalSpeaker = replace ? speaker : line.speaker
    const addressees = [
      ...new Set(it.addressees.map((a) => a.trim()).filter((a) => a && a !== finalSpeaker)),
    ]
    const patch: SpeakerPatch = { scene: ref.scene, line: ref.line, addressees }
    if (replace && speaker) {
      patch.speaker = speaker
      patch.speakerConfidence = it.confidence
      patch.speakerAlternatives = it.alternatives
        .map((a) => a.trim())
        .filter((a) => a && a !== speaker)
    }
    patches.push(patch)
  }
  return patches
}

/** 패치를 장면에 적용한다(순수 함수). 새 화자는 장면 등장인물에 더한다 */
export function applySpeakerPatches(
  scenes: AnalyzedScene[],
  patches: SpeakerPatch[],
): AnalyzedScene[] {
  if (patches.length === 0) return scenes
  const byKey = new Map(patches.map((p) => [`${p.scene}:${p.line}`, p]))
  return scenes.map((scene) => {
    let touched = false
    const lines = scene.lines.map((line) => {
      const p = byKey.get(`${scene.index}:${line.index}`)
      if (!p) return line
      touched = true
      return {
        ...line,
        addressees: p.addressees,
        ...(p.speaker !== undefined && {
          speaker: p.speaker,
          speakerSource: 'llm' as const,
          speakerConfidence: p.speakerConfidence,
          speakerAlternatives: p.speakerAlternatives,
        }),
      }
    })
    if (!touched) return scene
    const characters = [...scene.characters]
    for (const l of lines) {
      if (l.speaker && !characters.includes(l.speaker)) characters.push(l.speaker)
    }
    return { ...scene, lines, characters }
  })
}

// ─────────────────────────────────────────────
// 메인
// ─────────────────────────────────────────────

export interface SpeakerFallbackResult {
  patches: SpeakerPatch[]
  /** 실제 API 호출이 있었을 때만 (캐시 재사용은 없음) */
  llmUsage?: LlmUsage
  modelId: string
}

function speakerHash(raw: string, seed: number, modelId: string): string {
  return createHash('sha256')
    .update(`${SPEAKER_PROMPT_VERSION}:${seed}:${raw}${cacheModelPart(modelId)}`)
    .digest('hex')
    .slice(0, 16)
}

/**
 * 3층 화자·청자 폴백. 폴백이 필요 없으면 호출 없이 빈 패치.
 * 전 묶음 실패 시 throw — 호출 측(analyze.ts)이 1층 결과를 유지한다
 */
export async function refineSpeakersWithLLM(
  raw: string,
  scenes: AnalyzedScene[],
  characters: DetectedCharacter[],
  opts: { seed: number; modelId?: string },
): Promise<SpeakerFallbackResult> {
  // 화자 판정만 다른 모델로 돌릴 수 있다: 옵션 > STORYWORK_LLM_SPEAKER_MODEL > STORYWORK_LLM_MODEL > 기본값
  const modelId = resolveLlmModelId(opts.modelId ?? process.env['STORYWORK_LLM_SPEAKER_MODEL'])
  if (!needsSpeakerFallback(scenes)) return { patches: [], modelId }

  // 대사 id 는 대본 전체 순서 — 묶음마다 시작 번호를 넘긴다
  const groups = chunk(scenes, SCENES_PER_CALL)
  let offset = 0
  const calls = groups.map((g) => {
    const built = buildSpeakerTranscript(g, offset)
    offset += countDialogue(g)
    return built
  })
  const refs = calls.flatMap((c) => c.refs)

  const cacheFile = `speaker-${speakerHash(raw, opts.seed, modelId)}-${opts.seed}.json`
  if (process.env['STORYWORK_LLM_CACHE'] === '1') {
    const cached = await readJsonCache<{ quotes: SpeakerItem[] }>(cacheFile)
    if (cached) return { patches: toSpeakerPatches(scenes, refs, cached.quotes), modelId }
  }

  const anthropic = createLlmProvider()
  const candidateNames = characters.map((c) => c.name)
  const settled = await mapSettled(
    calls.filter((c) => c.refs.length > 0),
    MAX_CONCURRENCY,
    async (call) => {
      const { object, usage } = await generateObject({
        model: anthropic(modelId),
        schema: SpeakerResponseSchema,
        // 캐시 지점을 찍으려고 system 을 messages 에 둔다 — 내용은 고정 상수라 주입 위험이 없다
        allowSystemInMessages: true,
        messages: [
          {
            role: 'system',
            content: SPEAKER_SYSTEM_PROMPT,
            providerOptions: { anthropic: { cacheControl: { type: 'ephemeral' } } },
          },
          {
            role: 'user',
            content: [
              {
                type: 'text',
                text: JSON.stringify(
                  { characters: candidateNames, transcript: call.transcript },
                  null,
                  2,
                ),
              },
            ],
          },
        ],
        ...samplingOptions(modelId),
        abortSignal: AbortSignal.timeout(CALL_TIMEOUT_MS),
      })
      return { quotes: SpeakerResponseSchema.parse(object).quotes, usage: toLlmUsage(usage) }
    },
  )

  const ok = settled.filter(
    (r): r is PromiseFulfilledResult<{ quotes: SpeakerItem[]; usage: LlmUsage }> =>
      r.status === 'fulfilled',
  )
  if (ok.length === 0) {
    const first = settled.find((r): r is PromiseRejectedResult => r.status === 'rejected')
    throw first?.reason instanceof Error ? first.reason : new Error('화자 폴백 전 묶음 실패')
  }
  const failed = settled.length - ok.length
  if (failed > 0) {
    console.warn(
      `[ai-script] 화자 폴백 묶음 ${failed}/${settled.length} 실패 — 해당 대사는 1층 유지`,
    )
  }

  const quotes = ok.flatMap((r) => r.value.quotes)
  const llmUsage = ok.map((r) => r.value.usage).reduce(addLlmUsage, { ...EMPTY_LLM_USAGE })
  if (failed === 0 && process.env['STORYWORK_LLM_CACHE'] !== '0') {
    await writeJsonCache(cacheFile, { quotes })
  }
  return { patches: toSpeakerPatches(scenes, refs, quotes), llmUsage, modelId }
}
