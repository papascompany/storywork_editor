/* eslint-disable no-console */
/**
 * measure-adoption.ts — 자동배치 채택률 baseline 측정 (AI-ACT-04)
 *
 * 평가 코퍼스(`data/eval/scripts/**.txt`)를 전 파이프라인
 * (analyze → recommend → compose)에 통과시켜 채택률 리포트를 만든다.
 *
 * 실행:
 *   pnpm adoption:measure                # 요약 출력
 *   pnpm adoption:measure -- --verbose   # 페이지별 blocker 상세
 *   pnpm adoption:baseline               # data/eval/adoption-baseline.json 갱신
 *   pnpm adoption:measure -- --format webtoon   # 웹툰(px) 판형 — 화면 스크롤 품질 추가 (MODE-06)
 *
 * 지표 정의는 packages/ai-layout/src/adoption.ts 의 문서 주석이 정본이다.
 * (요약: blocker 0 페이지 비율 = 프록시 채택률. 실사용 로그 도입 시 교체 예정)
 *
 * 비용: LLM 미사용(llmEnabled:false), DB 미사용(룰 기반 폴백) — 키 없이 재현 가능.
 *
 * LLM 장면 메타 측정 (CONTI-01 후속):
 *   pnpm adoption:measure -- --llm --model claude-haiku-5-5 --json data/eval/adoption-llm-haiku.json
 *   - 대본 분석만 LLM(장면 메타 + 화자 판정). 추천·배치는 그대로 룰
 *   - 응답은 data/eval/llm-cache 에 저장·재사용 → 두 번째부터는 캐시만 읽어 과금 0, 결과 재현
 *   - 캐시에 없는 대본은 실호출(과금)한다. 키는 env 또는 루트 .env.local 에서 읽고 출력하지 않는다
 *   - 키가 없거나 호출이 실패해 룰로 떨어진 대본은 `rule-only` 로 표시된다(리포트의 LLM 분석 대본 수 확인)
 *   - 페이지 분할 규칙(R1~R4) 발화 수 · cameraAngle 분포를 함께 출력
 */

import fs from 'node:fs'
import path from 'node:path'

import {
  aggregateAdoption,
  splitScenes,
  aggregateQuality,
  aggregateStripQuality,
  compose,
  measureAdoption,
  measureQuality,
  measureStripQuality,
  worstPages,
  worstWindows,
} from '@storywork/ai-layout'
import type {
  AdoptionResult,
  LayoutFormat,
  QualityResult,
  StripQualityResult,
} from '@storywork/ai-layout'
import { recommend } from '@storywork/ai-recommend'
import { analyze, estimateLlmCostUsd, totalLlmUsage } from '@storywork/ai-script'

// ─────────────────────────────────────────────
// 설정
// ─────────────────────────────────────────────

const CORPUS_DIR = path.join(process.cwd(), 'data/eval/scripts')

/** 평가 판형 — `--format pod`(기본, B5 단행본) | `--format webtoon`(690px 세로 스트립) */
const FORMATS = {
  pod: {
    id: 'preset-b5-novel',
    widthMm: 128,
    heightMm: 182,
    dpi: 350,
    bleedMm: 3,
    safeMm: 5,
  },
  // scripts/seed-formats.ts 의 preset-webtoon-690 과 같은 값 (px 판형: widthMm/heightMm = 픽셀)
  webtoon: {
    id: 'preset-webtoon-690',
    unit: 'px',
    widthMm: 690,
    heightMm: 1280,
    dpi: 72,
    bleedMm: 0,
    safeMm: 0,
  },
} satisfies Record<string, LayoutFormat>

type FormatKey = keyof typeof FORMATS

function parseFormatKey(args: readonly string[]): FormatKey {
  const idx = args.indexOf('--format')
  const value = idx >= 0 ? args[idx + 1] : 'pod'
  if (value === 'pod' || value === 'webtoon') return value
  console.error(`[adoption] 알 수 없는 --format: ${value} (pod | webtoon)`)
  process.exit(2)
}

