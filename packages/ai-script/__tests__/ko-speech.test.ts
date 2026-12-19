/**
 * ko-speech.test.ts — 한국어 화자귀속 1층 룰 엔진 (SCRIPT-KO-01)
 *
 * 검증 항목:
 *  1. 발화동사 어간 매칭 — 활용형 커버 (했다/하며/한다/묻자/외치며/중얼거렸다…)
 *  2. 따옴표 delimiter 플러그인 — 곧은/굽은 큰따옴표·「」·『』·대시 대화
 *  3. 캐릭터 ID 레지스트리 — 애칭 '이'·호격·성+이름 병합, 인물성 게이트
 *  4. 귀속 규칙 — 후행/선행 발화동사, 행동 귀속, 대명사, 교대 보정
 *  5. 무생물 주어('간판이/불빛이') 오귀속 방지
 */

import { describe, expect, it } from 'vitest'

import {
  ATTRIBUTION_CONFIDENCE,
  attributeParagraph,
  CharacterRegistry,
  createAttributionContext,
  detectNarrator,
  extractDialogueQuotes,
  leadingSpeechTag,
  SPEECH_VERB_RE,
} from '../src/parsers/ko-speech.js'
import { parseNovel } from '../src/parsers/parse-novel.js'

// ─────────────────────────────────────────────
// 1. 발화동사 활용형
// ─────────────────────────────────────────────

describe('SPEECH_VERB_RE — 어간 매칭 활용형 커버', () => {
  const positives = [
    '말했다',
    '말하며',
    '말한다',
    '말할 것이다',
    '이야기했다',
    '얘기하며',
    '대답했다',
    '대꾸하며',
    '물었다',
    '물으며',
    '묻자',
    '되물었다',
    '외쳤다',
    '외치며',
    '소리쳤다',
    '소리치면서',
    '소리 질렀다',
    '고함쳤다',
    '속삭였다',
    '속삭이며',
    '중얼거렸다',
    '중얼거리며',
    '투덜거렸다',
    '덧붙였다',
    '내뱉었다',
    '쏘아붙였다',
    '털어놓았다',
    '혼잣말을 했다',
    '입을 열었다',
    '말을 이었다',
    '말을 꺼냈다',
  ]
  for (const form of positives) {
    it(`매칭: ${form}`, () => {
      expect(SPEECH_VERB_RE.test(form)).toBe(true)
    })
  }

  const negatives = ['걸었다', '들렸다', '흔들렸다', '비췄다', '놓였다', '열렸다']
  for (const form of negatives) {
    it(`비매칭: ${form}`, () => {
      expect(SPEECH_VERB_RE.test(form)).toBe(false)
    })
  }
})

// ─────────────────────────────────────────────
// 2. 따옴표 delimiter 플러그인
// ─────────────────────────────────────────────

describe('extractDialogueQuotes — 따옴표 규약', () => {
  it('곧은/굽은 큰따옴표 + 「」 + 『』 추출', () => {
    expect(extractDialogueQuotes('"직선따옴표"')[0]?.text).toBe('직선따옴표')
    expect(extractDialogueQuotes('“굽은따옴표”')[0]?.text).toBe('굽은따옴표')
    expect(extractDialogueQuotes('「꺾쇠」')[0]?.text).toBe('꺾쇠')
    expect(extractDialogueQuotes('『겹꺾쇠』')[0]?.text).toBe('겹꺾쇠')
  })

  it('대시 대화 행 추출 (인용 기호 없을 때)', () => {
    const quotes = extractDialogueQuotes('— 지금 갈게.')
    expect(quotes).toHaveLength(1)
    expect(quotes[0]?.text).toBe('지금 갈게.')
  })

  it('여러 인용의 위치(start/end)가 순서대로', () => {
    const para = '"첫째." 철수가 말했다. "둘째."'
    const quotes = extractDialogueQuotes(para)
    expect(quotes).toHaveLength(2)
    expect(quotes[0]?.start ?? Infinity).toBeLessThan(quotes[1]?.start ?? -Infinity)
  })
})

// ─────────────────────────────────────────────
// 3. 캐릭터 ID 레지스트리
// ─────────────────────────────────────────────

