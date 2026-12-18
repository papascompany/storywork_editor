/**
 * 이미지 레이어 복원 회귀 테스트.
 *
 * fabric v6 은 이미지 type 을 'Image' 로 직렬화한다. 복원 쪽이 소문자 'image' 만 보던 탓에
 * 사용자가 드롭한 사진(kind=prop)이 검은 Rect 로 바뀌고, 다시 저장되면 사진 주소가 사라졌다.
 */
import type { LayerJson } from '@storywork/schema/editor'
import { FabricImage } from 'fabric'
import type { FabricObject } from 'fabric'
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  deserializeFromJson,
  IMAGE_PLACEHOLDER_FILL,
  imageScaleFor,
} from '../src/serialize/fromJson.js'

const SRC = 'https://example.supabase.co/storage/v1/object/public/user-images/u1/a.png'

function page(layers: LayerJson[]) {
  return { v: 1, format: { id: 'b5', widthMm: 182, heightMm: 257, dpi: 150 }, layers }
}

function imageLayer(
  kind: LayerJson['kind'],
  fabric: Record<string, unknown>,
  meta?: Record<string, unknown>,
): LayerJson {
  return {
    id: `${kind}-1`,
    kind,
    data: { locked: false, visible: true, ...(meta ? { meta } : {}) },
    fabric: {
      leftMm: 10,
      topMm: 20,
      widthMm: 50,
      heightMm: 40,
      scaleX: 0.5,
      scaleY: 0.5,
      ...fabric,
    },
  } as LayerJson
}

function fakeImage(width = 300, height = 150): FabricImage {
  const el = document.createElement('canvas')
  el.width = width
  el.height = height
  return new FabricImage(el)
}

function dataOf(obj: FabricObject | undefined): { id?: string; meta?: Record<string, unknown> } {
  return (obj as unknown as { data?: { id?: string; meta?: Record<string, unknown> } }).data ?? {}
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('이미지 레이어 복원', () => {
  it('드롭한 사진(prop, type=Image)을 이미지로 복원한다', async () => {
    const spy = vi.spyOn(FabricImage, 'fromURL').mockResolvedValue(fakeImage())
    const { objects } = await deserializeFromJson(
      page([imageLayer('prop', { type: 'Image', src: SRC, fill: 'rgb(0,0,0)' })]),
      150,
    )
    expect(spy).toHaveBeenCalledWith(SRC, { crossOrigin: 'anonymous' })
    expect(objects[0]).toBeInstanceOf(FabricImage)
    expect(dataOf(objects[0]).id).toBe('prop-1')
  })

  it('이전 형식(type=image)도 그대로 복원한다', async () => {
    const spy = vi.spyOn(FabricImage, 'fromURL').mockResolvedValue(fakeImage())
    await deserializeFromJson(page([imageLayer('decoration', { type: 'image', src: SRC })]), 150)
    expect(spy).toHaveBeenCalledTimes(1)
  })

  it('불러오기 실패 시 검은색이 아닌 자리표시로 두고 meta.src 에 주소를 남긴다', async () => {
    vi.spyOn(FabricImage, 'fromURL').mockRejectedValue(new Error('404'))
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { objects } = await deserializeFromJson(
      page([imageLayer('prop', { type: 'Image', src: SRC, fill: 'rgb(0,0,0)' }, { note: 'x' })]),
      150,
    )
    const obj = objects[0]
    expect(obj).not.toBeInstanceOf(FabricImage)
    expect(obj?.fill).toBe(IMAGE_PLACEHOLDER_FILL)
    expect(dataOf(obj).meta).toEqual({ note: 'x', src: SRC })
  })

  it('자리표시로 저장됐던 레이어는 다음 복원 때 meta.src 로 다시 불러온다', async () => {
    const spy = vi.spyOn(FabricImage, 'fromURL').mockResolvedValue(fakeImage())
    const { objects } = await deserializeFromJson(
      page([imageLayer('prop', { type: 'Rect', fill: IMAGE_PLACEHOLDER_FILL }, { src: SRC })]),
      150,
    )
    expect(spy).toHaveBeenCalledWith(SRC, { crossOrigin: 'anonymous' })
    expect(objects[0]).toBeInstanceOf(FabricImage)
  })

  it('주소가 없는 일반 도형은 Rect 와 원래 색을 유지한다', async () => {
    const spy = vi.spyOn(FabricImage, 'fromURL')
    const { objects } = await deserializeFromJson(
      page([imageLayer('bg', { type: 'Rect', fill: '#ffeecc' })]),
      150,
    )
    expect(spy).not.toHaveBeenCalled()
    expect(objects[0]?.fill).toBe('#ffeecc')
  })
})

describe('사진 해상도가 바뀐 경우 화면 크기 유지', () => {
  it('저장 당시 픽셀 크기와 같으면 저장된 scale 그대로', () => {
    expect(
      imageScaleFor({ width: 2000, height: 1000 }, { width: 2000, height: 1000 }, 0.2, 0.2),
    ).toEqual({
      scaleX: 0.2,
      scaleY: 0.2,
    })
  })

  it('해상도가 줄었으면 저장 당시 화면 크기가 되게 scale 을 키운다', () => {
    const s = imageScaleFor({ width: 1500, height: 750 }, { width: 2000, height: 1000 }, 0.2, 0.2)
    expect(s.scaleX * 1500).toBeCloseTo(400)
    expect(s.scaleY * 750).toBeCloseTo(200)
  })

  it('픽셀 크기가 기록되지 않은 레이어(자동 배치 포즈 등)는 건드리지 않는다', () => {
    expect(imageScaleFor({ width: 1500, height: 750 }, {}, 1, 1)).toEqual({ scaleX: 1, scaleY: 1 })
  })

  it('복원 경로에 적용된다', async () => {
    vi.spyOn(FabricImage, 'fromURL').mockResolvedValue(fakeImage(150, 75))
    const { objects } = await deserializeFromJson(
      page([imageLayer('prop', { type: 'Image', src: SRC, width: 300, height: 150 })]),
      150,
    )
    const img = objects[0] as FabricImage
    expect(img.getScaledWidth()).toBeCloseTo(150) // 300 × 0.5
    expect(img.getScaledHeight()).toBeCloseTo(75)
  })
})
