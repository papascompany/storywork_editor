/**
 * apps/web/middleware.ts — 자기 인증 API 통과 (M9-04 후속: 인증 왕복 3회 → 1회)
 *
 * 1. /api/projects/* 는 미들웨어가 Supabase 를 부르지 않는다(getUser·탈퇴 REST 0회)
 * 2. 그 대신 이 경로의 모든 route.ts 가 스스로 인증 → 401, 탈퇴 확인 → 403 을 하는지 소스로 감사한다.
 *    새 라우트를 인증 없이 추가하면 이 테스트가 실패한다.
 * 3. 페이지 보호(/editor·/mypage)는 그대로
 */

import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'

import type { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const getUser = vi.fn()
const fromSelect = vi.fn()

vi.mock('../lib/supabase/middleware', async () => {
  const { NextResponse } = await import('next/server')
  return {
    createMiddlewareClient: vi.fn((request: NextRequest) => ({
      supabase: {
        auth: { getUser },
        from: () => ({
          select: () => ({
            eq: () => ({ maybeSingle: fromSelect }),
          }),
        }),
      },
      response: NextResponse.next({ request }),
    })),
  }
})

vi.mock('../lib/feature-flags', () => ({
  isDemoModeEnabled: vi.fn(async () => false),
}))

import { createMiddlewareClient } from '../lib/supabase/middleware'
import { middleware } from '../middleware'

/**
 * 미들웨어가 쓰는 부분(nextUrl·headers)만 갖춘 요청.
 * jsdom 환경(setup.ts 가 canvas 스텁 때문에 jsdom 필요)에서는 NextRequest 의 headers 가
 * 전역 Headers 인스턴스가 아니라 NextResponse.next({ request }) 가 거부한다.
 */
function req(pathname: string): NextRequest {
  const make = (): URL & { clone: () => URL } =>
    Object.assign(new URL(pathname, 'https://storywork.test'), { clone: make })
  return { nextUrl: make(), headers: new Headers() } as unknown as NextRequest
}

beforeEach(() => {
  vi.clearAllMocks()
  getUser.mockResolvedValue({ data: { user: { id: 'u1', email: 'a@b.c' } } })
  fromSelect.mockResolvedValue({ data: { deletedAt: null } })
})

describe('middleware — 자기 인증 API', () => {
  it.each([
    '/api/projects/save',
    '/api/projects/abc',
    '/api/projects/abc/publish',
    '/api/projects',
  ])('%s 는 Supabase 를 부르지 않고 통과한다', async (p) => {
    const res = await middleware(req(p))
    expect(createMiddlewareClient).not.toHaveBeenCalled()
    expect(getUser).not.toHaveBeenCalled()
    expect(fromSelect).not.toHaveBeenCalled()
    expect(res.status).toBe(200)
    expect(res.headers.get('location')).toBeNull()
  })

  it('비슷한 이름의 다른 경로(/api/projectsX)는 자기 인증 대상이 아니다', async () => {
    await middleware(req('/api/projectsX'))
    expect(createMiddlewareClient).toHaveBeenCalled()
  })
})

describe('middleware — 페이지 보호는 그대로', () => {
  it('/editor 미인증 → /login 리다이렉트', async () => {
    getUser.mockResolvedValue({ data: { user: null } })
    const res = await middleware(req('/editor'))
    expect(res.headers.get('location')).toContain('/login?next=%2Feditor')
  })

  it('/mypage 탈퇴 사용자 → /goodbye 리다이렉트', async () => {
    fromSelect.mockResolvedValue({ data: { deletedAt: '2026-12-01T00:00:00.000Z' } })
    const res = await middleware(req('/mypage'))
    expect(res.headers.get('location')).toMatch(/\/goodbye$/)
  })

  it('공개 경로는 세션 갱신(getUser)만 한다', async () => {
    const res = await middleware(req('/showcase'))
    expect(getUser).toHaveBeenCalledTimes(1)
    expect(fromSelect).not.toHaveBeenCalled()
    expect(res.headers.get('location')).toBeNull()
  })
})

// ─── 라우트 감사 ────────────────────────────────────────────────────────────

const PROJECTS_API_DIR = path.resolve(__dirname, '../app/api/projects')

function findRouteFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name)
    if (statSync(full).isDirectory()) return findRouteFiles(full)
    return /^route\.(ts|tsx|js)$/.test(name) ? [full] : []
  })
}

const routeFiles = findRouteFiles(PROJECTS_API_DIR)

describe('/api/projects 라우트 감사 — 미들웨어 대신 스스로 인증', () => {
  it('감사 대상 라우트가 있다', () => {
    expect(routeFiles.length).toBeGreaterThanOrEqual(5)
  })

  it.each(routeFiles.map((f) => [path.relative(PROJECTS_API_DIR, f), f]))(
    '%s — 핸들러마다 getUser → 401 → 탈퇴 확인(403) 후 데이터 접근',
    (_rel, file) => {
      const src = readFileSync(file, 'utf8')
      const handlers = src.match(/export async function (GET|POST|PUT|PATCH|DELETE)\b/g) ?? []
      const getUsers = src.match(/\.auth\.getUser\(\)/g) ?? []
      const guards = src.match(/guardDeletedUser\(dbUser\)/g) ?? []

      expect(handlers.length).toBeGreaterThan(0)
      // 핸들러 수만큼 인증·탈퇴 확인이 있어야 한다
      expect(getUsers.length).toBeGreaterThanOrEqual(handlers.length)
      expect(guards.length).toBeGreaterThanOrEqual(handlers.length)
      expect(src).toMatch(/,\s*401\)/)

      // 사용자 외 데이터(작품·페이지·판형 등) 접근은 첫 탈퇴 확인 뒤에만 나온다
      const firstGetUser = src.search(/\.auth\.getUser\(\)/)
      const firstGuard = src.search(/guardDeletedUser\(dbUser\)/)
      const firstDataAccess = src.search(/prisma\.(?!user\b)[a-zA-Z]+\.|\$transaction|\$queryRaw/)
      expect(firstGetUser).toBeLessThan(firstGuard)
      if (firstDataAccess >= 0) expect(firstGuard).toBeLessThan(firstDataAccess)
    },
  )
})
