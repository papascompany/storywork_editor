/**
 * image-upload.ts — 편집기 사진을 Storage 로 올리는 클라이언트 헬퍼
 *
 *  - uploadDataUrl: data URL → (4MB 넘으면 해상도를 낮춰) POST /api/uploads/image → 공개 URL
 *  - replaceDataImages: 저장 직전 fabricJson 안에 남은 `src: data:image/...` 를 업로드 URL 로 바꾼다
 *    (업로드 이전에 만든 작품, 비로그인 때 넣은 사진, 업로드 실패분 처리)
 *
 * 같은 data URL 은 한 번만 올린다(모듈 캐시). 올린 뒤에는 `replacements` 로 캔버스·페이지 저장소·로컬 초안의
 * data URL 도 URL 로 바꾼다(swap-uploaded-images.ts) — 캐시는 새로고침하면 사라지므로, 바꾸지 않으면
 * 로컬 초안이 계속 무겁고 다음 세션에 같은 사진을 다시 올린다.
 */

import { USER_IMAGE_MAX_BYTES } from '@/lib/uploads/user-image'

/**
 * 업로드 실패 — status 401 이면 비로그인(조용히 data URL 로 폴백).
 * code 'quota_exceeded' 면 사용자 업로드 한도 초과(data URL 로 넣지 않고 안내한다)
 */
export class ImageUploadError extends Error {
  readonly status: number
  readonly code: string | undefined
  constructor(message: string, status: number, code?: string) {
    super(message)
    this.name = 'ImageUploadError'
    this.status = status
    this.code = code
  }
}

export function isQuotaExceeded(err: unknown): err is ImageUploadError {
  return err instanceof ImageUploadError && err.code === 'quota_exceeded'
}

const DATA_IMAGE_PREFIX_RE = /^data:image\/(png|jpeg|jpg|webp);base64,/i
const SHRINK_FACTOR = 0.75
const MAX_SHRINK_STEPS = 4
const UPLOAD_CONCURRENCY = 3

const uploadedCache = new Map<string, string>()

/** 테스트 전용 */
export function resetImageUploadCache(): void {
  uploadedCache.clear()
}

export function isDataImageUrl(value: unknown): value is string {
  return typeof value === 'string' && DATA_IMAGE_PREFIX_RE.test(value)
}

export function dataUrlToBlob(dataUrl: string): Blob {
  const comma = dataUrl.indexOf(',')
  const mime = /^data:([^;,]+)/.exec(dataUrl)?.[1] ?? 'application/octet-stream'
  const bin = atob(dataUrl.slice(comma + 1))
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  return new Blob([bytes], { type: mime })
}

/** 해상도를 factor 배로 낮춰 다시 인코딩 (브라우저 전용). PNG 는 투명도 유지를 위해 PNG 로 */
async function shrinkBlob(blob: Blob, factor: number): Promise<Blob> {
  const url = URL.createObjectURL(blob)
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image()
      el.onload = () => resolve(el)
      el.onerror = () => reject(new Error('이미지 디코딩 실패'))
      el.src = url
    })
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(img.naturalWidth * factor))
    canvas.height = Math.max(1, Math.round(img.naturalHeight * factor))
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('캔버스를 사용할 수 없습니다')
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
    const mime = blob.type === 'image/png' ? 'image/png' : 'image/jpeg'
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((out) => (out ? resolve(out) : reject(new Error('재인코딩 실패'))), mime, 0.88)
    })
  } finally {
    URL.revokeObjectURL(url)
  }
}

/** 업로드 한도 안으로 줄인다. 줄여도 안 되면 ImageUploadError(413) */
export async function fitBlobForUpload(
  blob: Blob,
  shrink: (b: Blob, factor: number) => Promise<Blob> = shrinkBlob,
): Promise<Blob> {
  let current = blob
  for (let step = 0; current.size > USER_IMAGE_MAX_BYTES; step++) {
    if (step >= MAX_SHRINK_STEPS) throw new ImageUploadError('사진 용량이 너무 큽니다.', 413)
    current = await shrink(current, SHRINK_FACTOR)
  }
  return current
}

