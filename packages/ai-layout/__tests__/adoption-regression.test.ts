/**
 * adoption-regression.test.ts — 채택률 회귀 가드 (AI-ACT-04 → LAYOUT-03)
 *
 * baseline(2026-08-05, 코퍼스 217장면): 채택률 13.8% · 대사 보존 52.2%
 * LAYOUT-03(2026-08-05, 255페이지):     채택률 100%  · 대사 보존 100%
 * → docs/eval/adoption-baseline-2026-08-05.md
 *
 * 이 테스트는 **"현재보다 나빠지지 않음"** 만 보장한다.
 * 하한은 baseline 실측치가 아니라 **목표선**(채택 60% · 보존 95%)에 맞춰 둔다 —
 * 실측이 100% 인 지금 그 아래로 내려가는 변경은 회귀이기 때문이다.
 *
 * CI 에서 전체 코퍼스(21편)를 돌리면 느리므로, 형식별 대표 대본을 인라인 축약본으로
 * 고정해 같은 병목(대사 수용량)을 재현한다. 전체 측정은 scripts/measure-adoption.ts.
 */

import { recommend } from '@storywork/ai-recommend'
import { analyze } from '@storywork/ai-script'
import { describe, expect, it } from 'vitest'

import { aggregateAdoption, measureAdoption } from '../src/adoption.js'
import { compose } from '../src/compose.js'
import { aggregateQuality, measureQuality } from '../src/quality.js'
import type { AdoptionResult, LayoutFormat } from '../src/types.js'

const FORMAT: LayoutFormat = {
  id: 'preset-b5-novel',
  widthMm: 128,
  heightMm: 182,
  dpi: 350,
  bleedMm: 3,
  safeMm: 5,
}

/** 형식별 대표 축약본 — 코퍼스와 같은 병목(장면당 대사 다수)을 재현 */
const SAMPLES: Array<{ name: string; text: string }> = [
  {
    name: 'screenplay',
    text: `S#1. 카페 안 / 낮

민수: 오랜만이야.
지영: 그러게. 몇 년 만이지?
민수: 삼 년.
지영: 그렇게 됐구나.
민수: 여기 그대로네.
지영: 사장님도 그대로셔.

S#2. 카페 창가 / 낮

지영: 요즘은 뭐 해?
민수: 그냥 회사 다녀.
지영: 재밌어?
민수: 재밌을 리가.
지영: 하긴.
`,
  },
  {
    name: 'novel',
    text: `현우는 문을 열고 들어섰다. 카운터 뒤에서 은지가 고개를 들었다.

"왔네." 은지가 말했다.
"응." 현우가 짧게 대답했다.
"뭐 마실래?" 은지가 물었다.
"아무거나." 현우가 자리에 앉았다.
"그런 메뉴 없어." 은지가 웃었다.

창밖으로 비가 내리기 시작했다. 현우는 우산을 두고 왔다는 걸 그제야 깨달았다.

"우산 있어?" 은지가 물었다.
"없어." 현우가 대답했다.
"내 거 빌려줄게." 은지가 말했다.
`,
  },
]

async function measureSample(text: string): Promise<AdoptionResult> {
  const analyzed = await analyze(text, { format: 'auto', llmEnabled: false, maxAlternatives: 0 })
  const recommended = await recommend(analyzed, {
    seed: 0,
    characterMapping: {},
    candidatesPerCharacter: 5,
    llmEnabled: false,
  })
  const composed = await compose(analyzed, recommended, {
    formatId: FORMAT.id,
    format: FORMAT,
    seed: 0,
  })
  return measureAdoption(analyzed, composed)
}

