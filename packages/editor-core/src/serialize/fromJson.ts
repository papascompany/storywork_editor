import { parsePageJson } from '@storywork/schema/editor'
import type { LayerJson, PageJsonV1 } from '@storywork/schema/editor'
import { FabricImage, Rect, Group } from 'fabric'
import type { FabricObject } from 'fabric'

import { mmToPx } from '../canvas/coords.js'
import { layerKindToKind } from '../data/object-meta.js'
import type { ObjectData, ObjectKind } from '../types.js'

/** 이미지를 불러오지 못했을 때 그 자리에 두는 사각형 색 */
export const IMAGE_PLACEHOLDER_FILL = 'rgba(148,163,184,0.35)'

/**
 * PageJsonV1 → fabric 객체 배열.
 * 반환된 객체들은 Canvas.add() 로 추가한다.
 *
 * 계약:
 * - mm 좌표 → px 변환 후 fabric 에 적용
 * - id, kind, resourceId, slotId, locked, meta 복원
 */
export async function deserializeFromJson(
  json: unknown,
  dpi: number,
): Promise<{ objects: FabricObject[]; json: PageJsonV1 }> {
  const validated = parsePageJson(json)
  const objects = await Promise.all(
    validated.layers.map((layer) => layerToFabricObject(layer, dpi)),
  )
  return {
    objects: objects.filter((o): o is FabricObject => o !== null),
    json: validated,
  }
}

/**
 * 사진의 scale. 보통은 저장된 scaleX/Y 그대로다. 다만 편집기가 저장한 사진(toJson 이 저장 당시 픽셀 width/height 를
 * 함께 기록)인데 지금 불러온 파일의 해상도가 다르면 — 업로드 때 서버가 긴 변 4096px 로 줄이거나 4MB 초과라
 * 클라이언트가 줄인 경우 — 저장된 scale 로는 화면 크기가 달라지므로 저장 당시 화면 크기가 되게 맞춘다.
 * 픽셀 크기가 기록되지 않은 레이어(자동 배치 포즈 등)는 건드리지 않는다.
 */
export function imageScaleFor(
  loaded: { width: number; height: number },
  saved: { width?: unknown; height?: unknown },
  scaleX: number,
  scaleY: number,
): { scaleX: number; scaleY: number } {
  const w = saved.width
  const h = saved.height
  if (typeof w !== 'number' || typeof h !== 'number' || w <= 0 || h <= 0) return { scaleX, scaleY }
  if (loaded.width <= 0 || loaded.height <= 0) return { scaleX, scaleY }
  if (loaded.width === w && loaded.height === h) return { scaleX, scaleY }
  return { scaleX: (w * scaleX) / loaded.width, scaleY: (h * scaleY) / loaded.height }
}

