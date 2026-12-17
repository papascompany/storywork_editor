/**
 * 증분 저장 클라이언트 (M9-04 후속)
 *  1. save-sync — 기준선과 비교해 바뀐 페이지만, 기준선 없음·다른 작품·인덱스 불연속이면 전체
 *  2. useSaveProject — 불러온 작품은 그 projectId 로 저장(중복 생성 방지), 바뀐 페이지만 전송,
 *     409 면 전체 저장으로 재시도, 성공한 저장이 다음 기준선
 */
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  baselineFromPages,
  buildIncrementalPayload,
  type SavePayload,
} from '../components/editor/hooks/save-sync'
import type { LoadedServerSnapshot } from '../components/editor/hooks/useSaveProject'
import type { ProjectData } from '../components/editor/store/usePageStore'

vi.mock('@storywork/ui', () => ({ showToast: vi.fn() }))
vi.mock('@/lib/supabase/client', () => ({
  createWebBrowserClient: () => ({
    auth: { getUser: () => Promise.resolve({ data: { user: { id: 'u1' } } }) },
  }),
}))

const page = (index: number, v: string) => ({ index, fabricJson: { v } })

describe('buildIncrementalPayload', () => {
  const full: SavePayload = {
    projectId: 'p1',
    title: 't',
    formatId: 'f',
    pages: [page(0, 'a'), page(1, 'B'), page(2, 'c')],
  }

  it('바뀐 페이지만 담고 pageCount·baseRevision 을 붙인다', () => {
    const base = baselineFromPages('p1', 'r1', [page(0, 'a'), page(1, 'b'), page(2, 'c')])
    const inc = buildIncrementalPayload(full, base)
    expect(inc?.pages).toEqual([page(1, 'B')])
    expect(inc?.incremental).toEqual({ baseRevision: 'r1', pageCount: 3 })
  })

  it('늘어난 페이지는 바뀐 것으로, 줄어든 페이지는 pageCount 로 지운다', () => {
    const base = baselineFromPages('p1', 'r1', [page(0, 'a'), page(1, 'B')])
    expect(buildIncrementalPayload(full, base)?.pages).toEqual([page(2, 'c')])
    const shrunk = { ...full, pages: [page(0, 'a')] }
    const inc = buildIncrementalPayload(shrunk, base)
    expect(inc?.pages).toEqual([])
    expect(inc?.incremental?.pageCount).toBe(1)
  })

  it('썸네일만 바뀌어도 보낸다', () => {
    const base = baselineFromPages('p1', 'r1', [page(0, 'a')])
    const inc = buildIncrementalPayload(
      { ...full, pages: [{ ...page(0, 'a'), thumbnail: 'data:x' }] },
      base,
    )
    expect(inc?.pages).toHaveLength(1)
  })

  it('기준선이 없거나 다른 작품이거나 인덱스가 불연속이면 null(전체 저장)', () => {
    const base = baselineFromPages('p1', 'r1', full.pages)
    expect(buildIncrementalPayload(full, null)).toBeNull()
    expect(buildIncrementalPayload({ ...full, projectId: 'p2' }, base)).toBeNull()
    expect(buildIncrementalPayload({ ...full, projectId: undefined }, base)).toBeNull()
    expect(
      buildIncrementalPayload({ ...full, pages: [page(0, 'a'), page(2, 'c')] }, base),
    ).toBeNull()
  })
})

