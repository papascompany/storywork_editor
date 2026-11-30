/**
 * enhance.ts — LLM 보강 모듈 (Vercel AI Gateway + claude-sonnet-4-6)
 *
 * 전략:
 *  - 룰-only baseResult 에 시맨틱 메타 (location, mood, emotion 등) 보강
 *  - system prompt: 인라인 상수 (system-prompt.ts) — Next.js webpack 호환
 *  - user message: 동적 (장면 발췌 + 기존 장면 목록)
 *  - temperature=0(받는 모델만 — samplingOptions), seed 고정 → 결정론. 새 모델은 파일 캐시로
 *  - 실패 시 baseResult 그대로 반환 (graceful fallback)
 *
 * CONTI-01 (2026-11-28):
 *  - 컨텍스트 확대 — 장면당 100자 발췌 → 장면 원문 라인(장면당 상한 SCENE_CONTEXT_CHARS)
 *  - 어휘 확장 — view(front/side/back/three-quarter) 추가. cameraAngle 의 closeup/medium/wide 가
 *    샷사이즈(CU/MS/WS)를 겸한다 → page-split R2~R4 · capacity 템플릿 힌트가 실제로 발화
 *  - 장면을 CHUNK_SIZE 단위로 나눠 병렬 호출 + 호출당 타임아웃 — 긴 대본도 라우트 제한 시간 안에 끝나게.
 *    실패한 묶음의 장면은 룰-only 메타 유지, 전 묶음 실패 시에만 throw(analyze.ts 가 rule-only 폴백)
 *
 * 비용 보호:
 *  - CI: STORYWORK_LLM 미설정 or '0' → 호출 안 됨 (analyze.ts 에서 가드)
 *  - 로컬 캐시: STORYWORK_LLM_CACHE=1 → __tests__/__llm-cache__/<hash>-<seed>.json 우선
 *
 * Prompt Cache (AI-ACT-03 실적용):
 *  - 시스템 프롬프트를 messages 의 system 메시지로 보내고 providerOptions.anthropic.cacheControl 로
 *    캐시 지점을 찍는다. 캐시 접두는 tools(출력 스키마) → system 까지 — 묶음·대본이 달라도 같다.
 *    (CONTI-01 이전 주석은 적용했다고 적었지만 실제 요청엔 cacheControl 이 없었다)
 *  - Sonnet 4.6 최소 캐시 길이 1024 토큰 — 접두가 짧으면 오류 없이 캐시가 안 된다.
 *    실측은 scripts/measure-llm-cost.ts 의 cacheWrite/cacheRead 로 확인한다
 *
 * 사용량(AI-ACT-03): 묶음별 usage 를 합쳐 AnalyzeResult.llmUsage 로 돌려준다 → 대본 1건당 분석비 산정
 *
 * Next.js/webpack 호환:
 *  - import.meta.url 기반 경로 계산 제거
 *  - 파일시스템 접근은 Node.js 환경에서만 (캐시 I/O)
 *  - 시스템 프롬프트는 TypeScript 인라인 상수 (system-prompt.ts)
 */

import { createHash } from 'node:crypto'

import { generateObject } from 'ai'
import { z } from 'zod'

import type { AnalyzedScene, AnalyzeResult, DetectedCharacter, LlmUsage } from '../types.js'

import { addLlmUsage, EMPTY_LLM_USAGE } from './cost.js'
import {
  chunk,
  DEFAULT_LLM_MODEL_ID,
  createLlmProvider,
  mapSettled,
  readJsonCache,
  samplingOptions,
  writeJsonCache,
} from './shared.js'
import { ENHANCE_SYSTEM_PROMPT } from './system-prompt.js'

// ─────────────────────────────────────────────
// 상수
// ─────────────────────────────────────────────

export { DEFAULT_LLM_MODEL_ID } from './shared.js'
const DEFAULT_MODEL_ID = DEFAULT_LLM_MODEL_ID

