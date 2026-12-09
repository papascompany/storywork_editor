/**
 * POST /api/uploads/image — 사용자 사진 Storage 업로드
 * 회귀 방지: 미로그인 차단, 매직바이트 검증, 용량 상한, sharp 재인코딩(EXIF 제거), 사용자 폴더 경로
 */
import sharp from 'sharp'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const M = vi.hoisted(() => ({
  getUser: vi.fn(),
  findUser: vi.fn(),
  upload: vi.fn(),
  getPublicUrl: vi.fn(),
  from: vi.fn(),
  queryRaw: vi.fn(),
  findSub: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({
  createWebServerClient: vi.fn().mockResolvedValue({ auth: { getUser: M.getUser } }),
}))
vi.mock('../app/api/_lib/prisma', () => ({
  getPrismaClient: () => ({
    user: { findUnique: M.findUser },
    subscription: { findFirst: M.findSub },
    $queryRaw: M.queryRaw,
  }),
}))
vi.mock('@/lib/supabase-admin', () => ({
  getAdminClient: () => ({ storage: { from: M.from } }),
}))

async function png(w = 8, h = 8): Promise<Buffer> {
  return sharp({
    create: { width: w, height: h, channels: 4, background: { r: 255, g: 0, b: 0, alpha: 0.5 } },
  })
    .png()
    .toBuffer()
}

async function jpegWithExif(): Promise<Buffer> {
  return sharp({ create: { width: 8, height: 4, channels: 3, background: '#00f' } })
    .jpeg()
    .withMetadata({ orientation: 6, exif: { IFD0: { Copyright: 'secret-gps-owner' } } })
    .toBuffer()
}

function req(body: Uint8Array | Buffer, type = 'image/png'): Request {
  return new Request('http://localhost:3000/api/uploads/image', {
    method: 'POST',
    headers: { 'content-type': type },
    body: new Uint8Array(body),
  })
}

async function call(r: Request) {
  const { POST } = await import('../app/api/uploads/image/route')
  return POST(r)
}

describe('POST /api/uploads/image', () => {
  beforeEach(async () => {
    vi.clearAllMocks()
    const { resetRateLimits } = await import('../app/api/_lib/rate-limit')
    resetRateLimits()
    M.getUser.mockResolvedValue({ data: { user: { email: 'a@test.dev' } }, error: null })
    M.findUser.mockResolvedValue({ id: 'user_1', email: 'a@test.dev', deletedAt: null })
    M.upload.mockResolvedValue({ error: null })
    M.queryRaw.mockResolvedValue([{ bytes: 0n }])
    M.findSub.mockResolvedValue(null)
    M.getPublicUrl.mockImplementation((path: string) => ({
      data: { publicUrl: `https://x.supabase.co/storage/v1/object/public/user-images/${path}` },
    }))
    M.from.mockReturnValue({ upload: M.upload, getPublicUrl: M.getPublicUrl })
  })

  it('미로그인은 401, 업로드하지 않는다', async () => {
    M.getUser.mockResolvedValue({ data: { user: null }, error: null })
    const res = await call(req(await png()))
    expect(res.status).toBe(401)
    expect(M.upload).not.toHaveBeenCalled()
  })

  it('탈퇴 예정 사용자는 거부한다', async () => {
    M.findUser.mockResolvedValue({ id: 'user_1', email: 'a@test.dev', deletedAt: new Date() })
    const res = await call(req(await png()))
    expect(res.status).toBeGreaterThanOrEqual(400)
    expect(M.upload).not.toHaveBeenCalled()
  })

  it('PNG/JPEG 가 아니면 Content-Type 과 무관하게 400', async () => {
    const res = await call(req(new TextEncoder().encode('<svg onload=alert(1)>'), 'image/png'))
    expect(res.status).toBe(400)
    expect(M.upload).not.toHaveBeenCalled()
  })

  it('4MB 를 넘으면 413', async () => {
    const big = new Uint8Array(4_000_001)
    big.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    const res = await call(req(big))
    expect(res.status).toBe(413)
    expect(M.upload).not.toHaveBeenCalled()
  })

  it('PNG 는 사용자 폴더에 PNG 로 올리고 공개 URL 을 돌려준다', async () => {
    const res = await call(req(await png()))
    expect(res.status).toBe(200)
    const body = (await res.json()) as { url: string }
    expect(M.from).toHaveBeenCalledWith('user-images')
    const [path, buf, opts] = M.upload.mock.calls[0] as [string, Buffer, { contentType: string }]
    expect(path).toMatch(/^user_1\/[0-9a-f-]{36}\.png$/)
    expect(opts.contentType).toBe('image/png')
    expect((await sharp(buf).metadata()).hasAlpha).toBe(true)
    expect(body.url).toContain(`/user-images/${path}`)
  })

  it('JPEG 는 EXIF 를 지우고 방향을 반영해 다시 인코딩한다', async () => {
    const input = await jpegWithExif()
    expect((await sharp(input).metadata()).exif).toBeDefined()
    const res = await call(req(input, 'image/jpeg'))
    expect(res.status).toBe(200)
    const [path, buf] = M.upload.mock.calls[0] as [string, Buffer]
    expect(path).toMatch(/\.jpg$/)
    const meta = await sharp(buf).metadata()
    expect(meta.exif).toBeUndefined()
    // orientation 6(90° 회전) 반영 → 8×4 가 4×8 로
    expect([meta.width, meta.height]).toEqual([4, 8])
  })

  it('긴 변 4096px 를 넘으면 서버에서 줄인다', async () => {
    const res = await call(req(await png(5000, 10)))
    expect(res.status).toBe(200)
    const [, buf] = M.upload.mock.calls[0] as [string, Buffer]
    expect((await sharp(buf).metadata()).width).toBe(4096)
  })

  it('Storage 오류면 502', async () => {
    M.upload.mockResolvedValue({ error: { message: 'Bucket not found' } })
    const res = await call(req(await png()))
    expect(res.status).toBe(502)
  })

  it('무료 한도(100MB)를 넘으면 413 quota_exceeded, 업로드하지 않는다', async () => {
    M.queryRaw.mockResolvedValue([{ bytes: BigInt(100 * 1024 * 1024) }])
    const res = await call(req(await png()))
    expect(res.status).toBe(413)
    const body = (await res.json()) as { code?: string; error: string }
    expect(body.code).toBe('quota_exceeded')
    expect(body.error).toContain('100MB')
    expect(M.upload).not.toHaveBeenCalled()
  })

  it('활성 구독의 한도가 더 크면 그 한도를 쓴다', async () => {
    M.queryRaw.mockResolvedValue([{ bytes: BigInt(150 * 1024 * 1024) }])
    M.findSub.mockResolvedValue({ uploadQuotaMb: 500 })
    const res = await call(req(await png()))
    expect(res.status).toBe(200)
  })

  it('용량 조회가 실패해도 업로드는 진행한다', async () => {
    M.queryRaw.mockRejectedValue(new Error('db down'))
    const res = await call(req(await png()))
    expect(res.status).toBe(200)
    expect(M.upload).toHaveBeenCalled()
  })
})
