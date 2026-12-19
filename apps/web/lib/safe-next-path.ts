/**
 * 로그인 후 이동할 `?next=` 경로 — 같은 사이트 경로만 허용한다(외부 URL로의 오픈 리다이렉트 차단).
 *
 * 앞 글자만 보면 뚫린다: 브라우저는 상대 경로를 풀 때 `\` 를 `/` 로 바꾸고 탭·줄바꿈을 지운다
 * (`/\evil.com` · `/<TAB>/evil.com` → `//evil.com` → 외부 사이트). 그래서 브라우저와 같은 방식(WHATWG URL)으로
 * 풀어 본 뒤 같은 사이트인지 확인하고, 정규화된 경로를 돌려준다. 정규화 결과가 `//` 로 시작하면
 * (`/.//evil.com`) 다시 쓰일 때 외부로 나가므로 막는다.
 */
const BASE = 'https://storywork.invalid'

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

/** 쿼리 문자열(`window.location.search`)의 `next` — `/foo` 는 통과, 외부·우회 경로·빈 값은 `/` */
export function safeNextPath(search: string): string {
  return sanitizeNextPath(new URLSearchParams(search).get('next'))
}