/**
 * 프롬프트·입력 형식 버전 — 캐시 키에 포함한다. 입력 형식을 바꾸면 올려서 옛 캐시가
 * 새 입력의 결과로 오인되지 않게 한다. (v1 = 장면당 100자 발췌, v2 = CONTI-01 원문 컨텍스트)
 */
const PROMPT_VERSION = 'v2'

/** 장면당 LLM 에 보내는 원문 상한(자) — 근거 확보 vs 토큰 비용 */
const SCENE_CONTEXT_CHARS = 600

/** 한 번의 LLM 호출에 담는 장면 수 — 출력 길이(지연)를 묶음 단위로 묶는다 */
const CHUNK_SIZE = 20

/** 동시 LLM 호출 상한 */
const MAX_CONCURRENCY = 4

/** LLM 호출 1건 타임아웃(ms) — full-pipeline maxDuration(60s) 안에서 폴백할 여유 */
const CALL_TIMEOUT_MS = 40_000

// ─────────────────────────────────────────────
// 출력 스키마
// ─────────────────────────────────────────────

/**
 * 선택 필드는 관용 파싱 — 값이 null 이거나 목록 밖이면 그 필드만 버리고 장면의 나머지는 살린다.
 * Claude 5 세대(Haiku 5.5 실측)는 "없음"을 null 로 보내거나 목록 밖 cameraAngle 을 내기도 해,
 * 엄격 스키마는 묶음 전체(장면 20개)를 버렸다(21편 중 2편 rule-only, 22장면 cameraAngle 누락).
 * 모델에 보내는 JSON 스키마는 그대로다(.catch 는 응답 검증에만 적용).
 */
function lenient<T extends z.ZodType>(schema: T) {
  return schema.optional().catch(undefined)
}

const SceneEnhanceSchema = z.object({
  index: z.number(),
  location: lenient(z.string()),
  timeOfDay: lenient(z.enum(['morning', 'noon', 'evening', 'night'])),
  cameraAngle: lenient(z.enum(['closeup', 'medium', 'wide', 'bird-eye', 'low-angle'])),
  view: lenient(z.enum(['front', 'side', 'back', 'three-quarter'])),
  pacing: lenient(z.enum(['fast', 'normal', 'slow'])),
  mood: lenient(z.string()),
  emotion: lenient(z.string()),
  props: lenient(z.array(z.string())),
  pageBreak: lenient(z.boolean()),
})

const CharacterEnhanceSchema = z.object({
  name: z.string(),
  suggestedBodyType: lenient(z.enum(['M', 'F', 'child'])),
})

export const EnhanceResponseSchema = z.object({
  scenes: z.array(SceneEnhanceSchema),
  characters: z.array(CharacterEnhanceSchema).catch([]),
  confidence: z.number().min(0).max(1).catch(0.5),
})

type EnhanceResponse = z.infer<typeof EnhanceResponseSchema>

/** AI SDK usage → LlmUsage. 입력 세부가 없으면 총 입력을 미캐시로 본다 */
export function toLlmUsage(usage: {
  inputTokens?: number | undefined
  outputTokens?: number | undefined
  inputTokenDetails?: {
    noCacheTokens?: number | undefined
    cacheReadTokens?: number | undefined
    cacheWriteTokens?: number | undefined
  }
}): LlmUsage {
  const cacheRead = usage.inputTokenDetails?.cacheReadTokens ?? 0
  const cacheWrite = usage.inputTokenDetails?.cacheWriteTokens ?? 0
  const noCache =
    usage.inputTokenDetails?.noCacheTokens ??
    Math.max(0, (usage.inputTokens ?? 0) - cacheRead - cacheWrite)
  return {
    calls: 1,
    noCacheInputTokens: noCache,
    cacheReadTokens: cacheRead,
    cacheWriteTokens: cacheWrite,
    outputTokens: usage.outputTokens ?? 0,
  }
}

// ─────────────────────────────────────────────
// 캐시 헬퍼
// ─────────────────────────────────────────────