describe('CharacterRegistry — 별칭 병합 (BookNLP 패턴)', () => {
  it("애칭 '이' 병합: 민준이 → 민준", () => {
    const reg = new CharacterRegistry()
    expect(reg.mention('민준', true)).toBe('민준')
    expect(reg.mention('민준이')).toBe('민준')
  })

  it('성+이름 병합: 김민준 → 민준 (기지 canonical 접미 일치)', () => {
    const reg = new CharacterRegistry()
    reg.mention('민준', true)
    expect(reg.mention('김민준')).toBe('민준')
  })

  it('역방향 승격: 김민준 먼저 등장 후 민준 → canonical 민준으로 병합', () => {
    const reg = new CharacterRegistry()
    reg.mention('김민준', true)
    expect(reg.mention('민준')).toBe('민준')
    expect(reg.isPerson('김민준')).toBe(true)
  })

  it('호격은 기지 인물일 때만 병합: 민준아 → 민준', () => {
    const reg = new CharacterRegistry()
    reg.mention('민준', true)
    expect(reg.normalize('민준아')).toBe('민준')
    // 미지 3자 이름 '김수아'는 호격 strip 하지 않음
    const reg2 = new CharacterRegistry()
    expect(reg2.mention('김수아', true)).toBe('김수아')
  })

  it('인물성 게이트: 비인물 언급은 mostRecent 에 오르지 않음', () => {
    const reg = new CharacterRegistry()
    reg.mention('철수', true)
    reg.mention('간판', false)
    expect(reg.mostRecent()).toBe('철수')
  })
})

// ─────────────────────────────────────────────
// 4. 귀속 규칙 (attributeParagraph)
// ─────────────────────────────────────────────

describe('attributeParagraph — 귀속 우선순위', () => {
  it('후행 발화동사: "…" 철수가 말했다', () => {
    const ctx = createAttributionContext()
    const [q] = attributeParagraph('"안녕?" 철수가 말했다.', ctx)
    expect(q?.speaker).toBe('철수')
  })

  it('라고 인용: "…"라고 영희가 속삭였다', () => {
    const ctx = createAttributionContext()
    const [q] = attributeParagraph('"이리 와"라고 영희가 속삭였다.', ctx)
    expect(q?.speaker).toBe('영희')
  })

  it('선행 발화동사: 철수가 물었다. "…"', () => {
    const ctx = createAttributionContext()
    const [q] = attributeParagraph('철수가 물었다. "몇 시야?"', ctx)
    expect(q?.speaker).toBe('철수')
  })

  it('선행 행동 귀속: 영희가 고개를 들었다. "…"', () => {
    const ctx = createAttributionContext()
    const [q] = attributeParagraph('영희가 고개를 들었다. "왔구나."', ctx)
    expect(q?.speaker).toBe('영희')
  })

  it('멀티 인용 중간 귀속: "응." 철수가 대답했다. "잘 지냈어." → 둘 다 철수', () => {
    const ctx = createAttributionContext()
    const quotes = attributeParagraph('"응." 철수가 대답했다. "잘 지냈어."', ctx)
    expect(quotes.map((q) => q.speaker)).toEqual(['철수', '철수'])
  })

  it('대명사 해소: 최근 인물 언급 → 그가 혼잣말을 했다', () => {
    const ctx = createAttributionContext()
    attributeParagraph('민수가 공원 벤치에 앉아 있었다. 가로등 불빛이 그의 얼굴을 비췄다.', ctx)
    const [q] = attributeParagraph('"다들 잘 지내?" 그가 혼잣말을 했다.', ctx)
    expect(q?.speaker).toBe('민수')
  })

  it('무생물 주어는 화자가 되지 않음: 간판이 흔들렸다', () => {
    const ctx = createAttributionContext()
    attributeParagraph('낡은 간판이 흔들렸다.', ctx)
    const [q] = attributeParagraph('"바람이 세네." 누군가 말했다.', ctx)
    expect(q?.speaker).not.toBe('간판')
  })

  it('교대 보정: A-B 확립 후 무단서 인용 전용 단락 → 상대 화자', () => {
    const ctx = createAttributionContext()
    attributeParagraph('"먼저 가." 철수가 말했다.', ctx)
    attributeParagraph('"싫어." 영희가 대답했다.', ctx)
    const [q] = attributeParagraph('"그럼 같이 가."', ctx)
    expect(q?.speaker).toBe('철수')
  })

  it('교대 보정은 서사 섞인 단락에는 적용하지 않음', () => {
    const ctx = createAttributionContext()
    attributeParagraph('"먼저 가." 철수가 말했다.', ctx)
    attributeParagraph('"싫어." 영희가 대답했다.', ctx)
    const [q] = attributeParagraph('"그럼 같이 가." 바람이 세게 불었다.', ctx)
    expect(q?.speaker).toBeUndefined()
  })
})

