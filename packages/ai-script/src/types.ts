/**
 * @storywork/ai-script — 공유 타입 정의
 *
 * 결정론 시드 + alternatives 패턴 (CLAUDE.md §5.1)
 * LLM 활성 여부: STORYWORK_LLM=1 (로컬/명시) | 기본 off (CI 비용 보호)
 */

// ─────────────────────────────────────────────
// 입력 형식
// ─────────────────────────────────────────────

export type ScriptInputFormat = 'auto' | 'novel' | 'screenplay' | 'essay' | 'diary' | 'light-novel'

// ─────────────────────────────────────────────
// 장면 메타 — AI 가 추출하는 시맨틱 정보
// ─────────────────────────────────────────────

export type CameraAngle = 'closeup' | 'medium' | 'wide' | 'bird-eye' | 'low-angle'
export type Pacing = 'fast' | 'normal' | 'slow'
export type TimeOfDay = 'morning' | 'noon' | 'evening' | 'night'

export interface SceneMeta {
  location?: string
  timeOfDay?: TimeOfDay
  cameraAngle?: CameraAngle
  pacing?: Pacing
  /** tense / calm / comic / dark / romantic / action ... */
  mood?: string
  /** happy / sad / angry / surprised / neutral / tense ... */
  emotion?: string
  /** front / side / back / three-quarter */
  view?: 'front' | 'side' | 'back' | 'three-quarter'
  props?: string[]
  pageBreak?: boolean
}

// ─────────────────────────────────────────────
// 분석 결과 단위
// ─────────────────────────────────────────────

/**
 * 라인 종류 (SCRIPT-KO-04).
 *
 * 종전에는 모든 라인이 구분 없이 말풍선 슬롯을 차지해, 지문·서술이 대사와 같은 자리를
 * 두고 경쟁하며 페이지를 부풀렸다(LAYOUT-03 실측: 화자 없는 라인 비율 essay 96.2% ·
 * diary 90.7% · novel 56.5% · screenplay 27.2%).
 *
 *  - `dialogue`  인물의 발화 → 말풍선
 *  - `narration` 서술·내레이션 → 캡션 박스
 *  - `direction` 지문(무대 지시·행동 묘사) → 캡션 박스
 *
 * 장면 헤딩(`S#1. 병원 응급실 / 밤`)은 라인이 아니라 `SceneMeta.location/timeOfDay` 로
 * 흡수한다 — 배치 대상이 아니라 장면의 속성이기 때문이다.
 */
export type LineKind = 'dialogue' | 'narration' | 'direction'

export interface AnalyzedLine {
  index: number
  speaker?: string
  text: string
  /** 장면 내 텍스트 바이트 오프셋 (경계 계산용) */
  offset?: number
  /**
   * 라인 종류 (SCRIPT-KO-04).
   * 파서는 항상 채우지만, 이 필드 도입 이전에 저장된 SceneDoc 에는 없다 —
   * 소비 측은 `lineKindOf()` 로 읽어 화자 유무 기반 폴백을 거친다.
   */
  kind?: LineKind
  /**
   * 화자 귀속 근거 (SCRIPT-KO-02) — 대사 라인에 화자가 있을 때.
   * 1층 룰: explicit / anaphoric / action / alternation / continuation, 3층 Claude 폴백이 정하면 'llm'
   */
  speakerSource?: 'explicit' | 'anaphoric' | 'action' | 'alternation' | 'continuation' | 'llm'
  /** 화자 신뢰도 0~1 (SCRIPT-KO-02) */
  speakerConfidence?: number
  /** 화자 대안 후보 — 3층 LLM 이 낸 다음 후보들 (confidence+alternatives 계약) */
  speakerAlternatives?: string[]
  /** 청자(말을 듣는 인물) — 3층 LLM 만 채운다. 빈 배열 = 독백·불특정 다수 (SCRIPT-KO-02) */
  addressees?: string[]
}

export interface AnalyzedScene {
  index: number
  /** URL-safe 슬러그 (scene-01 등) */
  slug: string
  /** 한 줄 요약 */
  summary: string
  meta: SceneMeta
  lines: AnalyzedLine[]
  /** 이 장면에 등장하는 화자 이름 리스트 */
  characters: string[]
  /** 0~1 신뢰도 */
  confidence: number
}

export interface DetectedCharacter {
  name: string
  mentionCount: number
  /** 룰-only 추정 신체 유형 */
  suggestedBodyType?: 'M' | 'F' | 'child'
}

// ─────────────────────────────────────────────
// 최종 분석 결과
// ─────────────────────────────────────────────

export interface AnalyzeResult {
  /** 감지된 입력 형식 */
  format: ScriptInputFormat
  scenes: AnalyzedScene[]
  characters: DetectedCharacter[]
  /** K=5 대안 분석 결과 (seed 변화) — LLM 활성 시 채워짐 */
  alternatives?: AnalyzeResult[]
  seed: number
  /** 사용된 모델 버전 ("rule-only" | "claude-sonnet-4-6" 등) */
  modelVersion: string
  /** LLM 토큰 사용량 — 실제 LLM 호출이 있었을 때만 (캐시 파일 재사용·룰-only 는 없음). AI-ACT-03 */
  llmUsage?: LlmUsage
}

/**
 * LLM 토큰 사용량 (AI-ACT-03) — 입력은 캐시 상태별로 나눠 둔다(단가가 다르다).
 * 총 입력 = noCacheInputTokens + cacheReadTokens + cacheWriteTokens
 * (interface 가 아닌 type — Prisma Json 필드에 그대로 넣을 수 있게)
 */
export type LlmUsage = {
  /** 실제 API 호출 수 (장면 묶음 단위) */
  calls: number
  /** 캐시를 쓰지 않은 입력 토큰 (기본 단가) */
  noCacheInputTokens: number
  /** 프롬프트 캐시에서 읽은 입력 토큰 (기본 단가의 0.1배) */
  cacheReadTokens: number
  /** 프롬프트 캐시에 새로 쓴 입력 토큰 (5분 TTL, 기본 단가의 1.25배) */
  cacheWriteTokens: number
  outputTokens: number
}

// ─────────────────────────────────────────────
// 옵션
// ─────────────────────────────────────────────

export interface AnalyzeOptions {
  /** 결정론 시드 (기본: 0) */
  seed?: number
  format?: ScriptInputFormat
  /** 대안 분석 최대 수 (기본: 5) */
  maxAlternatives?: number
  /** LLM 활성 (기본: STORYWORK_LLM 환경변수 기준) */
  llmEnabled?: boolean
}
