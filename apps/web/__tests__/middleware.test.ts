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
//
// 미들웨어가 /api/projects 를 인증하지 않으므로, 이 경로로 서비스되는 모든 핸들러가 스스로
// 인증(getUser → 401) · 탈퇴 확인(guardDeletedUser → 403)을 한 뒤에만 데이터·body 에 접근해야 한다.
// 정적 검사의 한계: 핸들러 밖에 정의된 헬퍼 함수 본문은 보지 않는다(호출 위치만 본다).

const APP_DIR = path.resolve(__dirname, '../app')
const HTTP_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'] as const

function findRouteFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name)
    if (statSync(full).isDirectory()) return findRouteFiles(full)
    return /^route\.(ts|tsx|js|mjs)$/.test(name) ? [full] : []
  })
}

/** route group `(x)` 를 뺀 URL 경로 — app/(g)/api/projects/a/route.ts → api/projects/a */
function urlPathOf(file: string): string {
  return path
    .relative(APP_DIR, path.dirname(file))
    .split(path.sep)
    .filter((seg) => !/^\(.+\)$/.test(seg))
    .join('/')
}

const routeFiles = findRouteFiles(APP_DIR).filter((f) => {
  const url = urlPathOf(f)
  return url === 'api/projects' || url.startsWith('api/projects/')
})

/** 주석 제거 — 주석 속 문자열로 검사를 채우지 못하게 */
function stripComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1')
}

/** 인증 전에 나오면 안 되는 접근: body 읽기 · 사용자 외 DB · 트랜잭션 · Storage · 잡 발행 */
const DATA_ACCESS =
  /\breq(?:uest)?\.(?:json|formData|text|arrayBuffer|blob|body)\b|prisma\.(?!user\b)[a-zA-Z]+\.|\btx\.|\$transaction|\$queryRaw|\$executeRaw|\.storage\b|\binngest\.send|\.from\(/

describe('/api/projects 라우트 감사 — 미들웨어 대신 스스로 인증', () => {
  it('감사 대상 라우트가 있다(route group 포함 탐색)', () => {
    expect(routeFiles.length).toBeGreaterThanOrEqual(5)
  })

  it.each(routeFiles.map((f) => [path.relative(APP_DIR, f), f]))(
    '%s — 핸들러마다 getUser·getClaims → 401 → 탈퇴 확인(403) 후 데이터 접근',
    (_rel, file) => {
      const src = stripComments(readFileSync(file, 'utf8'))
      const methodAlt = HTTP_METHODS.join('|')

      // 허용하는 export 형식은 `export async function METHOD` 하나 — 다른 형식은 위 검사를 피할 수 있다
      expect(src).not.toMatch(new RegExp(`export\\s+(?:const|let|var)\\s+(?:${methodAlt})\\b`))
      expect(src).not.toMatch(new RegExp(`export\\s+function\\s+(?:${methodAlt})\\b`))
      expect(src).not.toMatch(new RegExp(`export\\s*\\{[^}]*\\b(?:${methodAlt})\\b[^}]*\\}`))
      expect(src).not.toMatch(/export\s+\*\s+from/)

      const starts = [
        ...src.matchAll(new RegExp(`export async function (?:${methodAlt})\\b`, 'g')),
      ].map((m) => m.index ?? 0)
      expect(starts.length).toBeGreaterThan(0)

      starts.forEach((start, k) => {
        const body = src.slice(start, starts[k + 1] ?? src.length)
        const getUserAt = body.search(/\.auth\.(?:getUser|getClaims)\(\)/)
        const unauthorizedAt = body.search(/,\s*401\)/)
        const guardAt = body.search(/guardDeletedUser\(dbUser\)/)
        const dataAt = body.search(DATA_ACCESS)

        expect(getUserAt, '핸들러에 auth.getUser()·getClaims() 가 없다').toBeGreaterThanOrEqual(0)
        expect(unauthorizedAt, '핸들러에 401 응답이 없다').toBeGreaterThan(getUserAt)
        expect(guardAt, '핸들러에 guardDeletedUser(dbUser) 가 없다').toBeGreaterThan(unauthorizedAt)
        if (dataAt >= 0) expect(dataAt, '탈퇴 확인 전에 데이터·body 접근').toBeGreaterThan(guardAt)
      })
    },
  )
})