function inputHash(raw: string, seed: number, modelId: string): string {
  // 기본 모델은 기존 키 형식 유지(커밋된 캐시 호환), 다른 모델은 모델 ID 를 섞어 결과가 섞이지 않게 한다
  const modelPart = modelId === DEFAULT_MODEL_ID ? '' : `:${modelId}`
  return createHash('sha256')
    .update(`${PROMPT_VERSION}:${seed}:${raw}${modelPart}`)
    .digest('hex')
    .slice(0, 16)
}

function readCache(hash: string, seed: number): Promise<EnhanceResponse | null> {
  return readJsonCache<EnhanceResponse>(`${hash}-${seed}.json`)
}

function writeCache(hash: string, seed: number, data: EnhanceResponse): Promise<void> {
  return writeJsonCache(`${hash}-${seed}.json`, data)
}

// ─────────────────────────────────────────────
// user 메시지 생성 (동적 부분)
// ─────────────────────────────────────────────

/** 장면 원문 컨텍스트 — 라인을 `화자: 텍스트` 로 이어 붙이고 상한에서 자른다 */
export function sceneContext(scene: AnalyzedScene, maxChars = SCENE_CONTEXT_CHARS): string {
  const body = scene.lines.map((l) => (l.speaker ? `${l.speaker}: ${l.text}` : l.text)).join('\n')
  const text = body.length > 0 ? body : scene.summary
  return text.length > maxChars ? `${text.slice(0, maxChars)}…` : text
}

export function buildUserMessage(
  raw: string,
  chunkScenes: AnalyzedScene[],
  characters: DetectedCharacter[],
  totalScenes: number,
): string {
  return JSON.stringify(
    {
      totalScenes,
      detectedCharacters: characters.map((c) => c.name),
      scenes: chunkScenes.map((scene) => ({
        index: scene.index,
        summary: scene.summary,
        speakers: scene.characters,
        lineCount: scene.lines.length,
        text: sceneContext(scene),
      })),
      // 대본 도입부 — 시대·장르 감 잡기용 (전체 대본은 토큰 절약을 위해 생략)
      scriptHead: raw.slice(0, 200),
    },
    null,
    2,
  )
}

// ─────────────────────────────────────────────
// 메인 LLM 보강 함수
// ─────────────────────────────────────────────

