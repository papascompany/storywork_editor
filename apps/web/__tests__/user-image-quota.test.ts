/**
 * user-image-quota — 사용자별 사진 업로드 용량 한도
 */
import { describe, expect, it, vi } from 'vitest'

import {
  checkUploadQuota,
  FREE_UPLOAD_QUOTA_MB,
  getUploadQuotaBytes,
} from '../lib/uploads/user-image-quota'

const MB = 1024 * 1024

function db(opts: { used?: bigint; sub?: { uploadQuotaMb: number } | null }) {
  const findFirst = vi.fn().mockResolvedValue(opts.sub ?? null)
  const queryRaw = vi.fn().mockResolvedValue([{ bytes: opts.used ?? 0n }])
  return {
    client: { subscription: { findFirst }, $queryRaw: queryRaw } as unknown as Parameters<
      typeof checkUploadQuota
    >[0],
    findFirst,
    queryRaw,
  }
}

describe('getUploadQuotaBytes', () => {
  it('구독이 없으면 무료 100MB', async () => {
    expect(FREE_UPLOAD_QUOTA_MB).toBe(100)
    expect(await getUploadQuotaBytes(db({}).client, 'u1')).toBe(100 * MB)
  })

  it('활성 구독만 본다 (active·trialing, 기간 내)', async () => {
    const d = db({ sub: { uploadQuotaMb: 1000 } })
    const now = new Date('2026-12-09T00:00:00Z')
    expect(await getUploadQuotaBytes(d.client, 'u1', now)).toBe(1000 * MB)
    const where = (d.findFirst.mock.calls[0]?.[0] as { where: Record<string, unknown> }).where
    expect(where).toMatchObject({
      userId: 'u1',
      status: { in: ['active', 'trialing'] },
      currentPeriodEnd: { gt: now },
    })
  })

  it('구독 한도가 무료보다 작으면 무료 한도', async () => {
    expect(await getUploadQuotaBytes(db({ sub: { uploadQuotaMb: 10 } }).client, 'u1')).toBe(
      100 * MB,
    )
  })
})

describe('checkUploadQuota', () => {
  it('사용량 + 이번 파일이 한도 이하면 허용', async () => {
    const r = await checkUploadQuota(db({ used: BigInt(99 * MB) }).client, 'u1', MB)
    expect(r).toEqual({ allowed: true, usedBytes: 99 * MB, quotaBytes: 100 * MB })
  })

  it('넘으면 거절', async () => {
    const r = await checkUploadQuota(db({ used: BigInt(99 * MB) }).client, 'u1', MB + 1)
    expect(r.allowed).toBe(false)
  })

  it('사용량은 user-images 의 사용자 폴더만 합산한다', async () => {
    const d = db({})
    await checkUploadQuota(d.client, 'u1', 1)
    const [strings, ...values] = d.queryRaw.mock.calls[0] as [TemplateStringsArray, ...unknown[]]
    expect(strings.join('?')).toContain('storage.objects')
    expect(values).toEqual(['user-images', 'u1/'])
  })
})
