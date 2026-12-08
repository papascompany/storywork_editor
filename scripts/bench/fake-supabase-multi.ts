/**
 * scripts/bench/fake-supabase-multi.ts — M9-04 저장 벤치용 다중 사용자 가짜 Supabase 인증 서버
 *
 * e2e 의 `apps/web/e2e/support/fake-supabase.ts` 는 사용자 1명 고정이다. 벤치는 사용자 100명이
 * 각자 자기 작품을 저장해야 하므로, 액세스 토큰 `bench-<n>` 을 사용자 `bench-<n>@storywork.test` 로
 * 돌려준다. web 은 NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321 로 빌드돼 있어야 한다.
 * 프로덕션 코드에는 어떤 우회도 없다.
 *
 * - GET /auth/v1/user  → Authorization: Bearer bench-<n> 의 사용자 (모르는 토큰은 401)
 * - /rest/v1/*         → [] (미들웨어 탈퇴 여부 조회 → 해당 없음)
 * - 그 외              → {}
 *
 * 실제 Supabase 는 네트워크 왕복이 있으므로 `latencyMs` 로 응답 지연을 흉내낼 수 있다(기본 0).
 */
import http from 'node:http'

export const FAKE_SUPABASE_PORT = 54321

export function benchEmail(n: number): string {
  return `bench-${String(n).padStart(3, '0')}@storywork.test`
}

export function benchUserId(n: number): string {
  return `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
}

function benchUser(n: number) {
  return {
    id: benchUserId(n),
    aud: 'authenticated',
    role: 'authenticated',
    email: benchEmail(n),
    app_metadata: { provider: 'email' },
    user_metadata: {},
    created_at: '2026-01-01T00:00:00Z',
  }
}

/** @supabase/ssr 가 읽는 세션 쿠키 헤더 값 — 키는 `sb-<Supabase URL hostname 첫 라벨>-auth-token` (127.0.0.1 → sb-127) */
export function benchCookieHeader(n: number): string {
  const session = {
    access_token: `bench-${n}`,
    token_type: 'bearer',
    expires_in: 3600,
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    refresh_token: `bench-refresh-${n}`,
    user: benchUser(n),
  }
  return `sb-127-auth-token=base64-${Buffer.from(JSON.stringify(session)).toString('base64url')}`
}

export type FakeSupabaseStats = { authCalls: number; restCalls: number }

export async function startFakeSupabaseMulti(opts: { latencyMs?: number } = {}): Promise<{
  stats: FakeSupabaseStats
  close: () => Promise<void>
}> {
  const latencyMs = opts.latencyMs ?? 0
  const stats: FakeSupabaseStats = { authCalls: 0, restCalls: 0 }

  const server = http.createServer((req, res) => {
    const headers = { 'content-type': 'application/json' }
    const url = req.url ?? ''
    let status = 200
    let body = '{}'
    if (url.startsWith('/auth/v1/user')) {
      stats.authCalls += 1
      const m = /^Bearer bench-(\d+)$/.exec(req.headers.authorization ?? '')
      if (m) body = JSON.stringify(benchUser(Number(m[1])))
      else {
        status = 401
        body = JSON.stringify({ message: 'invalid token' })
      }
    } else if (url.startsWith('/rest/v1/')) {
      stats.restCalls += 1
      body = '[]'
    }
    const send = () => {
      res.writeHead(status, headers)
      res.end(body)
    }
    if (latencyMs > 0) setTimeout(send, latencyMs)
    else send()
  })
  server.keepAliveTimeout = 30_000

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(FAKE_SUPABASE_PORT, '127.0.0.1', () => resolve())
  })
  return {
    stats,
    close: () => new Promise<void>((done) => server.close(() => done())),
  }
}
