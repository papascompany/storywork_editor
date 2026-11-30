/* eslint-disable no-console */
/**
 * measure-llm-cost.ts — 라이브 LLM 대본분석의 대본 1건당 분석비 측정 (AI-ACT-03)
 *
 * 평가 코퍼스(`data/eval/scripts/**.txt`)를 analyze(LLM 보강)에 통과시켜
 * 토큰 사용량(미캐시·캐시읽기·캐시쓰기·출력)과 USD 분석비를 대본별로 집계한다.
 * 같은 실행 안에서 묶음 호출이 이어지므로 프롬프트 캐시(5분 TTL) 적중이 실사용과 같게 잡힌다.
 * CONTI-01 실호출 검증용으로 cameraAngle 분포도 함께 출력한다.
 *
 * 실행:
 *   pnpm llm:cost                         # dry-run — API 호출 없음. 대본별 장면 수·호출 수 계획만
 *   pnpm llm:cost -- --live               # 실호출(과금) — 기본 3편
 *   pnpm llm:cost -- --live --limit 21    # 코퍼스 전체
 *   pnpm llm:cost -- --live --model claude-sonnet-5-5   # 모델 비교
 *   pnpm llm:cost -- --live --match essay                # 경로에 문자열이 든 대본만
 *   pnpm llm:cost -- --live --json data/eval/llm-cost-latest.json
 *
 * 비용 보호: --live 없이는 절대 호출하지 않는다. 키는 env 또는 루트 .env.local 에서 읽고 출력하지 않는다.
 * 파일 캐시(STORYWORK_LLM_CACHE)는 끈다 — 캐시 재사용은 사용량이 0 으로 잡혀 측정이 무의미하다.
 */

import fs from 'node:fs'
import path from 'node:path'

import {
  analyze,
  DEFAULT_LLM_MODEL_ID,
  estimateLlmCostUsd,
  EMPTY_LLM_USAGE,
  addLlmUsage,
  totalLlmUsage,
} from '@storywork/ai-script'
import type { LlmUsage } from '@storywork/ai-script'

// ─────────────────────────────────────────────
// 인자
// ─────────────────────────────────────────────

const CORPUS_DIR = path.join(process.cwd(), 'data/eval/scripts')
/** enhance.ts CHUNK_SIZE 와 같은 값 — dry-run 호출 수 계획용 */
const CHUNK_SIZE = 20

function argValue(name: string): string | undefined {
  const i = process.argv.indexOf(name)
  return i >= 0 ? process.argv[i + 1] : undefined
}

const live = process.argv.includes('--live')
const limit = Number(argValue('--limit') ?? (live ? 3 : 999))
const match = argValue('--match')
const jsonOut = argValue('--json')
const modelId = argValue('--model') ?? process.env['STORYWORK_LLM_MODEL'] ?? DEFAULT_LLM_MODEL_ID

// ─────────────────────────────────────────────
// 코퍼스
// ─────────────────────────────────────────────

function listCorpus(dir: string): string[] {
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .flatMap((e) => {
      const p = path.join(dir, e.name)
      if (e.isDirectory()) return listCorpus(p)
      return e.name.endsWith('.txt') ? [p] : []
    })
    .sort()
}

// ─────────────────────────────────────────────
// 출력 헬퍼
// ─────────────────────────────────────────────

interface ScriptReport {
  file: string
  chars: number
  scenes: number
  modelVersion: string
  usage: LlmUsage | null
  costUsd: number | null
  cameraAngles: Record<string, number>
}

const usd = (v: number | null): string => (v === null ? '—' : `$${v.toFixed(4)}`)

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b)
  const mid = Math.floor(s.length / 2)
  return s.length % 2 === 0 ? ((s[mid - 1] ?? 0) + (s[mid] ?? 0)) / 2 : (s[mid] ?? 0)
}

function ensureKey(): void {
  if (process.env['AI_GATEWAY_API_KEY'] || process.env['ANTHROPIC_API_KEY']) return
  const envFile = path.join(process.cwd(), '.env.local')
  if (fs.existsSync(envFile)) process.loadEnvFile(envFile)
  if (!process.env['AI_GATEWAY_API_KEY'] && !process.env['ANTHROPIC_API_KEY']) {
    console.error('API 키가 없습니다 (AI_GATEWAY_API_KEY 또는 ANTHROPIC_API_KEY).')
    process.exit(1)
  }
}

// ─────────────────────────────────────────────
// 메인
// ─────────────────────────────────────────────

