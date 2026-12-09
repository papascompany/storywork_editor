/**
 * lib/uploads/user-image-quota.ts — 사용자별 사진 업로드 용량 한도 (서버 전용)
 *
 *  - 한도: 활성 구독(active·trialing, 기간 내)이 있으면 `Subscription.uploadQuotaMb`, 없으면 무료 100MB.
 *    둘 다 있으면 큰 쪽.
 *  - 사용량: `storage.objects` 에서 `user-images/{userId}/` 파일 크기 합계(SQL 1회).
 *    캔버스에서 지운 사진도 고아 정리 cron 이 지우기 전까지는 사용량에 들어간다.
 *  - 동시에 여러 장을 올리면 확인과 업로드 사이 간격만큼 한도를 조금 넘을 수 있다(사진 1~2장 수준, 허용).
 */
import type { PrismaClient } from '@prisma/client'

import { USER_IMAGE_BUCKET } from './user-image'

/** 구독이 없는 사용자의 업로드 한도 (2026-12-09 대표 결정) */
export const FREE_UPLOAD_QUOTA_MB = 100

const MB = 1024 * 1024
const ACTIVE_SUBSCRIPTION_STATUSES = ['active', 'trialing']

type QuotaDb = Pick<PrismaClient, '$queryRaw' | 'subscription'>

export async function getUploadQuotaBytes(
  db: QuotaDb,
  userId: string,
  now: Date = new Date(),
): Promise<number> {
  const sub = await db.subscription.findFirst({
    where: {
      userId,
      status: { in: ACTIVE_SUBSCRIPTION_STATUSES },
      currentPeriodEnd: { gt: now },
    },
    orderBy: { uploadQuotaMb: 'desc' },
    select: { uploadQuotaMb: true },
  })
  return Math.max(FREE_UPLOAD_QUOTA_MB, sub?.uploadQuotaMb ?? 0) * MB
}

export async function getUploadUsedBytes(db: QuotaDb, userId: string): Promise<number> {
  const rows = await db.$queryRaw<{ bytes: bigint | number | null }[]>`
    SELECT coalesce(sum((metadata->>'size')::bigint), 0) AS bytes
    FROM storage.objects
    WHERE bucket_id = ${USER_IMAGE_BUCKET} AND starts_with(name, ${`${userId}/`})`
  return Number(rows[0]?.bytes ?? 0)
}

export type UploadQuotaCheck = { allowed: boolean; usedBytes: number; quotaBytes: number }

/** incomingBytes 를 더 올려도 한도 안인지 */
export async function checkUploadQuota(
  db: QuotaDb,
  userId: string,
  incomingBytes: number,
): Promise<UploadQuotaCheck> {
  const [usedBytes, quotaBytes] = await Promise.all([
    getUploadUsedBytes(db, userId),
    getUploadQuotaBytes(db, userId),
  ])
  return { allowed: usedBytes + incomingBytes <= quotaBytes, usedBytes, quotaBytes }
}

export function formatMb(bytes: number): string {
  return `${Math.round(bytes / MB)}MB`
}
