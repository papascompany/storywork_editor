/**
 * lib/uploads/user-image.ts — 사용자 이미지 업로드 공용 규칙 (서버·클라이언트 공용, 부수효과 없음)
 *
 * 드롭한 사진을 작품 JSON(base64)에 넣지 않고 Supabase Storage `user-images` 버킷에 올린 뒤
 * 공개 URL 만 저장한다. 저장 요청이 Vercel 4.5MB 한도를 넘지 않게 하는 근본 해결.
 *
 * 버킷: 공개 읽기 · 쓰기는 서버(service role)만 · 경로 `{userId}/{uuid}.{png|jpg}`
 */

/** Storage 버킷 이름 */
export const USER_IMAGE_BUCKET = 'user-images'

/**
 * 업로드 1건 최대 바이트. Vercel 요청 한도 4.5MB 보다 여유를 둔다.
 * 클라이언트는 이보다 크면 해상도를 더 낮춰 다시 인코딩한다.
 */
export const USER_IMAGE_MAX_BYTES = 4_000_000

/** 서버가 받는 이미지 긴 변 상한 — 넘으면 서버에서 이 크기로 줄인다 */
export const USER_IMAGE_MAX_EDGE_PX = 4096

export type UserImageKind = 'png' | 'jpeg'

/** 매직바이트로 PNG/JPEG 판별. 그 밖이면 null */
export function sniffImageKind(bytes: Uint8Array): UserImageKind | null {
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'png'
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'jpeg'
  }
  return null
}

/** 저장 경로 — 탈퇴 시 `{userId}/` 폴더 단위로 지울 수 있게 사용자 id 를 앞에 둔다 */
export function userImagePath(userId: string, id: string, kind: UserImageKind): string {
  return `${userId}/${id}.${kind === 'png' ? 'png' : 'jpg'}`
}
