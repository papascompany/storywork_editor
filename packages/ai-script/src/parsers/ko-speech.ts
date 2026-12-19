/**
 * ko-speech.ts — 한국어 화자귀속 1층 룰 엔진 (SCRIPT-KO-01)
 *
 * research 2026-07-21 §4.1 "3단 하이브리드"의 1층:
 *  - 발화동사 **어간 패턴** 매칭 — 활용형 전체(했다/하며/한다/하자/묻자/외치며…)를 커버.
 *    어간 사전은 정규식 조각으로 관리하며, 향후 Kiwi(LGPL v3, 별도 프로세스 게이트)
 *    형태소 분석기가 같은 시그니처(SPEECH_VERB_RE 탐지)를 대체할 수 있게 모듈 경계 유지
 *  - **따옴표 규약 delimiter 플러그인** (gutenberg-dialog 언어 플러그인 패턴):
 *    큰따옴표(곧은/굽은)·「」·『』 = 대화, 대시(—/―/–) 행 = 대화
 *  - **캐릭터 ID 레지스트리** (BookNLP 패턴): 호격(아/야)·애칭 '이'(민준이→민준)·
 *    성+이름(김민준↔민준) 별칭을 canonical ID 로 병합, 최근 언급 추적(대명사 해소)
 *
 * 귀속 우선순위 (NAACL 2025: 명시적 인용 인접은 룰로 거의 완벽):
 *  1. 후행 발화동사: "…" (이)라고/하고 철수가 말했다
 *  2. 선행 발화동사: 철수가 말했다. "…"
 *  3. 선행 행동 귀속: 영희가 고개를 들었다. "…" (같은 단락 최근접 인물)
 *  4. 대명사(그/그녀) + 발화동사 → 레지스트리 최근 언급 인물
 *  5. 화자 교대 보정 (CSN-SAPR 패턴): 대화-전용 단락 + 최근 화자 2인 확립 시
 *
 * 결정론: 정규식·사전 기반 — 같은 입력 → 같은 출력.
 */

import { isLikelyName } from './utils.js'

// ─────────────────────────────────────────────
// 발화동사 어간 패턴 사전
// ─────────────────────────────────────────────
// 각 항목은 "어간 + 축약/활용 분기"를 담은 정규식 조각.
// 하다-류는 `X(?:했|하|한|할|해)`, 치다-류는 `X(?:쳤|치|친|칠)` 식으로
// 과거축약(했/쳤/렸/였)과 현재·연결·관형 활용을 함께 커버한다.

const HA = '(?:했|하|한다|할|해)' // 하다-류 공통 분기 ('한'은 관형 오탐 → 한다만)
const SPEECH_VERB_PATTERNS: readonly string[] = [
  `말${HA}`,
  `(?:이야기|얘기)${HA}`,
  `대답${HA}`,
  `대꾸${HA}`,
  `답${HA}`,
  `반문${HA}`,
  `되물(?:었|으며|으면서)`,
  `(?<!깨)물(?:었다|었고|었지만|으며|으면서|어보)`, // '입술을 깨물었다' 제외
  `묻(?:는다|자|기도|곤)`,
  `설명${HA}`,
  `지적${HA}`,
  `반박${HA}`,
  `항변${HA}`,
  `재촉${HA}`,
  `호소${HA}`,
  `부탁${HA}`,
  `애원${HA}`,
  `하소연${HA}`,
  `푸념${HA}`,
  `명령${HA}`,
  `지시${HA}`,
  `제안${HA}`,
  `권${HA}`,
  `혼잣말(?:을)?\\s*${HA}`,
  `외(?:쳤|치며|치면서|친다|칠)`,
  `소리(?:쳤|치며|치면서|친다|칠)`,
  `소리(?:\\s*질렀|지르며|지른다)`,
  `고함(?:쳤|치며|친다)`,
  `다그(?:쳤|치며|친다)`,
  `받아(?:쳤|치며|친다)`,
  `쏘아붙(?:였|이며|인다)`,
  `내뱉(?:었|으며|는다)`,
  `덧붙(?:였|이며|인다)`,
  `부르짖(?:었|으며|는다)`,
  `(?:작게|크게|다시|조용히|나직이|낮게)\\s*불렀`, // "세리가 작게 불렀다" — '노래를 불렀다'는 제외
  `속삭(?:였|이며|인다)`,
  `중얼(?:거렸|거리며|거린다|댔|대며)`,
  `웅얼(?:거렸|거리며|거린다|댔|대며)`,
  `투덜(?:거렸|거리며|거린다|댔|대며)`,
  `구시렁(?:거렸|거리며|거린다|댔|대며)`,
  `읊조(?:렸|리며|린다)`,
  `되뇌(?:었|였|며)`,
  `털어놓(?:았|으며|는다)`,
  `밝(?:혔|히며|힌다)`,
  `입을\\s*(?:열었|뗐|떼며)`,
  `말을\\s*(?:이었|잇|꺼냈|꺼내며|받았|받으며|건넸|건네며)`,
] as const