// ─────────────────────────────────────────────
// 5. parseNovel 통합 — 골든 패턴 종합 정확도
// ─────────────────────────────────────────────

describe('parseNovel — 화자귀속 종합 (골든 novel 패턴)', () => {
  it('01-short 패턴: 후행 귀속 + 행동 귀속', () => {
    const text = `철수는 천천히 문을 열었다.

한편, 영희는 창가에서 책을 읽고 있었다.

"안녕?" 철수가 말했다.

영희가 고개를 들었다. "왔구나."`
    const scenes = parseNovel(text)
    const lines = scenes.flatMap((s) => s.lines)
    expect(lines.find((l) => l.text === '안녕?')?.speaker).toBe('철수')
    expect(lines.find((l) => l.text === '왔구나.')?.speaker).toBe('영희')
  })

  it('씬 구분자 단락("그날 저녁, 민수가…")의 언급도 대명사 해소에 쓰임', () => {
    const text = `"늦었어." 영희가 말했다.

그날 저녁, 민수가 공원 벤치에 앉아 있었다. 가로등 불빛이 그의 얼굴을 비췄다.

"다들 잘 지내?" 그가 혼잣말을 했다.`
    const scenes = parseNovel(text)
    const lines = scenes.flatMap((s) => s.lines)
    expect(lines.find((l) => l.text === '다들 잘 지내?')?.speaker).toBe('민수')
  })

  it('캐릭터는 canonical ID 로 집계 (민준이/김민준 → 민준)', () => {
    const text = `민준이 창밖을 바라보았다.

"비 온다." 민준이가 말했다.

"우산 챙겨."라고 김민준이 덧붙였다.`
    const scenes = parseNovel(text)
    const chars = new Set(scenes.flatMap((s) => s.characters))
    expect(chars.has('민준')).toBe(true)
    expect(chars.has('민준이')).toBe(false)
    expect(chars.has('김민준')).toBe(false)
  })
})

// ─────────────────────────────────────────────
// 6. 귀속 근거 (SCRIPT-KO-02) — 3층 폴백 대상 선별 기준
// ─────────────────────────────────────────────

describe('attributeParagraph — 귀속 근거(attribution)', () => {
  it('이름 + 발화동사 → explicit', () => {
    const [q] = attributeParagraph('"안녕?" 철수가 말했다.', createAttributionContext())
    expect(q?.attribution).toBe('explicit')
  })

  it('대명사 + 발화동사 → anaphoric', () => {
    const ctx = createAttributionContext()
    attributeParagraph('영희는 창가에 서 있었다.', ctx)
    const [q] = attributeParagraph('"비가 오네." 그녀가 말했다.', ctx)
    expect(q?.speaker).toBe('영희')
    expect(q?.attribution).toBe('anaphoric')
  })

  it('같은 단락 행동 문장 → action', () => {
    const [q] = attributeParagraph('철수가 고개를 들었다. "왜?"', createAttributionContext())
    expect(q?.speaker).toBe('철수')
    expect(q?.attribution).toBe('action')
  })

  it('화자를 못 정하면 attribution 도 없다', () => {
    const [q] = attributeParagraph('"누구세요?"', createAttributionContext())
    expect(q?.speaker).toBeUndefined()
    expect(q?.attribution).toBeUndefined()
  })
})