export async function enhanceWithLLM(
  raw: string,
  baseResult: AnalyzeResult,
  opts: { seed: number; modelId?: string },
): Promise<AnalyzeResult> {
  // 모델: 옵션 > STORYWORK_LLM_MODEL env(모델 교체 비교·전환용) > 기본값
  const { seed, modelId = process.env['STORYWORK_LLM_MODEL'] || DEFAULT_MODEL_ID } = opts
  const useCache = process.env['STORYWORK_LLM_CACHE'] === '1'
  const hash = inputHash(raw, seed, modelId)

  // 1. 캐시 우선 (결정론 보장)
  if (useCache) {
    const cached = await readCache(hash, seed)
    if (cached !== null) {
      return mergeEnhancement(baseResult, cached, modelId)
    }
  }

  // 2. LLM 호출 — 장면 묶음별 병렬
  const anthropic = createLlmProvider()

  const chunks = chunk(baseResult.scenes, CHUNK_SIZE)
  const settled = await mapSettled(chunks, MAX_CONCURRENCY, async (chunkScenes) => {
    const { object, usage } = await generateObject({
      model: anthropic(modelId),
      schema: EnhanceResponseSchema,
      // 캐시 지점을 찍으려고 system 을 messages 에 둔다 — 내용은 고정 상수라 주입 위험이 없다(경고 끔)
      allowSystemInMessages: true,
      messages: [
        // 시스템 프롬프트: 인라인 상수 + 캐시 지점 (접두 tools→system 이 모든 묶음에서 같다)
        {
          role: 'system',
          content: ENHANCE_SYSTEM_PROMPT,
          providerOptions: { anthropic: { cacheControl: { type: 'ephemeral' } } },
        },
        {
          role: 'user',
          content: [
            {
              type: 'text',
              text: buildUserMessage(
                raw,
                chunkScenes,
                baseResult.characters,
                baseResult.scenes.length,
              ),
            },
          ],
        },
      ],
      ...samplingOptions(modelId),
      abortSignal: AbortSignal.timeout(CALL_TIMEOUT_MS),
    })
    return { response: EnhanceResponseSchema.parse(object), usage: toLlmUsage(usage) }
  })

  const ok = settled.filter(
    (r): r is PromiseFulfilledResult<{ response: EnhanceResponse; usage: LlmUsage }> =>
      r.status === 'fulfilled',
  )
  // 사용량 — 성공 묶음만 집계(실패 묶음은 응답 usage 를 받지 못한다 → 실제 과금보다 작을 수 있음)
  const llmUsage = ok.map((r) => r.value.usage).reduce(addLlmUsage, { ...EMPTY_LLM_USAGE })
  if (ok.length === 0) {
    const first = settled.find((r): r is PromiseRejectedResult => r.status === 'rejected')
    throw first?.reason instanceof Error ? first.reason : new Error('LLM enhance 전 묶음 실패')
  }
  const failed = settled.length - ok.length
  if (failed > 0) {
    console.warn(
      `[ai-script] LLM enhance 묶음 ${failed}/${settled.length} 실패 — 해당 장면은 룰-only 유지`,
    )
  }

  // 묶음 결과 병합 — 장면은 index 로 합치고, 캐릭터 체형은 먼저 나온 추정을 쓴다
  const seenChars = new Set<string>()
  const merged: EnhanceResponse = {
    scenes: ok.flatMap((r) => r.value.response.scenes),
    characters: ok
      .flatMap((r) => r.value.response.characters)
      .filter((c) => (seenChars.has(c.name) ? false : (seenChars.add(c.name), true))),
    confidence: Math.min(...ok.map((r) => r.value.response.confidence)),
  }

  // 3. 캐시 저장 — 전 묶음 성공 시에만 (부분 결과가 다음 실행의 정답으로 굳지 않게)
  if (failed === 0 && process.env['STORYWORK_LLM_CACHE'] !== '0') {
    await writeCache(hash, seed, merged)
  }

  return { ...mergeEnhancement(baseResult, merged, modelId), llmUsage }
}

// ─────────────────────────────────────────────
// 보강 결과 병합
// ─────────────────────────────────────────────

function mergeEnhancement(
  base: AnalyzeResult,
  enhancement: EnhanceResponse,
  modelId: string = DEFAULT_MODEL_ID,
): AnalyzeResult {
  const sceneMap = new Map(enhancement.scenes.map((s) => [s.index, s]))
  const charMap = new Map(enhancement.characters.map((c) => [c.name, c]))

  const enhancedScenes = base.scenes.map((scene) => {
    const enh = sceneMap.get(scene.index)
    if (!enh) return scene

    return {
      ...scene,
      meta: {
        ...scene.meta,
        ...(enh.location !== undefined && { location: enh.location }),
        ...(enh.timeOfDay !== undefined && { timeOfDay: enh.timeOfDay }),
        ...(enh.cameraAngle !== undefined && { cameraAngle: enh.cameraAngle }),
        ...(enh.view !== undefined && { view: enh.view }),
        ...(enh.pacing !== undefined && { pacing: enh.pacing }),
        ...(enh.mood !== undefined && { mood: enh.mood }),
        ...(enh.emotion !== undefined && { emotion: enh.emotion }),
        ...(enh.props !== undefined && { props: enh.props }),
        ...(enh.pageBreak !== undefined && { pageBreak: enh.pageBreak }),
      },
      confidence: Math.max(scene.confidence, enhancement.confidence * 0.9),
    }
  })

  const enhancedCharacters = base.characters.map((char) => {
    const enh = charMap.get(char.name)
    if (!enh?.suggestedBodyType) return char
    return { ...char, suggestedBodyType: enh.suggestedBodyType }
  })

  return {
    ...base,
    scenes: enhancedScenes,
    characters: enhancedCharacters,
    modelVersion: modelId,
  }
}
