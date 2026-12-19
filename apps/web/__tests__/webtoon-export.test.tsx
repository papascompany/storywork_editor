/**
 * webtoon-export.test.tsx — MODE-05 웹툰 이미지 다운로드 배선
 *
 * 1. runWebtoonExport — 1장이면 이미지 그대로, 여러 장이면 ZIP · 내보내기 직전 getPages 호출
 * 2. DownloadMenu 웹툰 모드 — 캔버스 없이 활성, 인쇄 경로(PDF·프리플라이트)·PNG/JSON 숨김
 */

import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { PageFormat } from '../components/editor/store/usePageStore'

vi.mock('@storywork/ui', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  return {
    ...actual,
    Tooltip: ({ children }: { children: React.ReactElement }) => children,
    showToast: vi.fn(),
    DropdownMenu: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    DropdownMenuTrigger: ({ children }: { children: React.ReactElement }) => children,
    DropdownMenuContent: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    DropdownMenuItem: ({
      children,
      onSelect,
      disabled,
      ...rest
    }: {
      children: React.ReactNode
      onSelect?: () => void
      disabled?: boolean
      [key: string]: unknown
    }) => (
      <button type="button" onClick={onSelect} disabled={disabled} {...rest}>
        {children}
      </button>
    ),
    DropdownMenuLabel: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    DropdownMenuSeparator: () => <hr />,
  }
})

const exportWebtoon = vi.fn()
const createStoreZip = vi.fn((_entries: { name: string }[]) => new Uint8Array([0x50, 0x4b]))

vi.mock('@storywork/editor-export', () => ({
  exportWebtoon,
  createStoreZip,
  exportPng: vi.fn(),
  exportJson: vi.fn(),
}))

const WEBTOON_FORMAT: PageFormat = {
  name: '웹툰 690',
  unit: 'px',
  widthMm: 690,
  heightMm: 1280,
  dpi: 72,
  bleedMm: 0,
  safeMm: 0,
}

function file(name: string) {
  return { name, blob: new Blob([name], { type: 'image/png' }), width: 690, height: 1280 }
}

let downloads: string[] = []

