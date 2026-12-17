/**
 * swap-uploaded-images.ts — 업로드한 사진의 data URL 을 편집기 상태에서도 URL 로 바꾼다
 *
 * 저장 직전 `replaceDataImages` 는 서버로 보내는 사본만 바꾼다. 캔버스 객체·페이지 저장소·로컬 자동저장 초안은
 * data URL 을 그대로 들고 있어 (1) 로컬 초안이 사진 크기만큼 무겁고(2장 ≈ 540KB) (2) 새로고침하면 업로드 캐시가
 * 사라져 다음 저장 때 같은 사진을 다시 올렸다(고아 파일). 업로드에 성공한 사진은 세 곳 모두 URL 로 바꾼다.
 */

import type { Canvas, FabricObject } from 'fabric'
import { FabricImage, Group } from 'fabric'

import { AUTOSAVE_STORAGE_KEY } from '../../../lib/editor/seed'
import { usePageStore } from '../store/usePageStore'

import { replaceSrcInJson } from './image-upload'

/** 페이지 저장소의 모든 페이지 JSON 에서 바꾼다 (바뀐 페이지만 갱신) — 바꾼 페이지 수 */
export function swapImagesInPageStore(map: ReadonlyMap<string, string>): number {
  if (map.size === 0) return 0
  const { project, updatePageJson } = usePageStore.getState()
  if (!project) return 0
  let changed = 0
  project.pages.forEach((page, index) => {
    const next = replaceSrcInJson(page.fabricJson, map)
    if (JSON.stringify(next) !== JSON.stringify(page.fabricJson)) {
      updatePageJson(index, next)
      changed++
    }
  })
  return changed
}

/** 로컬 자동저장 초안(`sw-editor-autosave-v1`)에서 바꾼다 — 바꿨으면 true */
export function swapImagesInAutosaveDraft(
  map: ReadonlyMap<string, string>,
  storage: Pick<Storage, 'getItem' | 'setItem'> = window.localStorage,
): boolean {
  if (map.size === 0) return false
  try {
    const raw = storage.getItem(AUTOSAVE_STORAGE_KEY)
    if (!raw) return false
    const draft: unknown = JSON.parse(raw)
    const next = JSON.stringify(replaceSrcInJson(draft, map))
    if (next === raw) return false
    storage.setItem(AUTOSAVE_STORAGE_KEY, next)
    return true
  } catch (err) {
    console.warn('[swap-uploaded-images] 자동저장 초안 갱신 실패:', err)
    return false
  }
}

function collectImages(objects: FabricObject[], out: FabricImage[]): void {
  for (const obj of objects) {
    if (obj instanceof FabricImage) out.push(obj)
    else if (obj instanceof Group) collectImages(obj.getObjects(), out)
  }
}

/**
 * 캔버스의 사진 객체 src 를 바꾼다 — 바꾼 객체 수.
 * 서버가 재인코딩하며 해상도를 줄였을 수 있어 화면 크기(scaled width/height)를 유지하도록 scale 을 맞춘다.
 * 잘라내기(crop)가 걸린 사진은 해상도가 바뀌면 잘린 영역이 어긋나므로 바꾸지 않는다(data URL 유지).
 * undo 기록에는 남기지 않는다(내용이 같은 사진이므로).
 */
export async function swapImagesOnCanvas(
  canvas: Canvas,
  map: ReadonlyMap<string, string>,
): Promise<number> {
  if (map.size === 0) return 0
  const images: FabricImage[] = []
  collectImages(canvas.getObjects(), images)

  let swapped = 0
  for (const img of images) {
    const url = map.get(img.getSrc())
    if (!url) continue
    // 잘라낸 사진은 잘린 영역 좌표가 원본 해상도 기준이라, 재인코딩으로 해상도가 바뀌면 어긋난다 → 건너뜀
    if ((img.cropX ?? 0) !== 0 || (img.cropY ?? 0) !== 0) continue
    const scaledW = img.getScaledWidth()
    const scaledH = img.getScaledHeight()
    const before = { width: img.width, height: img.height }
    try {
      await img.setSrc(url, { crossOrigin: 'anonymous' })
    } catch (err) {
      console.warn('[swap-uploaded-images] 사진 교체 실패 — data URL 유지:', err)
      continue
    }
    const resized = img.width !== before.width || img.height !== before.height
    if (resized && img.width > 0 && img.height > 0) {
      img.set({ scaleX: scaledW / img.width, scaleY: scaledH / img.height })
    }
    img.setCoords()
    swapped++
  }
  if (swapped > 0) canvas.requestRenderAll()
  return swapped
}
