/**
 * POST /api/uploads/image — 편집기에서 드롭한 사진을 Storage 에 올리고 공개 URL 을 돌려준다
 *
 * 요청: 본문 = 이미지 바이트(PNG/JPEG), Content-Type 은 참고만 하고 매직바이트로 판별
 * 응답: 200 { url } · 400 형식 오류 · 401 미로그인 · 413 용량 초과(파일 1장) ·
 *       413 { code: 'quota_exceeded' } 사용자 업로드 한도 초과 · 429 과다 요청
 *
 * 보안(CLAUDE.md §5.4): 매직바이트 검증 → sharp 재인코딩(EXIF 등 메타데이터 제거, 방향 보정)
 * → service role 로만 업로드. 클라이언트에는 Storage 쓰기 권한을 주지 않는다.
 */
/* eslint-disable import/order */
import { randomUUID } from 'node:crypto'
import { NextResponse } from 'next/server'
import sharp from 'sharp'
import { createWebServerClient } from '@/lib/supabase/server'
import { getAdminClient } from '@/lib/supabase-admin'
import {
  sniffImageKind,
  USER_IMAGE_BUCKET,
  USER_IMAGE_MAX_BYTES,
  USER_IMAGE_MAX_EDGE_PX,
  userImagePath,
} from '@/lib/uploads/user-image'
import { checkUploadQuota, formatMb } from '@/lib/uploads/user-image-quota'
import { getPrismaClient } from '../../_lib/prisma'
import { checkRateLimit } from '../../_lib/rate-limit'
import { guardDeletedUser } from '../../_lib/require-active-user'
/* eslint-enable import/order */

export const runtime = 'nodejs'

/** 사용자당 분당 업로드 상한 (인스턴스별 스톱갭 — rate-limit.ts 한계 참고) */
const UPLOADS_PER_MIN = 30

function jsonError(message: string, status: number): NextResponse {
  return NextResponse.json({ error: message }, { status })
}

export async function POST(req: Request): Promise<NextResponse> {
  // 1. 인증
  const supabase = await createWebServerClient()
  const {
    data: { user: authUser },
    error: authError,
  } = await supabase.auth.getUser()
  if (authError || !authUser?.email) return jsonError('로그인이 필요합니다.', 401)

  const dbUser = await getPrismaClient().user.findUnique({ where: { email: authUser.email } })
  if (!dbUser) return jsonError('사용자 정보를 찾을 수 없습니다. 잠시 후 다시 시도해 주세요.', 404)
  const deletedGuard = guardDeletedUser(dbUser)
  if (deletedGuard) return deletedGuard

  const rate = checkRateLimit(`upload-image:${dbUser.id}`, UPLOADS_PER_MIN, 60_000)
  if (!rate.allowed) {
    return NextResponse.json(
      { error: '업로드가 너무 잦습니다. 잠시 후 다시 시도해 주세요.' },
      { status: 429, headers: { 'Retry-After': String(rate.retryAfterSec) } },
    )
  }

  // 2. 크기 — Content-Length 로 먼저 거르고, 실제 바이트로 다시 확인
  const declared = Number(req.headers.get('content-length') ?? '0')
  if (declared > USER_IMAGE_MAX_BYTES) return jsonError('사진 용량이 너무 큽니다.', 413)
  const input = new Uint8Array(await req.arrayBuffer())
  if (input.byteLength === 0) return jsonError('빈 파일입니다.', 400)
  if (input.byteLength > USER_IMAGE_MAX_BYTES) return jsonError('사진 용량이 너무 큽니다.', 413)

  // 3. 매직바이트
  const kind = sniffImageKind(input)
  if (!kind) return jsonError('PNG 또는 JPEG 사진만 올릴 수 있습니다.', 400)

  // 4. sharp 재인코딩 — 기본 출력은 메타데이터를 싣지 않는다. rotate() 로 EXIF 방향을 먼저 반영
  let output: Buffer
  try {
    const pipeline = sharp(input, { limitInputPixels: 50_000_000 })
      .rotate()
      .resize(USER_IMAGE_MAX_EDGE_PX, USER_IMAGE_MAX_EDGE_PX, {
        fit: 'inside',
        withoutEnlargement: true,
      })
    output =
      kind === 'png'
        ? await pipeline.png({ compressionLevel: 8 }).toBuffer()
        : await pipeline.jpeg({ quality: 90, mozjpeg: true }).toBuffer()
  } catch (err) {
    console.warn('[uploads/image] 디코딩 실패:', err)
    return jsonError('사진을 읽을 수 없습니다.', 400)
  }

  // 5. 사용자별 용량 한도 — 재인코딩 뒤 실제 크기로 확인. 조회 실패는 업로드를 막지 않는다(로그만)
  try {
    const quota = await checkUploadQuota(getPrismaClient(), dbUser.id, output.byteLength)
    if (!quota.allowed) {
      return NextResponse.json(
        {
          error: `사진 저장 공간(${formatMb(quota.quotaBytes)})이 가득 찼습니다. 쓰지 않는 사진을 캔버스에서 지우면 올린 지 30일 뒤 정리됩니다.`,
          code: 'quota_exceeded',
        },
        { status: 413 },
      )
    }
  } catch (err) {
    console.error('[uploads/image] 용량 조회 실패 — 한도 확인 없이 진행:', err)
  }

  // 6. 업로드
  const path = userImagePath(dbUser.id, randomUUID(), kind)
  const storage = getAdminClient().storage.from(USER_IMAGE_BUCKET)
  const { error: uploadError } = await storage.upload(path, output, {
    contentType: kind === 'png' ? 'image/png' : 'image/jpeg',
    cacheControl: '31536000',
    upsert: false,
  })
  if (uploadError) {
    console.error('[uploads/image] Storage 업로드 실패:', uploadError)
    return jsonError('사진을 저장하지 못했습니다.', 502)
  }

  const { data } = storage.getPublicUrl(path)
  return NextResponse.json({ url: data.publicUrl })
}