beforeEach(() => {
  downloads = []
  exportWebtoon.mockReset()
  createStoreZip.mockClear()
  vi.stubGlobal('URL', {
    createObjectURL: vi.fn(() => 'blob:mock'),
    revokeObjectURL: vi.fn(),
  })
  // <a download> 클릭을 가로채 파일명만 기록 — jsdom 은 실제 다운로드를 하지 않는다
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    downloads.push(this.download)
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('runWebtoonExport', () => {
  it('결과가 1장이면 이미지를 그대로 내려받는다', async () => {
    exportWebtoon.mockResolvedValue({ layout: 'long', files: [file('1화.png')] })
    const getPages = vi.fn(() => [{ v: 1 }, null])
    const { runWebtoonExport } = await import('../components/editor/webtoon/webtoonExport')

    const out = await runWebtoonExport({ format: WEBTOON_FORMAT, getPages }, 'long', '1화')

    expect(getPages).toHaveBeenCalledOnce()
    expect(exportWebtoon).toHaveBeenCalledWith(
      [{ v: 1 }, null],
      { id: 'webtoon-export', unit: 'px', widthMm: 690, heightMm: 1280, dpi: 72 },
      expect.objectContaining({ layout: 'long', fileBaseName: '1화', background: '#ffffff' }),
    )
    expect(createStoreZip).not.toHaveBeenCalled()
    expect(out).toEqual({ fileName: '1화.png', imageCount: 1, warnings: [] })
    expect(downloads).toEqual(['1화.png'])
  })

  it('여러 장이면 ZIP 하나로 묶는다', async () => {
    exportWebtoon.mockResolvedValue({
      layout: 'sequence',
      files: [file('ep_001.png'), file('ep_002.png')],
    })
    const { runWebtoonExport } = await import('../components/editor/webtoon/webtoonExport')

    const out = await runWebtoonExport(
      { format: WEBTOON_FORMAT, getPages: () => [{}, {}] },
      'sequence',
      'ep',
    )

    const entries = createStoreZip.mock.calls[0]?.[0] ?? []
    expect(entries.map((e) => e.name)).toEqual(['ep_001.png', 'ep_002.png'])
    expect(out).toEqual({ fileName: 'ep.zip', imageCount: 2, warnings: [] })
    expect(downloads).toEqual(['ep.zip'])
  })

  it('파일명의 경로 문자를 치환한다', async () => {
    exportWebtoon.mockResolvedValue({ layout: 'long', files: [file('a.png'), file('b.png')] })
    const { runWebtoonExport } = await import('../components/editor/webtoon/webtoonExport')

    const out = await runWebtoonExport(
      { format: WEBTOON_FORMAT, getPages: () => [] },
      'long',
      '1/2화:예고',
    )

    expect(exportWebtoon.mock.calls[0]?.[2]).toMatchObject({ fileBaseName: '1_2화_예고' })
    expect(out.fileName).toBe('1_2화_예고_long.zip')
  })
})

function jpg(name: string, bytes: number) {
  return {
    name,
    blob: new Blob([new Uint8Array(bytes)], { type: 'image/jpeg' }),
    width: 690,
    height: 1280,
  }
}

describe('runWebtoonExport — 플랫폼 업로드 프리셋', () => {
  it('네이버 도전만화: 690px·한 장 1280px·JPG·파일당 5MB 로 나눈다', async () => {
    exportWebtoon.mockResolvedValue({
      layout: 'long',
      files: [jpg('ep_001.jpg', 10), jpg('ep_002.jpg', 10)],
    })
    const { runWebtoonExport } = await import('../components/editor/webtoon/webtoonExport')

    const out = await runWebtoonExport(
      { format: WEBTOON_FORMAT, getPages: () => [{}] },
      'naver-challenge',
      'ep',
    )

    expect(exportWebtoon.mock.calls[0]?.[2]).toMatchObject({
      layout: 'long',
      scale: 1,
      format: 'image/jpeg',
      maxSliceHeightPx: 1280,
      maxFileBytes: 5_000_000,
    })
    expect(out).toEqual({ fileName: 'ep_naver.zip', imageCount: 2, warnings: [] })
  })

  it('판형 폭이 다르면 플랫폼 폭으로 맞추고, 높이 상한은 출력 기준이 넘지 않게 판형 단위로 환산한다', async () => {
    exportWebtoon.mockResolvedValue({ layout: 'long', files: [jpg('ep.jpg', 10)] })
    const { runWebtoonExport } = await import('../components/editor/webtoon/webtoonExport')
    const wide = { ...WEBTOON_FORMAT, widthMm: 800 }

    await runWebtoonExport({ format: wide, getPages: () => [{}] }, 'kakaopage', 'ep')

    const opts = exportWebtoon.mock.calls[0]?.[2] as { scale: number; maxSliceHeightPx: number }
    expect(opts.scale).toBeCloseTo(720 / 800)
    expect(opts.maxSliceHeightPx).toBe(Math.floor(1100 / (720 / 800)))
    expect(Math.round(opts.maxSliceHeightPx * opts.scale)).toBeLessThanOrEqual(1100)
  })

  it('파일당·합계 상한을 넘으면 경고를 돌려준다', async () => {
    const big = Array.from({ length: 11 }, (_, i) => jpg(`ep_${i}.jpg`, 4_900_000))
    big.push(jpg('ep_over.jpg', 5_100_000))
    exportWebtoon.mockResolvedValue({ layout: 'long', files: big })
    const { describeWebtoonOutcome, runWebtoonExport } =
      await import('../components/editor/webtoon/webtoonExport')

    const out = await runWebtoonExport(
      { format: WEBTOON_FORMAT, getPages: () => [{}] },
      'naver-challenge',
      'ep',
    )

    expect(out.warnings).toHaveLength(2)
    expect(out.warnings[0]).toContain('1장')
    expect(out.warnings[1]).toContain('50.0MB')
    expect(describeWebtoonOutcome(out).variant).toBe('warning')
  })

  it('기본 레이아웃은 PNG 그대로(플랫폼 옵션 없음)', async () => {
    exportWebtoon.mockResolvedValue({ layout: 'long', files: [file('ep.png')] })
    const { runWebtoonExport } = await import('../components/editor/webtoon/webtoonExport')

    await runWebtoonExport({ format: WEBTOON_FORMAT, getPages: () => [{}] }, 'long', 'ep')

    const opts = exportWebtoon.mock.calls[0]?.[2] as Record<string, unknown>
    expect(opts).not.toHaveProperty('format')
    expect(opts).not.toHaveProperty('maxFileBytes')
  })
})

describe('DownloadMenu — 웹툰 모드', () => {
  it('캔버스 없이도 활성이고 웹툰 출력만 보인다', async () => {
    const { DownloadMenu } = await import('../components/editor/DownloadMenu')
    render(
      <DownloadMenu
        canvas={null}
        layerTree={null}
        fileName="1화"
        projectId="p1"
        webtoon={{ format: WEBTOON_FORMAT, getPages: () => [] }}
      />,
    )

    expect(screen.getByTestId('download-menu-trigger')).toBeEnabled()
    expect(screen.getByTestId('download-webtoon-sequence')).toBeEnabled()
    expect(screen.getByTestId('download-webtoon-long')).toBeEnabled()
    expect(screen.getByTestId('download-webtoon-naver-challenge')).toBeEnabled()
    expect(screen.getByTestId('download-webtoon-kakaopage')).toBeEnabled()
    // 인쇄 경로·단일 캔버스 출력은 숨긴다(px 판형은 서버가 PDF·프리플라이트를 거부)
    for (const id of ['download-png', 'download-json', 'download-pdf', 'preflight-check']) {
      expect(screen.queryByTestId(id)).not.toBeInTheDocument()
    }
  })

  it('이미지 시퀀스 선택 → sequence 레이아웃으로 내보낸다', async () => {
    exportWebtoon.mockResolvedValue({ layout: 'sequence', files: [file('1화_001.png')] })
    const { DownloadMenu } = await import('../components/editor/DownloadMenu')
    render(
      <DownloadMenu
        canvas={null}
        layerTree={null}
        fileName="1화"
        webtoon={{ format: WEBTOON_FORMAT, getPages: () => [{}] }}
      />,
    )

    await userEvent.click(screen.getByTestId('download-webtoon-sequence'))

    await vi.waitFor(() => expect(downloads).toEqual(['1화_001.png']))
    expect(exportWebtoon.mock.calls[0]?.[2]).toMatchObject({ layout: 'sequence' })
  })

  it('플랫폼 항목 선택 → 해당 프리셋으로 내보낸다', async () => {
    exportWebtoon.mockResolvedValue({ layout: 'long', files: [jpg('1화.jpg', 10)] })
    const { DownloadMenu } = await import('../components/editor/DownloadMenu')
    render(
      <DownloadMenu
        canvas={null}
        layerTree={null}
        fileName="1화"
        webtoon={{ format: WEBTOON_FORMAT, getPages: () => [{}] }}
      />,
    )

    await userEvent.click(screen.getByTestId('download-webtoon-kakaopage'))

    await vi.waitFor(() => expect(downloads).toEqual(['1화.jpg']))
    expect(exportWebtoon.mock.calls[0]?.[2]).toMatchObject({
      format: 'image/jpeg',
      maxSliceHeightPx: Math.floor(1100 / (720 / 690)),
    })
  })

  it('웹툰이 아니면 기존 메뉴(PNG·JSON·PDF) 그대로', async () => {
    const { DownloadMenu } = await import('../components/editor/DownloadMenu')
    const canvas = {} as Parameters<typeof DownloadMenu>[0]['canvas']
    render(<DownloadMenu canvas={canvas} layerTree={null} fileName="책" />)

    expect(screen.getByTestId('download-png')).toBeInTheDocument()
    expect(screen.getByTestId('download-pdf')).toBeInTheDocument()
    expect(screen.queryByTestId('download-webtoon-sequence')).not.toBeInTheDocument()
  })
})
