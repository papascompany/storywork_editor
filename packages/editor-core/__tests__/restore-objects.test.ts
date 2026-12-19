/**
 * 텍스트·말풍선·도형·그룹 복원 (FOLLOWUP-18).
 * 예전 fromJson 은 이미지가 아니면 전부 Rect 로 만들어, 다시 연 작품의 글자가 사라지고 글자색 사각형만 남았다.
 */
import type { PageJsonV1 } from '@storywork/schema/editor'
import { Gradient, Group, Path, Rect, Shadow, Textbox } from 'fabric'
import type { FabricObject } from 'fabric'
import { describe, expect, it } from 'vitest'

import { StoryCanvas } from '../src/canvas/StoryCanvas.js'
import type { Format } from '../src/types.js'

const format: Format = { id: 'b5', widthMm: 128, heightMm: 182, dpi: 300 }

async function reopen(json: PageJsonV1): Promise<{ objects: FabricObject[]; json: PageJsonV1 }> {
  const canvas = new StoryCanvas({ format })
  await canvas.loadJson(json)
  const objects = canvas._fabricCanvas.getObjects()
  const saved = canvas.toJson()
  canvas.dispose()
  return { objects, json: saved }
}

function layerJson(fabric: Record<string, unknown>, kind: string = 'text'): PageJsonV1 {
  return {
    v: 1,
    format,
    layers: [
      {
        id: 'l1',
        kind: kind as PageJsonV1['layers'][number]['kind'],
        data: { locked: false, visible: true },
        fabric,
      },
    ],
  }
}

describe('복원 — 텍스트', () => {
  it('편집기에서 만든 텍스트는 글자와 서식이 그대로 돌아온다', async () => {
    const canvas = new StoryCanvas({ format })
    canvas.addObject(
      { kind: 'text' },
      new Textbox('안녕 세상\n둘째 줄', {
        left: 100,
        top: 100,
        width: 300,
        fontSize: 40,
        fontFamily: 'Pretendard',
        fontWeight: 'bold',
        charSpacing: 120,
        lineHeight: 1.6,
        textAlign: 'center',
        underline: true,
        styles: { 0: { 0: { fill: '#0000ff', fontSize: 60 } } },
        shadow: new Shadow({ color: '#000', blur: 6, offsetX: 2, offsetY: 3 }),
        fill: new Gradient({
          type: 'linear',
          coords: { x1: 0, y1: 0, x2: 300, y2: 0 },
          colorStops: [
            { offset: 0, color: '#f00' },
            { offset: 1, color: '#00f' },
          ],
        }),
      }),
    )
    const saved = canvas.toJson()
    canvas.dispose()

    const { objects, json } = await reopen(saved)
    const text = objects[0] as unknown as Textbox
    expect(text.type).toBe('textbox')
    expect(text.text).toBe('안녕 세상\n둘째 줄')
    // 다시 저장해도 저장본과 fabric 속성이 하나도 다르지 않다
    expect(json.layers[0]?.fabric).toEqual(saved.layers[0]?.fabric)
  })

  it('자동 배치 텍스트(px 너비 없이 mm 만)는 mm 너비의 텍스트 상자로, 한글 음절 줄바꿈으로 열린다', async () => {
    const { objects } = await reopen(
      layerJson({
        type: 'textbox',
        leftMm: 10,
        topMm: 20,
        widthMm: 100,
        heightMm: 8,
        scaleX: 1,
        scaleY: 1,
        text: '그날 밤, 비가 내렸다.',
        fontSize: 14,
        fill: '#000000',
        zIndex: 5,
      }),
    )
    const text = objects[0] as unknown as Textbox
    expect(text.type).toBe('textbox')
    expect(text.text).toBe('그날 밤, 비가 내렸다.')
    expect(text.width).toBeCloseTo((100 * 300) / 25.4, 3)
    expect(text.left).toBeCloseTo((10 * 300) / 25.4, 3)
    expect(text.splitByGrapheme).toBe(true)
    expect((text as unknown as { zIndex?: unknown }).zIndex).toBeUndefined()
  })

  it('잠긴 텍스트는 선택되지 않고, 레이어 id·kind 가 유지된다', async () => {
    const json = layerJson({
      type: 'textbox',
      leftMm: 0,
      topMm: 0,
      widthMm: 50,
      heightMm: 10,
      text: '잠김',
    })
    const layer = json.layers[0]
    if (layer) layer.data.locked = true
    const { objects, json: saved } = await reopen(json)
    expect(objects[0]?.selectable).toBe(false)
    expect(objects[0]?.evented).toBe(false)
    expect(saved.layers[0]?.id).toBe('l1')
    expect(saved.layers[0]?.kind).toBe('text')
  })
})

