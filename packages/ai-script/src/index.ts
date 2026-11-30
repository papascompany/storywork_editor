/**
 * @storywork/ai-script — Public API
 *
 * 대본 분석 파이프라인: 텍스트 → SceneDoc 초안
 * CLAUDE.md §5.1 결정론 원칙: seed 고정 + temperature 0
 */

export { analyze } from './analyze.js'
export { detectFormat } from './parsers/detect-format.js'
export { parseNovel } from './parsers/parse-novel.js'
export { parseScreenplay, parseSceneHeading } from './parsers/parse-screenplay.js'
// SCRIPT-KO-04: 대사/지문 구분
export { isCaptionLine, isDialogueLine, lineKindOf } from './line-kind.js'
// SCRIPT-KO-01: 한국어 화자귀속 1층 룰 엔진
export {
  attributeParagraph,
  createAttributionContext,
  extractDialogueQuotes,
  recordMentions,
  CharacterRegistry,
  SPEECH_VERB_RE,
  ATTRIBUTION_CONFIDENCE,
} from './parsers/ko-speech.js'
export type {
  AttributedQuote,
  AttributionContext,
  ExtractedQuote,
  SpeakerAttribution,
} from './parsers/ko-speech.js'
export type {
  AnalyzeOptions,
  AnalyzeResult,
  AnalyzedLine,
  AnalyzedScene,
  CameraAngle,
  DetectedCharacter,
  LineKind,
  LlmUsage,
  Pacing,
  SceneMeta,
  ScriptInputFormat,
  TimeOfDay,
} from './types.js'
// CONTI-01: 장면 메타 영속화(SceneDoc.meta.sceneMeta) · 콘티 힌트 재사용
export {
  applySceneMetaHints,
  PersistedSceneMetaSchema,
  readPersistedSceneMetas,
  SceneMetaSchema,
  toPersistedSceneMetas,
} from './scene-meta.js'
export type { PersistedSceneMeta } from './scene-meta.js'
// AI-ACT-03: LLM 사용량 → 분석비(USD)
export {
  addLlmUsage,
  EMPTY_LLM_USAGE,
  estimateLlmCostUsd,
  LLM_PRICING,
  llmUsageMeta,
  totalLlmUsage,
} from './llm/cost.js'
export type { LlmPricing } from './llm/cost.js'
export { DEFAULT_LLM_MODEL_ID } from './llm/enhance.js'
export { samplingOptions } from './llm/shared.js'
// SCRIPT-KO-02: 3층 Claude 화자·청자 폴백
export {
  applySpeakerPatches,
  buildSpeakerTranscript,
  needsSpeakerFallback,
  refineSpeakersWithLLM,
  SPEAKER_LOW_CONFIDENCE,
} from './llm/speaker.js'
export type { SpeakerPatch } from './llm/speaker.js'
