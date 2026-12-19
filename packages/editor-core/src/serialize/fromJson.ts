import { parsePageJson } from '@storywork/schema/editor'
import type { LayerJson, PageJsonV1 } from '@storywork/schema/editor'
import { FabricImage, Rect, Group, util } from 'fabric'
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

  // 텍스트·말풍선·도형·그룹은 저장된 fabric 속성 그대로 되살린다 (FOLLOWUP-18).
  // 예전엔 이미지가 아니면 전부 Rect 로 만들어 글자가 사라지고 글자색으로 칠한 사각형만 남았다.
  if (isRestorableDef(fabricDef, 0)) {
    const restored = await enlivenLayer(fabricDef, dpi, {
      leftMm,
      topMm,
      widthMm,
      heightMm,
      scaleX,
      scaleY,
    })
    if (restored) {
      restored.set({ selectable: !objectData.locked, evented: !objectData.locked })
      // @ts-expect-error fabric data property
      restored.data = objectData
      return restored
    }
  }

  // 기본 Rect 로 복원 (배경, type 을 모르는 레이어)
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

// ─────────────────────────────────────────────
// 저장된 fabric 속성으로 객체 되살리기 (FOLLOWUP-18)
// ─────────────────────────────────────────────

/** type 으로 되살리는 fabric 클래스 — 이미지는 위의 전용 경로(주소 보존·자리표시)를 탄다 */
const RESTORABLE_TYPES = new Set([
  'textbox',
  'i-text',
  'itext',
  'text',
  'rect',
  'circle',
  'ellipse',
  'triangle',
  'line',
  'polyline',
  'polygon',
  'path',
  'group',
])

const TEXT_TYPES = new Set(['textbox', 'i-text', 'itext', 'text'])

/** 그룹 안에 들어 있을 수 있는 것 — 말풍선(path+textbox)·사용자 그룹(포즈 포함) */
const CHILD_TYPES = new Set([...RESTORABLE_TYPES, 'image'])

/** 그룹이 너무 깊으면(손상·악의적 저장본) 되살리지 않는다 */
const MAX_GROUP_DEPTH = 8

/** 레이어 계약 키 — fabric 속성이 아니라 되살리기 전에 뺀다 */
const LAYER_ONLY_KEYS = ['leftMm', 'topMm', 'widthMm', 'heightMm', 'data', 'zIndex'] as const

function typeOf(def: Record<string, unknown>): string {
  return typeof def['type'] === 'string' ? def['type'].toLowerCase() : ''
}

/**
 * 저장본 type 이 허용 목록에 있고, 그룹이면 자식도 전부 허용 목록에 있는가.
 * 저장본은 사용자 데이터라 알 수 없는 클래스는 되살리지 않는다(fabric 레지스트리 전체를 열지 않는다).
 */
function isRestorableDef(def: Record<string, unknown>, depth: number): boolean {
  const allowed = depth === 0 ? RESTORABLE_TYPES : CHILD_TYPES
  const type = typeOf(def)
  if (!allowed.has(type)) return false
  if (type === 'image') return typeof def['src'] === 'string'
  const clip = def['clipPath']
  if (clip !== undefined && clip !== null && !(isRecord(clip) && isRestorableDef(clip, depth + 1)))
    return false
  if (type !== 'group') return true
  if (depth >= MAX_GROUP_DEPTH) return false
  const children = def['objects']
  return (
    Array.isArray(children) && children.every((c) => isRecord(c) && isRestorableDef(c, depth + 1))
  )
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

/** 객체 원형을 바꿀 수 있는 키 — fabric 은 저장본 키를 그대로 `obj[key] = value` 로 넣는다 */
const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

/**
 * 되살리기 전 저장본 정리(깊은 복사): 원형 키 제거, 그룹 안 사진은 캔버스가 오염되지 않게
 * (내보내기 실패 방지) 익명 CORS 로 불러온다. 저장본은 사용자 데이터라 그대로 믿지 않는다.
 */
function sanitizeDef(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sanitizeDef)
  if (!isRecord(value)) return value
  const out: Record<string, unknown> = {}
  for (const [key, v] of Object.entries(value)) {
    if (UNSAFE_KEYS.has(key)) continue
    out[key] = sanitizeDef(v)
  }
  if (typeOf(out) === 'image') out['crossOrigin'] = 'anonymous'
  return out
}

interface LayerBox {
  leftMm: number
  topMm: number
  widthMm: number
  heightMm: number
  scaleX: number
  scaleY: number
}

/**
 * 저장된 fabric 속성(글자·글꼴·자간·스타일·그림자·그라데이션·그룹 자식 등)으로 객체를 되살린다.
 * 위치는 mm 가 정본이라 mm → px 로 다시 맞춘다. 사각형·텍스트 상자의 너비는 mm 기준
 * (자동 배치 레이어는 px width 없이 mm 만 갖는다), 그 밖의 도형·그룹은 저장된 기하 그대로.
 * 실패하면 null — 호출자가 Rect 로 대신한다.
 */
async function enlivenLayer(
  fabricDef: Record<string, unknown>,
  dpi: number,
  box: LayerBox,
): Promise<FabricObject | null> {
  const def = sanitizeDef(fabricDef) as Record<string, unknown>
  for (const key of LAYER_ONLY_KEYS) delete def[key]
  const type = typeOf(def)
  def['left'] = mmToPx(box.leftMm, dpi)
  def['top'] = mmToPx(box.topMm, dpi)
  if (type === 'rect') {
    def['width'] = mmToPx(box.widthMm, dpi) / box.scaleX
    def['height'] = mmToPx(box.heightMm, dpi) / box.scaleY
  } else if (TEXT_TYPES.has(type)) {
    if (type === 'textbox') def['width'] = mmToPx(box.widthMm, dpi) / box.scaleX
    if (typeof def['text'] !== 'string') def['text'] = ''
    // 한글 음절 단위 줄바꿈 — 편집기가 만든 텍스트와 같게(자동 배치 레이어는 이 값이 없다)
    if (type === 'textbox' && def['splitByGrapheme'] === undefined) def['splitByGrapheme'] = true
  }
  try {
    const [obj] = await util.enlivenObjects<FabricObject>([def])
    return obj ?? null
  } catch {
    console.warn(`[editor-core] ${type} 레이어 복원 실패 → 사각형으로 대신합니다`)
    return null
  }
}