const FORMAT_KEY = parseFormatKey(process.argv.slice(2))
const FORMAT: LayoutFormat = FORMATS[FORMAT_KEY]

// ─── LLM 장면 메타 모드 ─────────────────────────────────────────────────────

const LLM_MODE = process.argv.includes('--llm')
const LLM_CACHE_DIR = path.join(process.cwd(), 'data/eval/llm-cache')

function argValue(name: string): string | undefined {
  const idx = process.argv.indexOf(name)
  return idx >= 0 ? process.argv[idx + 1] : undefined
}

function prepareLlmMode(): string | undefined {
  if (!LLM_MODE) return undefined
  if (!process.env['AI_GATEWAY_API_KEY'] && !process.env['ANTHROPIC_API_KEY']) {
    const envFile = path.join(process.cwd(), '.env.local')
    if (fs.existsSync(envFile)) process.loadEnvFile(envFile)
  }
  // measure-llm-cost.ts 와 같은 이유 — '/v1' 없는 ANTHROPIC_BASE_URL 은 @ai-sdk/anthropic 이 404
  const baseUrl = process.env['ANTHROPIC_BASE_URL']
  if (baseUrl && !baseUrl.includes('/v1')) Reflect.deleteProperty(process.env, 'ANTHROPIC_BASE_URL')
  const model = argValue('--model')
  if (model) process.env['STORYWORK_LLM_MODEL'] = model
  process.env['STORYWORK_LLM_CACHE'] = '1'
  process.env['STORYWORK_LLM_CACHE_DIR'] = LLM_CACHE_DIR
  return process.env['STORYWORK_LLM_MODEL'] ?? '(기본 모델)'
}

type SplitRule = 'R1' | 'R2' | 'R3' | 'R4'
const SPLIT_RULES: readonly SplitRule[] = ['R1', 'R2', 'R3', 'R4']

/** 페이지 분할 규칙 — page-split.ts 의 templateHint 로 구분 */
const RULE_OF_HINT: Record<string, SplitRule> = {
  default: 'R1',
  wide: 'R1',
  closeup: 'R2',
  'four-cut': 'R2',
  'full-shot-solo': 'R3',
  '1on1-talk': 'R4',
}

interface SplitStats {
  /** 규칙별 페이지 수 */
  pages: Record<SplitRule, number>
  /** 여러 장면이 한 페이지로 합쳐진 페이지 수 */
  mergedPages: number
  cameraAngles: Record<string, number>
}

function emptySplit(): SplitStats {
  return { pages: { R1: 0, R2: 0, R3: 0, R4: 0 }, mergedPages: 0, cameraAngles: {} }
}

interface FileReport {
  file: string
  format: string
  scenes: number
  pages: number
  adoptablePages: number
  adoptionRate: number
  dialogueRetention: number
  adoption: AdoptionResult
  quality: QualityResult
  /** 웹툰 판형일 때만 — 화면 스크롤 단위 품질 (MODE-06) */
  strip?: StripQualityResult
  modelVersion: string
  llmCostUsd: number | null
  split: SplitStats
}

// ─────────────────────────────────────────────
// 코퍼스 로드
// ─────────────────────────────────────────────

function loadCorpus(): Array<{ file: string; text: string }> {
  if (!fs.existsSync(CORPUS_DIR)) {
    console.error(`[adoption] 코퍼스 디렉터리가 없습니다: ${CORPUS_DIR}`)
    process.exit(2)
  }
  const out: Array<{ file: string; text: string }> = []
  const walk = (dir: string): void => {
    for (const entry of fs
      .readdirSync(dir, { withFileTypes: true })
      .sort((a, b) => a.name.localeCompare(b.name))) {
      const p = path.join(dir, entry.name)
      if (entry.isDirectory()) walk(p)
      else if (entry.name.endsWith('.txt')) {
        out.push({ file: path.relative(CORPUS_DIR, p), text: fs.readFileSync(p, 'utf-8') })
      }
    }
  }
  walk(CORPUS_DIR)
  return out
}

