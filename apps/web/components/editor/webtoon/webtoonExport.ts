/**
 * webtoonExport — 웹툰(px 판형) 이미지 다운로드 (MODE-05 / ADR-0017)
 *
 * POD 의 출력이 PDF 라면 웹툰의 출력은 이미지다. 렌더는 `@storywork/editor-export` 의
 * `exportWebtoon` 이 하고, 여기서는 편집기 상태 → 입력 변환과 다운로드만 맡는다.
 *
 * - 결과가 1장이면 이미지를 그대로, 여러 장이면 ZIP 하나로 묶어 내려준다
 *   (브라우저는 연속 다운로드를 팝업 차단처럼 막는 경우가 있다)
 * - 기본(시퀀스·롱)은 판형 폭 그대로(scale 1) PNG
 * - 플랫폼 업로드용은 그 플랫폼 규격(폭·한 장 높이·형식·용량)에 맞춰 JPG 롱 이미지를 나눠 만든다
 */

import type { Format } from '@storywork/editor-core'

import type { PageFormat } from '../store/usePageStore'

export type WebtoonExportLayout = 'sequence' | 'long'

/** 플랫폼 업로드 규격 프리셋 id */
export type WebtoonPlatformId = 'naver-challenge' | 'kakaopage'

/** 기본 레이아웃 또는 플랫폼 업로드용 */
export type WebtoonExportTarget = WebtoonExportLayout | WebtoonPlatformId

export type WebtoonPlatformPreset = {
  /** 메뉴 문구 */
  label: string
  /** 파일명 접미(ZIP) */
  fileSuffix: string
  /** 업로드 폭(px) — 판형 폭과 다르면 이 폭으로 늘이거나 줄인다 */
  widthPx: number
  /** 파일 한 장의 높이 상한(출력 px) */
  maxSliceHeightPx: number
  /** 파일 한 장의 용량 상한(바이트) — 넘으면 JPG 품질을 낮춰 다시 인코딩 */
  maxFileBytes: number
  /** 회차 전체 용량 상한(바이트) — 넘으면 경고만 한다(나눠 올리는 건 사용자 몫) */
  maxTotalBytes?: number
}

const MB = 1_000_000

/**
 * 플랫폼 공식 업로드 규격(2026-12-19 확인 — 바뀌면 여기만 고친다).
 * - 네이버웹툰 도전만화: 고객센터 「도전만화 등록 방법」 — 가로 690px 만, 세로 제한 없음, 파일당 5MB·합계 50MB,
 *   jpg·gif 만. 세로 제한이 없지만 한 장이 길면 5MB 를 넘기 쉬워 1280px 로 나눈다.
 * - 카카오페이지: 파트너사이트 가이드 「이미지 상품 등록」 — 권장 720×1100px, 세로 4200px 초과 시 업로드 실패,
 *   개별 이미지 5MB 이하, jpg·jpeg·png. 권장 높이 1100px 로 나눈다.
 * - 카카오웹툰은 공개된 업로드 규격이 없어 프리셋을 두지 않는다.
 */
export const WEBTOON_PLATFORM_PRESETS: Readonly<Record<WebtoonPlatformId, WebtoonPlatformPreset>> =
  {
    'naver-challenge': {
      label: '네이버웹툰 도전만화',
      fileSuffix: 'naver',
      widthPx: 690,
      maxSliceHeightPx: 1280,
      maxFileBytes: 5 * MB,
      maxTotalBytes: 50 * MB,
    },
    kakaopage: {
      label: '카카오페이지',
      fileSuffix: 'kakaopage',
      widthPx: 720,
      maxSliceHeightPx: 1100,
      maxFileBytes: 5 * MB,
    },
  }

function isPlatform(target: WebtoonExportTarget): target is WebtoonPlatformId {
  return target in WEBTOON_PLATFORM_PRESETS
}

/** 내보내기 직전에 최신 저장본을 돌려주는 공급자 — 라이브 세그먼트 flush 를 포함해야 한다 */
export type WebtoonExportSource = {
  format: PageFormat
  getPages: () => ReadonlyArray<Record<string, unknown> | null | undefined>
}

export type WebtoonExportOutcome = {
  /** 내려받은 파일 이름 */
  fileName: string
  /** 묶인 이미지 수 */
  imageCount: number
  /** 플랫폼 규격을 못 맞춘 점(용량 초과 등) — 비어 있으면 규격 안 */
  warnings: string[]
}

