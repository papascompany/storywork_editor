/**
 * shared.ts — LLM 호출 공용 도구 (enhance · speaker 공유)
 *
 *  - 파일 캐시: STORYWORK_LLM_CACHE=1 일 때 결정론 재현용 응답 캐시
 *  - 묶음 분할 · 동시성 상한 병렬(개별 실패 허용)
 *  - ANTHROPIC/게이트웨이 클라이언트 생성
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { createAnthropic } from '@ai-sdk/anthropic'

/** 기본 LLM 모델 — STORYWORK_LLM_MODEL env 로 바꾼다 */
export const DEFAULT_LLM_MODEL_ID = 'claude-sonnet-4-6'

/** 모델: 옵션 > STORYWORK_LLM_MODEL env(모델 교체 비교·전환용) > 기본값 */
export function resolveLlmModelId(opt?: string): string {
  return opt || process.env['STORYWORK_LLM_MODEL'] || DEFAULT_LLM_MODEL_ID
}

/**
 * 샘플링 파라미터 — 받는 모델에만 `temperature: 0` 을 보낸다.
 * Claude 5 세대(Haiku 5.5 · Sonnet 5/5.5 · Opus 5/5.5 · Fable 등)는 기본값이 아닌 temperature 를 400 으로 거부한다.
 * 그 모델들에선 같은 입력 → 같은 출력을 파일 캐시(STORYWORK_LLM_CACHE=1)로만 보장한다(CLAUDE.md §5.1).
 */
export function samplingOptions(modelId: string): { temperature?: number } {
  return /^claude-(?:3|sonnet-4|opus-4|haiku-4)/.test(modelId) ? { temperature: 0 } : {}
}

/** 캐시 키의 모델 부분 — 기본 모델은 기존 키 형식 유지(커밋된 캐시 호환), 다른 모델은 섞어 분리 */
export function cacheModelPart(modelId: string): string {
  return modelId === DEFAULT_LLM_MODEL_ID ? '' : `:${modelId}`
}

// LLM 응답 캐시 디렉토리
// STORYWORK_LLM_CACHE_DIR 환경변수로 명시 설정 가능 (배포/CI 대비)
// 미설정 시: process.cwd() + '__tests__/__llm-cache__'
//   - vitest 실행 cwd = packages/ai-script → 올바른 경로
//   - Next.js route handler 에서는 STORYWORK_LLM_CACHE_DIR 설정 권장
export function getCacheDir(): string {
  if (process.env['STORYWORK_LLM_CACHE_DIR']) {
    return process.env['STORYWORK_LLM_CACHE_DIR']
  }
  return join(process.cwd(), '__tests__/__llm-cache__')
}

export async function readJsonCache<T>(fileName: string): Promise<T | null> {
  try {
    const data = await readFile(join(getCacheDir(), fileName), 'utf-8')
    return JSON.parse(data) as T
  } catch {
    return null
  }
}

export async function writeJsonCache(fileName: string, data: unknown): Promise<void> {
  try {
    const dir = getCacheDir()
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, fileName), JSON.stringify(data, null, 2), 'utf-8')
  } catch {
    // 캐시 쓰기 실패는 무시
  }
}

export function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size))
  return out
}

/** 동시성 상한을 지키며 순서대로 결과를 모은다 (settled — 개별 실패 허용) */
export async function mapSettled<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<PromiseSettledResult<R>[]> {
  const results: PromiseSettledResult<R>[] = new Array<PromiseSettledResult<R>>(items.length)
  let next = 0
  async function worker(): Promise<void> {
    while (next < items.length) {
      const i = next++
      const item = items[i] as T
      try {
        results[i] = { status: 'fulfilled', value: await fn(item) }
      } catch (reason) {
        results[i] = { status: 'rejected', reason }
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => worker()))
  return results
}

/**
 * Anthropic 클라이언트 — AI_GATEWAY_API_KEY(Vercel AI Gateway) 또는 ANTHROPIC_API_KEY(직접 연결).
 * 빈 문자열은 미설정 취급
 */
export function createLlmProvider(): ReturnType<typeof createAnthropic> {
  return createAnthropic({
    apiKey: process.env['AI_GATEWAY_API_KEY'] || process.env['ANTHROPIC_API_KEY'],
    // Vercel AI Gateway URL (설정 시 게이트웨이 경유)
    baseURL: process.env['AI_GATEWAY_BASE_URL'] || undefined,
  })
}
