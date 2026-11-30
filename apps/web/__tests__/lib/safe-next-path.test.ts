import { describe, expect, it } from 'vitest'

import { safeNextPath } from '@/lib/safe-next-path'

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
})
