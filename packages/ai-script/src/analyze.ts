/**
 * analyze.ts — ai-script 메인 분석 함수
 *
 * 처리 흐름:
 *  1. 형식 자동 감지 (format='auto' 일 때)
 *  2. 형식별 1차 파싱 (rule-based)
 *  3. (LLM 활성 시) Claude API 로 메타 보강 (감정/카메라/location)
 *     + 3층 화자·청자 폴백 (SCRIPT-KO-02) — 1층 룰이 확신하지 못한 대사가 있을 때만, 두 호출은 병렬.
 *       STORYWORK_LLM_SPEAKER=0 이면 화자 폴백만 끈다
 *  4. 캐릭터 dedupe + count
 *  5. alternatives K=maxAlternatives 생성 (시드 변경)
 *
 * LLM 비용 보호:
 *  - CI: STORYWORK_LLM 환경변수 미설정 or '0' → llmEnabled=false
 *  - 로컬: STORYWORK_LLM=1 → llmEnabled=true (기본)
 *  - opts.llmEnabled 로 명시 오버라이드 가능
 */

import { addLlmUsage } from './llm/cost.js'
import { enhanceWithLLM } from './llm/enhance.js'
import { applySpeakerPatches, refineSpeakersWithLLM } from './llm/speaker.js'
import { detectFormat } from './parsers/detect-format.js'
import { parseNovel } from './parsers/parse-novel.js'
import { parseScreenplay } from './parsers/parse-screenplay.js'
import type {
  AnalyzeOptions,
  AnalyzeResult,
  AnalyzedScene,
  DetectedCharacter,
  ScriptInputFormat,
} from './types.js'

// ─────────────────────────────────────────────
// 환경 감지
// ─────────────────────────────────────────────

function isLlmEnabled(optOverride?: boolean): boolean {
  if (optOverride !== undefined) return optOverride
  const envVal = process.env['STORYWORK_LLM']
  return envVal === '1' || envVal === 'true'
}

// ─────────────────────────────────────────────
// 캐릭터 dedupe + count
// ─────────────────────────────────────────────

function extractCharacters(scenes: AnalyzedScene[]): DetectedCharacter[] {
  const countMap = new Map<string, number>()

  for (const scene of scenes) {
    for (const ch of scene.characters) {
      countMap.set(ch, (countMap.get(ch) ?? 0) + 1)
    }
    // 대사 화자도 수집
    for (const line of scene.lines) {
      if (line.speaker) {
        countMap.set(line.speaker, (countMap.get(line.speaker) ?? 0) + 1)
      }
    }
  }

  // 멘션 수 기준 내림차순
  return Array.from(countMap.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([name, mentionCount]) => ({
      name,
      mentionCount,
      // 간단 성별 추정 (이름에 '이', '영', '민' 등 포함 여부로 불가능, skip)
      suggestedBodyType: undefined,
    }))
}

// ─────────────────────────────────────────────
// 형식별 룰-only 파싱
// ─────────────────────────────────────────────

function parseByFormat(text: string, fmt: Exclude<ScriptInputFormat, 'auto'>): AnalyzedScene[] {
  switch (fmt) {
    case 'screenplay':
      return parseScreenplay(text)
    case 'novel':
    case 'light-novel':
    case 'essay':
    case 'diary':
      // essay/diary/light-novel 은 소설 파서 기반 + 임계값 조정
      return parseNovel(text, fmt === 'essay' ? 15 : fmt === 'diary' ? 5 : 8)
    default: {
      // exhaustive check
      const _: never = fmt
      void _
      return parseNovel(text)
    }
  }
}

// ─────────────────────────────────────────────
// LLM 보강 래퍼 (enhanceWithLLM 위임)
// ─────────────────────────────────────────────

// (실제 구현은 llm/enhance.ts 에 위임 — analyze.ts 는 오케스트레이터만)

// ─────────────────────────────────────────────
// 단일 시드 분석
// ─────────────────────────────────────────────

