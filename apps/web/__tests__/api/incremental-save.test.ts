/**
 * incremental-save.test.ts — 증분 저장 (M9-04 후속)
 *
 * 계약:
 *  - incremental 이면 바뀐 페이지만 upsert, pageCount 이후 페이지 삭제, 전체 재생성(deleteMany 전체·createMany) 없음
 *  - 작품 버전(updatedAt)이 baseRevision 과 다르면 409, 페이지를 건드리지 않는다
 *  - 응답 savedAt = 저장된 updatedAt (다음 baseRevision)
 *  - 형식 검증: projectId 필수, 인덱스는 pageCount 미만·중복 없음, 전체 저장은 페이지 1개 이상
 */
import type { NextResponse } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockGetPrismaClient = vi.fn()
vi.mock('../../app/api/_lib/prisma', () => ({
  getPrismaClient: () => mockGetPrismaClient(),
}))
const mockGetUser = vi.fn()
vi.mock('@/lib/supabase/server', () => ({
  createWebServerClient: () =>
    Promise.resolve({
      auth: {
        getUser: () => mockGetUser(),
        // 저장 라우트는 getClaims — 같은 mock 결과를 claims 형태로 돌려준다
        getClaims: async () => {
          const r = (await mockGetUser()) as {
            data: { user: { email?: string } | null }
            error: unknown
          }
          return {
            data: r.data.user ? { claims: { email: r.data.user.email } } : null,
            error: r.error,
          }
        },
      },
    }),
}))
vi.mock('../../app/api/_lib/require-active-user', () => ({ guardDeletedUser: () => null }))

const USER = { id: 'user-1', email: 'test@example.com', deletedAt: null }
const FORMAT = { id: 'preset-b5-novel', unit: 'mm' }
const BASE = '2026-12-09T01:00:00.000Z'

function makePrisma(opts: { updatedCount?: number; owner?: string } = {}) {
  const tx = {
    project: { updateMany: vi.fn().mockResolvedValue({ count: opts.updatedCount ?? 1 }) },
    page: {
      deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
      upsert: vi.fn().mockResolvedValue({}),
    },
  }
  const prisma = {
    tx,
    user: { findUnique: vi.fn().mockResolvedValue(USER) },
    format: { findUnique: vi.fn().mockResolvedValue(FORMAT) },
    project: {
      findUnique: vi.fn().mockResolvedValue({ id: 'p1', ownerId: opts.owner ?? 'user-1' }),
      update: vi.fn(),
      create: vi.fn().mockResolvedValue({ id: 'new-1' }),
    },
    page: { deleteMany: vi.fn(), createMany: vi.fn() },
    $transaction: vi.fn(async (arg: unknown) =>
      typeof arg === 'function' ? (arg as (t: typeof tx) => Promise<unknown>)(tx) : [],
    ),
  }
  mockGetPrismaClient.mockReturnValue(prisma)
  return prisma
}

