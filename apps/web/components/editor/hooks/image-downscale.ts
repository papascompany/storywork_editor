/**
 * image-downscale — 드롭한 사진을 작품에 넣기 전에 줄인다
 *
 * 드롭한 사진은 base64 data URL로 fabricJson 에 그대로 들어가 저장 요청에 실린다.
 * 원본(최대 10MB)을 그대로 넣으면 사진 한 장으로 Vercel 4.5MB 요청 한도를 넘는다.
 *
 * 규칙:
 *  - 긴 변을 MAX_EDGE_PX(2400px, B5 300dpi 수준)로 제한
 *  - 출력은 PNG/JPEG만 — pdf-engine 이 data URL 중 png/jpeg 만 받는다 (image-fetch.ts)
 *  - 투명 픽셀이 있으면 PNG, 없으면 JPEG(품질 0.9)
 *  - 이미 작고(KEEP_ORIGINAL_MAX_BYTES 이하) PNG/JPEG 인 사진은 손대지 않는다 (재인코딩 손실 방지)
 */

export const MAX_EDGE_PX = 2400
export const KEEP_ORIGINAL_MAX_BYTES = 1_500_000
export const JPEG_QUALITY = 0.9

export type ImageEncodePlan =
  | { kind: 'keep' }
  | { kind: 'reencode'; width: number; height: number; scale: number }

/** 원본 정보로 그대로 둘지, 몇 px로 다시 인코딩할지 정한다 (순수 함수) */
export function planImageEncode(input: {
  width: number
  height: number
  fileSize: number
  mime: string
}): ImageEncodePlan {
  const { width, height, fileSize, mime } = input
  const longest = Math.max(width, height, 1)
  const scale = Math.min(1, MAX_EDGE_PX / longest)
  const pdfSafe = mime === 'image/png' || mime === 'image/jpeg'

  if (scale === 1 && pdfSafe && fileSize <= KEEP_ORIGINAL_MAX_BYTES) {
    return { kind: 'keep' }
  }
  return {
    kind: 'reencode',
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
    scale,
  }
}

/** RGBA 픽셀 배열에 완전 불투명이 아닌 픽셀이 있는지 */
export function hasTransparentPixel(data: Uint8ClampedArray): boolean {
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] !== 255) return true
  }
  return false
}

function readAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result)
      else reject(new Error('dataURL 읽기 실패'))
    }
    reader.onerror = () => reject(reader.error ?? new Error('dataURL 읽기 실패'))
    reader.readAsDataURL(file)
  })
}

function loadHtmlImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('이미지 디코딩 실패'))
    img.src = src
  })
}

/**
 * 드롭한 파일을 작품에 넣을 data URL 로 만든다 (브라우저 전용).
 * 캔버스를 쓸 수 없는 환경이면 원본 data URL 로 폴백한다.
 */
export async function prepareImageDataUrl(file: File): Promise<string> {
  const objectUrl = URL.createObjectURL(file)
  try {
    const img = await loadHtmlImage(objectUrl)
    const plan = planImageEncode({
      width: img.naturalWidth,
      height: img.naturalHeight,
      fileSize: file.size,
      mime: file.type,
    })
    if (plan.kind === 'keep') return await readAsDataUrl(file)

    const canvas = document.createElement('canvas')
    canvas.width = plan.width
    canvas.height = plan.height
    const ctx = canvas.getContext('2d')
    if (!ctx) return await readAsDataUrl(file)

    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(img, 0, 0, plan.width, plan.height)

    // JPEG 원본은 투명 픽셀이 있을 수 없다 — 스캔 생략
    const transparent =
      file.type !== 'image/jpeg' &&
      hasTransparentPixel(ctx.getImageData(0, 0, plan.width, plan.height).data)

    return transparent
      ? canvas.toDataURL('image/png')
      : canvas.toDataURL('image/jpeg', JPEG_QUALITY)
  } finally {
    URL.revokeObjectURL(objectUrl)
  }
}