async function analyzeOnce(
  text: string,
  format: Exclude<ScriptInputFormat, 'auto'>,
  seed: number,
  llmEnabled: boolean,
): Promise<Omit<AnalyzeResult, 'alternatives'>> {
  const scenes = parseByFormat(text, format)
  const characters = extractCharacters(scenes)

  // LLM 비활성 시 룰-only 결과 즉시 반환
  if (!llmEnabled || scenes.length === 0) {
    return {
      format,
      scenes,
      characters,
      seed,
      modelVersion: 'rule-only',
    }
  }

  // LLM 활성 시 메타 보강 + 화자 폴백을 병렬로. 각각 실패해도 1층 결과를 유지한다
  const speakerOn = format !== 'screenplay' && process.env['STORYWORK_LLM_SPEAKER'] !== '0'
  const [enhanced, speaker] = await Promise.allSettled([
    enhanceWithLLM(text, { format, scenes, characters, seed, modelVersion: 'rule-only' }, { seed }),
    speakerOn ? refineSpeakersWithLLM(text, scenes, characters, { seed }) : Promise.resolve(null),
  ])
  if (enhanced.status === 'rejected') {
    console.warn('[ai-script] LLM enhance 실패, 룰 메타 유지', enhanced.reason)
  }
  if (speaker.status === 'rejected') {
    console.warn('[ai-script] 화자 폴백 실패, 1층 화자 유지', speaker.reason)
  }
  const enh = enhanced.status === 'fulfilled' ? enhanced.value : null
  const spk = speaker.status === 'fulfilled' ? speaker.value : null

  // 화자 패치는 (장면, 라인) 키 기준 — enhance 는 라인을 바꾸지 않으므로 보강된 장면 위에 얹는다
  const merged = applySpeakerPatches(enh?.scenes ?? scenes, spk?.patches ?? [])
  // 새 화자(3층이 찾은 인물)를 등장인물에 반영하고, enhance 의 체형 추정은 이름으로 이어 붙인다
  const bodyTypes = new Map((enh?.characters ?? []).map((c) => [c.name, c.suggestedBodyType]))
  const mergedCharacters = extractCharacters(merged).map((c) => {
    const bodyType = bodyTypes.get(c.name) ?? c.suggestedBodyType
    return bodyType ? { ...c, suggestedBodyType: bodyType } : c
  })

  const usages = [enh?.llmUsage, spk?.llmUsage].filter((u) => u !== undefined)
  const llmUsage = usages.length > 0 ? usages.reduce(addLlmUsage) : undefined
  const speakerApplied = (spk?.patches.length ?? 0) > 0
  const modelVersion = enh?.modelVersion ?? (speakerApplied && spk ? spk.modelId : 'rule-only')

  return {
    format,
    scenes: merged,
    characters: mergedCharacters,
    seed,
    modelVersion,
    ...(llmUsage !== undefined && { llmUsage }),
  }
}

// ─────────────────────────────────────────────
// 공개 API
// ─────────────────────────────────────────────

/**
 * 대본 텍스트를 분석해 AnalyzeResult 를 반환한다.
 *
 * @param scriptRaw  원본 대본 텍스트
 * @param opts       옵션 (seed, format, maxAlternatives, llmEnabled)
 * @returns          AnalyzeResult (scenes, characters, alternatives 포함)
 */
export async function analyze(scriptRaw: string, opts?: AnalyzeOptions): Promise<AnalyzeResult> {
  const { seed = 0, format = 'auto', maxAlternatives = 5, llmEnabled: llmOpt } = opts ?? {}

  const llmEnabled = isLlmEnabled(llmOpt)

  // 1. 형식 감지
  const resolvedFormat: Exclude<ScriptInputFormat, 'auto'> =
    format === 'auto' ? detectFormat(scriptRaw) : format

  // 2. 기본 시드 분석
  const base = await analyzeOnce(scriptRaw, resolvedFormat, seed, llmEnabled)

  // 3. alternatives (시드 변경하며 N번 추가 분석)
  // alternatives 는 룰-only 모드에서는 파서 임계값 변화로 차이를 만듦
  // LLM 활성 시에는 실제로 다른 시드로 LLM 호출
  const altCount = Math.min(maxAlternatives, 4)
  const alternatives: AnalyzeResult[] = []

  if (altCount > 0 && (llmEnabled || resolvedFormat !== 'novel')) {
    for (let i = 1; i <= altCount; i++) {
      const altSeed = seed + i * 1000
      const alt = await analyzeOnce(scriptRaw, resolvedFormat, altSeed, llmEnabled)
      alternatives.push({ ...alt, alternatives: [] })
    }
  }

  return {
    ...base,
    alternatives: alternatives.length > 0 ? alternatives : undefined,
  }
}
