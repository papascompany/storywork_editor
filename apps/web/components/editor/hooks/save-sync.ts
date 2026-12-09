/**
 * save-sync.ts — 증분 저장용 "서버에 있는 상태" 기준선 (M9-04 후속)
 *
 * 서버에 확실히 있는 페이지 내용만 기준선이 된다:
 *   - 서버에서 작품을 불러온 순간의 응답
 *   - 저장에 성공한 페이로드
 * localStorage 초안처럼 서버 저장 여부를 알 수 없는 데이터로는 만들지 않는다
 * (저장 안 된 편집을 "이미 서버에 있음"으로 잘못 보면 그 페이지가 전송에서 빠진다).
 *
 * 페이지 비교는 해시가 아니라 JSON 문자열 전체로 한다 — 충돌로 바뀐 페이지를 놓치면 안 되므로.
 */

export type SavePage = {
  index: number
  fabricJson: Record<string, unknown>
  thumbnail?: string
}

export type SavePayload = {
  projectId?: string
  title: string
  formatId: string
  /** FOLLOWUP-COVER-02: 표지 설정 (Project.settings.cover 영속화) */
  cover?: { widthMm: number; heightMm: number } | null
  pages: SavePage[]
  /** 증분 저장이면 pages 는 바뀐 페이지만 */
  incremental?: { baseRevision: string; pageCount: number }
}

export type SaveBaseline = {
  projectId: string
  /** 서버 작품 버전(Project.updatedAt ISO) */
  revision: string
  /** index → 페이지 JSON 문자열 */
  pages: Map<number, string>
}

function pageKey(page: SavePage): string {
  return JSON.stringify({ fabricJson: page.fabricJson, thumbnail: page.thumbnail })
}

export function baselineFromPages(
  projectId: string,
  revision: string,
  pages: SavePage[],
): SaveBaseline {
  return { projectId, revision, pages: new Map(pages.map((p) => [p.index, pageKey(p)])) }
}

/**
 * 기준선과 비교해 바뀐 페이지만 담은 증분 페이로드를 만든다.
 * 기준선이 없거나 다른 작품이면 null(전체 저장).
 */
export function buildIncrementalPayload(
  full: SavePayload,
  baseline: SaveBaseline | null,
): SavePayload | null {
  if (!baseline || !full.projectId || full.projectId !== baseline.projectId) return null
  // pageCount 로 뒤쪽 페이지를 지우므로 인덱스가 0..n-1 순서일 때만 증분으로 보낸다
  if (full.pages.some((p, i) => p.index !== i)) return null
  const changed = full.pages.filter((p) => baseline.pages.get(p.index) !== pageKey(p))
  return {
    ...full,
    pages: changed,
    incremental: { baseRevision: baseline.revision, pageCount: full.pages.length },
  }
}
