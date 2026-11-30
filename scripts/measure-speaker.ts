/* eslint-disable no-console */
/**
 * measure-speaker.ts — 한국어 화자·청자 귀속 평가 (SCRIPT-KO-02)
 *
 * 평가셋: `data/eval/speaker/*.json` — PDNC(Project Dialogism Novel Corpus) 스키마의 부분집합.
 * 인용마다 화자(speaker)·청자(addressees)·인용 유형(quoteType: explicit/anaphoric/implicit)을 단다.
 * 인용 목록은 파이프라인(analyze)이 뽑은 대사 라인 그대로라, 채점이 파서 출력과 1:1 로 맞물린다.
 *
 * 실행:
 *   pnpm speaker:eval                  # 1층 룰만 채점 (키·과금 없음, 결정론)
 *   pnpm speaker:eval -- --verbose     # 틀린 인용 상세
 *   pnpm speaker:eval -- --live        # 3층 Claude 폴백 포함 채점 (과금 — 대표 승인 후)
 *   pnpm speaker:eval -- --live --model claude-haiku-5-5   # 화자 폴백 모델 비교
 *                                      #   화자 폴백만 호출한다(메타 보강 호출은 화자 판정과 무관해 생략)
 *   pnpm speaker:eval -- --json data/eval/speaker-baseline.json
 *   pnpm speaker:eval -- --init        # 평가셋 골격 생성(빈 라벨, 기존 파일은 덮어쓰지 않음)
 *
 * 지표:
 *   - 화자 정확도 = 정답 화자 일치 / 화자 라벨이 있는 인용 — 인용 유형별로도 집계
 *   - 귀속률 = 화자를 낸 인용 비율, 정밀도 = 일치 / 화자를 낸 인용
 *   - 청자 정확도 = 청자 집합 완전 일치 비율(빈 집합끼리 일치 포함), 청자 F1(이름 단위 micro)
 */

import fs from 'node:fs'
import path from 'node:path'

import {
  analyze,
  applySpeakerPatches,
  estimateLlmCostUsd,
  refineSpeakersWithLLM,
} from '@storywork/ai-script'
import type { AnalyzeResult } from '@storywork/ai-script'

// ─────────────────────────────────────────────
// 평가셋 스키마
// ─────────────────────────────────────────────

type QuoteType = 'explicit' | 'anaphoric' | 'implicit'

interface GoldQuote {
  id: string
  /** 장면 index · 장면 안 라인 index (analyze 출력 기준) */
  scene: number
  line: number
  text: string
  /** 정답 화자(정규 이름). null = 화자를 특정할 수 없음(채점 제외) */
  speaker: string | null
  /** 정답 청자. 빈 배열 = 독백·혼잣말·불특정 다수 */
  addressees: string[]
  quoteType: QuoteType | null
  note?: string
}

interface GoldFile {
  v: 1
  schema: 'pdnc-subset'
  source: string
  annotator: string
  reviewed: boolean
  /** 등장인물 정규 이름 */
  characters: string[]
  /** 별칭 → 정규 이름 (예: "김민지": "민지", "민지야": "민지") */
  aliases: Record<string, string>
  quotes: GoldQuote[]
}

// ─────────────────────────────────────────────
// 인자
// ─────────────────────────────────────────────

const ROOT = process.cwd()
const CORPUS_DIR = path.join(ROOT, 'data/eval/scripts')
const GOLD_DIR = path.join(ROOT, 'data/eval/speaker')

function argValue(name: string): string | undefined {
  const i = process.argv.indexOf(name)
  return i >= 0 ? process.argv[i + 1] : undefined
}

const live = process.argv.includes('--live')
const init = process.argv.includes('--init')
const verbose = process.argv.includes('--verbose')
const modelArg = argValue('--model')
const jsonOut = argValue('--json')

// ─────────────────────────────────────────────
// 공통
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

function goldPathFor(corpusFile: string): string {
  const rel = path.relative(CORPUS_DIR, corpusFile).replace(/\.txt$/, '')
  return path.join(GOLD_DIR, `${rel.replace(/[\\/]/g, '__')}.json`)
}

