/**
 * lib/uploads/purge-orphan-images.ts — 어떤 작품에도 쓰이지 않는 업로드 사진 정리 (서버 전용, service role)
 *
 * 대상: `user-images` 의 파일 중
 *   1) 올린 지 ORPHAN_GRACE_DAYS(30일)가 지났고
 *   2) 저장된 어떤 `Page.fabricJson` · `Template.fabricJson` · `Project.settings` 에도 경로가 없는 것.
 * 소유자와 무관하게 전체에서 참조를 찾는다(다른 사람 작품에 들어간 사진을 지우지 않게).
 *
 * 유예 기간을 두는 이유: 서버에 아직 저장하지 않은 로컬 초안·되돌리기 기록이 사진을 쓰고 있을 수 있다.
 * 30일이 지나도록 저장하지 않은 초안의 사진은 지워지고, 다시 열면 회색 자리표시로 보인다(2026-12-09 대표 결정).
 *
 * 안전장치: 사진 주소를 담은 페이지가 있는데 참조 추출이 0건이면(주소 형식이 바뀐 경우) 아무것도 지우지 않고 던진다.
 */
import type { PrismaClient } from '@prisma/client'

import { USER_IMAGE_BUCKET } from './user-image'

import { getAdminClient } from '@/lib/supabase-admin'

export const ORPHAN_GRACE_DAYS = 30
const DAY_MS = 24 * 60 * 60 * 1000
const REMOVE_CHUNK = 100

/** 공개 URL `.../object/public/user-images/{userId}/{file}` 에서 `{userId}/{file}` 를 뽑는 정규식 */
const REF_PATTERN = `/object/public/${USER_IMAGE_BUCKET}/([^"?#\\\\]+)`
const REF_MARKER = `/object/public/${USER_IMAGE_BUCKET}/`

type OrphanDb = Pick<PrismaClient, '$queryRaw'>

export type FindOrphansResult = {
  paths: string[]
  /** 참조로 찾은 서로 다른 사진 수 */
  referenced: number
}

export async function findOrphanImages(
  db: OrphanDb,
  opts: { now?: Date; limit: number },
): Promise<FindOrphansResult> {
  const cutoff = new Date((opts.now ?? new Date()).getTime() - ORPHAN_GRACE_DAYS * DAY_MS)

  const [stats] = await db.$queryRaw<{ pages_with_marker: number; referenced: number }[]>`
    WITH docs AS (
      SELECT "fabricJson"::text AS t FROM "Page"
      UNION ALL SELECT "fabricJson"::text FROM "Template"
      UNION ALL SELECT settings::text FROM "Project"
    ),
    refs AS (SELECT DISTINCT m[1] AS name FROM docs, regexp_matches(docs.t, ${REF_PATTERN}, 'g') m)
    SELECT
      (SELECT count(*)::int FROM docs WHERE strpos(t, ${REF_MARKER}) > 0) AS pages_with_marker,
      (SELECT count(*)::int FROM refs) AS referenced`
  const pagesWithMarker = Number(stats?.pages_with_marker ?? 0)
  const referenced = Number(stats?.referenced ?? 0)
  if (pagesWithMarker > 0 && referenced === 0) {
    throw new Error(
      `사진 주소를 담은 문서 ${pagesWithMarker}개에서 참조를 하나도 뽑지 못했습니다 — 주소 형식 확인 필요`,
    )
  }

  const rows = await db.$queryRaw<{ name: string }[]>`
    WITH docs AS (
      SELECT "fabricJson"::text AS t FROM "Page"
      UNION ALL SELECT "fabricJson"::text FROM "Template"
      UNION ALL SELECT settings::text FROM "Project"
    ),
    refs AS (SELECT DISTINCT m[1] AS name FROM docs, regexp_matches(docs.t, ${REF_PATTERN}, 'g') m)
    SELECT o.name FROM storage.objects o
    LEFT JOIN refs r ON r.name = o.name
    WHERE o.bucket_id = ${USER_IMAGE_BUCKET}
      AND o.created_at < ${cutoff}
      AND r.name IS NULL
    ORDER BY o.created_at
    LIMIT ${opts.limit}`
  return { paths: rows.map((r) => r.name), referenced }
}

/** paths 를 user-images 에서 지우고 지운 개수를 돌려준다 */
export async function removeUserImages(paths: string[]): Promise<number> {
  const storage = getAdminClient().storage.from(USER_IMAGE_BUCKET)
  let removed = 0
  for (let i = 0; i < paths.length; i += REMOVE_CHUNK) {
    const chunk = paths.slice(i, i + REMOVE_CHUNK)
    const { error } = await storage.remove(chunk)
    if (error) throw new Error(`user-images 삭제 실패: ${error.message}`)
    removed += chunk.length
  }
  return removed
}
