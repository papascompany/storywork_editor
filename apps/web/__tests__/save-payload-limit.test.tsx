/**
 * save-payload-limit.test.tsx — 저장 요청 4.5MB 한도 대응
 *
 * 1. 크기 판정(save-payload) 경계값
 * 2. 드롭 사진 축소 계획(image-downscale)
 * 3. useSaveProject — 한도 초과 시 전송 안 함 / 근처면 경고 후 전송 / 413 안내
 */

import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  hasTransparentPixel,
  MAX_EDGE_PX,
  planImageEncode,
} from '../components/editor/hooks/image-downscale'
import {
  classifyPayloadSize,
  measureBodyBytes,
  SAVE_PAYLOAD_LIMIT_BYTES,
  SAVE_PAYLOAD_WARN_BYTES,
  SERVER_413_MESSAGE,
} from '../components/editor/hooks/save-payload'
import type { ProjectData } from '../components/editor/store/usePageStore'

const mockShowToast = vi.fn()

vi.mock('@storywork/ui', () => ({
  showToast: (...args: unknown[]) => mockShowToast(...args),
}))

vi.mock('@/lib/supabase/client', () => ({
  createWebBrowserClient: () => ({
    auth: {
      getUser: () => Promise.resolve({ data: { user: { id: 'u1', email: 'a@b.test' } } }),
    },
  }),
}))

// ─── 1. 크기 판정 ────────────────────────────────────────────────────────────

describe('save-payload 크기 판정', () => {
  it('경계값: 경고 이하 ok, 경고 초과 warn, 한도 초과 over', () => {
    expect(classifyPayloadSize(SAVE_PAYLOAD_WARN_BYTES)).toBe('ok')
    expect(classifyPayloadSize(SAVE_PAYLOAD_WARN_BYTES + 1)).toBe('warn')
    expect(classifyPayloadSize(SAVE_PAYLOAD_LIMIT_BYTES)).toBe('warn')
    expect(classifyPayloadSize(SAVE_PAYLOAD_LIMIT_BYTES + 1)).toBe('over')
  })

  it('한도는 Vercel 4.5MB 보다 작다', () => {
    expect(SAVE_PAYLOAD_LIMIT_BYTES).toBeLessThan(4_500_000)
  })

  it('UTF-8 바이트로 잰다 (한글 1자 = 3바이트)', () => {
    expect(measureBodyBytes('가')).toBe(3)
    expect(measureBodyBytes('ab')).toBe(2)
  })
})

// ─── 2. 사진 축소 계획 ───────────────────────────────────────────────────────

describe('image-downscale 계획', () => {
  it('작은 PNG/JPEG 는 원본 유지', () => {
    expect(
      planImageEncode({ width: 800, height: 600, fileSize: 200_000, mime: 'image/png' }),
    ).toEqual({ kind: 'keep' })
    expect(
      planImageEncode({ width: 2400, height: 1600, fileSize: 1_500_000, mime: 'image/jpeg' }),
    ).toEqual({ kind: 'keep' })
  })

  it('긴 변이 2400px 을 넘으면 비율 유지하며 축소', () => {
    expect(
      planImageEncode({ width: 4000, height: 3000, fileSize: 5_000_000, mime: 'image/jpeg' }),
    ).toEqual({ kind: 'reencode', width: MAX_EDGE_PX, height: 1800, scale: 0.6 })
    const portrait = planImageEncode({
      width: 3000,
      height: 6000,
      fileSize: 3_000_000,
      mime: 'image/png',
    })
    expect(portrait).toMatchObject({ kind: 'reencode', width: 1200, height: MAX_EDGE_PX })
  })

  it('크기는 작아도 파일이 크면 재인코딩(축소 없음)', () => {
    expect(
      planImageEncode({ width: 2000, height: 2000, fileSize: 4_000_000, mime: 'image/png' }),
    ).toEqual({ kind: 'reencode', width: 2000, height: 2000, scale: 1 })
  })

  it('WebP 는 PDF 가 못 읽으므로 작아도 PNG/JPEG 로 재인코딩', () => {
    expect(
      planImageEncode({ width: 500, height: 500, fileSize: 50_000, mime: 'image/webp' }),
    ).toMatchObject({ kind: 'reencode', scale: 1 })
  })

  it('투명 픽셀 감지', () => {
    expect(hasTransparentPixel(new Uint8ClampedArray([1, 2, 3, 255, 4, 5, 6, 255]))).toBe(false)
    expect(hasTransparentPixel(new Uint8ClampedArray([1, 2, 3, 255, 4, 5, 6, 128]))).toBe(true)
  })
})

// ─── 3. useSaveProject ───────────────────────────────────────────────────────

function makeProject(padBytes: number): ProjectData {
  return {
    id: 'p1',
    title: '테스트 작품',
    formatId: 'preset:b5-novel',
    pages: [{ index: 0, fabricJson: { objects: [{ src: 'x'.repeat(padBytes) }] } }],
  } as unknown as ProjectData
}

describe('useSaveProject 용량 확인', () => {
  const fetchMock = vi.fn()

  beforeEach(() => {
    mockShowToast.mockReset()
    fetchMock.mockReset()
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  async function renderSave(project: ProjectData) {
    const { useSaveProject } = await import('../components/editor/hooks/useSaveProject')
    return renderHook(() => useSaveProject(project))
  }

  it('한도 초과 → 전송하지 않고 오류 토스트 + error 상태', async () => {
    const { result } = await renderSave(makeProject(SAVE_PAYLOAD_LIMIT_BYTES))

    await act(async () => {
      await result.current.triggerSave()
    })

    expect(fetchMock).not.toHaveBeenCalled()
    expect(result.current.serverSaveStatus).toBe('error')
    expect(mockShowToast).toHaveBeenCalledWith(expect.stringContaining('저장 한도'), 'error', 6000)
  })

  it('한도 근처 → 경고 토스트 후 전송', async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ projectId: 'srv-1', savedAt: '2026-12-08T00:00:00Z' }), {
        status: 200,
      }),
    )
    const { result } = await renderSave(makeProject(SAVE_PAYLOAD_WARN_BYTES + 10_000))

    await act(async () => {
      await result.current.triggerSave()
    })

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(result.current.serverSaveStatus).toBe('saved')
    expect(mockShowToast).toHaveBeenCalledWith(
      expect.stringContaining('가까워지고'),
      'warning',
      6000,
    )
  })

  it('서버 413 → 용량 안내 토스트', async () => {
    fetchMock.mockResolvedValue(new Response('Request Entity Too Large', { status: 413 }))
    const { result } = await renderSave(makeProject(1_000))

    await act(async () => {
      await result.current.triggerSave()
    })

    expect(result.current.serverSaveStatus).toBe('error')
    expect(mockShowToast).toHaveBeenCalledWith(SERVER_413_MESSAGE, 'error')
  })

  it('작은 작품 → 토스트 없이 저장', async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ projectId: 'srv-2', savedAt: '2026-12-08T00:00:00Z' }), {
        status: 200,
      }),
    )
    const { result } = await renderSave(makeProject(1_000))

    await act(async () => {
      await result.current.triggerSave()
    })

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(mockShowToast).not.toHaveBeenCalled()
  })
})