// ─────────────────────────────────────────────
// 단일 대본 측정
// ─────────────────────────────────────────────

async function measureOne(file: string, text: string): Promise<FileReport> {
  // 1. 분석 (기본 룰 only — 키 불필요·결정론. --llm 이면 LLM 장면 메타, 캐시로 재현)
  const analyzed = await analyze(text, {
    seed: 0,
    format: 'auto',
    llmEnabled: LLM_MODE,
    maxAlternatives: 0,
  })

  // 2. 추천 (DB 없이 룰 기반 폴백)
  const recommended = await recommend(analyzed, {
    seed: 0,
    characterMapping: {},
    candidatesPerCharacter: 5,
    llmEnabled: false,
  })

  // 3. 배치
  const composed = await compose(analyzed, recommended, {
    formatId: FORMAT.id,
    format: FORMAT,
    seed: 0,
  })

  const adoption = measureAdoption(analyzed, composed)
  const quality = measureQuality(composed, FORMAT)
  const strip = FORMAT_KEY === 'webtoon' ? measureStripQuality(composed, FORMAT) : undefined

  // 분할 규칙 발화 — compose 내부와 같은 입력으로 다시 계산(순수 함수)
  const split = emptySplit()
  for (const group of splitScenes(recommended.scenes, analyzed)) {
    split.pages[RULE_OF_HINT[group.templateHint] ?? 'R1']++
    if (group.sceneIndices.length > 1) split.mergedPages++
  }
  for (const scene of analyzed.scenes) {
    const angle = scene.meta.cameraAngle ?? '(없음)'
    split.cameraAngles[angle] = (split.cameraAngles[angle] ?? 0) + 1
  }
  const usage = totalLlmUsage(analyzed)

  return {
    file,
    format: analyzed.format,
    scenes: analyzed.scenes.length,
    pages: adoption.totalPages,
    adoptablePages: adoption.adoptablePages,
    adoptionRate: adoption.adoptionRate,
    dialogueRetention: adoption.dialogueRetention,
    adoption,
    quality,
    strip,
    modelVersion: analyzed.modelVersion,
    llmCostUsd: usage ? estimateLlmCostUsd(usage, analyzed.modelVersion) : null,
    split,
  }
}

function sumSplit(reports: readonly FileReport[]): SplitStats {
  const total = emptySplit()
  for (const r of reports) {
    for (const k of SPLIT_RULES) total.pages[k] += r.split.pages[k]
    total.mergedPages += r.split.mergedPages
    for (const [a, n] of Object.entries(r.split.cameraAngles)) {
      total.cameraAngles[a] = (total.cameraAngles[a] ?? 0) + n
    }
  }
  return total
}

const RULE_LABELS: Record<SplitRule, string> = {
  R1: '기본 1:1',
  R2: '클로즈업·4컷',
  R3: '풀샷 단독',
  R4: '같은 장소 결합',
}

function printSplit(reports: readonly FileReport[], llmModel: string | undefined): SplitStats {
  const total = sumSplit(reports)
  const line = '─'.repeat(72)
  const pageCount = SPLIT_RULES.reduce((a, k) => a + total.pages[k], 0)
  const llmFiles = reports.filter((r) => r.modelVersion !== 'rule-only').length
  const cost = reports.reduce((a, r) => a + (r.llmCostUsd ?? 0), 0)
  console.log(`\n${line}`)
  console.log(`  페이지 분할 규칙 · 장면 메타 (${llmModel ? `LLM ${llmModel}` : '룰 분석'})`)
  console.log(line)
  if (llmModel) {
    console.log(`  LLM 분석 대본  ${llmFiles}/${reports.length}  (나머지는 rule-only 폴백)`)
    console.log(`  이번 실행 과금  $${cost.toFixed(4)}  (캐시에서 읽은 대본은 0)`)
  }
  for (const k of SPLIT_RULES) {
    console.log(
      `  ${k} ${RULE_LABELS[k].padEnd(10)} ${String(total.pages[k]).padStart(4)}쪽 / ${pageCount}`,
    )
  }
  console.log(`  합쳐진 페이지   ${total.mergedPages}`)
  const angles = Object.entries(total.cameraAngles)
    .sort((a, b) => b[1] - a[1])
    .map(([a, n]) => `${a} ${n}`)
    .join(' · ')
  console.log(`  cameraAngle    ${angles}`)
  return total
}