export async function uploadImageBlob(blob: Blob): Promise<string> {
  const res = await fetch('/api/uploads/image', {
    method: 'POST',
    headers: { 'Content-Type': blob.type || 'application/octet-stream' },
    body: blob,
  })
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { error?: string; code?: string }
    throw new ImageUploadError(data.error ?? `업로드 실패 (${res.status})`, res.status, data.code)
  }
  const data = (await res.json()) as { url?: unknown }
  if (typeof data.url !== 'string')
    throw new ImageUploadError('업로드 응답이 올바르지 않습니다.', 502)
  return data.url
}

/** data URL 을 올리고 공개 URL 을 돌려준다. 같은 data URL 은 캐시된 URL 을 돌려준다 */
export async function uploadDataUrl(dataUrl: string): Promise<string> {
  const cached = uploadedCache.get(dataUrl)
  if (cached) return cached
  const blob = await fitBlobForUpload(dataUrlToBlob(dataUrl))
  const url = await uploadImageBlob(blob)
  uploadedCache.set(dataUrl, url)
  return url
}

function collectDataImages(node: unknown, out: Set<string>): void {
  if (Array.isArray(node)) {
    for (const item of node) collectDataImages(item, out)
    return
  }
  if (node && typeof node === 'object') {
    for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
      if (key === 'src' && isDataImageUrl(value)) out.add(value)
      else collectDataImages(value, out)
    }
  }
}

/** value 안의 `src` 가 map 의 키면 값으로 바꾼 사본 (원본은 그대로) */
export function replaceSrcInJson<T>(value: T, map: ReadonlyMap<string, string>): T {
  return replaceSrc(value, map) as T
}

function replaceSrc(node: unknown, map: ReadonlyMap<string, string>): unknown {
  if (Array.isArray(node)) return node.map((item) => replaceSrc(item, map))
  if (node && typeof node === 'object') {
    const next: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
      next[key] =
        key === 'src' && typeof value === 'string' && map.has(value)
          ? map.get(value)
          : replaceSrc(value, map)
    }
    return next
  }
  return node
}

export type ReplaceDataImagesResult<T> = {
  value: T
  /** 업로드에 성공해 바꾼 수 */
  replaced: number
  /** 바꾼 data URL → 업로드 URL (캔버스·저장소에 되돌려 쓰기용) */
  replacements: ReadonlyMap<string, string>
  /** 업로드에 실패해 data URL 로 남은 수 */
  failed: number
  /** 401 — 로그인 만료 등. 이후 업로드를 시도하지 않았다 */
  unauthorized: boolean
  /** 업로드 한도 초과 — 이후 업로드를 시도하지 않았다. 안내 문구는 quotaMessage */
  quotaExceeded: boolean
  quotaMessage?: string
}

/**
 * value 안의 모든 `src: data:image/...` 를 업로드 URL 로 바꾼 사본을 돌려준다.
 * 개별 실패는 data URL 을 남긴다(저장 크기 검사가 이어서 판단). 원본은 바꾸지 않는다.
 */
export async function replaceDataImages<T>(
  value: T,
  upload: (dataUrl: string) => Promise<string> = uploadDataUrl,
): Promise<ReplaceDataImagesResult<T>> {
  const found = new Set<string>()
  collectDataImages(value, found)
  if (found.size === 0)
    return {
      value,
      replaced: 0,
      replacements: new Map(),
      failed: 0,
      unauthorized: false,
      quotaExceeded: false,
    }

  const map = new Map<string, string>()
  const queue = [...found]
  let failed = 0
  let unauthorized = false
  let quotaMessage: string | undefined

  const worker = async () => {
    for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
      if (unauthorized || quotaMessage !== undefined) {
        failed++
        continue
      }
      try {
        map.set(next, await upload(next))
      } catch (err) {
        failed++
        if (err instanceof ImageUploadError && err.status === 401) unauthorized = true
        if (isQuotaExceeded(err)) quotaMessage = err.message
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(UPLOAD_CONCURRENCY, found.size) }, worker))

  return {
    value: map.size > 0 ? (replaceSrc(value, map) as T) : value,
    replaced: map.size,
    replacements: map,
    failed,
    unauthorized,
    quotaExceeded: quotaMessage !== undefined,
    ...(quotaMessage !== undefined ? { quotaMessage } : {}),
  }
}
