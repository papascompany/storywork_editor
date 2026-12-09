/**
 * apps/web/middleware.ts
 *
 * Web 미들웨어 — 모든 요청에 대해:
 * 1. Supabase 세션 갱신 (쿠키 리프레시)
 * 2. 보호 라우트 (/mypage/*, /api/projects/*, /editor/*) 미인증 → /login?next=...
 * 3. 탈퇴(soft-deleted) 사용자 → /goodbye 리다이렉트 (LEGAL-OPS-03)
 * 4. 일반 공개 라우트는 세션 갱신만 하고 통과
 * 5. /api/projects/* 는 미들웨어에서 인증하지 않는다 — 각 라우트가 스스로 인증(401)·탈퇴 확인(403)을 한다
 *    (M9-04 후속: 요청마다 붙던 인증 왕복 3회 → 1회. 라우트 감사 테스트: __tests__/middleware.test.ts)
 *
 * 참조: admin 패턴 (apps/admin/middleware.ts)
 */
import type { NextRequest } from 'next/server'
import { NextResponse } from 'next/server'

import { isDemoModeEnabled } from './lib/feature-flags'
import { createMiddlewareClient } from './lib/supabase/middleware'

// 인증이 필요한 보호 경로 prefix 목록
const PROTECTED_PREFIXES = ['/mypage', '/editor']

// 스스로 인증하는 API — 미들웨어는 Supabase 를 부르지 않고 통과시킨다.
// 이 경로의 모든 route.ts 는 auth.getUser() → 401, Prisma User 조회 → guardDeletedUser(403) 를 거친다.
// 미들웨어 탈퇴 확인은 조회 실패 시 통과(fail-open)라 라우트 확인(fail-closed)보다 약하고,
// API 응답을 /login·/goodbye HTML 로 리다이렉트하는 것도 fetch 호출자에게 맞지 않다.
const SELF_AUTH_API_PREFIX = '/api/projects'

function isSelfAuthApiPath(pathname: string): boolean {
  return pathname === SELF_AUTH_API_PREFIX || pathname.startsWith(`${SELF_AUTH_API_PREFIX}/`)
}

// 데모 모드(admin 토글) 시 익명 허용 경로 — 편집기 시연용.
// /mypage 는 제외(로그인 본인 데이터 전제). /api/projects 는 위 SELF_AUTH 로 라우트가 401 을 낸다.
const DEMO_BYPASS_PREFIXES = ['/editor']

function isDemoBypassPath(pathname: string): boolean {
  return DEMO_BYPASS_PREFIXES.some((prefix) => pathname.startsWith(prefix))
}

// 탈퇴된 사용자 접근 시 /goodbye 로 리다이렉트할 경로 (인증 필요 경로와 동일)
// /mypage/account 는 탈퇴 절차 페이지이므로 제외하지 않음 (이미 탈퇴 시 goodbye 행)
const DELETED_BLOCK_PREFIXES = ['/mypage', '/editor']

function isProtectedPath(pathname: string): boolean {
  return PROTECTED_PREFIXES.some((prefix) => pathname.startsWith(prefix))
}

function isDeletedBlockedPath(pathname: string): boolean {
  return DELETED_BLOCK_PREFIXES.some((prefix) => pathname.startsWith(prefix))
}

export async function middleware(request: NextRequest): Promise<NextResponse> {
  const { pathname } = request.nextUrl

  // 정적 자산 / Next 내부 경로는 즉시 통과
  if (
    pathname.startsWith('/_next/') ||
    pathname.startsWith('/favicon') ||
    pathname.includes('.') // .png, .ico, .svg 등 파일 확장자
  ) {
    return NextResponse.next({ request })
  }

  // /goodbye 자체는 통과 (무한 루프 방지)
  if (pathname === '/goodbye') {
    return NextResponse.next({ request })
  }

  // 스스로 인증하는 API — 세션 갱신도 라우트의 getUser() 가 한다(Route Handler 는 쿠키 쓰기 가능)
  if (isSelfAuthApiPath(pathname)) {
    return NextResponse.next({ request })
  }

  // 세션 쿠키 갱신 (자기 인증 API 를 제외한 모든 경로)
  const { supabase, response } = createMiddlewareClient(request)

  // 보호 경로가 아니면 세션 갱신만 하고 통과
  if (!isProtectedPath(pathname)) {
    await supabase.auth.getUser()
    return response
  }

  // 보호 경로: 인증 확인
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    // 데모 모드(admin 토글): /editor·/api/projects 는 익명 허용해 로그인 없이 시연.
    // isDemoModeEnabled 는 fail-closed(조회 실패 시 false) → 평시 인증 그대로.
    if (isDemoBypassPath(pathname) && (await isDemoModeEnabled())) {
      return response
    }
    const loginUrl = request.nextUrl.clone()
    loginUrl.pathname = '/login'
    loginUrl.searchParams.set('next', pathname)
    return NextResponse.redirect(loginUrl)
  }

  // 탈퇴(soft-deleted) 사용자 차단 (LEGAL-OPS-03)
  // 미들웨어는 Prisma 직접 사용 불가 → Supabase REST API 로 User.deletedAt 확인
  // 성능 고려: 탈퇴 차단 대상 경로에서만 확인
  if (isDeletedBlockedPath(pathname)) {
    try {
      const { data: userData } = await supabase
        .from('User')
        .select('deletedAt')
        .eq('email', user.email ?? '')
        .maybeSingle()

      if (userData && (userData as { deletedAt: string | null }).deletedAt) {
        const goodbyeUrl = request.nextUrl.clone()
        goodbyeUrl.pathname = '/goodbye'
        goodbyeUrl.search = ''
        return NextResponse.redirect(goodbyeUrl)
      }
    } catch (err) {
      // DB 오류 시 통과(fail-open) — 가용성 우선. 단 운영 진단을 위해 반드시 로깅한다
      // (audit: 빈 catch 가 장애를 은폐 + 탈퇴자 통과를 silent 로 허용했음).
      // backstop: 30일 후 hard-delete cron 이 데이터 자체를 영구 파기.
      // TODO(FOLLOWUP): 서버 컴포넌트/projects API 레이어에 deletedAt 재검증(defense-in-depth) 추가.
      console.error('[middleware] deletedAt 확인 실패 — 접근 허용(fail-open):', err)
    }
  }

  return response
}

export const config = {
  matcher: [
    // 정적 자산 제외한 모든 경로
    '/((?!_next/static|_next/image|favicon.ico).*)',
  ],
}