// ─────────────────────────────────────────────
// 출력
// ─────────────────────────────────────────────

function pct(v: number): string {
  return `${(v * 100).toFixed(1)}%`
}

/**
 * 배치 품질 섹션 (LAYOUT-04).
 * 채택률이 100% 로 포화된 뒤 남은 변별력은 여기에 있다 — 독립 축과 의존 축을 나눠 출력한다.
 */
function printQuality(quality: QualityResult, verbose: boolean): void {
  const line = '─'.repeat(72)
  const bar = (v: number): string => '█'.repeat(Math.round(v * 30)).padEnd(30, '·')

  console.log(`\n${line}`)
  console.log('  배치 품질 지표 (LAYOUT-04)')
  console.log(line)
  console.log(`  ▶ 종합:      ${pct(quality.score)}   (축 평균 — 축별로 읽을 것)`)
  console.log('')
  console.log('  독립 축 (배치기가 최적화하지 않는 것 — 품질 판단 근거):')
  console.log(`    구도 균형       ${pct(quality.balance).padStart(6)}  ${bar(quality.balance)}`)
  console.log(`    지면 밀도       ${pct(quality.density).padStart(6)}  ${bar(quality.density)}`)
  console.log(
    `    대사 밀도       ${pct(quality.dialogueDensity).padStart(6)}  ${bar(quality.dialogueDensity)}`,
  )
  console.log('  의존 축 (배치기가 직접 최적화 — 회귀 감시용):')
  console.log(
    `    시선 흐름       ${pct(quality.readingFlow).padStart(6)}  ${bar(quality.readingFlow)}`,
  )
  console.log(
    `    얼굴 가림 회피  ${pct(quality.faceClearance).padStart(6)}  ${bar(quality.faceClearance)}`,
  )

  if (verbose) {
    console.log('\n  점수 하위 페이지:')
    for (const p of worstPages(quality, 10)) {
      console.log(
        `    p${String(p.pageIndex).padStart(3)} ${pct(p.score).padStart(6)} · ` +
          `균형 ${pct(p.balance).padStart(6)} · 밀도 ${pct(p.density).padStart(6)} · ` +
          `대사 ${pct(p.dialogueDensity).padStart(6)} · 시선 ${pct(p.readingFlow).padStart(6)} · ` +
          `얼굴 ${pct(p.faceClearance).padStart(6)}`,
      )
    }
  }
}

/**
 * 웹툰 화면 스크롤 품질 (MODE-06).
 * 위의 페이지 지표는 세그먼트를 인쇄 지면처럼 따로 채점한 값이고, 이 섹션이 독자가 실제로
 * 보는 단위(폰 화면 창)의 값이다. 둘이 갈리는 지점이 웹툰 배치 개선의 실마리다.
 */
