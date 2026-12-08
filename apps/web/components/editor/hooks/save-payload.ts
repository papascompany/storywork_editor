/**
 * save-payload — 서버 저장 요청 크기 사전 확인
 *
 * Vercel Function 요청 본문 한도는 4.5MB다. 넘으면 함수에 닿기 전에 413으로 거절되어
 * 사용자는 "저장 실패"만 보고 이유를 모른다 (M9-04 벤치 발견).
 * 보내기 전에 JSON 본문 바이트를 재서, 한도 근처면 경고하고 넘으면 보내지 않는다.
 *
 * 한도는 헤더·인코딩 오차를 감안해 4.5MB보다 여유 있게 잡는다.
 */

/** 이 크기를 넘으면 보내지 않는다 (바이트, UTF-8 JSON 본문 기준) */
export const SAVE_PAYLOAD_LIMIT_BYTES = 4_300_000

/** 이 크기를 넘으면 한도에 가깝다고 경고한다 (한도의 약 80%) */
export const SAVE_PAYLOAD_WARN_BYTES = 3_500_000

export type PayloadSizeLevel = 'ok' | 'warn' | 'over'

/** JSON 문자열의 UTF-8 바이트 수 */
export function measureBodyBytes(body: string): number {
  return new TextEncoder().encode(body).length
}

export function classifyPayloadSize(bytes: number): PayloadSizeLevel {
  if (bytes > SAVE_PAYLOAD_LIMIT_BYTES) return 'over'
  if (bytes > SAVE_PAYLOAD_WARN_BYTES) return 'warn'
  return 'ok'
}

/** 바이트 → "3.6MB" (소수 1자리) */
export function formatMb(bytes: number): string {
  return `${(bytes / 1_000_000).toFixed(1)}MB`
}

/** 한도 초과로 전송하지 않았음을 나타내는 오류 */
export class PayloadTooLargeError extends Error {
  readonly bytes: number

  constructor(bytes: number) {
    super(
      `작품 용량(${formatMb(bytes)})이 저장 한도(${formatMb(SAVE_PAYLOAD_LIMIT_BYTES)})를 넘어 저장할 수 없습니다. 큰 사진을 줄이거나 지운 뒤 다시 저장해 주세요.`,
    )
    this.name = 'PayloadTooLargeError'
    this.bytes = bytes
  }
}

export const PAYLOAD_WARN_MESSAGE = (bytes: number): string =>
  `작품 용량이 ${formatMb(bytes)}로 저장 한도(${formatMb(SAVE_PAYLOAD_LIMIT_BYTES)})에 가까워지고 있습니다. 큰 사진은 줄여서 넣어 주세요.`

/** 서버(또는 Vercel)가 413을 돌려준 경우의 안내 */
export const SERVER_413_MESSAGE =
  '작품 용량이 서버 저장 한도를 넘어 저장하지 못했습니다. 큰 사진을 줄이거나 지운 뒤 다시 저장해 주세요.'
