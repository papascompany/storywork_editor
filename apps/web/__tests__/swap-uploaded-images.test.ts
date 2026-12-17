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
  /** setSrc 를 흉내 — 실제 로딩 없이 해상도만 바꾼다 */
  function image(src: string, size: { width: number; height: number }, extra = {}) {
    const el = document.createElement('img')
    el.src = src
    const img = new FabricImage(el, { width: size.width, height: size.height, ...extra })
    return img
  }
  function fakeCanvas(objects: unknown[]) {
    return {
      getObjects: () => objects,
      requestRenderAll: vi.fn(),
    } as unknown as Canvas & { requestRenderAll: ReturnType<typeof vi.fn> }
  }

  it('올린 사진의 src 를 바꾸고, 해상도가 줄었으면 화면 크기를 유지한다', async () => {
    const img = image(DATA_A, { width: 2000, height: 1000 }, { scaleX: 0.2, scaleY: 0.2 })
    const setSrc = vi.spyOn(img, 'setSrc').mockImplementation(async function (this: FabricImage) {
      this.set({ width: 1000, height: 500 })
    })
    const canvas = fakeCanvas([img])

    expect(await swapImagesOnCanvas(canvas, MAP)).toBe(1)
    expect(setSrc).toHaveBeenCalledWith(URL_A, { crossOrigin: 'anonymous' })
    expect(img.getScaledWidth()).toBeCloseTo(400)
    expect(img.getScaledHeight()).toBeCloseTo(200)
    expect(canvas.requestRenderAll).toHaveBeenCalled()
  })

  it('그룹 안의 사진도 바꾸고, 목록에 없는 사진은 그대로', async () => {
    const inGroup = image(DATA_A, { width: 10, height: 10 })
    const other = image(DATA_B, { width: 10, height: 10 })
    const spyIn = vi.spyOn(inGroup, 'setSrc').mockResolvedValue(undefined)
    const spyOther = vi.spyOn(other, 'setSrc').mockResolvedValue(undefined)

    expect(await swapImagesOnCanvas(fakeCanvas([new Group([inGroup]), other]), MAP)).toBe(1)
    expect(spyIn).toHaveBeenCalled()
    expect(spyOther).not.toHaveBeenCalled()
  })

  it('잘라낸 사진은 바꾸지 않는다(해상도가 바뀌면 잘린 영역이 어긋남)', async () => {
    const cropped = image(DATA_A, { width: 10, height: 10 }, { cropX: 5 })
    const spy = vi.spyOn(cropped, 'setSrc').mockResolvedValue(undefined)
    expect(await swapImagesOnCanvas(fakeCanvas([cropped]), MAP)).toBe(0)
    expect(spy).not.toHaveBeenCalled()
  })

  it('불러오기에 실패하면 data URL 을 유지하고 넘어간다', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const img = image(DATA_A, { width: 10, height: 10 })
    vi.spyOn(img, 'setSrc').mockRejectedValue(new Error('cors'))
    const canvas = fakeCanvas([img])
    expect(await swapImagesOnCanvas(canvas, MAP)).toBe(0)
    expect(canvas.requestRenderAll).not.toHaveBeenCalled()
  })
})
