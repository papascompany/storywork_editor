/**
 * 파서 공용 유틸
 */

/** 씬 인덱스를 URL-safe 슬러그로 변환 */
export function buildSlug(index: number): string {
  return `scene-${String(index + 1).padStart(2, '0')}`
}

// ─────────────────────────────────────────────
// 감정 키워드 → 감정 레이블 매핑
// ─────────────────────────────────────────────

// 키워드는 부분 문자열로 센다 — 그래서 평범한 단어에 들어가는 한 글자는 쓰지 않는다.
// 종전 목록의 '어'·'아'(놀람)는 "들어왔다"·"아무"·"앉아"마다, '화'(분노)는 "대화"·"화면", '울'(슬픔)은 "서울",
// '떨'(긴장)은 "떨어졌다"에 걸려, 평가 코퍼스 217장면 중 184장면(85%)이 "놀람"이 됐다(2026-11-30 prod 점검).
// 감정이 분명한 어간만 둔다(분노는 "대화를"에 걸리지 않게 동사까지 붙인 형태, "우는"은 "배우는", "어머"는 "어머니"에 걸려 뺐다).
const EMOTION_KEYWORDS: Record<string, string[]> = {
  happy: [
    '웃었',
    '웃으',
    '웃음',
    '웃는',
    '미소',
    '기쁘',
    '기뻐',
    '행복',
    '즐거',
    '신나',
    '신났',
    '반가',
    '반갑',
  ],
  sad: [
    '울었',
    '울음',
    '울먹',
    '울고',
    '우는',
    '눈물',
    '슬프',
    '슬퍼',
    '서럽',
    '외롭',
    '외로',
    '그립',
    '그리워',
    '한숨',
  ],
  angry: [
    '화가 나',
    '화가 났',
    '화가 치밀',
    '화를 내',
    '화를 냈',
    '화난',
    '화냈',
    '분노',
    '짜증',
    '열받',
    '격분',
    '노려',
  ],
  surprised: ['놀라', '놀랐', '놀란', '깜짝', '헉', '세상에', '맙소사', '어머나'],
  tense: ['긴장', '떨리', '떨렸', '떨고', '덜덜', '두려', '무섭', '무서', '공포', '불안', '식은땀'],
  calm: ['평온', '잔잔', '조용', '편안', '포근', '고요'],
}

export function extractEmotion(text: string): string {
  let bestEmotion = 'neutral'
  let bestScore = 0

  for (const [emotion, keywords] of Object.entries(EMOTION_KEYWORDS)) {
    let score = 0
    for (const kw of keywords) {
      const count = (text.match(new RegExp(kw, 'g')) ?? []).length
      score += count
    }
    if (score > bestScore) {
      bestScore = score
      bestEmotion = emotion
    }
  }

  return bestEmotion
}

// ─────────────────────────────────────────────
// 이름 후보 필터 — 흔한 조사/접속사 등 제외
// ─────────────────────────────────────────────

const COMMON_WORDS = new Set([
  '그',
  '그녀',
  '그것',
  '이것',
  '저것',
  '우리',
  '당신',
  '그들',
  '나',
  '오늘',
  '내일',
  '어제',
  '지금',
  '여기',
  '저기',
  '거기',
  '그리고',
  '하지만',
  '그러나',
  '또는',
  '그래서',
  '했다',
  '이다',
  '있다',
  '없다',
  '했다',
  '한다',
  // SCRIPT-KO-01: 화자귀속 오탐 방지 — 주어 자리에 자주 오는 비인물 명사
  '누군',
  '무언',
  '목소리',
  '소리',
  '사람',
  '생각',
  '마음',
  '모두',
  '서로',
  '자신',
  '누구',
  '하나',
  '한편',
])

/** 이름 후보 여부 판단 */
export function isLikelyName(word: string): boolean {
  if (COMMON_WORDS.has(word)) return false
  if (word.length < 2 || word.length > 8) return false
  if (/[0-9]/.test(word)) return false
  return true
}

// ─────────────────────────────────────────────
// 장면 요약 생성
// ─────────────────────────────────────────────

export function buildSummary(lines: Array<{ text: string }>, maxLen = 80): string {
  const combined = lines
    .map((l) => l.text)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim()
  return combined.length > maxLen ? combined.slice(0, maxLen) + '…' : combined
}
