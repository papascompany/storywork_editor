/**
 * GET /api/cron/purge-orphan-images — 어떤 작품에도 쓰이지 않는 업로드 사진 정리 (ADR-0020 후속)
 *
 * 올린 지 30일이 지났고 저장된 작품·템플릿 어디에도 주소가 없는 `user-images` 파일을 지운다.
 * 판정 규칙은 lib/uploads/purge-orphan-images.ts.
 *
 * 인증: Authorization: Bearer <CRON_SECRET>. Vercel Cron 매일 18:30 UTC(03:30 KST, hard-delete 30분 뒤).
 * `?dryRun=1` 이면 지우지 않고 대상 수만 돌려준다(운영 확인용).
 * 한 번에 최대 1000개 — 남으면 다음 실행에서 이어서 지운다.
 */
import { NextResponse } from 'next/server'

import { verifyCronSecret } from '@/lib/cron-auth'
import { prisma } from '@/lib/prisma'
import {
  findOrphanImages,
  ORPHAN_GRACE_DAYS,
  removeUserImages,
} from '@/lib/uploads/purge-orphan-images'

export const dynamic = 'force-dynamic'

const MAX_PER_RUN = 1000

export async function GET(request: Request): Promise<NextResponse> {
  if (!verifyCronSecret(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const now = new Date()
  const dryRun = new URL(request.url).searchParams.get('dryRun') === '1'

  try {
    const { paths, referenced } = await findOrphanImages(prisma, { now, limit: MAX_PER_RUN })
    const removed = dryRun ? 0 : await removeUserImages(paths)
    console.warn(
      `[purge-orphan-images] ${dryRun ? 'dry-run ' : ''}대상 ${paths.length}개, 삭제 ${removed}개, 참조 중 ${referenced}개`,
    )
    return NextResponse.json({
      ok: true,
      dryRun,
      graceDays: ORPHAN_GRACE_DAYS,
      orphanCount: paths.length,
      removedCount: removed,
      referencedCount: referenced,
      hasMore: paths.length === MAX_PER_RUN,
      at: now.toISOString(),
    })
  } catch (err) {
    console.error('[purge-orphan-images] 실패:', err)
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : 'unknown', at: now.toISOString() },
      { status: 500 },
    )
  }
}
