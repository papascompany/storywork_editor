/**
 * swap-uploaded-images — 저장 중 올린 사진의 data URL 을 편집기 상태(페이지 저장소·로컬 초안·캔버스)에서도
 * URL 로 바꾸는지. 바꾸지 않으면 로컬 초안이 무겁고 새로고침 뒤 같은 사진을 다시 올린다.
 */

import type { Canvas } from 'fabric'
import { FabricImage, Group } from 'fabric'
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  swapImagesInAutosaveDraft,
  swapImagesInPageStore,
  swapImagesOnCanvas,
} from '../components/editor/hooks/swap-uploaded-images'
import type { ProjectData } from '../components/editor/store/usePageStore'
import { usePageStore } from '../components/editor/store/usePageStore'
import { AUTOSAVE_STORAGE_KEY } from '../lib/editor/seed'

const DATA_A = 'data:image/png;base64,AAAA'
const DATA_B = 'data:image/png;base64,BBBB'
const URL_A = 'https://cdn.example/user-images/u1/a.png'
const MAP: ReadonlyMap<string, string> = new Map([[DATA_A, URL_A]])

const imagePage = (src: string) => ({ objects: [{ type: 'Image', src, left: 10 }] })

describe('swapImagesInAutosaveDraft', () => {
  function fakeStorage(initial: string | null) {
    let value = initial
    return {
      getItem: vi.fn(() => value),
      setItem: vi.fn((_k: string, v: string) => {
        value = v
      }),
      get value() {
        return value
      },
    }
  }

  it('초안 안의 올린 사진만 URL 로 바꾼다', () => {
    const storage = fakeStorage(
      JSON.stringify({ page: { objects: [imagePage(DATA_A), imagePage(DATA_B)] } }),
    )
    expect(swapImagesInAutosaveDraft(MAP, storage)).toBe(true)
    expect(storage.setItem).toHaveBeenCalledWith(AUTOSAVE_STORAGE_KEY, expect.any(String))
    expect(storage.value).toContain(URL_A)
    expect(storage.value).not.toContain(DATA_A)
    expect(storage.value).toContain(DATA_B) // 올리지 못한 사진은 그대로
  })

  it('바꿀 것이 없거나 초안이 없으면 쓰지 않는다', () => {
    const none = fakeStorage(JSON.stringify(imagePage(DATA_B)))
    expect(swapImagesInAutosaveDraft(MAP, none)).toBe(false)
    expect(none.setItem).not.toHaveBeenCalled()
    expect(swapImagesInAutosaveDraft(MAP, fakeStorage(null))).toBe(false)
  })

  it('깨진 초안이어도 던지지 않는다', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(swapImagesInAutosaveDraft(MAP, fakeStorage('{not json'))).toBe(false)
  })
})

describe('swapImagesInPageStore', () => {
  afterEach(() => usePageStore.setState({ project: null }))

  it('모든 페이지에서 바꾸고, 바뀐 페이지만 갱신한다', () => {
    usePageStore.setState({
      project: {
        id: 'local',
        title: '작품',
        formatId: 'preset:b5-novel',
        pages: [
          { id: 'p0', index: 0, fabricJson: imagePage(DATA_A) },
          { id: 'p1', index: 1, fabricJson: imagePage(DATA_B) },
          { id: 'p2', index: 2, fabricJson: imagePage(DATA_A) },
        ],
      } as unknown as ProjectData,
    })
    expect(swapImagesInPageStore(MAP)).toBe(2)
    const pages = usePageStore.getState().project?.pages ?? []
    expect(JSON.stringify(pages[0]?.fabricJson)).toContain(URL_A)
    expect(JSON.stringify(pages[1]?.fabricJson)).toContain(DATA_B)
    expect(JSON.stringify(pages[2]?.fabricJson)).toContain(URL_A)
  })

  it('작품이 없으면 0', () => {
    expect(swapImagesInPageStore(MAP)).toBe(0)
  })
})

