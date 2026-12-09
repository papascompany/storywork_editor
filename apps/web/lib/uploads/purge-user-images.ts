/**
 * lib/uploads/purge-user-images.ts — 탈퇴 사용자의 Storage 파일 파기 (서버 전용, service role)
 *
 *  - purgeUserImages: `user-images/{userId}/` 업로드 사진
 *  - purgeUserPdfs:   `storywork/pdfs/{userId}/` 출판 PDF
 *
 * 버킷이 아직 없으면(배포 직후 생성 전) 0건으로 본다.
 * 그 밖의 오류는 던진다 — 호출자(hard-delete cron)가 DB 파기를 미루고 다음 실행에서 재시도하게.
 */
import { USER_IMAGE_BUCKET } from './user-image'

import { getAdminClient } from '@/lib/supabase-admin'

const PAGE = 1000

/** 출판 PDF 버킷 — publish route·workers pdf-build 가 `pdfs/{ownerId}/...` 로 올린다 */
export const PDF_BUCKET = 'storywork'

function isBucketMissing(err: { message?: string } | null): boolean {
  return !!err?.message && /bucket not found/i.test(err.message)
}

/** bucket 의 folder 바로 아래 파일을 모두 지우고 지운 개수를 돌려준다 */
export async function purgeStorageFolder(bucket: string, folder: string): Promise<number> {
  const storage = getAdminClient().storage.from(bucket)
  let removed = 0
  // 지운 만큼 목록이 줄어드므로 항상 첫 페이지를 다시 읽는다
  for (;;) {
    const { data, error } = await storage.list(folder, { limit: PAGE })
    if (error) {
      if (isBucketMissing(error)) return removed
      throw new Error(`${bucket} 목록 조회 실패: ${error.message}`)
    }
    const paths = (data ?? []).map((f) => `${folder}/${f.name}`)
    if (paths.length === 0) return removed
    const { error: removeError } = await storage.remove(paths)
    if (removeError) throw new Error(`${bucket} 삭제 실패: ${removeError.message}`)
    removed += paths.length
    if (paths.length < PAGE) return removed
  }
}

export function purgeUserImages(userId: string): Promise<number> {
  return purgeStorageFolder(USER_IMAGE_BUCKET, userId)
}

export function purgeUserPdfs(userId: string): Promise<number> {
  return purgeStorageFolder(PDF_BUCKET, `pdfs/${userId}`)
}