describe('자동배치 채택률 회귀 가드', () => {
  it('측정이 결정론적이다 (같은 입력 → 같은 수치)', async () => {
    const a = await measureSample(SAMPLES[0]?.text ?? '')
    const b = await measureSample(SAMPLES[0]?.text ?? '')
    expect(a.adoptionRate).toBe(b.adoptionRate)
    expect(a.dialogueRetention).toBe(b.dialogueRetention)
    expect(a.blockerCounts).toEqual(b.blockerCounts)
  })

  it('대사 보존율이 목표선(95%) 아래로 떨어지지 않는다', async () => {
    const results: AdoptionResult[] = []
    for (const s of SAMPLES) results.push(await measureSample(s.text))
    const overall = aggregateAdoption(results)
    // LAYOUT-03 이후 실측 1.0. 대사를 버리는 경로가 다시 생기면 여기서 걸린다.
    expect(overall.dialogueRetention).toBeGreaterThanOrEqual(0.95)
  })

  it('채택률이 목표선(60%) 아래로 떨어지지 않는다', async () => {
    const results: AdoptionResult[] = []
    for (const s of SAMPLES) results.push(await measureSample(s.text))
    const overall = aggregateAdoption(results)
    // LAYOUT-03 이후 실측 1.0 (blocker 0). 목표선은 60% 이므로 여유를 두고 가드한다.
    expect(overall.adoptionRate).toBeGreaterThanOrEqual(0.6)
  })

  it('대사가 페이지 밖으로 사라지지 않는다 (구간 합 = 장면 전체)', async () => {
    for (const s of SAMPLES) {
      const r = await measureSample(s.text)
      const total = r.pages.reduce((sum, p) => sum + p.dialogueTotal, 0)
      const placed = r.pages.reduce((sum, p) => sum + p.dialoguePlaced, 0)
      expect(placed).toBe(total)
      expect(r.blockerCounts['dialogue-loss']).toBe(0)
    }
  })

  it('인쇄 사고성 blocker(safe-area·dpi-error)는 0을 유지한다', async () => {
    const results: AdoptionResult[] = []
    for (const s of SAMPLES) results.push(await measureSample(s.text))
    const overall = aggregateAdoption(results)
    // 이 둘은 이미 달성된 품질선 — 회귀하면 인쇄 사고로 직결된다
    expect(overall.blockerCounts['safe-area']).toBe(0)
    expect(overall.blockerCounts['dpi-error']).toBe(0)
  })

  it('페이지가 실제로 생성된다 (파이프라인 무결성)', async () => {
    for (const s of SAMPLES) {
      const r = await measureSample(s.text)
      expect(r.totalPages).toBeGreaterThan(0)
    }
  })
})

// ─────────────────────────────────────────────
// 대사/지문 분리 (SCRIPT-KO-04)
// ─────────────────────────────────────────────

