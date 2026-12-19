import { describe, expect, it } from 'vitest'

import { safeNextPath, sanitizeNextPath } from '@/lib/safe-next-path'

describe('safeNextPath — 로그인 후 이동 경로', () => {
  it('같은 사이트 경로는 그대로', () => {
    expect(safeNextPath('?next=/editor/abc')).toBe('/editor/abc')
    expect(safeNextPath('?next=%2Fmypage%3Ftab%3D1')).toBe('/mypage?tab=1')
  })

  it('next 가 없으면 홈', () => {
    expect(safeNextPath('')).toBe('/')
    expect(safeNextPath('?foo=1')).toBe('/')
  })

  it('외부 URL·프로토콜 상대 경로는 홈으로 막는다', () => {
    expect(safeNextPath('?next=https://evil.com')).toBe('/')
    expect(safeNextPath('?next=//evil.com')).toBe('/')
    expect(safeNextPath('?next=evil.com')).toBe('/')
  })

  it('브라우저가 // 로 바꾸는 우회 경로도 막는다(백슬래시·탭·줄바꿈·점 경로)', () => {
    expect(safeNextPath('?next=/%5Cevil.com')).toBe('/')
    expect(safeNextPath('?next=%2F%09%2Fevil.com')).toBe('/')
    expect(safeNextPath('?next=%2F%0A%2Fevil.com')).toBe('/')
    expect(safeNextPath('?next=/.//evil.com')).toBe('/')
    expect(safeNextPath('?next=/a/..//evil.com')).toBe('/')
  })

  it('통과시킨 경로는 정규화된 같은 사이트 경로다', () => {
    expect(safeNextPath('?next=/editor/../mypage%3Ftab%3D1%23top')).toBe('/mypage?tab=1#top')
  })
})

describe('sanitizeNextPath — OAuth 콜백', () => {
  it('없거나 외부면 홈, 같은 사이트 경로는 그대로', () => {
    expect(sanitizeNextPath(null)).toBe('/')
    expect(sanitizeNextPath('/\\evil.com')).toBe('/')
    expect(sanitizeNextPath('/editor/abc')).toBe('/editor/abc')
  })
})