/** 발화동사 활용형 매처 (Kiwi 어댑터 교체 지점) */
export const SPEECH_VERB_RE = new RegExp(`(?:${SPEECH_VERB_PATTERNS.join('|')})`)

// ─────────────────────────────────────────────
// 따옴표 규약 delimiter 플러그인
// ─────────────────────────────────────────────

export interface ExtractedQuote {
  text: string
  /** 단락 내 시작/끝 오프셋 (열림 기호 포함 앞/뒤) */
  start: number
  end: number
}

/** 대화 인용 기호 쌍 — 작은따옴표(''‘’)는 생각/강조 관행이라 대화로 취급하지 않음 */
const DIALOGUE_QUOTE_RE = /["“”「『]([^"“”」』\n]{1,200})["“”」』]/g

/** 대시 대화 행 (출판 관행: — 대사) */
const DASH_LINE_RE = /^[—―–-]\s*(.{1,200})$/

/** 단락에서 대화 인용을 위치와 함께 추출 */
export function extractDialogueQuotes(para: string): ExtractedQuote[] {
  const out: ExtractedQuote[] = []
  const re = new RegExp(DIALOGUE_QUOTE_RE.source, 'g')
  let m: RegExpExecArray | null
  while ((m = re.exec(para)) !== null) {
    const text = m[1] ?? ''
    out.push({ text, start: m.index, end: m.index + m[0].length })
  }

  // 인용 기호가 전혀 없으면 대시 대화 행 검사 (행 단위)
  if (out.length === 0) {
    let offset = 0
    for (const line of para.split('\n')) {
      const dm = DASH_LINE_RE.exec(line.trim())
      if (dm && line.trim().length > 1) {
        out.push({ text: dm[1] ?? '', start: offset, end: offset + line.length })
      }
      offset += line.length + 1
    }
  }
  return out
}

// ─────────────────────────────────────────────
// 캐릭터 ID 레지스트리 (BookNLP 패턴)
// ─────────────────────────────────────────────

export class CharacterRegistry {
  /** canonical → 언급 수 */
  private counts = new Map<string, number>()
  /** alias → canonical */
  private aliases = new Map<string, string>()
  /** 최근 언급 순서 (canonical, 마지막 요소가 가장 최근) — 인물 확정 항목만 */
  private recency: string[] = []
  /** 인물로 확정된 canonical (발화 귀속 또는 인물성 술어 동반 언급) */
  private persons = new Set<string>()

  /**
   * 표기형을 canonical ID 로 정규화.
   * - 호격 '아/야' 제거: 민준아 → 민준 (3자 이상일 때만)
   * - 애칭 '이' 제거: 민준이 → 민준 (기지 인물이거나 3자 이상일 때)
   * - 성+이름 병합: 김민준 ↔ 민준 (기지 canonical 의 접미 일치)
   */
  normalize(raw: string): string {
    const known = this.aliases.get(raw)
    if (known) return known

    let name = raw
    // 호격 제거 (민준아/영희야) — 기지 인물일 때만 (김수아 같은 본명 오탐 방지)
    if (name.length >= 3 && /[아야]$/.test(name)) {
      const base = name.slice(0, -1)
      if (this.counts.has(base) || this.aliases.has(base)) name = base
    }
    // 애칭 '이' 제거 (민준이 → 민준)
    if (name.length >= 3 && name.endsWith('이')) {
      const base = name.slice(0, -1)
      if (this.counts.has(base) || base.length >= 2) name = base
    }
    // 성+이름: 기존 canonical 이 name 의 접미(길이차 1)면 병합 (김민준 → 민준)
    if (name.length >= 3) {
      for (const canon of this.counts.keys()) {
        if (name.length - canon.length === 1 && name.endsWith(canon)) {
          this.aliases.set(raw, canon)
          return canon
        }
      }
    }
    // 역방향: name(2자)이 기존 3자 canonical 의 접미면 그 canonical 사용하지 않고
    // 짧은 이름을 canonical 로 승격 — 기존 긴 형태를 alias 로 재배선
    if (name.length === 2) {
      for (const canon of [...this.counts.keys()]) {
        if (canon.length - name.length === 1 && canon.endsWith(name)) {
          const count = this.counts.get(canon) ?? 0
          this.counts.delete(canon)
          this.counts.set(name, (this.counts.get(name) ?? 0) + count)
          this.aliases.set(canon, name)
          this.recency = this.recency.map((c) => (c === canon ? name : c))
          if (this.persons.delete(canon)) this.persons.add(name)
        }
      }
    }

    if (name !== raw) this.aliases.set(raw, name)
    return name
  }

  /**
   * 언급 기록 (서사 순서대로 호출 — 최근성 추적).
   * isPerson=true 이거나 이미 인물 확정된 경우에만 최근성 목록에 오른다 —
   * '간판이/불빛이' 류 무생물 주어가 대명사·행동 귀속을 오염시키지 않게 한다.
   */
  mention(raw: string, isPerson = false): string {
    const canon = this.normalize(raw)
    this.counts.set(canon, (this.counts.get(canon) ?? 0) + 1)
    if (isPerson) this.persons.add(canon)
    if (this.persons.has(canon)) {
      this.recency = this.recency.filter((c) => c !== canon)
      this.recency.push(canon)
    }
    return canon
  }

  /** 발화 귀속 등으로 인물 확정 */
  confirmPerson(raw: string): string {
    return this.mention(raw, true)
  }

  isPerson(raw: string): boolean {
    return this.persons.has(this.normalize(raw))
  }

  /** 가장 최근 언급된 인물 (대명사 그/그녀 해소용) */
  mostRecent(): string | undefined {
    return this.recency[this.recency.length - 1]
  }

  size(): number {
    return this.counts.size
  }
}

// ─────────────────────────────────────────────
// 귀속 엔진
// ─────────────────────────────────────────────

/** 이름 + 주격/보조 조사 — 서사 언급 수집용 */
const NAME_MENTION_RE = /([가-힣]{2,4})(?:이|가|은|는|께서|도)(?=\s|$|,)/g

/** 대명사 주어 */
const PRONOUN_RE = /(?:그녀|그)(?:이|가|은|는|께서|도)?(?=\s|$|,)/

/** 이름 + 조사 + (짧은 부사구) + 발화동사 */
const NAME_SPEECH_RE = new RegExp(
  `([가-힣]{2,4})(?:이|가|은|는|께서|도)\\s+(?:[가-힣\\s,]{0,20}?)?${SPEECH_VERB_RE.source}`,
)

/** 1인칭 주어 ("나는/내가/나도") — 앞이 문장 시작·공백·문장부호일 때만 ("그나는" 등 오탐 방지) */
const FIRST_PERSON_SUBJECT_SRC = `(?:^|(?<=[\\s.!?…"'”」』]))(?:나|내)(?:는|가|도)(?=\\s)`
const FIRST_PERSON_SUBJECT_RE = new RegExp(FIRST_PERSON_SUBJECT_SRC, 'g')
/** 1인칭 주어 + 발화동사 ("나는 소리쳤다") */
const FIRST_PERSON_SPEECH_RE = new RegExp(
  `${FIRST_PERSON_SUBJECT_SRC}\\s+(?:[가-힣\\s,]{0,20}?)?${SPEECH_VERB_RE.source}`,
)

/** 대명사 + 발화동사 */
const PRONOUN_SPEECH_RE = new RegExp(
  `(?:그녀|그)(?:이|가|은|는|께서|도)?\\s+(?:[가-힣\\s,]{0,20}?)?${SPEECH_VERB_RE.source}`,
)

/**
 * 인물성(animacy) 술어 힌트 — 언급 직후 ~18자 안에 사람다운 행동 술어가 오면
 * 인물로 확정한다 (BookNLP NER 의 룰 근사). '간판이 흔들렸다' 류를 걸러낸다.
 * 신체어는 동사 앵커와 묶어야 오탐이 없다 — '불빛이 그의 얼굴을 비췄다'에서
 * 맨 '얼굴' 매칭으로 불빛이 인물이 되는 사고 방지.
 */
const ANIMATE_HINT_RE = new RegExp(
  '(?:' +
    [
      // 이동/자세
      '앉',
      '일어[나섰]',
      '섰다',
      '서\\s?있',
      '걷',
      '걸[었어]',
      '뛰',
      '달[렸려]',
      '들어[가오왔갔섰]',
      '돌아[보봤왔]',
      '다가[가왔섰]',
      '물러[났서]',
      '멈[췄춰]',
      '기다[렸리]',
      '움직[였이]',
      // 신체어 + 동사 앵커
      '고개를\\s*(?:들|저|끄덕|돌|숙)',
      '눈을\\s*(?:감|뜨|맞|가늘)',
      '손을\\s*(?:들|흔|내밀|잡|뻗)',
      '입을\\s*(?:열|다물|뗐|떼|삐죽)',
      '한숨을\\s*(?:쉬|내쉬|삼)',
      '숨을\\s*(?:들이|내쉬|죽|골)',
      '어깨를\\s*(?:으쓱|들썩|움츠)',
      '팔짱을',
      '미소를',
      '눈물[이을]\\s*(?:흘|차|글썽|맺|쏟)',
      '말을\\s*(?:잃|삼|아꼈)',
      // 시선/표정/생각
      '바라보',
      '쳐다보',
      '올려다보',
      '내려다보',
      '살폈',
      '살피',
      '웃',
      '울(?:었|고|며|음)',
      '끄덕',
      '저었',
      '생각[했하]',
      '생각에\\s*잠',
      // 일상 행위
      '읽고',
      '읽었',
      '마셨',
      '먹[었고]',
      '열었',
      // 발화동사 전체
      SPEECH_VERB_RE.source,
    ].join('|') +
    ')',
)

export interface AttributionContext {
  registry: CharacterRegistry
  /** 직전 대화 화자 (canonical) */
  lastSpeaker?: string
  /** 그 이전의 다른 화자 (교대 보정용) */
  prevSpeaker?: string
  /**
   * 1인칭 서술자 — 1인칭 작품에서만 정해진다(`detectNarrator`). 서술의 "나는 소리쳤다"를 이 화자로 귀속.
   * 이름을 알면 이름(호격으로만 불리는 인물), 모르면 '나'
   */
  narrator?: string
}

export function createAttributionContext(): AttributionContext {
  return { registry: new CharacterRegistry() }
}

/** 큰따옴표·굽은 따옴표·낫표 인용을 지운 서술만 */
function stripQuotes(text: string): string {
  return text.replace(/"[^"\n]*"|“[^”\n]*”|「[^」\n]*」|『[^』\n]*』/g, ' ')
}

/** 호격처럼 보이는 흔한 술어 어간 ("괜찮아?", "귀찮아") */
const VOCATIVE_STOP_STEMS: ReadonlySet<string> = new Set([
  '괜찮',
  '귀찮',
  '그렇',
  '이렇',
  '저렇',
  '어떻',
  '수많',
  '심심',
  '답답',
  '미안',
  '고마',
])

/** 1인칭 서술로 볼 최소 "나는/내가…" 주어 수 */
const FIRST_PERSON_MIN_SUBJECTS = 3

/**
 * 1인칭 작품의 서술자 (SCRIPT-KO-02 후속 — 라이트노벨 다자 대화).
 *  - 서술(인용 밖)에 1인칭 주어가 `FIRST_PERSON_MIN_SUBJECTS` 번 이상 → 1인칭 작품
 *  - 인용 속 호격("서준아", "도현아")으로 불리고 서술에는 한 번도 주어로 나오지 않는 이름이
 *    딱 하나면 그 이름이 서술자다(서술에서는 '나'로만 지칭되므로)
 *  - 못 정하면 '나'. 3인칭 작품이면 undefined
 */
export function detectNarrator(text: string): string | undefined {
  const narration = stripQuotes(text)
  const subjects = narration.match(FIRST_PERSON_SUBJECT_RE)?.length ?? 0
  if (subjects < FIRST_PERSON_MIN_SUBJECTS) return undefined

  const quotes = text.match(/"[^"\n]*"|“[^”\n]*”|「[^」\n]*」|『[^』\n]*』/g) ?? []
  const vocatives = new Set<string>()
  for (const q of quotes) {
    // 호격은 어절 첫머리에서만 ("우리말이야"의 '리말이' 제외)
    const re = /(?<![가-힣])([가-힣]{2,3})(?:아|야)(?=[\s,.!?…"”」』])/g
    let m: RegExpExecArray | null
    while ((m = re.exec(q)) !== null) {
      const name = m[1] ?? ''
      if (isLikelyName(name) && !VOCATIVE_STOP_STEMS.has(name)) vocatives.add(name)
    }
  }
  const unnamedInNarration = [...vocatives].filter(
    // 서술에서 주어로 나오면 서술자가 아니다("한도현에게"처럼 다른 격으로는 나올 수 있다)
    (name) => !new RegExp(`${name}(?:이|가|은|는|도)(?=\\s)`).test(narration),
  )
  return unnamedInNarration.length === 1 ? (unnamedInNarration[0] ?? '나') : '나'
}

/**
 * 서사 텍스트에서 인물 언급을 레지스트리에 기록.
 * 언급 직후 인물성 술어(ANIMATE_HINT_RE)가 따라오면 인물로 확정한다.
 */
export function recordMentions(text: string, registry: CharacterRegistry): void {
  const re = new RegExp(NAME_MENTION_RE.source, 'g')
  let m: RegExpExecArray | null
  while ((m = re.exec(text)) !== null) {
    const raw = m[1] ?? ''
    if (!isLikelyName(raw)) continue
    const after = text.slice(re.lastIndex, re.lastIndex + 18)
    registry.mention(raw, ANIMATE_HINT_RE.test(after))
  }
}

/**
 * 화자 귀속 근거 (SCRIPT-KO-02) — PDNC 의 인용 유형(Explicit/Anaphoric/Implicit)에 맞춘 1층 룰의 근거.
 *  - explicit    이름 + 발화동사 ("민지가 말했다") 또는 "이름: 대사"
 *  - anaphoric   대명사 + 발화동사 ("그녀가 물었다") → 최근 언급 인물
 *  - action      같은 단락 서술의 최근접 인물(행동 귀속) — 암시적
 *  - alternation 인용 전용 단락의 A-B 교대 보정 — 암시적
 *  - continuation 직전 인용의 발화 문장 뒤에 행동 주체 없이 이어진 인용 → 같은 화자가 이어 말함
 *                ("가" 세라가 대답했다. "나"). 빠른 주고받기에서는 틀릴 수 있어 3층이 다시 본다
 */
export type SpeakerAttribution =
  | 'explicit'
  | 'anaphoric'
  | 'action'
  | 'alternation'
  | 'continuation'

/** 귀속 근거별 신뢰도 — 3층(LLM 폴백)이 다시 볼 대상을 고르는 기준 */
export const ATTRIBUTION_CONFIDENCE: Readonly<Record<SpeakerAttribution, number>> = {
  explicit: 0.95,
  anaphoric: 0.7,
  action: 0.6,
  alternation: 0.5,
  continuation: 0.6,
}

/** 발화동사 바로 뒤가 부정형("대답하지 않았다", "말하지 못했다")이면 발화가 아니다 */
const NEGATED_AFTER_VERB_RE = /^지\s*(?:않|못|말)/

/** 매치 위치부터 그 문장의 끝(종결부호·줄바꿈 뒤) 인덱스 */
function sentenceEndFrom(text: string, from: number): number {
  const rest = text.slice(from)
  const m = /[.!?…\n]/.exec(rest)
  return m ? from + m.index + 1 : text.length
}

/** 창에서 부정형이 아닌 첫 매치 */
function firstAffirmedMatch(window: string, re: RegExp): RegExpExecArray | undefined {
  const g = new RegExp(re.source, 'g')
  let m: RegExpExecArray | null
  while ((m = g.exec(window)) !== null) {
    const end = m.index + m[0].length
    if (!NEGATED_AFTER_VERB_RE.test(window.slice(end))) return m
    if (m[0].length === 0) g.lastIndex++
  }
  return undefined
}

/**
 * 창(window) 텍스트에서 이름+발화동사 귀속 시도.
 * end 는 근거가 된 문장의 끝(창 기준 인덱스) — 같은 문장을 다음 인용이 다시 쓰지 않게 한다.
 */
function findSpeakerInWindow(
  window: string,
  registry: CharacterRegistry,
  narrator?: string,
): { speaker: string; attribution: SpeakerAttribution; end: number } | undefined {
  // 1인칭 작품: "나는 소리쳤다" — 이름 태그보다 앞에 있으면 이것이 먼저
  const fp = narrator ? firstAffirmedMatch(window, FIRST_PERSON_SPEECH_RE) : undefined
  const g = new RegExp(NAME_SPEECH_RE.source, 'g')
  let m: RegExpExecArray | null
  while ((m = g.exec(window)) !== null) {
    if (fp && fp.index < m.index) break
    const end = m.index + m[0].length
    if (isLikelyName(m[1] ?? '') && !NEGATED_AFTER_VERB_RE.test(window.slice(end))) {
      return {
        speaker: registry.confirmPerson(m[1] ?? ''),
        attribution: 'explicit',
        end: sentenceEndFrom(window, end),
      }
    }
    // 이름 후보가 아니면 다음 위치부터 다시 (겹치는 매치 허용)
    g.lastIndex = m.index + 1
  }
  if (fp && narrator) {
    return {
      speaker: narrator,
      attribution: 'explicit',
      end: sentenceEndFrom(window, fp.index + fp[0].length),
    }
  }
  // 대명사 + 발화동사 → 최근 언급 인물
  const p = firstAffirmedMatch(window, PRONOUN_SPEECH_RE)
  if (p) {
    const recent = registry.mostRecent()
    if (recent) {
      return {
        speaker: recent,
        attribution: 'anaphoric',
        end: sentenceEndFrom(window, p.index + p[0].length),
      }
    }
  }
  return undefined
}

/** 창 텍스트에서 최근접(마지막) 인물 언급 — 행동 귀속용 (인물 확정 항목만) */
function findNearestMention(
  window: string,
  registry: CharacterRegistry,
  narrator?: string,
): string | undefined {
  const re = new RegExp(NAME_MENTION_RE.source, 'g')
  let last: string | undefined
  // 인물 확정 여부와 무관한 마지막 이름 언급 — '나' 뒤에 누가 나오면 서술자로 보지 않는다
  let lastAnyAt = -1
  let m: RegExpExecArray | null
  while ((m = re.exec(window)) !== null) {
    const raw = m[1] ?? ''
    if (!isLikelyName(raw)) continue
    const after = window.slice(re.lastIndex, re.lastIndex + 18)
    const canon = registry.mention(raw, ANIMATE_HINT_RE.test(after))
    lastAnyAt = m.index
    if (registry.isPerson(canon)) {
      last = canon
    }
  }
  // 1인칭 작품: 마지막 행동 주체가 '나'면 서술자 ("하린이 팔짱을 꼈다. 나는 웃었다. "같이 갈래?"")
  if (narrator) {
    const fpRe = new RegExp(FIRST_PERSON_SUBJECT_SRC, 'g')
    let fpAt = -1
    let f: RegExpExecArray | null
    while ((f = fpRe.exec(window)) !== null) {
      fpAt = f.index
      if (f[0].length === 0) fpRe.lastIndex++
    }
    if (fpAt > lastAnyAt) return narrator
  }
  if (last) return last
  // 대명사 단독 주어(발화동사 없이)도 행동 귀속으로 허용
  if (PRONOUN_RE.test(window)) return registry.mostRecent()
  return undefined
}

/** 인용 뒤 같은 줄에 이어지는 첫 문장 — 줄바꿈으로 시작하거나 비어 있으면 undefined */
function sameLineFirstSentence(postWindow: string): string | undefined {
  const line = postWindow.split('\n')[0] ?? ''
  if (line.trim().length === 0) return undefined
  const end = /[.!?…]/.exec(line)
  const sentence = end ? line.slice(0, end.index + 1) : line
  // "태오는 더 묻지 않았다" — 말하지 않은 쪽(듣는 사람)이라 화자 근거가 아니다
  return SILENT_REACTION_RE.test(sentence) ? undefined : sentence
}

/** 말하지 않았다는 반응 ("묻지 않았다", "대답하지 못했다", "말이 없었다") */
const SILENT_REACTION_RE = /(?:묻|물어보|말하|대답하|답하|대꾸하)지\s*(?:않|못)|말이\s*없/

/** 텍스트의 마지막 문장 */
function lastSentence(text: string): string {
  const parts = text.trim().split(/(?<=[.!?…])\s+/)
  return parts.at(-1) ?? text
}

/** 단락이 인용 전용(서사 없이 대사만)인지 */
function isQuoteOnlyParagraph(para: string, quotes: ExtractedQuote[]): boolean {
  let rest = ''
  let pos = 0
  for (const q of quotes) {
    rest += para.slice(pos, q.start)
    pos = q.end
  }
  rest += para.slice(pos)
  return rest.replace(/[\s.!?…,~\-—―]/g, '').length === 0
}

export interface AttributedQuote extends ExtractedQuote {
  speaker?: string
  /** 화자를 정한 근거 — speaker 가 있을 때만 */
  attribution?: SpeakerAttribution
}

/**
 * 단락 하나의 인용들에 화자를 귀속한다. ctx 는 서사 순서대로 갱신된다.
 */
export interface AttributeParagraphOptions {
  /**
   * 단락 앞부분 중 앞 단락의 인용이 이미 화자 태그로 쓴 길이 — 이 구간은 이 단락 인용의 선행 창에서 뺀다
   * (`"…"` ⏎⏎ `하린이 소리쳤다.` ⏎ `"그건 내가 판단해."` → 태그는 앞 단락 인용 것)
   */
  consumedPrefix?: number
  /**
   * 앞 단락이 인용으로 끝났으면 그 인용의 화자 — 이 단락이 서술 없이 인용으로 시작하면 주고받기로 본다
   * (`"안 배고파."` ⏎⏎ `"그럼 들고만 있어."`)
   */
  prevTrailingQuoteSpeaker?: string
  /**
   * 앞 단락이 서술로 끝났으면 그 마지막 문장 — 이 단락이 서술 없이 인용으로 시작하면 그 문장의 행동 주체를 화자로 본다
   * (`하린이 입술을 깨물었다.` ⏎⏎ `"상관없지 않아."`)
   */
  prevTrailingNarration?: string
}

export function attributeParagraph(
  para: string,
  ctx: AttributionContext,
  options: AttributeParagraphOptions = {},
): AttributedQuote[] {
  const quotes = extractDialogueQuotes(para)
  const { registry } = ctx

  if (quotes.length === 0) {
    // 서사 단락 — 인물 언급만 기록
    recordMentions(para, registry)
    return []
  }

  const quoteOnly = isQuoteOnlyParagraph(para, quotes)
  const attributed: AttributedQuote[] = []
  // 직전 인용이 후행 발화동사로 이미 쓴 문장의 끝 — 다음 인용의 선행 창은 그 뒤부터 본다.
  // ("가" 리안이 외쳤다. 세라가 손을 들었다. "나" → "나"는 리안이 아니라 세라)
  let consumedUntil = options.consumedPrefix ?? 0
  // 직전 인용이 후행 발화동사로 정해졌을 때 그 화자 — 이어 말하기(continuation) 판정용
  let prevPostSpeaker: string | undefined

  for (let i = 0; i < quotes.length; i++) {
    const q = quotes[i]
    if (!q) continue
    const preStart = Math.max(i === 0 ? 0 : (quotes[i - 1]?.end ?? 0), consumedUntil)
    const preWindow = para.slice(Math.min(preStart, q.start), q.start)
    const postEnd = i + 1 < quotes.length ? (quotes[i + 1]?.start ?? para.length) : para.length
    const postWindow = para.slice(q.end, postEnd)

    // 서사 창의 인물 언급을 먼저 기록 (대명사 해소가 최신 상태를 보게)
    recordMentions(preWindow, registry)

    // 1) 후행 발화동사  2) 선행 발화동사
    const postFound = findSpeakerInWindow(postWindow, registry, ctx.narrator)
    if (postFound) consumedUntil = q.end + postFound.end
    const found = postFound ?? findSpeakerInWindow(preWindow, registry, ctx.narrator)
    let speaker = found?.speaker
    let attribution: SpeakerAttribution | undefined = found?.attribution

    // 3) 선행 행동 귀속 (같은 단락 서사 창의 최근접 인물)
    if (!speaker && preWindow.trim().length > 0) {
      speaker = findNearestMention(preWindow, registry, ctx.narrator)
      if (speaker) attribution = 'action'
    }

    // 3.1) 인용 바로 뒤 같은 줄 첫 문장의 행동 주체 (`"학생, 아직도 여기 다녀?" 할머니가 웃었다.`)
    //      줄바꿈 뒤 문장은 듣는 쪽의 반응일 때가 많아 쓰지 않는다(`"물러나 있어."` ⏎ `나는 발이 움직이지 않았다.`)
    const trailing = sameLineFirstSentence(postWindow)
    if (!speaker && trailing) {
      speaker = findNearestMention(trailing, registry, ctx.narrator)
      if (speaker) attribution = 'action'
    }

    // 3.2) 단락 첫 인용인데 앞 서술도 같은 줄 뒤 서술도 없으면 앞 단락 마지막 서술 문장의 행동 주체
    //      (`하린이 입술을 깨물었다.` ⏎⏎ `"상관없지 않아."`)
    if (
      !speaker &&
      !trailing &&
      i === 0 &&
      preWindow.trim().length === 0 &&
      options.prevTrailingNarration
    ) {
      speaker = findNearestMention(
        lastSentence(options.prevTrailingNarration),
        registry,
        ctx.narrator,
      )
      if (speaker) attribution = 'action'
    }

    // 3.5) 직전 인용이 후행 발화동사로 정해졌고, 그 뒤 서술에 행동 주체가 없으면 같은 화자가 이어 말함
    //      ("가" 세라가 대답했다. [불길이 번졌다.] "나")
    if (!speaker && prevPostSpeaker !== undefined) {
      speaker = prevPostSpeaker
      attribution = 'continuation'
    }
    prevPostSpeaker = postFound?.speaker

    // 3.6) 주고받기 — 바로 앞 인용과 사이에 서술이 없으면 직전 화자의 상대 (SCRIPT-KO-02 후속, 다자 대화)
    //      상대 = 그 이전의 다른 화자, 없으면 1인칭 서술자. 3인 이상이면 틀릴 수 있어 저신뢰(3층 재검토)
    if (!speaker) {
      const prevQ = i > 0 ? attributed[i - 1] : undefined
      const gap = prevQ ? para.slice(prevQ.end, q.start) : para.slice(0, q.start)
      const adjacentSpeaker = prevQ ? prevQ.speaker : options.prevTrailingQuoteSpeaker
      if (adjacentSpeaker && gap.trim().length === 0) {
        const other =
          ctx.lastSpeaker === adjacentSpeaker &&
          ctx.prevSpeaker &&
          ctx.prevSpeaker !== adjacentSpeaker
            ? ctx.prevSpeaker
            : ctx.narrator && ctx.narrator !== adjacentSpeaker
              ? ctx.narrator
              : undefined
        if (other) {
          speaker = other
          attribution = 'alternation'
        }
      }
    }

    // 4) 인용 전용 단락 + 직전 단락 화자 없음 → 직전 서사의 최근접 인물은
    //    이미 3)에서 소진 — 교대 보정 시도
    if (!speaker && quoteOnly && ctx.lastSpeaker) {
      if (ctx.prevSpeaker && ctx.prevSpeaker !== ctx.lastSpeaker) {
        speaker = ctx.prevSpeaker // A-B 교대: 마지막 화자의 상대
        attribution = 'alternation'
      }
    }

    if (speaker) {
      if (speaker !== ctx.lastSpeaker) {
        ctx.prevSpeaker = ctx.lastSpeaker
        ctx.lastSpeaker = speaker
      }
    }

    attributed.push(speaker ? { ...q, speaker, attribution } : { ...q, speaker })
    recordMentions(postWindow, registry)
  }

  return attributed
}

/**
 * 단락 첫 문장이 화자 태그("하린이 소리쳤다.")면 그 화자와 문장 길이 (SCRIPT-KO-02 후속).
 * 앞 단락이 화자 없는 인용으로 끝났을 때 이 태그는 그 인용의 것이다 — parse-novel 이 단락을 넘어 붙인다.
 * 태그 앞에 인용이 있으면(그 인용의 후행 태그) undefined.
 */
export function leadingSpeechTag(
  para: string,
  ctx: AttributionContext,
): { speaker: string; length: number } | undefined {
  const firstQuote = extractDialogueQuotes(para)[0]
  const end = sentenceEndFrom(para, 0)
  if (firstQuote && firstQuote.start < end) return undefined
  const sentence = para.slice(0, end)
  if (sentence.trim().length > LEADING_TAG_MAX_CHARS) return undefined
  const found = findSpeakerInWindow(sentence, ctx.registry, ctx.narrator)
  if (!found || found.attribution === 'anaphoric') return undefined
  // 발화동사로 문장이 끝나야 태그다 ("하린이 소리쳤다." O · "하린이 말하며 뛰어갔다." X)
  const lastWord =
    sentence
      .trim()
      .replace(/[.!?…]+$/, '')
      .split(/\s+/)
      .at(-1) ?? ''
  if (!SPEECH_VERB_RE.test(lastWord)) return undefined
  return { speaker: found.speaker, length: end }
}

/** 단락 첫 문장을 화자 태그로 볼 최대 길이 */
const LEADING_TAG_MAX_CHARS = 25
