/**
 * emotion.test.ts — 룰 감정 추정 (2026-11-30 prod 점검 결함 수정)
 *
 * 한 글자 키워드('어'·'아'·'화'·'울'·'떨')가 평범한 단어에 걸려 거의 모든 장면이 "놀람"이 되던 문제의 회귀 방지.
 */

import { describe, expect, it } from 'vitest'

import { extractEmotion } from '../src/parsers/utils.js'

describe('extractEmotion', () => {
  it('평범한 서술은 중립 — "들어왔다·아무·앉아"로 놀람이 되지 않는다', () => {
    expect(extractEmotion('문이 열리고 처음 보는 사람이 들어왔다. 아무도 앉아 있지 않았다.')).toBe(
      'neutral',
    )
  })

  it('단어 안의 한 글자에 걸리지 않는다 — 대화·서울·떨어졌다', () => {
    expect(extractEmotion('둘은 대화를 나눴다. 서울행 버스가 왔다. 우산에서 물이 떨어졌다.')).toBe(
      'neutral',
    )
  })

  it('분명한 감정 표현은 잡는다', () => {
    expect(extractEmotion('그녀는 깜짝 놀랐다.')).toBe('surprised')
    expect(extractEmotion('그는 화가 나서 소리쳤다.')).toBe('angry')
    expect(extractEmotion('아이는 울먹이다 결국 울었다.')).toBe('sad')
    expect(extractEmotion('소연이 환하게 웃었다. 기뻐서 미소가 번졌다.')).toBe('happy')
    expect(extractEmotion('손이 떨리고 두려웠다.')).toBe('tense')
    expect(extractEmotion('밤의 책방은 고요하고 편안했다.')).toBe('calm')
  })
})