async function callSave(body: Record<string, unknown>) {
  const { POST } = await import('../../app/api/projects/save/route')
  const res = (await POST(
    new Request('http://localhost/api/projects/save', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  )) as NextResponse
  return { status: res.status, data: (await res.json()) as Record<string, unknown> }
}

const base = { projectId: 'p1', title: '작품', formatId: 'preset-b5-novel' }

beforeEach(() => {
  vi.clearAllMocks()
  mockGetUser.mockResolvedValue({ data: { user: { email: USER.email } }, error: null })
})

describe('POST /api/projects/save — 증분 저장', () => {
  it('바뀐 페이지만 upsert 하고 pageCount 이후를 지운다', async () => {
    const prisma = makePrisma()
    const { status, data } = await callSave({
      ...base,
      incremental: { baseRevision: BASE, pageCount: 3 },
      pages: [{ index: 1, fabricJson: {} }],
    })
    expect(status).toBe(200)
    const where = prisma.tx.project.updateMany.mock.calls[0]?.[0] as {
      where: { id: string; updatedAt: Date }
      data: { updatedAt: Date }
    }
    expect(where.where.id).toBe('p1')
    expect(where.where.updatedAt.toISOString()).toBe(BASE)
    expect(prisma.tx.page.deleteMany).toHaveBeenCalledWith({
      where: { projectId: 'p1', index: { gte: 3 } },
    })
    expect(prisma.tx.page.upsert).toHaveBeenCalledTimes(1)
    expect(prisma.tx.page.upsert.mock.calls[0]?.[0]).toMatchObject({
      where: { projectId_index: { projectId: 'p1', index: 1 } },
    })
    // 전체 재생성 경로는 타지 않는다
    expect(prisma.page.createMany).not.toHaveBeenCalled()
    expect(prisma.project.update).not.toHaveBeenCalled()
    // 응답 savedAt = 저장한 updatedAt
    expect(data['savedAt']).toBe(where.data.updatedAt.toISOString())
  })

  it('바뀐 페이지가 없어도(제목만 변경) 반영한다', async () => {
    const prisma = makePrisma()
    const { status } = await callSave({
      ...base,
      incremental: { baseRevision: BASE, pageCount: 2 },
      pages: [],
    })
    expect(status).toBe(200)
    expect(prisma.tx.project.updateMany).toHaveBeenCalled()
    expect(prisma.tx.page.upsert).not.toHaveBeenCalled()
  })

  it('버전이 다르면 409, 페이지를 건드리지 않는다', async () => {
    const prisma = makePrisma({ updatedCount: 0 })
    const { status } = await callSave({
      ...base,
      incremental: { baseRevision: BASE, pageCount: 2 },
      pages: [{ index: 0, fabricJson: {} }],
    })
    expect(status).toBe(409)
    expect(prisma.tx.page.deleteMany).not.toHaveBeenCalled()
    expect(prisma.tx.page.upsert).not.toHaveBeenCalled()
  })

  it('토큰 검증(getClaims)이 실패하면 401, DB 를 건드리지 않는다', async () => {
    const prisma = makePrisma({ updatedCount: 1 })
    mockGetUser.mockResolvedValue({ data: { user: null }, error: new Error('invalid JWT') })
    const { status } = await callSave({ ...base, pages: [{ index: 0, fabricJson: {} }] })
    expect(status).toBe(401)
    expect(prisma.tx.page.upsert).not.toHaveBeenCalled()
  })

  it('다른 사람 작품이면 403', async () => {
    const prisma = makePrisma({ owner: 'someone-else' })
    const { status } = await callSave({
      ...base,
      incremental: { baseRevision: BASE, pageCount: 1 },
      pages: [{ index: 0, fabricJson: {} }],
    })
    expect(status).toBe(403)
    expect(prisma.tx.project.updateMany).not.toHaveBeenCalled()
  })

  it.each([
    ['projectId 없음', { projectId: undefined }],
    ['pageCount 이상 인덱스', { pages: [{ index: 2, fabricJson: {} }] }],
    [
      '중복 인덱스',
      {
        pages: [
          { index: 0, fabricJson: {} },
          { index: 0, fabricJson: {} },
        ],
      },
    ],
    ['baseRevision 형식 오류', { incremental: { baseRevision: 'yesterday', pageCount: 2 } }],
  ])('형식 오류는 400 — %s', async (_name, patch) => {
    makePrisma()
    const { status } = await callSave({
      ...base,
      incremental: { baseRevision: BASE, pageCount: 2 },
      pages: [{ index: 0, fabricJson: {} }],
      ...patch,
    })
    expect(status).toBe(400)
  })

  it('전체 저장은 페이지가 1개 이상이어야 한다', async () => {
    makePrisma()
    const { status } = await callSave({ ...base, pages: [] })
    expect(status).toBe(400)
  })

  it('신규 생성은 updatedAt 을 응답 savedAt 과 같은 값으로 저장한다', async () => {
    const prisma = makePrisma()
    const { data } = await callSave({
      title: '새 작품',
      formatId: 'preset-b5-novel',
      pages: [{ index: 0, fabricJson: {} }],
    })
    const arg = prisma.project.create.mock.calls[0]?.[0] as { data: { updatedAt: Date } }
    expect(data['savedAt']).toBe(arg.data.updatedAt.toISOString())
  })
})
