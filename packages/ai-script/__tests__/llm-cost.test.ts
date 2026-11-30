/**
 * llm-cost.test.ts — AI-ACT-03 LLM 사용량 → 분석비 환산
 */

import { describe, expect, it } from 'vitest'

import { estimateLlmCostUsd, totalLlmUsage } from '../src/llm/cost.js'
import { toLlmUsage } from '../src/llm/enhance.js'
import { samplingOptions } from '../src/llm/shared.js'
import type { AnalyzeResult, LlmUsage } from '../src/types.js'

const usage: LlmUsage = {
  calls: 1,
  noCacheInputTokens: 1_000_000,
  cacheReadTokens: 1_000_000,
  cacheWriteTokens: 1_000_000,
  outputTokens: 1_000_000,
}

describe('estimateLlmCostUsd', () => {
  it('claude-sonnet-4-6 — 입력 3 · 캐시읽기 0.3 · 캐시쓰기 3.75 · 출력 15 (USD/1M)', () => {
    expect(estimateLlmCostUsd(usage, 'claude-sonnet-4-6')).toBe(22.05)
  })

  it('claude-sonnet-5-5 — 캐시 읽기 0.1', () => {
    expect(estimateLlmCostUsd(usage, 'claude-sonnet-5-5')).toBe(14.6)
  })

  it('claude-haiku-5-5 — 입력 0.1 · 캐시읽기 0.01 · 캐시쓰기 0.125 · 출력 0.5', () => {
    expect(estimateLlmCostUsd(usage, 'claude-haiku-5-5')).toBe(0.735)
  })

  it('단가표에 없는 모델은 null', () => {
    expect(estimateLlmCostUsd(usage, 'unknown-model')).toBeNull()
  })

  it('작은 사용량은 마이크로달러 단위로 반올림', () => {
    const small: LlmUsage = {
      ...usage,
      noCacheInputTokens: 1,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      outputTokens: 0,
    }
    expect(estimateLlmCostUsd(small, 'claude-sonnet-4-6')).toBe(0.000003)
  })
})

describe('toLlmUsage', () => {
  it('입력 세부가 있으면 그대로 쓴다', () => {
    expect(
      toLlmUsage({
        inputTokens: 100,
        outputTokens: 20,
        inputTokenDetails: { noCacheTokens: 40, cacheReadTokens: 50, cacheWriteTokens: 10 },
      }),
    ).toEqual({
      calls: 1,
      noCacheInputTokens: 40,
      cacheReadTokens: 50,
      cacheWriteTokens: 10,
      outputTokens: 20,
    })
  })

  it('세부가 없으면 총 입력을 미캐시로 본다', () => {
    expect(toLlmUsage({ inputTokens: 100, outputTokens: 20 })).toMatchObject({
      noCacheInputTokens: 100,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
    })
  })
})

describe('totalLlmUsage', () => {
  const base: AnalyzeResult = {
    format: 'novel',
    scenes: [],
    characters: [],
    seed: 0,
    modelVersion: 'rule-only',
  }

  it('사용량이 없으면 undefined', () => {
    expect(totalLlmUsage(base)).toBeUndefined()
  })

  it('기본 + 대안 결과를 합친다', () => {
    const one: LlmUsage = {
      calls: 1,
      noCacheInputTokens: 10,
      cacheReadTokens: 5,
      cacheWriteTokens: 0,
      outputTokens: 3,
    }
    const total = totalLlmUsage({
      ...base,
      llmUsage: one,
      alternatives: [
        { ...base, seed: 1, llmUsage: one },
        { ...base, seed: 2 },
      ],
    })
    expect(total).toEqual({
      calls: 2,
      noCacheInputTokens: 20,
      cacheReadTokens: 10,
      cacheWriteTokens: 0,
      outputTokens: 6,
    })
  })
})

describe('samplingOptions — 모델별 temperature', () => {
  it('샘플링을 받는 이전 세대는 temperature 0', () => {
    for (const id of ['claude-sonnet-4-6', 'claude-opus-4-6', 'claude-haiku-4-5']) {
      expect(samplingOptions(id)).toEqual({ temperature: 0 })
    }
  })

  it('Claude 5 세대는 보내지 않는다 (400 방지)', () => {
    for (const id of [
      'claude-haiku-5-5',
      'claude-sonnet-5-5',
      'claude-sonnet-5',
      'claude-opus-5-5',
      'claude-fable-5-2',
    ]) {
      expect(samplingOptions(id)).toEqual({})
    }
  })
})