function printStripQuality(strip: StripQualityResult, verbose: boolean): void {
  const line = '─'.repeat(72)
  const bar = (v: number): string => '█'.repeat(Math.round(v * 30)).padEnd(30, '·')

  console.log(`\n${line}`)
  console.log('  웹툰 화면 스크롤 품질 (MODE-06)')
  console.log(line)
  console.log(
    `  화면 창:     ${strip.totalWindows} 개 (세그먼트 ${strip.totalSegments} · 창 높이 ${Math.round(strip.viewportHeight)}px · 반 화면 겹침)`,
  )
  console.log(`  ▶ 종합:      ${pct(strip.score)}`)
  console.log(
    `  ▶ 배경만:    ${pct(strip.backgroundOnlyRatio)}   (인물 없이 배경·캡션만 지나가는 화면 비율)`,
  )
  console.log('')
  console.log('  독립 축:')
  console.log(`    가로 균형       ${pct(strip.balance).padStart(6)}  ${bar(strip.balance)}`)
  console.log(`    화면 밀도       ${pct(strip.density).padStart(6)}  ${bar(strip.density)}`)
  console.log(
    `    화면당 대사     ${pct(strip.dialogueDensity).padStart(6)}  ${bar(strip.dialogueDensity)}`,
  )
  console.log('  의존 축 (회귀 감시용):')
  console.log(
    `    시선 흐름       ${pct(strip.readingFlow).padStart(6)}  ${bar(strip.readingFlow)}`,
  )
  console.log(
    `    얼굴 가림 회피  ${pct(strip.faceClearance).padStart(6)}  ${bar(strip.faceClearance)}`,
  )

  if (verbose) {
    console.log('\n  점수 하위 화면:')
    for (const w of worstWindows(strip, 10)) {
      console.log(
        `    창 y=${String(Math.round(w.top)).padStart(6)} seg[${w.segments.join(',')}] ${pct(w.score).padStart(6)} · ` +
          `균형 ${pct(w.balance).padStart(6)} · 밀도 ${pct(w.density).padStart(6)}(${pct(w.raw.coverage)}) · ` +
          `대사 ${pct(w.dialogueDensity).padStart(6)}(${w.raw.texts}) · 시선 ${pct(w.readingFlow).padStart(6)}`,
      )
    }
  }
}

function printReport(reports: FileReport[], overall: AdoptionResult, verbose: boolean): void {
  const totalScenes = reports.reduce((a, r) => a + r.scenes, 0)
  const line = '─'.repeat(72)

  console.log(`\n${line}`)
  console.log(`  자동배치 채택률 baseline (AI-ACT-04) — 판형 ${FORMAT.id}`)
  console.log(line)
  console.log(`  대본:        ${reports.length} 편`)
  console.log(`  장면:        ${totalScenes} 개`)
  console.log(`  페이지:      ${overall.totalPages} 개`)
  console.log('')
  console.log(`  채택 가능:   ${overall.adoptablePages}/${overall.totalPages}`)
  console.log(`  ▶ 채택률:    ${pct(overall.adoptionRate)}   (blocker 0 페이지 비율)`)
  console.log(`  ▶ 대사 보존: ${pct(overall.dialogueRetention)}`)
  console.log('')
  console.log('  blocker 발생 페이지 수:')
  for (const [k, v] of Object.entries(overall.blockerCounts)) {
    const bar = '█'.repeat(Math.min(Math.round((v / Math.max(overall.totalPages, 1)) * 40), 40))
    console.log(`    ${k.padEnd(18)} ${String(v).padStart(4)}  ${bar}`)
  }
  console.log('  soft signal (채택 비차단):')
  for (const [k, v] of Object.entries(overall.softSignalCounts)) {
    console.log(`    ${k.padEnd(18)} ${String(v).padStart(4)}`)
  }

  console.log(`\n${line}`)
  console.log('  대본별')
  console.log(line)
  for (const r of reports) {
    console.log(
      `  ${r.file.padEnd(34)} ${r.format.padEnd(12)} 장면 ${String(r.scenes).padStart(3)} · ` +
        `페이지 ${String(r.pages).padStart(3)} · 채택 ${pct(r.adoptionRate).padStart(6)} · 대사 ${pct(r.dialogueRetention).padStart(6)}`,
    )
    if (verbose) {
      for (const p of r.adoption.pages.filter((x) => !x.adoptable)) {
        console.log(
          `      p${p.pageIndex}: ${p.blockers.map((b) => `${b.kind}(${b.detail})`).join(' | ')}`,
        )
      }
    }
  }
  console.log('')
}

// ─────────────────────────────────────────────
// main
// ─────────────────────────────────────────────