// ─────────────────────────────────────────────
// 6. 발화 문장 재사용 차단 · 이어 말하기 (SCRIPT-KO-02 후속 — explicit 오귀속 12건)
// ─────────────────────────────────────────────

describe('attributeParagraph — 앞 인용의 발화 문장을 다음 인용이 다시 쓰지 않는다', () => {
  it('앞 인용이 쓴 발화 문장 뒤의 행동 주체가 다음 인용의 화자', () => {
    const quotes = attributeParagraph(
      '"세라, 왼쪽!" 리안이 외치며 검을 뽑았다. 세라가 고개를 끄덕였다. "불꽃 방벽."',
      createAttributionContext(),
    )
    expect(quotes[0]?.speaker).toBe('리안')
    expect(quotes[1]?.speaker).toBe('세라')
    expect(quotes[1]?.attribution).toBe('action')
  })

  it('발화 문장 바로 뒤 인용은 같은 화자가 이어 말함(continuation, 저신뢰)', () => {
    const quotes = attributeParagraph(
      '"스물셋." 세라가 숨을 몰아쉬며 대답했다. "위층에도 있어."',
      createAttributionContext(),
    )
    expect(quotes[1]?.speaker).toBe('세라')
    expect(quotes[1]?.attribution).toBe('continuation')
    expect(ATTRIBUTION_CONFIDENCE.continuation).toBeLessThan(0.65) // 3층이 다시 본다
  })

  it('사이 서술에 행동 주체가 없어도 이어 말하기', () => {
    const quotes = attributeParagraph(
      '"횃불 올려!" 한별이 소리쳤다. 불길이 성벽을 따라 이어졌다. "사수 준비!"',
      createAttributionContext(),
    )
    expect(quotes[1]?.speaker).toBe('한별')
    expect(quotes[1]?.attribution).toBe('continuation')
  })

  it('다음 인용에 자기 후행 발화동사가 있으면 그것이 우선', () => {
    const quotes = attributeParagraph(
      '"몇 명이야?" 리안이 물었다. "스물." 세라가 대답했다.',
      createAttributionContext(),
    )
    expect(quotes.map((q) => q.speaker)).toEqual(['리안', '세라'])
    expect(quotes[1]?.attribution).toBe('explicit')
  })
})

describe('발화동사 오탐 제외', () => {
  it('부정형("대답하지 않았다")은 발화가 아니다 — 앞 행동 주체로', () => {
    const [q] = attributeParagraph(
      '도현이 고개를 들었다. "그걸 어디서 났습니까." 석운은 대답하지 않았다.',
      createAttributionContext(),
    )
    expect(q?.speaker).toBe('도현')
    expect(q?.attribution).toBe('action')
  })

  it("'입술을 깨물었다'는 '물었다'가 아니다", () => {
    expect(SPEECH_VERB_RE.test('입술을 깨물었다')).toBe(false)
    expect(SPEECH_VERB_RE.test('조용히 물었다')).toBe(true)
  })
})

// ─────────────────────────────────────────────
// 7. 다자 대화 (SCRIPT-KO-02 후속 — 라이트노벨) — 1인칭 서술자 · 주고받기 교대
// ─────────────────────────────────────────────

describe('detectNarrator — 1인칭 서술자', () => {
  it('호격으로만 불리고 서술 주어로 안 나오는 이름이 서술자', () => {
    const text = [
      '"서준아, 진짜 안 갈 거야?"',
      '하린이 물었다. 나는 창밖을 봤다. 나는 대답하지 않았다.',
      '"괜찮아?" 나는 고개를 끄덕였다.',
    ].join('\n\n')
    expect(detectNarrator(text)).toBe('서준')
  })

  it('이름을 못 정하면 나 · 3인칭이면 undefined', () => {
    expect(detectNarrator('나는 걸었다. 나는 멈췄다. 내가 웃었다. "안녕."')).toBe('나')
    expect(detectNarrator('민수가 걸었다. "안녕." 민수가 말했다.')).toBeUndefined()
  })

  it("'우리말이야'의 '리말이'는 호격이 아니다", () => {
    const text = '나는 걸었다. 나는 봤다. 나는 읽었다. "글씨가 우리말이야." "도현아."'
    expect(detectNarrator(text)).toBe('도현')
  })
})