describe('useSaveProject 증분 저장', () => {
  const fetchMock = vi.fn()
  const ok = (savedAt: string, projectId = 'p1') =>
    new Response(JSON.stringify({ projectId, savedAt }), { status: 200 })

  beforeEach(() => {
    fetchMock.mockReset()
    vi.stubGlobal('fetch', fetchMock)
  })
  afterEach(() => vi.unstubAllGlobals())

  function project(values: string[]): ProjectData {
    return {
      id: 'local-uuid',
      title: '작품',
      formatId: 'preset:b5-novel',
      pages: values.map((v, i) => page(i, v)),
    } as unknown as ProjectData
  }
  const snapshot: LoadedServerSnapshot = {
    projectId: 'p1',
    revision: '2026-12-09T01:00:00.000Z',
    pages: [page(0, 'a'), page(1, 'b')],
  }
  function sent(n: number): SavePayload {
    const init = fetchMock.mock.calls[n]?.[1] as RequestInit
    return JSON.parse(init.body as string) as SavePayload
  }

  async function render(p: ProjectData, snap: LoadedServerSnapshot | null) {
    const { useSaveProject } = await import('../components/editor/hooks/useSaveProject')
    return renderHook(({ proj }) => useSaveProject(proj, snap), { initialProps: { proj: p } })
  }

  it('불러온 작품은 그 projectId 로, 바뀐 페이지만 보낸다', async () => {
    fetchMock.mockResolvedValue(ok('2026-12-09T02:00:00.000Z'))
    const { result } = await render(project(['a', 'B']), snapshot)
    await act(async () => {
      await result.current.triggerSave()
    })
    const body = sent(0)
    expect(body.projectId).toBe('p1')
    expect(body.pages).toEqual([page(1, 'B')])
    expect(body.incremental).toEqual({ baseRevision: snapshot.revision, pageCount: 2 })
    expect(result.current.serverProjectId).toBe('p1')
  })

  it('성공한 저장이 다음 기준선 — 다시 저장하면 바뀐 페이지 없음, 새 버전 기준', async () => {
    fetchMock
      .mockResolvedValueOnce(ok('2026-12-09T02:00:00.000Z'))
      .mockResolvedValueOnce(ok('2026-12-09T03:00:00.000Z'))
    const { result } = await render(project(['a', 'B']), snapshot)
    await act(async () => {
      await result.current.triggerSave()
    })
    await act(async () => {
      await result.current.triggerSave()
    })
    const second = sent(1)
    expect(second.pages).toEqual([])
    expect(second.incremental?.baseRevision).toBe('2026-12-09T02:00:00.000Z')
  })

  it('409 면 전체 저장으로 다시 보낸다', async () => {
    fetchMock
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: 'conflict' }), { status: 409 }))
      .mockResolvedValueOnce(ok('2026-12-09T02:00:00.000Z'))
    const { result } = await render(project(['a', 'B']), snapshot)
    await act(async () => {
      await result.current.triggerSave()
    })
    expect(fetchMock).toHaveBeenCalledTimes(2)
    const retry = sent(1)
    expect(retry.incremental).toBeUndefined()
    expect(retry.pages).toEqual([page(0, 'a'), page(1, 'B')])
    expect(result.current.serverSaveStatus).toBe('saved')
  })

  it('불러온 작품이 없으면(첫 저장) 전체 저장', async () => {
    fetchMock.mockResolvedValue(ok('2026-12-09T02:00:00.000Z', 'new-1'))
    const { result } = await render(project(['a']), null)
    await act(async () => {
      await result.current.triggerSave()
    })
    const body = sent(0)
    expect(body.projectId).toBeUndefined()
    expect(body.incremental).toBeUndefined()
  })

  it('버전이 없는 구버전 응답이면 projectId 만 쓰고 전체 저장', async () => {
    fetchMock.mockResolvedValue(ok('2026-12-09T02:00:00.000Z'))
    const { result } = await render(project(['a', 'B']), { ...snapshot, revision: '' })
    await act(async () => {
      await result.current.triggerSave()
    })
    const body = sent(0)
    expect(body.projectId).toBe('p1')
    expect(body.incremental).toBeUndefined()
    expect(body.pages).toHaveLength(2)
  })
  it('저장 중 올린 사진은 onImagesUploaded 로 data URL → URL 목록을 넘긴다', async () => {
    const { resetImageUploadCache } = await import('../components/editor/hooks/image-upload')
    resetImageUploadCache()
    const dataUrl = 'data:image/png;base64,iVBORw0KGgo='
    const uploaded = 'https://cdn.example/user-images/u1/x.png'
    fetchMock.mockImplementation((url: string) =>
      Promise.resolve(
        url === '/api/uploads/image'
          ? new Response(JSON.stringify({ url: uploaded }), { status: 200 })
          : ok('2026-12-09T02:00:00.000Z'),
      ),
    )
    const onImagesUploaded = vi.fn()
    const { useSaveProject } = await import('../components/editor/hooks/useSaveProject')
    const proj = {
      id: 'local-uuid',
      title: '작품',
      formatId: 'preset:b5-novel',
      pages: [{ index: 0, fabricJson: { objects: [{ type: 'Image', src: dataUrl }] } }],
    } as unknown as ProjectData
    const { result } = renderHook(() => useSaveProject(proj, null, { onImagesUploaded }))
    await act(async () => {
      await result.current.triggerSave()
    })
    expect(onImagesUploaded).toHaveBeenCalledTimes(1)
    const map = onImagesUploaded.mock.calls[0]?.[0] as ReadonlyMap<string, string>
    expect(map.get(dataUrl)).toBe(uploaded)
    const saveCall = fetchMock.mock.calls.find(([u]) => u !== '/api/uploads/image')
    expect(String((saveCall?.[1] as RequestInit).body)).toContain(uploaded)
  })
})