function sanitizeFilename(name: string): string {
  return (
    name
      .replace(/[/\\?%*:|"<>]/g, '_')
      .trim()
      .slice(0, 60) || 'webtoon'
  )
}

function toCoreFormat(format: PageFormat): Format {
  return {
    id: 'webtoon-export',
    unit: format.unit,
    widthMm: format.widthMm,
    heightMm: format.heightMm,
    dpi: format.dpi,
  }
}

function formatMb(bytes: number): string {
  return `${(bytes / MB).toFixed(1)}MB`
}

/** 플랫폼 규격 대비 결과 용량 점검 — 품질을 최저로 낮춰도 넘은 파일·합계 초과 */
function checkPlatformLimits(preset: WebtoonPlatformPreset, sizes: readonly number[]): string[] {
  const warnings: string[] = []
  const over = sizes.filter((n) => n > preset.maxFileBytes).length
  if (over > 0) {
    warnings.push(
      `${over}장이 ${preset.label} 파일당 상한(${formatMb(preset.maxFileBytes)})을 넘습니다.`,
    )
  }
  const total = sizes.reduce((a, b) => a + b, 0)
  if (preset.maxTotalBytes !== undefined && total > preset.maxTotalBytes) {
    warnings.push(
      `합계 ${formatMb(total)}로 ${preset.label} 회차 상한(${formatMb(preset.maxTotalBytes)})을 넘습니다. 회차를 나눠 올려 주세요.`,
    )
  }
  return warnings
}

function download(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = fileName
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/**
 * 웹툰 이미지를 만들어 다운로드한다.
 *
 * @throws Error px 판형이 아니거나 렌더에 실패했을 때 — 호출자가 토스트로 알린다
 */
export async function runWebtoonExport(
  source: WebtoonExportSource,
  target: WebtoonExportTarget,
  title: string,
): Promise<WebtoonExportOutcome> {
  // 렌더 엔진은 크다 — 웹툰 다운로드를 누를 때만 받는다(POD 사용자는 받지 않는다)
  const { createStoreZip, exportWebtoon } = await import('@storywork/editor-export')

  const base = sanitizeFilename(title)
  const preset = isPlatform(target) ? WEBTOON_PLATFORM_PRESETS[target] : null
  const layout: WebtoonExportLayout = preset ? 'long' : (target as WebtoonExportLayout)
  // 플랫폼 폭에 맞춘 배율 — 높이 상한은 판형 단위로 받으므로 배율로 나눠 넘긴다(내림 → 출력이 상한을 넘지 않는다)
  const scale = preset ? preset.widthPx / source.format.widthMm : 1
  const result = await exportWebtoon(source.getPages(), toCoreFormat(source.format), {
    layout,
    fileBaseName: base,
    background: '#ffffff',
    ...(preset && {
      scale,
      format: 'image/jpeg' as const,
      maxSliceHeightPx: Math.floor(preset.maxSliceHeightPx / scale),
      maxFileBytes: preset.maxFileBytes,
    }),
  })
  const warnings = preset
    ? checkPlatformLimits(
        preset,
        result.files.map((f) => f.blob.size),
      )
    : []

  if (result.files.length === 1) {
    const only = result.files[0]
    if (!only) throw new Error('[webtoon-export] 결과 이미지가 없습니다.')
    download(only.blob, only.name)
    return { fileName: only.name, imageCount: 1, warnings }
  }

  const entries = await Promise.all(
    result.files.map(async (f) => ({
      name: f.name,
      data: new Uint8Array(await f.blob.arrayBuffer()),
    })),
  )
  const suffix = preset ? `_${preset.fileSuffix}` : layout === 'long' ? '_long' : ''
  const zipName = `${base}${suffix}.zip`
  const zip = createStoreZip(entries)
  download(new Blob([zip as BlobPart], { type: 'application/zip' }), zipName)
  return { fileName: zipName, imageCount: result.files.length, warnings }
}

/** 다운로드 결과 토스트 문구 — 규격 초과가 있으면 경고로 알린다(데스크톱·모바일 메뉴 공용) */
export function describeWebtoonOutcome(outcome: WebtoonExportOutcome): {
  message: string
  variant: 'success' | 'warning'
} {
  const done =
    outcome.imageCount > 1
      ? `이미지 ${outcome.imageCount}장을 ZIP 으로 내려받았습니다.`
      : '이미지를 내려받았습니다.'
  if (outcome.warnings.length === 0) return { message: done, variant: 'success' }
  return { message: `${done} ${outcome.warnings.join(' ')}`, variant: 'warning' }
}