describe('attributeParagraph — 1인칭 · 주고받기', () => {
  it('"나는 소리쳤다" → 서술자', () => {
    const ctx = createAttributionContext()
    ctx.narrator = '서준'
    const [q] = attributeParagraph('하린이 뛰고 있었다. "야!" 나는 소리쳤다.', ctx)
    expect(q?.speaker).toBe('서준')
    expect(q?.attribution).toBe('explicit')
  })

  it('행동 주체가 마지막에 나면 서술자', () => {
    const ctx = createAttributionContext()
    ctx.narrator = '서준'
    const [q] = attributeParagraph('하린이 고개를 들었다. 나는 웃었다. "같이 갈래?"', ctx)
    expect(q?.speaker).toBe('서준')
    expect(q?.attribution).toBe('action')
  })

  it('서술 없이 바로 이어진 인용은 직전 화자의 상대(alternation, 저신뢰)', () => {
    const ctx = createAttributionContext()
    ctx.narrator = '도현'
    const quotes = attributeParagraph('세리가 고개를 들었다. "먹어."\n"안 배고파."', ctx)
    expect(quotes.map((q) => q.speaker)).toEqual(['세리', '도현'])
    expect(quotes[1]?.attribution).toBe('alternation')
    expect(ATTRIBUTION_CONFIDENCE.alternation).toBeLessThan(0.65)
  })

  it('3인칭 작품에서 상대를 모르면 비워 둔다', () => {
    const quotes = attributeParagraph(
      '세리가 고개를 들었다. "먹어."\n"안 배고파."',
      createAttributionContext(),
    )
    expect(quotes[1]?.speaker).toBeUndefined()
  })
})

describe('attributeParagraph — 인용 뒤 행동 · 앞 단락 서술', () => {
  it('인용 바로 뒤 같은 줄 행동 주체가 화자', () => {
    const quotes = attributeParagraph(
      '"학생, 아직도 여기 다녀?" 할머니가 웃었다.',
      createAttributionContext(),
    )
    expect(quotes[0]?.speaker).toBe('할머니')
    expect(quotes[0]?.attribution).toBe('action')
  })

  it('줄바꿈 뒤 행동은 듣는 쪽 반응일 수 있어 쓰지 않는다', () => {
    const quotes = attributeParagraph(
      '"물러나 있어."\n하린이 뒷걸음질을 쳤다.',
      createAttributionContext(),
    )
    expect(quotes[0]?.speaker).toBeUndefined()
  })

  it('말하지 않았다는 반응의 주체는 화자가 아니다', () => {
    const quotes = attributeParagraph('"그냥." 태오는 더 묻지 않았다.', createAttributionContext())
    expect(quotes[0]?.speaker).toBeUndefined()
  })

  it('단락 첫 인용 앞에 서술이 없으면 앞 단락 마지막 문장의 행동 주체', () => {
    const ctx = createAttributionContext()
    ctx.registry.confirmPerson('하린')
    const quotes = attributeParagraph('"상관없지 않아."\n방송이 울렸다.', ctx, {
      prevTrailingNarration: '나는 어깨를 으쓱했다. 하린이 입술을 깨물었다.',
    })
    expect(quotes[0]?.speaker).toBe('하린')
    expect(quotes[0]?.attribution).toBe('action')
  })
})

describe('leadingSpeechTag — 단락 첫 문장의 화자 태그', () => {
  it('첫 문장이 태그면 화자와 길이', () => {
    const tag = leadingSpeechTag(
      '하린이 소리쳤다.\n"그건 내가 판단해."',
      createAttributionContext(),
    )
    expect(tag?.speaker).toBe('하린')
    expect(tag?.length).toBe('하린이 소리쳤다.'.length)
  })

  it('행동으로 끝나거나 인용이 먼저면 태그가 아니다', () => {
    const ctx = createAttributionContext()
    expect(leadingSpeechTag('하린이 말하며 뛰어갔다.', ctx)).toBeUndefined()
    expect(leadingSpeechTag('"응." 하린이 말했다.', ctx)).toBeUndefined()
  })
})