interface DialogueRef {
  scene: number
  line: number
  text: string
  speaker?: string
  speakerSource?: string
  speakerConfidence?: number
  addressees?: string[]
}

function dialogueLines(result: AnalyzeResult): DialogueRef[] {
  return result.scenes.flatMap((s) =>
    s.lines
      .filter((l) => l.kind === 'dialogue')
      .map((l) => ({
        scene: s.index,
        line: l.index,
        text: l.text,
        ...(l.speaker !== undefined && { speaker: l.speaker }),
        ...(l.speakerSource !== undefined && { speakerSource: l.speakerSource }),
        ...(l.speakerConfidence !== undefined && { speakerConfidence: l.speakerConfidence }),
        ...(l.addressees !== undefined && { addressees: l.addressees }),
      })),
  )
}

function ensureKey(): void {
  if (process.env['AI_GATEWAY_API_KEY'] || process.env['ANTHROPIC_API_KEY']) return
  const envFile = path.join(ROOT, '.env.local')
  if (fs.existsSync(envFile)) process.loadEnvFile(envFile)
  if (!process.env['AI_GATEWAY_API_KEY'] && !process.env['ANTHROPIC_API_KEY']) {
    console.error('API 키가 없습니다 (AI_GATEWAY_API_KEY 또는 ANTHROPIC_API_KEY).')
    process.exit(1)
  }
}

// ─────────────────────────────────────────────
// --init: 평가셋 골격
// ─────────────────────────────────────────────

async function runInit(): Promise<void> {
  fs.mkdirSync(GOLD_DIR, { recursive: true })
  let created = 0
  for (const file of listCorpus(CORPUS_DIR)) {
    const text = fs.readFileSync(file, 'utf-8')
    const result = await analyze(text, { seed: 0, maxAlternatives: 0, llmEnabled: false })
    if (result.format === 'screenplay') continue // 화자가 "이름:" 으로 명시 — 귀속 평가 대상 아님
    const lines = dialogueLines(result)
    if (lines.length === 0) continue
    const out = goldPathFor(file)
    if (fs.existsSync(out)) {
      console.log(`건너뜀(이미 있음): ${path.relative(ROOT, out)}`)
      continue
    }
    // 1층 예측은 골격에 넣지 않는다 — 라벨러가 예측에 끌려가지 않게(앵커링 방지)
    const gold: GoldFile = {
      v: 1,
      schema: 'pdnc-subset',
      source: path.relative(ROOT, file),
      annotator: '',
      reviewed: false,
      characters: result.characters.map((c) => c.name),
      aliases: {},
      quotes: lines.map((l, i) => ({
        id: `q${String(i + 1).padStart(3, '0')}`,
        scene: l.scene,
        line: l.line,
        text: l.text,
        speaker: null,
        addressees: [],
        quoteType: null,
      })),
    }
    fs.writeFileSync(out, `${JSON.stringify(gold, null, 2)}\n`)
    created++
    console.log(`생성: ${path.relative(ROOT, out)} — 인용 ${lines.length}`)
  }
  console.log(`\n골격 ${created}개 생성`)
}

// ─────────────────────────────────────────────
// 채점
// ─────────────────────────────────────────────

interface Tally {
  total: number
  attributed: number
  correct: number
}
const emptyTally = (): Tally => ({ total: 0, attributed: 0, correct: 0 })

interface Miss {
  file: string
  id: string
  text: string
  quoteType: QuoteType | null
  gold: string
  predicted: string | null
  source: string | null
}

function normalizer(gold: GoldFile): (name: string | undefined | null) => string | null {
  const aliases = new Map(Object.entries(gold.aliases).map(([k, v]) => [k.trim(), v.trim()]))
  return (name) => {
    if (!name) return null
    const t = name.trim()
    return aliases.get(t) ?? t
  }
}