describe('복원 — 도형·그룹', () => {
  it('사각형의 둥근 모서리·점선·합성 방식이 돌아온다', async () => {
    const canvas = new StoryCanvas({ format })
    canvas.addObject(
      { kind: 'decoration' },
      new Rect({
        left: 10,
        top: 10,
        width: 50,
        height: 50,
        rx: 8,
        ry: 8,
        strokeDashArray: [4, 2],
        globalCompositeOperation: 'multiply',
      }),
    )
    const saved = canvas.toJson()
    canvas.dispose()
    const { json } = await reopen(saved)
    expect(json.layers[0]?.fabric).toEqual(saved.layers[0]?.fabric)
  })

  it('말풍선 그룹(본체 path + 글자)이 그룹째, 말풍선 표식과 함께 돌아온다', async () => {
    const canvas = new StoryCanvas({ format })
    const body = new Path('M 0 0 L 180 0 L 180 90 L 0 90 Z', { fill: '#ffffff', stroke: '#111111' })
    const label = new Textbox('뭐라고?', { left: 10, top: 10, width: 160, fontSize: 20 })
    const bubble = new Group([body, label], { left: 200, top: 300 })
    ;(bubble as unknown as { _bubbleMeta: unknown })._bubbleMeta = {
      shape: 'rounded-rect',
      targetId: null,
      tailOpts: {},
    }
    canvas.addObject({ kind: 'speech-bubble' }, bubble)
    const saved = canvas.toJson()
    canvas.dispose()

    const { objects, json } = await reopen(saved)
    const group = objects[0] as unknown as Group
    expect(group.type).toBe('group')
    const children = group.getObjects()
    expect(children.map((c) => c.type)).toEqual(['path', 'textbox'])
    expect((children[1] as unknown as Textbox).text).toBe('뭐라고?')
    expect((group as unknown as { _bubbleMeta?: unknown })._bubbleMeta).toEqual({
      shape: 'rounded-rect',
      targetId: null,
      tailOpts: {},
    })
    expect(json.layers[0]?.fabric).toEqual(saved.layers[0]?.fabric)
  })
})

describe('복원 — 허용하지 않는 저장본', () => {
  it('모르는 type 은 되살리지 않고 사각형으로 대신한다', async () => {
    const { objects } = await reopen(
      layerJson(
        { type: 'Evil', leftMm: 0, topMm: 0, widthMm: 10, heightMm: 10, fill: '#123456' },
        'decoration',
      ),
    )
    expect(objects[0]?.type).toBe('rect')
    expect(objects[0]?.fill).toBe('#123456')
  })

  it('원형 키(__proto__)는 객체에 넣지 않는다', async () => {
    const fabric = JSON.parse(
      '{"type":"textbox","leftMm":0,"topMm":0,"widthMm":50,"heightMm":10,"text":"가","__proto__":{"render":1},"styles":{"__proto__":{"x":1}}}',
    ) as Record<string, unknown>
    const { objects } = await reopen(layerJson(fabric))
    const text = objects[0] as unknown as Textbox
    expect(text.type).toBe('textbox')
    expect(Object.getPrototypeOf(text)).toBe(Textbox.prototype)
    expect(typeof text.render).toBe('function')
  })

  it('그룹 안에 모르는 type 이 있으면 그룹 전체를 되살리지 않는다', async () => {
    const { objects } = await reopen(
      layerJson(
        {
          type: 'Group',
          leftMm: 0,
          topMm: 0,
          widthMm: 10,
          heightMm: 10,
          objects: [{ type: 'Rect', width: 5, height: 5 }, { type: 'Evil' }],
        },
        'decoration',
      ),
    )
    expect(objects[0]?.type).toBe('rect')
  })
})
