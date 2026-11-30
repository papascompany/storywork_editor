/**
 * cost.ts — LLM 토큰 사용량 → 분석비(USD) 환산 (AI-ACT-03)
 *
 * 단가는 Anthropic 1st-party API 공시가(2026-11 기준, USD / 1M tokens).
 * 캐시 쓰기는 5분 TTL(기본 단가 ×1.25), 캐시 읽기는 모델별 공시가.
 * 단가가 바뀌면 이 표만 고친다. 표에 없는 모델은 null(추정 불가) — 틀린 금액보다 공백이 낫다.
 */

import type { AnalyzeResult, LlmUsage } from '../types.js'

export interface LlmPricing {
  /** 입력 (캐시 미사용) */
  input: number
  output: number
  /** 캐시 쓰기 (5분 TTL) */
  cacheWrite: number
  /** 캐시 읽기 */
  cacheRead: number
}

export const LLM_PRICING: Readonly<Record<string, LlmPricing>> = {
  'claude-sonnet-4-6': { input: 3, output: 15, cacheWrite: 3.75, cacheRead: 0.3 },
  'claude-sonnet-5': { input: 2, output: 10, cacheWrite: 2.5, cacheRead: 0.2 },
  'claude-sonnet-5-5': { input: 2, output: 10, cacheWrite: 2.5, cacheRead: 0.1 },
  // 프롬프트 100K 토큰 이하 단가(넘으면 5배) — 대본 분석 프롬프트는 이 범위 안이다
  'claude-haiku-5-5': { input: 0.1, output: 0.5, cacheWrite: 0.125, cacheRead: 0.01 },
}

export const EMPTY_LLM_USAGE: Readonly<LlmUsage> = {
  calls: 0,
  noCacheInputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  outputTokens: 0,
}

export function addLlmUsage(a: LlmUsage, b: LlmUsage): LlmUsage {
  return {
    calls: a.calls + b.calls,
    noCacheInputTokens: a.noCacheInputTokens + b.noCacheInputTokens,
    cacheReadTokens: a.cacheReadTokens + b.cacheReadTokens,
    cacheWriteTokens: a.cacheWriteTokens + b.cacheWriteTokens,
    outputTokens: a.outputTokens + b.outputTokens,
  }
}

/** 기본 결과 + 대안 결과의 사용량 합계 — 사용량이 하나도 없으면 undefined */
export function totalLlmUsage(result: AnalyzeResult): LlmUsage | undefined {
  const all = [result, ...(result.alternatives ?? [])]
    .map((r) => r.llmUsage)
    .filter((u): u is LlmUsage => u !== undefined)
  if (all.length === 0) return undefined
  return all.reduce(addLlmUsage, { ...EMPTY_LLM_USAGE })
}

/** 사용량의 USD 비용 — 단가표에 없는 모델이면 null */
export function estimateLlmCostUsd(usage: LlmUsage, modelId: string): number | null {
  const p = LLM_PRICING[modelId]
  if (!p) return null
  const usd =
    (usage.noCacheInputTokens * p.input +
      usage.cacheReadTokens * p.cacheRead +
      usage.cacheWriteTokens * p.cacheWrite +
      usage.outputTokens * p.output) /
    1_000_000
  return Math.round(usd * 1_000_000) / 1_000_000
}

/**
 * SceneDoc.meta 에 넣을 사용량·분석비 필드 — LLM 호출이 없었으면 빈 객체.
 * 대본 1건당 실제 분석비를 prod 데이터로 쌓기 위한 형식 (AI-ACT-03)
 */
export function llmUsageMeta(
  result: AnalyzeResult,
): { llmUsage: LlmUsage; llmCostUsd: number | null } | Record<string, never> {
  const usage = totalLlmUsage(result)
  if (!usage) return {}
  return { llmUsage: usage, llmCostUsd: estimateLlmCostUsd(usage, result.modelVersion) }
}