async function main(): Promise<void> {
  const args = process.argv.slice(2)
  const verbose = args.includes('--verbose')
  const jsonIdx = args.indexOf('--json')
  const jsonOut = jsonIdx >= 0 ? args[jsonIdx + 1] : undefined

  const llmModel = prepareLlmMode()
  if (llmModel)
    console.log(`[adoption] LLM 장면 메타 모드 — 모델 ${llmModel} · 캐시 ${LLM_CACHE_DIR}\n`)

  const corpus = loadCorpus()
  if (corpus.length === 0) {
    console.error('[adoption] 코퍼스가 비어 있습니다.')
    process.exit(2)
  }

  const reports: FileReport[] = []
  for (const { file, text } of corpus) {
    try {
      reports.push(await measureOne(file, text))
    } catch (err) {
      console.error(`[adoption] ${file} 측정 실패:`, err)
    }
  }

  const overall = aggregateAdoption(reports.map((r) => r.adoption))
  const overallQuality = aggregateQuality(reports.map((r) => r.quality))
  printReport(reports, overall, verbose)
  printQuality(overallQuality, verbose)
  const stripResults = reports.flatMap((r) => (r.strip ? [r.strip] : []))
  const overallStrip = stripResults.length > 0 ? aggregateStripQuality(stripResults) : undefined
  if (overallStrip) printStripQuality(overallStrip, verbose)
  const splitTotal = printSplit(reports, llmModel)

  if (jsonOut) {
    const payload = {
      generatedBy: 'scripts/measure-adoption.ts',
      metric: 'proxy-adoption-rate (blocker-free page ratio)',
      format: FORMAT.id,
      analysis: llmModel
        ? {
            llm: true,
            model: llmModel,
            llmFiles: reports.filter((r) => r.modelVersion !== 'rule-only').length,
          }
        : { llm: false },
      splitRules: splitTotal,
      corpusFiles: reports.length,
      totalScenes: reports.reduce((a, r) => a + r.scenes, 0),
      totalPages: overall.totalPages,
      adoptionRate: overall.adoptionRate,
      dialogueRetention: overall.dialogueRetention,
      blockerCounts: overall.blockerCounts,
      softSignalCounts: overall.softSignalCounts,
      // LAYOUT-04 — 채택률 포화 이후의 변별 축. independent/dependent 구분은 quality.ts 문서 주석 참조
      quality: {
        score: overallQuality.score,
        independent: {
          balance: overallQuality.balance,
          density: overallQuality.density,
          dialogueDensity: overallQuality.dialogueDensity,
        },
        dependent: {
          readingFlow: overallQuality.readingFlow,
          faceClearance: overallQuality.faceClearance,
        },
      },
      // MODE-06 — 웹툰 판형에서만. 창 단위(폰 화면) 품질
      ...(overallStrip
        ? {
            stripQuality: {
              score: overallStrip.score,
              totalWindows: overallStrip.totalWindows,
              viewportHeight: overallStrip.viewportHeight,
              backgroundOnlyRatio: overallStrip.backgroundOnlyRatio,
              independent: {
                balance: overallStrip.balance,
                density: overallStrip.density,
                dialogueDensity: overallStrip.dialogueDensity,
              },
              dependent: {
                readingFlow: overallStrip.readingFlow,
                faceClearance: overallStrip.faceClearance,
              },
            },
          }
        : {}),
      perFile: reports.map((r) => ({
        file: r.file,
        format: r.format,
        scenes: r.scenes,
        pages: r.pages,
        adoptionRate: r.adoptionRate,
        dialogueRetention: r.dialogueRetention,
        qualityScore: r.quality.score,
        modelVersion: r.modelVersion,
        splitRules: r.split.pages,
        ...(r.strip ? { stripQualityScore: r.strip.score } : {}),
      })),
    }
    fs.mkdirSync(path.dirname(jsonOut), { recursive: true })
    fs.writeFileSync(jsonOut, `${JSON.stringify(payload, null, 2)}\n`, 'utf-8')
    console.log(`  리포트 저장: ${jsonOut}\n`)
  }
}

void main()
