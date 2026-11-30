/**
 * 로그인 후 이동할 `?next=` 경로 — 같은 사이트 경로만 허용한다(외부 URL로의 오픈 리다이렉트 차단).
 * `/foo` 는 통과, `//evil.com` · `https://…` · 빈 값은 `/`.
 */
export function safeNextPath(search: string): string {
  const requested = new URLSearchParams(search).get('next') ?? '/'
  return requested.startsWith('/') && !requested.startsWith('//') ? requested : '/'
}
