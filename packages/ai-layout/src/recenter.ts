/**
 * recenter.ts — 전경 묶음 평행이동으로 구도 균형 맞추기 (LAYOUT-07 · LAYOUT-06)
 *
 * 페이지의 전경(배경을 뺀 모든 레이어)을 **같은 거리만큼 함께** 옮겨 면적 가중 무게중심을
 * 지면 가운데로 당긴다. 묶음째 옮기므로 레이어 사이의 상대 배치가 그대로다 — 새 겹침이
 * 생기지 않고, 얼굴 가림·읽기 순서·화자 근접(말풍선이 화자 옆)도 바뀌지 않는다.
 *
 * ## 가장자리 보호 (레이어별)
 * 어떤 레이어도 이동 때문에 **안전선(safe inset) 바깥으로 새로 나가지 않는다**. 레이어마다
 * "가장자리까지 거리 − 안전 여백" 만큼만 그쪽으로 움직일 수 있고, 이미 안전선 밖에 있던
 * 레이어(가장자리까지 꽉 찬 포즈 등)는 그쪽으로 더 가지 못한다. 묶음 여백만 보면 안전선 밖
 * 포즈를 기준으로 말풍선이 재단선 쪽 2mm 까지 밀려났다(실측) — 인쇄에서 글자가 잘린다.
 * 그래서 묶음이 지면을 거의 다 차지하면(인물 2명 대화 등) 거의 움직이지 않는다(가능한 만큼만).
 *
 * 순수 함수(입력 불변) · 결정론.
 */

import type { FabricLayer } from './types.js'

function num(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : 0
}

export interface RecenterAxes {
  /** 가로 이동 허용 */
  x: boolean
  /** 세로 이동 허용 */
  y: boolean
  /** 안전 여백(판형 단위) — 레이어가 이동으로 이 안쪽 띠에 새로 들어가지 않는다. 기본 0 */
  inset?: number
}

/** 의미 없는 미세 이동은 하지 않는다(판형 단위 — mm 판형이면 0.5mm, px 판형이면 0.5px) */
const MIN_SHIFT = 0.5

/** 한 축의 이동 구간 — 레이어마다 가장자리까지 거리에서 안전 여백을 뺀 만큼만(음수면 0) */
interface AxisRange {
  min: number
  max: number
}

function shiftWithin(range: AxisRange, centroid: number, size: number): number {
  const shift = Math.min(Math.max(size / 2 - centroid, range.min), range.max)
  return Math.abs(shift) < MIN_SHIFT ? 0 : shift
}

/**
 * 전경 묶음을 평행이동해 무게중심을 지면 가운데로 당긴다.
 *
 * @param widthMm  판형 폭(판형 단위 — px 판형이면 px)
 * @param heightMm 판형 높이
 */
export function recenterForeground(
  layers: readonly FabricLayer[],
  widthMm: number,
  heightMm: number,
  axes: RecenterAxes,
): FabricLayer[] {
  const inset = Math.max(0, axes.inset ?? 0)
  const xr: AxisRange = { min: -Infinity, max: Infinity }
  const yr: AxisRange = { min: -Infinity, max: Infinity }
  let areaSum = 0
  let cx = 0
  let cy = 0
  for (const l of layers) {
    if (l.kind === 'bg') continue
    const w = num(l.fabric['widthMm'])
    const h = num(l.fabric['heightMm'])
    if (w <= 0 || h <= 0) continue
    const left = num(l.fabric['leftMm'])
    const top = num(l.fabric['topMm'])
    xr.min = Math.max(xr.min, -Math.max(0, left - inset))
    xr.max = Math.min(xr.max, Math.max(0, widthMm - (left + w) - inset))
    yr.min = Math.max(yr.min, -Math.max(0, top - inset))
    yr.max = Math.min(yr.max, Math.max(0, heightMm - (top + h) - inset))
    areaSum += w * h
    cx += (left + w / 2) * w * h
    cy += (top + h / 2) * w * h
  }
  if (areaSum <= 0 || widthMm <= 0 || heightMm <= 0) return [...layers]

  const dx = axes.x ? shiftWithin(xr, cx / areaSum, widthMm) : 0
  const dy = axes.y ? shiftWithin(yr, cy / areaSum, heightMm) : 0
  if (dx === 0 && dy === 0) return [...layers]

  return layers.map((l) => {
    if (l.kind === 'bg' || num(l.fabric['widthMm']) <= 0 || num(l.fabric['heightMm']) <= 0) {
      return l
    }
    return {
      ...l,
      fabric: {
        ...l.fabric,
        leftMm: num(l.fabric['leftMm']) + dx,
        topMm: num(l.fabric['topMm']) + dy,
      },
    }
  })
}
