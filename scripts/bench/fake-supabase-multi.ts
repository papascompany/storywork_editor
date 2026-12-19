/**
 * scripts/bench/fake-supabase-multi.ts — M9-04 저장 벤치용 다중 사용자 가짜 Supabase 인증 서버
 *
 * e2e 의 `apps/web/e2e/support/fake-supabase.ts` 는 사용자 1명 고정이다. 벤치는 사용자 100명이
 * 각자 자기 작품을 저장해야 하므로, 액세스 토큰 `bench-<n>` 을 사용자 `bench-<n>@storywork.test` 로
 * 돌려준다. web 은 NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321 로 빌드돼 있어야 한다.
 * 프로덕션 코드에는 어떤 우회도 없다.
 *
 * - 액세스 토큰은 실제 Supabase 처럼 ES256 서명 JWT(sub·email). 서명 키는 실행마다 새로 만든다
 * - GET /auth/v1/.well-known/jwks.json → 그 공개키 (저장 라우트의 getClaims 가 로컬 검증에 쓴다)
 * - GET /auth/v1/user  → Bearer 토큰이 이 서버가 서명한 JWT 면 그 사용자 (아니면 401)
 * - /rest/v1/*         → [] (미들웨어 탈퇴 여부 조회 → 해당 없음)
 * - 그 외              → {}
 *
 * 실제 Supabase 는 네트워크 왕복이 있으므로 `latencyMs` 로 응답 지연을 흉내낼 수 있다(기본 0).
 */
import { generateKeyPairSync, sign, verify } from 'node:crypto'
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

const KID = 'bench-es256'
const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
const JWKS = JSON.stringify({
  keys: [{ ...publicKey.export({ format: 'jwk' }), kid: KID, alg: 'ES256', use: 'sig' }],
})

const b64url = (v: string | Buffer) => Buffer.from(v).toString('base64url')

function benchAccessToken(n: number): string {
  const now = Math.floor(Date.now() / 1000)
  const head = b64url(JSON.stringify({ alg: 'ES256', typ: 'JWT', kid: KID }))
  const body = b64url(
    JSON.stringify({
      sub: benchUserId(n),
      email: benchEmail(n),
      aud: 'authenticated',
      role: 'authenticated',
      iat: now,
      exp: now + 3600,
    }),
  )
  const sig = sign('sha256', Buffer.from(`${head}.${body}`), {
    key: privateKey,
    dsaEncoding: 'ieee-p1363',
  })
  return `${head}.${body}.${b64url(sig)}`
}

/** 이 서버가 서명한 토큰이면 사용자 번호, 아니면 null */
function userOfToken(token: string): number | null {
  const [head, body, sig] = token.split('.')
  if (!head || !body || !sig) return null
  const ok = verify(
    'sha256',
    Buffer.from(`${head}.${body}`),
    { key: publicKey, dsaEncoding: 'ieee-p1363' },
    Buffer.from(sig, 'base64url'),
  )
  if (!ok) return null
  const m = /^bench-(\d+)@/.exec(
    String((JSON.parse(Buffer.from(body, 'base64url').toString()) as { email?: unknown }).email),
  )
  return m ? Number(m[1]) : null
}

/** @supabase/ssr 가 읽는 세션 쿠키 헤더 값 — 키는 `sb-<Supabase URL hostname 첫 라벨>-auth-token` (127.0.0.1 → sb-127) */
export function benchCookieHeader(n: number): string {
  const session = {
    access_token: benchAccessToken(n),
    token_type: 'bearer',
    expires_in: 3600,
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    refresh_token: `bench-refresh-${n}`,
    user: benchUser(n),
  }
  return `sb-127-auth-token=base64-${Buffer.from(JSON.stringify(session)).toString('base64url')}`
}

export type FakeSupabaseStats = { authCalls: number; jwksCalls: number; restCalls: number }

export async function startFakeSupabaseMulti(opts: { latencyMs?: number } = {}): Promise<{
  stats: FakeSupabaseStats
  close: () => Promise<void>
}> {
  const latencyMs = opts.latencyMs ?? 0
  const stats: FakeSupabaseStats = { authCalls: 0, jwksCalls: 0, restCalls: 0 }

  const server = http.createServer((req, res) => {
    const headers = { 'content-type': 'application/json' }
    const url = req.url ?? ''
    let status = 200
    let body = '{}'
    if (url.startsWith('/auth/v1/.well-known/jwks.json')) {
      stats.jwksCalls += 1
      body = JWKS
    } else if (url.startsWith('/auth/v1/user')) {
      stats.authCalls += 1
      const m = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')
      const n = m?.[1] ? userOfToken(m[1]) : null
      if (n !== null) body = JSON.stringify(benchUser(n))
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