describe('swapImagesOnCanvas', () => {
  /**
   * fabric 사진 객체 + setSrc 흉내 — 실제 로딩 없이 fabric 처럼 원본 크기를 바꾸고
   * width/height 를 새 원본 크기로 되돌린다(cropX/cropY 는 그대로)
   */
  function image(
    src: string,
    natural: { width: number; height: number },
    extra: Record<string, number> = {},
    after?: { width: number; height: number },
  ) {
    const el = document.createElement('img')
    el.src = src
    const img = new FabricImage(el, { width: natural.width, height: natural.height, ...extra })
    let current = natural
    vi.spyOn(img, 'getOriginalSize').mockImplementation(() => current)
    const setSrc = vi.spyOn(img, 'setSrc').mockImplementation(async function (this: FabricImage) {
      current = after ?? natural
      this.set({ width: current.width, height: current.height })
    })
    return { img, setSrc }
  }
  function fakeCanvas(objects: unknown[]) {
    return {
      getObjects: () => objects,
      requestRenderAll: vi.fn(),
    } as unknown as Canvas & { requestRenderAll: ReturnType<typeof vi.fn> }
  }

  it('올린 사진의 src 를 바꾸고, 해상도가 줄었으면 화면 크기를 유지한다', async () => {
    const { img, setSrc } = image(
      DATA_A,
      { width: 2000, height: 1000 },
      { scaleX: 0.2, scaleY: 0.2 },
      { width: 1000, height: 500 },
    )
    const canvas = fakeCanvas([img])

    expect(await swapImagesOnCanvas(canvas, MAP)).toBe(1)
    expect(setSrc).toHaveBeenCalledWith(URL_A, { crossOrigin: 'anonymous' })
    expect(img.width).toBe(1000)
    expect(img.getScaledWidth()).toBeCloseTo(400)
    expect(img.getScaledHeight()).toBeCloseTo(200)
    expect(canvas.requestRenderAll).toHaveBeenCalled()
  })

  it('잘라낸 사진은 잘린 영역을 새 해상도로 환산해 같은 부분·같은 크기로 보인다', async () => {
    // 원본 2000×1000 에서 (400,200) 부터 1000×500 을 잘라 0.3 배로 표시 → 화면 300×150
    const { img } = image(
      DATA_A,
      { width: 2000, height: 1000 },
      { cropX: 400, cropY: 200, width: 1000, height: 500, scaleX: 0.3, scaleY: 0.3 },
      { width: 1000, height: 500 },
    )
    img.set({ width: 1000, height: 500 }) // 생성자 옵션 순서와 무관하게 잘린 크기로
    expect(await swapImagesOnCanvas(fakeCanvas([img]), MAP)).toBe(1)
    expect(img.cropX).toBeCloseTo(200)
    expect(img.cropY).toBeCloseTo(100)
    expect(img.width).toBeCloseTo(500)
    expect(img.height).toBeCloseTo(250)
    expect(img.getScaledWidth()).toBeCloseTo(300)
    expect(img.getScaledHeight()).toBeCloseTo(150)
  })

  it('해상도가 같으면 잘린 영역을 그대로 둔다', async () => {
    const { img } = image(DATA_A, { width: 800, height: 600 }, { cropX: 100, cropY: 50 })
    img.set({ width: 400, height: 300 })
    expect(await swapImagesOnCanvas(fakeCanvas([img]), MAP)).toBe(1)
    expect(img.cropX).toBe(100)
    expect(img.cropY).toBe(50)
    expect(img.width).toBe(400)
    expect(img.height).toBe(300)
  })

  it('그룹 안의 사진도 바꾸고, 목록에 없는 사진은 그대로', async () => {
    const inGroup = image(DATA_A, { width: 10, height: 10 })
    const other = image(DATA_B, { width: 10, height: 10 })

    expect(await swapImagesOnCanvas(fakeCanvas([new Group([inGroup.img]), other.img]), MAP)).toBe(1)
    expect(inGroup.setSrc).toHaveBeenCalled()
    expect(other.setSrc).not.toHaveBeenCalled()
  })

  it('불러오기에 실패하면 data URL 을 유지하고 넘어간다', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { img, setSrc } = image(DATA_A, { width: 10, height: 10 })
    setSrc.mockRejectedValue(new Error('cors'))
    const canvas = fakeCanvas([img])
    expect(await swapImagesOnCanvas(canvas, MAP)).toBe(0)
    expect(canvas.requestRenderAll).not.toHaveBeenCalled()
  })
})
