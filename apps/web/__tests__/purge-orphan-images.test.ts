/**
 * 고아 사진 정리 — 판정(30일 유예·전체 참조) · 안전장치 · 삭제 · cron 라우트
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const M = vi.hoisted(() => ({ remove: vi.fn(), from: vi.fn(), queryRaw: vi.fn() }))
vi.mock('@/lib/supabase-admin', () => ({
  getAdminClient: () => ({ storage: { from: M.from } }),
}))
vi.mock('@/lib/prisma', () => ({ prisma: { $queryRaw: M.queryRaw } }))

import {
  findOrphanImages,
  ORPHAN_GRACE_DAYS,
  removeUserImages,
} from '../lib/uploads/purge-orphan-images'

type Db = Parameters<typeof findOrphanImages>[0]
const db = { $queryRaw: M.queryRaw } as unknown as Db
const NOW = new Date('2026-12-09T00:00:00Z')

function sqlOf(call: unknown[]): { text: string; values: unknown[] } {
  const [strings, ...values] = call as [TemplateStringsArray, ...unknown[]]
  return { text: strings.join('?'), values }
}

beforeEach(() => {
  vi.clearAllMocks()
  M.from.mockReturnValue({ remove: M.remove })
  M.remove.mockResolvedValue({ error: null })
})

describe('findOrphanImages', () => {
  it('30일 지난, 어디에도 참조되지 않은 파일 경로를 돌려준다', async () => {
    M.queryRaw
      .mockResolvedValueOnce([{ pages_with_marker: 3, referenced: 5 }])
      .mockResolvedValueOnce([{ name: 'u1/a.png' }, { name: 'u2/b.jpg' }])
    const r = await findOrphanImages(db, { now: NOW, limit: 10 })
    expect(r).toEqual({ paths: ['u1/a.png', 'u2/b.jpg'], referenced: 5 })

    expect(ORPHAN_GRACE_DAYS).toBe(30)
    const q = sqlOf(M.queryRaw.mock.calls[1] as unknown[])
    expect(q.text).toContain('storage.objects')
    // 페이지·템플릿·작품 설정 모두에서 참조를 찾는다 (소유자 조건 없음)
    expect(q.text).toContain('"Page"')
    expect(q.text).toContain('"Template"')
    expect(q.text).toContain('"Project"')
    expect(q.text).not.toContain('ownerId')
    const cutoff = q.values.find((v) => v instanceof Date) as Date
    expect(cutoff.toISOString()).toBe('2026-11-09T00:00:00.000Z')
    expect(q.values).toContain('user-images')
    expect(q.values).toContain(10)
  })

  it('참조 정규식이 공개 URL 에서 경로를 뽑는다', async () => {
    M.queryRaw.mockResolvedValueOnce([{ pages_with_marker: 0, referenced: 0 }])
    M.queryRaw.mockResolvedValueOnce([])
    await findOrphanImages(db, { now: NOW, limit: 1 })
    const pattern = sqlOf(M.queryRaw.mock.calls[0] as unknown[]).values[0] as string
    const json = JSON.stringify({
      src: 'https://x.supabase.co/storage/v1/object/public/user-images/ckuser1/1f2e-3d.jpg',
    })
    expect(new RegExp(pattern).exec(json)?.[1]).toBe('ckuser1/1f2e-3d.jpg')
  })

  it('주소를 담은 문서가 있는데 참조가 0건이면 지우지 않고 던진다', async () => {
    M.queryRaw.mockResolvedValueOnce([{ pages_with_marker: 2, referenced: 0 }])
    await expect(findOrphanImages(db, { now: NOW, limit: 10 })).rejects.toThrow('참조')
    expect(M.queryRaw).toHaveBeenCalledTimes(1)
  })
})

describe('removeUserImages', () => {
  it('100개씩 나눠 지운다', async () => {
    const paths = Array.from({ length: 250 }, (_, i) => `u/${i}.png`)
    expect(await removeUserImages(paths)).toBe(250)
    expect(M.from).toHaveBeenCalledWith('user-images')
    expect(M.remove).toHaveBeenCalledTimes(3)
  })

  it('삭제 오류는 던진다', async () => {
    M.remove.mockResolvedValue({ error: { message: 'boom' } })
    await expect(removeUserImages(['u/a.png'])).rejects.toThrow('boom')
  })
})

describe('GET /api/cron/purge-orphan-images', () => {
  const SECRET = 'test-cron-secret'
  beforeEach(() => {
    process.env['CRON_SECRET'] = SECRET
  })
  afterEach(() => {
    delete process.env['CRON_SECRET']
  })

  async function call(token?: string, query = '') {
    const { GET } = await import('../app/api/cron/purge-orphan-images/route')
    return GET(
      new Request(`http://localhost:3000/api/cron/purge-orphan-images${query}`, {
        headers: token ? { authorization: `Bearer ${token}` } : {},
      }),
    )
  }

  it('시크릿이 없으면 401', async () => {
    const res = await call()
    expect(res.status).toBe(401)
    expect(M.queryRaw).not.toHaveBeenCalled()
  })

  it('고아 파일을 지우고 개수를 돌려준다', async () => {
    M.queryRaw
      .mockResolvedValueOnce([{ pages_with_marker: 1, referenced: 1 }])
      .mockResolvedValueOnce([{ name: 'u1/a.png' }])
    const res = await call(SECRET)
    const body = (await res.json()) as { removedCount: number; orphanCount: number }
    expect(res.status).toBe(200)
    expect(body).toMatchObject({ orphanCount: 1, removedCount: 1 })
    expect(M.remove).toHaveBeenCalledWith(['u1/a.png'])
  })

  it('dryRun=1 이면 지우지 않는다', async () => {
    M.queryRaw
      .mockResolvedValueOnce([{ pages_with_marker: 1, referenced: 1 }])
      .mockResolvedValueOnce([{ name: 'u1/a.png' }])
    const res = await call(SECRET, '?dryRun=1')
    const body = (await res.json()) as { dryRun: boolean; orphanCount: number }
    expect(body).toMatchObject({ dryRun: true, orphanCount: 1 })
    expect(M.remove).not.toHaveBeenCalled()
  })

  it('안전장치에 걸리면 500, 아무것도 지우지 않는다', async () => {
    M.queryRaw.mockResolvedValueOnce([{ pages_with_marker: 4, referenced: 0 }])
    const res = await call(SECRET)
    expect(res.status).toBe(500)
    expect(M.remove).not.toHaveBeenCalled()
  })
})