async function layerToFabricObject(layer: LayerJson, dpi: number): Promise<FabricObject | null> {
  const fabricDef = layer.fabric

  // mm 좌표 → px 복원
  const leftMm = typeof fabricDef['leftMm'] === 'number' ? fabricDef['leftMm'] : 0
  const topMm = typeof fabricDef['topMm'] === 'number' ? fabricDef['topMm'] : 0
  const widthMm = typeof fabricDef['widthMm'] === 'number' ? fabricDef['widthMm'] : 100
  const heightMm = typeof fabricDef['heightMm'] === 'number' ? fabricDef['heightMm'] : 100

  const scaleX = typeof fabricDef['scaleX'] === 'number' ? fabricDef['scaleX'] : 1
  const scaleY = typeof fabricDef['scaleY'] === 'number' ? fabricDef['scaleY'] : 1

  const kind = layerKindToKind[layer.kind] ?? 'decoration'

  const objectData: ObjectData = {
    id: layer.id,
    kind: kind as ObjectKind,
    resourceId: layer.data.resourceId,
    slotId: layer.data.slotId,
    locked: layer.data.locked,
    meta: layer.data.meta,
  }

  if (layer.kind === 'group' && Array.isArray(layer.children)) {
    // 재귀적으로 하위 객체 복원
    const children = await Promise.all(
      layer.children.map((child) => layerToFabricObject(child, dpi)),
    )
    const validChildren = children.filter((c): c is FabricObject => c !== null)
    const group = new Group(validChildren, {
      left: mmToPx(leftMm, dpi),
      top: mmToPx(topMm, dpi),
      scaleX,
      scaleY,
      angle: typeof fabricDef['angle'] === 'number' ? fabricDef['angle'] : 0,
      visible: typeof fabricDef['visible'] === 'boolean' ? fabricDef['visible'] : true,
      selectable: !objectData.locked,
      evented: !objectData.locked,
    })
    // @ts-expect-error fabric data property
    group.data = objectData
    return group
  }

  // fabric v6 은 type 을 'Image' 로 직렬화한다 (v5 이전은 'image') — 대소문자 무시
  const fabricType = typeof fabricDef['type'] === 'string' ? fabricDef['type'].toLowerCase() : ''
  // 이전에 로드 실패로 자리표시 Rect 가 됐던 이미지는 meta.src 에 원래 주소가 남아 있다
  const metaSrc = typeof objectData.meta?.['src'] === 'string' ? objectData.meta['src'] : ''
  const src = typeof fabricDef['src'] === 'string' && fabricDef['src'] ? fabricDef['src'] : metaSrc
  const isImage = fabricType === 'image' || kind === 'pose' || metaSrc !== ''

  if (isImage && src) {
    try {
      const img = await FabricImage.fromURL(src, { crossOrigin: 'anonymous' })
      img.set({
        left: mmToPx(leftMm, dpi),
        top: mmToPx(topMm, dpi),
        ...imageScaleFor(img, fabricDef, scaleX, scaleY),
        angle: typeof fabricDef['angle'] === 'number' ? fabricDef['angle'] : 0,
        opacity: typeof fabricDef['opacity'] === 'number' ? fabricDef['opacity'] : 1,
        flipX: typeof fabricDef['flipX'] === 'boolean' ? fabricDef['flipX'] : false,
        flipY: typeof fabricDef['flipY'] === 'boolean' ? fabricDef['flipY'] : false,
        visible: typeof fabricDef['visible'] === 'boolean' ? fabricDef['visible'] : true,
        selectable: !objectData.locked,
        evented: !objectData.locked,
      })
      // @ts-expect-error fabric data property
      img.data = objectData
      return img
    } catch {
      console.warn(`[editor-core] 이미지 복원 실패 (src=${src.slice(0, 60)}...) → 자리표시 Rect`)
      // 다시 저장해도 사진 주소가 사라지지 않도록 meta.src 에 보존한다 (다음 복원 때 재시도, PDF 도 meta.src 를 읽는다).
      // fabric Image 의 기본 fill(rgb(0,0,0))을 물려받으면 검은 사각형이 되므로 옅은 회색으로 표시한다.
      const placeholder = new Rect({
        left: mmToPx(leftMm, dpi),
        top: mmToPx(topMm, dpi),
        width: mmToPx(widthMm, dpi) / scaleX,
        height: mmToPx(heightMm, dpi) / scaleY,
        scaleX,
        scaleY,
        angle: typeof fabricDef['angle'] === 'number' ? fabricDef['angle'] : 0,
        visible: typeof fabricDef['visible'] === 'boolean' ? fabricDef['visible'] : true,
        selectable: !objectData.locked,
        evented: !objectData.locked,
        fill: IMAGE_PLACEHOLDER_FILL,
        strokeWidth: 0,
      })
      // @ts-expect-error fabric data property
      placeholder.data = { ...objectData, meta: { ...objectData.meta, src } }
      return placeholder
    }
  }

  // 기본 Rect 로 복원 (배경, 도형 등)
  const obj = new Rect({
    left: mmToPx(leftMm, dpi),
    top: mmToPx(topMm, dpi),
    width: mmToPx(widthMm, dpi) / scaleX,
    height: mmToPx(heightMm, dpi) / scaleY,
    scaleX,
    scaleY,
    angle: typeof fabricDef['angle'] === 'number' ? fabricDef['angle'] : 0,
    opacity: typeof fabricDef['opacity'] === 'number' ? fabricDef['opacity'] : 1,
    flipX: typeof fabricDef['flipX'] === 'boolean' ? fabricDef['flipX'] : false,
    flipY: typeof fabricDef['flipY'] === 'boolean' ? fabricDef['flipY'] : false,
    visible: typeof fabricDef['visible'] === 'boolean' ? fabricDef['visible'] : true,
    selectable: !objectData.locked,
    evented: !objectData.locked,
    fill: typeof fabricDef['fill'] === 'string' ? fabricDef['fill'] : 'transparent',
    stroke: typeof fabricDef['stroke'] === 'string' ? fabricDef['stroke'] : '',
    strokeWidth: typeof fabricDef['strokeWidth'] === 'number' ? fabricDef['strokeWidth'] : 0,
  })

  // @ts-expect-error fabric data property
  obj.data = objectData
  return obj
}