async function runScore(): Promise<void> {
  if (!fs.existsSync(GOLD_DIR)) {
    console.error(`평가셋이 없습니다: ${path.relative(ROOT, GOLD_DIR)} — 먼저 --init`)
    process.exit(1)
  }
  if (live) {
    ensureKey()
    process.env['STORYWORK_LLM_CACHE'] = '0'
    // @ai-sdk/anthropic 은 '/v1' 이 붙은 ANTHROPIC_BASE_URL 을 기대한다 — 없는 값(일부 실행 환경)은 무시
    if (process.env['ANTHROPIC_BASE_URL'] && !process.env['ANTHROPIC_BASE_URL'].includes('/v1')) {
      delete process.env['ANTHROPIC_BASE_URL']
    }
  }

  const goldFiles = fs
    .readdirSync(GOLD_DIR)
    .filter((f) => f.endsWith('.json'))
    .sort()

  const overall = emptyTally()
  const byType: Record<string, Tally> = {}
  const bySource: Record<string, Tally> = {}
  let addrTotal = 0
  let addrExact = 0
  let addrTp = 0
  let addrFp = 0
  let addrFn = 0
  let unlabeled = 0
  const misses: Miss[] = []
  const perFile: Array<{ file: string; total: number; correct: number; attributed: number }> = []
  let costUsd = 0
  let usedModel = ''

  for (const gf of goldFiles) {
    const gold = JSON.parse(fs.readFileSync(path.join(GOLD_DIR, gf), 'utf-8')) as GoldFile
    const text = fs.readFileSync(path.join(ROOT, gold.source), 'utf-8')
    let result = await analyze(text, { seed: 0, maxAlternatives: 0, llmEnabled: false })
    if (live) {
      // 파이프라인(analyze.ts)과 같은 함수 — 1층 결과 위에 3층 패치를 얹는다
      const spk = await refineSpeakersWithLLM(text, result.scenes, result.characters, {
        seed: 0,
        ...(modelArg !== undefined && { modelId: modelArg }),
      })
      usedModel = spk.modelId
      result = { ...result, scenes: applySpeakerPatches(result.scenes, spk.patches) }
      if (spk.llmUsage) costUsd += estimateLlmCostUsd(spk.llmUsage, spk.modelId) ?? 0
    }
    const predicted = new Map(dialogueLines(result).map((d) => [`${d.scene}:${d.line}`, d]))
    const norm = normalizer(gold)
    const file = emptyTally()

    for (const q of gold.quotes) {
      const p = predicted.get(`${q.scene}:${q.line}`)
      if (!p || p.text !== q.text) {
        console.error(
          `✗ 정렬 불일치 ${gf} ${q.id} — 파서 출력이 바뀌었다. 평가셋을 다시 맞춰야 한다 (기대: "${q.text.slice(0, 20)}")`,
        )
        process.exit(1)
      }
      if (q.speaker === null || q.quoteType === null) {
        unlabeled++
        continue
      }
      const goldSpeaker = norm(q.speaker)
      const predSpeaker = norm(p.speaker)
      const hit = predSpeaker !== null && predSpeaker === goldSpeaker
      const type = q.quoteType
      const src = p.speakerSource ?? 'none'
      for (const t of [
        overall,
        file,
        (byType[type] ??= emptyTally()),
        (bySource[src] ??= emptyTally()),
      ]) {
        t.total++
        if (predSpeaker !== null) t.attributed++
        if (hit) t.correct++
      }
      if (!hit) {
        misses.push({
          file: gf,
          id: q.id,
          text: q.text,
          quoteType: type,
          gold: goldSpeaker ?? '',
          predicted: predSpeaker,
          source: p.speakerSource ?? null,
        })
      }

      // 청자 — 예측이 있을 때만 의미가 있다(1층 룰은 청자를 내지 않는다)
      const goldAddr = new Set(q.addressees.map((a) => norm(a) ?? a))
      const predAddr = new Set((p.addressees ?? []).map((a) => norm(a) ?? a))
      addrTotal++
      if (p.addressees !== undefined) {
        if (goldAddr.size === predAddr.size && [...goldAddr].every((a) => predAddr.has(a)))
          addrExact++
        for (const a of predAddr) goldAddr.has(a) ? addrTp++ : addrFp++
        for (const a of goldAddr) if (!predAddr.has(a)) addrFn++
      } else {
        addrFn += goldAddr.size
      }
    }
    perFile.push({
      file: gf,
      total: file.total,
      correct: file.correct,
      attributed: file.attributed,
    })
  }

  const pct = (n: number, d: number): string => (d === 0 ? '—' : `${((n / d) * 100).toFixed(1)}%`)
  const addrP = addrTp + addrFp === 0 ? 0 : addrTp / (addrTp + addrFp)
  const addrR = addrTp + addrFn === 0 ? 0 : addrTp / (addrTp + addrFn)
  const addrF1 = addrP + addrR === 0 ? 0 : (2 * addrP * addrR) / (addrP + addrR)

  console.log(
    `[${live ? 'live: 1층 룰 + 3층 Claude 폴백' : '1층 룰만'}] 평가셋 ${goldFiles.length}편`,
  )
  for (const f of perFile) {
    console.log(
      `  ${f.file.padEnd(48)} ${String(f.correct).padStart(3)}/${String(f.total).padStart(3)}  ${pct(f.correct, f.total)}`,
    )
  }
  console.log('')
  console.log(
    `화자 정확도 ${pct(overall.correct, overall.total)} (${overall.correct}/${overall.total}) · ` +
      `귀속률 ${pct(overall.attributed, overall.total)} · 정밀도 ${pct(overall.correct, overall.attributed)}`,
  )
  for (const [t, v] of Object.entries(byType)) {
    console.log(
      `  유형 ${t.padEnd(10)} ${pct(v.correct, v.total).padStart(6)} (${v.correct}/${v.total})`,
    )
  }
  for (const [s, v] of Object.entries(bySource)) {
    console.log(
      `  근거 ${s.padEnd(12)} ${pct(v.correct, v.total).padStart(6)} (${v.correct}/${v.total})`,
    )
  }
  console.log(`청자 완전일치 ${pct(addrExact, addrTotal)} · 청자 F1 ${(addrF1 * 100).toFixed(1)}%`)
  if (unlabeled > 0) console.log(`라벨 없음(채점 제외) ${unlabeled}건`)
  if (live) console.log(`모델 ${usedModel} · LLM 비용 $${costUsd.toFixed(4)}`)

  if (verbose) {
    console.log('\n── 틀린 인용 ──')
    for (const m of misses) {
      console.log(
        `${m.file} ${m.id} [${m.quoteType}] 정답 ${m.gold} · 예측 ${m.predicted ?? '(없음)'} (${m.source ?? '-'}) — "${m.text.slice(0, 30)}"`,
      )
    }
  }

  if (jsonOut) {
    const report = {
      mode: live ? 'rule+llm' : 'rule',
      measuredAt: new Date().toISOString(),
      files: goldFiles.length,
      speaker: {
        total: overall.total,
        attributed: overall.attributed,
        correct: overall.correct,
        accuracy: overall.total ? overall.correct / overall.total : null,
        precision: overall.attributed ? overall.correct / overall.attributed : null,
        byQuoteType: byType,
        bySource,
      },
      addressee: {
        total: addrTotal,
        exact: addrExact,
        precision: addrP,
        recall: addrR,
        f1: addrF1,
      },
      unlabeled,
      ...(live && { model: usedModel, llmCostUsd: Math.round(costUsd * 1e6) / 1e6 }),
      perFile,
      misses,
    }
    fs.mkdirSync(path.dirname(jsonOut), { recursive: true })
    fs.writeFileSync(jsonOut, `${JSON.stringify(report, null, 2)}\n`)
    console.log(`\n리포트 저장: ${jsonOut}`)
  }
}

;(init ? runInit() : runScore()).catch((err: unknown) => {
  console.error(err)
  process.exit(1)
})
