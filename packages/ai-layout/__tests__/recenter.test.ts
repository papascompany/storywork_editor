/**
 * recenter.test.ts — 전경 묶음 평행이동 (LAYOUT-06)
 *
 * 1. 묶음째 옮겨 상대 배치를 보존한다
 * 2. 레이어마다 안전선 밖으로 새로 나가지 않는다(이미 밖이면 그쪽으로 더 가지 않는다)
 * 3. 허용 축만 움직이고, 배경은 그대로다
 */

import { describe, expect, it } from 'vitest'

import { recenterForeground } from '../src/recenter.js'
import type { FabricLayer } from '../src/types.js'

const W = 128
const H = 182

function layer(kind: string, x: number, y: number, w: number, h: number): FabricLayer {
  return {
    id: `${kind}-${x}-${y}`,
    kind,
    data: { locked: false, visible: true },
    fabric: { type: 'rect', leftMm: x, topMm: y, widthMm: w, heightMm: h },
  } as FabricLayer
}

function rect(l: FabricLayer | undefined): [number, number] {
  return [Number(l?.fabric['leftMm']), Number(l?.fabric['topMm'])]
}

describe('recenterForeground', () => {
  it('좌하단 캡션 묶음을 가운데로 옮기고, 상대 배치는 그대로다', () => {
    const input = [
      layer('bg', 0, 0, W, H),
      layer('text', 5, 107, 50, 9),
      layer('text', 5, 116, 50, 9),
    ]
    const out = recenterForeground(input, W, H, { x: true, y: true, inset: 5 })
    const [x1, y1] = rect(out[1])
    const [x2, y2] = rect(out[2])
    expect(x1 + 25).toBeCloseTo(W / 2) // 묶음 가로 중심 = 지면 중심
    expect(y1 + 9).toBeCloseTo(H / 2) // 묶음(높이 18) 세로 중심 = 지면 중심
    expect([x2 - x1, y2 - y1]).toEqual([0, 9]) // 상대 배치 보존
    expect(out[0]).toBe(input[0]) // 배경은 그대로
  })

  it('레이어가 안전선 밖으로 새로 나가지 않는다 — 가능한 만큼만 옮긴다', () => {
    // 왼쪽 포즈(안전선 밖 2.56mm) + 오른쪽 말풍선(가장자리 7mm) → 오른쪽으로 2mm 만 갈 수 있다
    const input = [layer('pose', 2.56, 18, 56, 146), layer('bubble', 66, 113, 55, 51)]
    const out = recenterForeground(input, W, H, { x: true, y: false, inset: 5 })
    const [bx] = rect(out[1])
    expect(bx).toBeCloseTo(68) // 128 - 55 - 5
    expect(W - (bx + 55)).toBeGreaterThanOrEqual(5 - 1e-9)
  })

  it('이미 안전선 밖인 레이어는 그쪽으로 더 가지 않는다', () => {
    const input = [layer('pose', 2, 18, 40, 146)] // 왼쪽 가장자리 2mm — 무게중심이 왼쪽
    const out = recenterForeground(input, W, H, { x: true, y: false, inset: 5 })
    expect(rect(out[0])[0]).toBeCloseTo(W / 2 - 20) // 오른쪽(안쪽)으로는 간다
    const right = [layer('pose', 86, 18, 40, 146)] // 오른쪽 가장자리 2mm
    const back = recenterForeground(right, W, H, { x: true, y: false, inset: 5 })
    expect(rect(back[0])[0]).toBeCloseTo(W / 2 - 20)
    const wide = [layer('pose', 2, 18, 124, 146)] // 양쪽 다 밖 — 움직일 수 없다
    expect(recenterForeground(wide, W, H, { x: true, y: false, inset: 5 })).toEqual(wide)
  })

  it('허용하지 않은 축은 움직이지 않고, 미세 이동(0.5 미만)은 하지 않는다', () => {
    const input = [layer('text', 5, 150, 50, 9)]
    const out = recenterForeground(input, W, H, { x: true, y: false, inset: 5 })
    expect(rect(out[0])[1]).toBe(150)
    const nearly = [layer('text', W / 2 - 25 + 0.3, 80, 50, 9)]
    expect(recenterForeground(nearly, W, H, { x: true, y: false })).toEqual(nearly)
  })

  it('전경이 없으면 그대로', () => {
    const input = [layer('bg', 0, 0, W, H)]
    expect(recenterForeground(input, W, H, { x: true, y: true })).toEqual(input)
  })
})