async function main(): Promise<void> {
  const files = listCorpus(CORPUS_DIR)
    .filter((f) => match === undefined || f.includes(match))
    .slice(0, limit)
  if (files.length === 0) {
    console.error(`코퍼스가 비어 있습니다: ${CORPUS_DIR}`)
    process.exit(1)
  }

  if (live) {
    ensureKey()
    process.env['STORYWORK_LLM_CACHE'] = '0'
    // @ai-sdk/anthropic 는 ANTHROPIC_BASE_URL 을 기본 baseURL 로 읽고 '/v1' 이 붙어 있기를 기대한다.
    // 일부 실행 환경(예: Claude Code 세션)은 '/v1' 없이 이 값을 넣어 두어 404 가 난다 → 측정에선 무시.
    // (prod·앱 런타임은 이 변수를 쓰지 않는다. 게이트웨이는 AI_GATEWAY_BASE_URL 로 지정)
    if (process.env['ANTHROPIC_BASE_URL'] && !process.env['ANTHROPIC_BASE_URL'].includes('/v1')) {
      delete process.env['ANTHROPIC_BASE_URL']
    }
    process.env['STORYWORK_LLM_MODEL'] = modelId
    console.log(`[live] 모델 ${modelId} · 대본 ${files.length}편 — 실호출(과금)\n`)
  } else {
    console.log(`[dry-run] API 호출 없음 · 대본 ${files.length}편 — 실호출은 --live\n`)
  }

  const reports: ScriptReport[] = []
  for (const file of files) {
    const text = fs.readFileSync(file, 'utf-8')
    const result = await analyze(text, {
      seed: 0,
      format: 'auto',
      maxAlternatives: 0,
      llmEnabled: live,
    })
    const usage = totalLlmUsage(result) ?? null
    const cameraAngles: Record<string, number> = {}
    for (const s of result.scenes) {
      const k = s.meta.cameraAngle ?? '(없음)'
      cameraAngles[k] = (cameraAngles[k] ?? 0) + 1
    }
    const report: ScriptReport = {
      file: path.relative(CORPUS_DIR, file),
      chars: text.length,
      scenes: result.scenes.length,
      modelVersion: result.modelVersion,
      usage,
      costUsd: usage ? estimateLlmCostUsd(usage, result.modelVersion) : null,
      cameraAngles,
    }
    reports.push(report)

    if (live) {
      const u = usage ?? EMPTY_LLM_USAGE
      console.log(
        `${report.file.padEnd(44)} 장면 ${String(report.scenes).padStart(3)} · 호출 ${u.calls} · ` +
          `입력 ${u.noCacheInputTokens}/캐시읽기 ${u.cacheReadTokens}/캐시쓰기 ${u.cacheWriteTokens} · ` +
          `출력 ${u.outputTokens} · ${usd(report.costUsd)}` +
          (result.modelVersion === 'rule-only' ? '  ⚠ LLM 실패 → rule-only' : ''),
      )
    } else {
      const calls = Math.ceil(report.scenes / CHUNK_SIZE)
      console.log(
        `${report.file.padEnd(44)} ${String(report.chars).padStart(6)}자 · 장면 ${String(report.scenes).padStart(3)} · 예정 호출 ${calls}`,
      )
    }
  }

  // ── 요약 ──
  console.log('')
  if (!live) {
    const scenes = reports.reduce((n, r) => n + r.scenes, 0)
    const calls = reports.reduce((n, r) => n + Math.ceil(r.scenes / CHUNK_SIZE), 0)
    console.log(`합계: 장면 ${scenes} · 예정 호출 ${calls}`)
    return
  }

  const measured = reports.filter((r) => r.usage !== null && r.costUsd !== null)
  const total = measured.reduce<LlmUsage>(
    (acc, r) => addLlmUsage(acc, r.usage ?? EMPTY_LLM_USAGE),
    { ...EMPTY_LLM_USAGE },
  )
  const costs = measured.map((r) => r.costUsd ?? 0)
  const totalCost = costs.reduce((a, b) => a + b, 0)
  const totalInput = total.noCacheInputTokens + total.cacheReadTokens + total.cacheWriteTokens
  const angles: Record<string, number> = {}
  for (const r of reports) {
    for (const [k, v] of Object.entries(r.cameraAngles)) angles[k] = (angles[k] ?? 0) + v
  }

  const summary = {
    model: modelId,
    measuredAt: new Date().toISOString(),
    scripts: reports.length,
    measuredScripts: measured.length,
    failedScripts: reports.length - measured.length,
    totalUsage: total,
    totalCostUsd: Math.round(totalCost * 1e6) / 1e6,
    perScriptUsd: {
      mean: measured.length ? totalCost / measured.length : null,
      median: measured.length ? median(costs) : null,
      max: measured.length ? Math.max(...costs) : null,
    },
    cacheReadRatio: totalInput > 0 ? total.cacheReadTokens / totalInput : null,
    cameraAngles: angles,
  }

  console.log(`모델 ${modelId} · 측정 ${measured.length}/${reports.length}편`)
  console.log(
    `대본 1건당 분석비: 평균 ${usd(summary.perScriptUsd.mean)} · 중앙 ${usd(summary.perScriptUsd.median)} · 최대 ${usd(summary.perScriptUsd.max)}`,
  )
  console.log(
    `총 ${usd(summary.totalCostUsd)} · 입력 ${totalInput} 토큰 중 캐시읽기 ${summary.cacheReadRatio === null ? '—' : `${(summary.cacheReadRatio * 100).toFixed(1)}%`} · 캐시쓰기 ${total.cacheWriteTokens} · 출력 ${total.outputTokens}`,
  )
  console.log(`cameraAngle 분포: ${JSON.stringify(angles)}`)
  if (total.cacheWriteTokens === 0 && total.cacheReadTokens === 0) {
    console.log(
      '⚠ 캐시 쓰기·읽기 모두 0 — 캐시 접두가 최소 길이(Sonnet 4.6: 1024 토큰) 미만이거나 cacheControl 미적용',
    )
  }

  if (jsonOut) {
    fs.mkdirSync(path.dirname(jsonOut), { recursive: true })
    fs.writeFileSync(jsonOut, `${JSON.stringify({ summary, scripts: reports }, null, 2)}\n`)
    console.log(`\n리포트 저장: ${jsonOut}`)
  }
}

main().catch((err: unknown) => {
  console.error(err)
  process.exit(1)
})