describe('대사/지문 분리 회귀 가드', () => {
  async function composeSample(text: string) {
    const analyzed = await analyze(text, { format: 'auto', llmEnabled: false, maxAlternatives: 0 })
    const recommended = await recommend(analyzed, {
      seed: 0,
      characterMapping: {},
      candidatesPerCharacter: 5,
      llmEnabled: false,
    })
    const composed = await compose(analyzed, recommended, {
      formatId: FORMAT.id,
      format: FORMAT,
      seed: 0,
    })
    return { analyzed, composed }
  }

  it('씬 헤딩은 페이지에 텍스트로 남지 않는다 (장면 속성으로 흡수)', async () => {
    const { analyzed, composed } = await composeSample(SAMPLES[0]?.text ?? '')
    const texts = composed.pages.flatMap((p) =>
      p.fabricJson.layers.map((l) => String((l.data.meta as { text?: string })?.text ?? '')),
    )
    expect(texts.some((t) => t.startsWith('S#'))).toBe(false)
    // 헤딩의 장소/시간대는 장면 메타로 살아 있어야 한다
    expect(analyzed.scenes[0]?.meta.location).toBe('카페 안')
    expect(analyzed.scenes[0]?.meta.timeOfDay).toBe('noon')
  })

  it('서술은 말풍선이 아니라 캡션 레이어로 나간다', async () => {
    const { composed } = await composeSample(SAMPLES[1]?.text ?? '')
    const captions = composed.pages
      .flatMap((p) => p.fabricJson.layers)
      .filter((l) => (l.data.meta as { kind?: string })?.kind === 'caption')

    expect(captions.length).toBeGreaterThan(0)
    for (const c of captions) {
      expect(c.kind).toBe('text')
      // 캡션이 말풍선 레이어로 새면 대사와 뒤섞인다
      expect(c.kind).not.toBe('bubble')
    }
  })

  it('말풍선이 인물 얼굴을 덮지 않는다 (LAYOUT-04 프리셋 수정 회귀 가드)', async () => {
    // preset-1on1-talk 의 bubble-left 가 pose-right 얼굴 위에 있어 157 페이지 전부에서
    // 평균 51.8% 를 덮었다(= clearance 0.48). 슬롯 좌표가 되돌아가면 여기서 걸린다.
    //
    // 하한을 0.8 로 두는 이유: 수정 후 실측은 코퍼스 0.970 · 이 축약본 0.885/0.924 다.
    // 남은 가림은 프리셋이 아니라 **생성 슬롯 격자의 상단 중앙 칸**이 두 인물 얼굴의 안쪽
    // 가장자리를 7~15% 무는 것으로, 슬롯을 5개까지 채우면 피할 자리가 없는 구조적 한계다.
    for (const s of SAMPLES) {
      const { composed } = await composeSample(s.text)
      expect(measureQuality(composed, FORMAT).faceClearance).toBeGreaterThanOrEqual(0.8)
    }
  })

  it('배치 품질 종합이 목표선(70%) 아래로 떨어지지 않는다', async () => {
    // 코퍼스 전체 실측 79.3%(2026-08-07). 축별 값은 docs/eval/layout-quality-2026-08-07.md
    const results = []
    for (const s of SAMPLES) {
      const { composed } = await composeSample(s.text)
      results.push(measureQuality(composed, FORMAT))
    }
    expect(aggregateQuality(results).score).toBeGreaterThanOrEqual(0.7)
  })

  it('인물 없는 서술 페이지의 캡션 묶음이 지면 가운데에 온다 (LAYOUT-06 회귀 가드)', async () => {
    // 재중앙화 전에는 캡션이 생성 격자의 왼쪽 열·하단에 붙어 이런 페이지의 구도 균형이 0.37 이었다
    // (코퍼스 57쪽 실측). compose 끝의 recenterForeground 가 묶음째 가운데로 당긴다.
    const narration = [
      '비가 그친 오후였다. 골목 끝 세탁소 간판에 불이 들어왔다.',
      '건물 사이로 낮게 깔린 구름이 천천히 흘러갔다. 젖은 아스팔트가 번들거렸다.',
      '어디선가 라디오 소리가 희미하게 새어 나왔다.',
    ].join('\n\n')
    const { composed } = await composeSample(narration)
    const quality = measureQuality(composed, FORMAT)
    const poseless = quality.pages.filter(
      (_, i) => !composed.pages[i]?.fabricJson.layers.some((l) => l.kind === 'pose'),
    )
    expect(poseless.length).toBeGreaterThan(0)
    for (const p of poseless) expect(p.balance).toBeGreaterThanOrEqual(0.95)
  })

  it('캡션 레이어 텍스트에 개행이 없다 (PDF drawText 줄간격 함정 회귀 가드)', async () => {
    for (const s of SAMPLES) {
      const { composed } = await composeSample(s.text)
      const captions = composed.pages
        .flatMap((p) => p.fabricJson.layers)
        .filter((l) => (l.data.meta as { kind?: string })?.kind === 'caption')
      for (const c of captions) {
        expect(String(c.fabric['text'] ?? '')).not.toContain('\n')
      }
    }
  })
})
