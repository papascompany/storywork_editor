/**
 * 로그인 후 이동할 `?next=` 경로 — 같은 사이트 경로만 허용한다(오픈 리다이렉트 차단).
 * apps/web/lib/safe-next-path.ts 와 같은 규칙(앱 간 import 금지라 복제 — 고치면 둘 다).
 *
 * 앞 글자만 보면 뚫린다: 브라우저는 상대 경로를 풀 때 `\` 를 `/` 로 바꾸고 탭·줄바꿈을 지운다
 * (`/\evil.com` · `/<TAB>/evil.com` → `//evil.com`). 브라우저와 같은 방식으로 풀어 같은 사이트인지 확인하고,
 * 정규화 결과가 `//` 로 시작하면(`/.//evil.com`) 막는다.
 */
const BASE = 'https://storywork-admin.invalid'

export function sanitizeNextPath(requested: string | null | undefined): string {
  if (!requested || !requested.startsWith('/')) return '/'
  let url: URL
  try {
    url = new URL(requested, BASE)
  } catch {
    return '/'
  }
  if (url.origin !== BASE) return '/'
  const path = `${url.pathname}${url.search}${url.hash}`
  return path.startsWith('//') ? '/' : path
}
