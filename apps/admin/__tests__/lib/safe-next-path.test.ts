import { describe, expect, it } from 'vitest'

import { sanitizeNextPath } from '../../src/lib/safe-next-path'

describe('sanitizeNextPath — admin 로그인 후 이동 경로', () => {
  it('같은 사이트 경로는 그대로, 없으면 홈', () => {
    expect(sanitizeNextPath('/resources?status=pending')).toBe('/resources?status=pending')
    expect(sanitizeNextPath(null)).toBe('/')
  })

  it('외부·프로토콜 상대 경로는 홈', () => {
    expect(sanitizeNextPath('https://evil.com')).toBe('/')
    expect(sanitizeNextPath('//evil.com')).toBe('/')
  })

  it('브라우저가 // 로 바꾸는 우회 경로도 막는다(백슬래시·탭·줄바꿈·점 경로)', () => {
    expect(sanitizeNextPath('/\\evil.com')).toBe('/')
    expect(sanitizeNextPath('/\t/evil.com')).toBe('/')
    expect(sanitizeNextPath('/\n/evil.com')).toBe('/')
    expect(sanitizeNextPath('/.//evil.com')).toBe('/')
  })
})
