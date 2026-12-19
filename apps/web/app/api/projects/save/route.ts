/**
 * POST /api/projects/save — 작품 저장 (로그인 필수)
 *
 * Body:
 *   { projectId?: string, title: string, formatId: string,
 *     pages: Array<{ index: number, fabricJson: object, thumbnail?: string }> }
 *
 * 동작:
 *   - projectId 있으면 update + 페이지 전체 재생성
 *   - 없으면 create (새 Project)
 *   - 증분 저장(M9-04 후속): `incremental: { baseRevision, pageCount }` 를 보내면 pages 에는 **바뀐 페이지만** 담는다.
 *     서버는 작품 버전(updatedAt)이 baseRevision 과 같을 때만 반영한다(바뀐 페이지 upsert · pageCount 이후 삭제).
 *     다르면 409 — 다른 탭·기기에서 먼저 저장된 것이므로 클라이언트는 전체 저장으로 다시 보낸다.
 *   - 응답 savedAt 은 저장된 작품 버전(Project.updatedAt)과 같다 — 다음 증분 저장의 baseRevision
 *
 * 인증:
 *   - Supabase 세션 확인 → 미인증 401
 *   - 기존 projectId 가 있으면 소유권 확인 → 불일치 403
 *
 * 사용자 조회 전략:
 *   - Supabase auth user.email 기준으로 Prisma User row 를 조회
 *   - cuid(Prisma) ↔ uuid(Supabase) 미스매치 우회
 */

/* eslint-disable import/order */
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { PageJsonV1Schema } from '@storywork/schema/editor'
import { createWebServerClient } from '@/lib/supabase/server'
import { resolveFormatId } from '@/lib/format-mapping'
import { getPrismaClient } from '../../_lib/prisma'
import { guardDeletedUser } from '../../_lib/require-active-user'
/* eslint-enable import/order */

// ─── Zod 스키마 ───────────────────────────────────────────────────────────────

const PageInputSchema = z.object({
  index: z.number().int().min(0),
  // Prisma InputJsonValue 와 호환: record 는 string key 만 허용
  fabricJson: z.record(z.string(), z.unknown()),
  thumbnail: z.string().optional(),
})

const SaveProjectBodySchema = z.object({
  projectId: z.string().optional(),
  title: z.string().min(1).max(200),
  formatId: z.string().min(1),
  /** FOLLOWUP-COVER-02: 표지 설정 — Project.settings.cover 로 영속화 (마이그레이션 불요) */
  cover: z
    .object({
      widthMm: z.number().min(10).max(1500),
      heightMm: z.number().min(10).max(1500),
    })
    .nullable()
    .optional(),
  pages: z.array(PageInputSchema).max(100),
  /** 증분 저장 — 있으면 pages 는 바뀐 페이지만 */
  incremental: z
    .object({
      baseRevision: z.string().datetime(),
      pageCount: z.number().int().min(1).max(100),
    })
    .optional(),
})

type SaveProjectBody = z.infer<typeof SaveProjectBodySchema>

// ─── 응답 타입 ────────────────────────────────────────────────────────────────

type SaveProjectResponse = {
  projectId: string
  savedAt: string
}

// ─── 에러 응답 헬퍼 ───────────────────────────────────────────────────────────

function jsonError(message: string, status: number): NextResponse {
  return NextResponse.json({ error: message }, { status })
}

// ─── 사용자 조회 헬퍼 (이메일 기준) ──────────────────────────────────────────

/**
 * Supabase auth 이메일로 Prisma User row 를 조회한다.
 * Supabase uid(uuid) ↔ Prisma id(cuid) 미스매치를 우회하는 표준 패턴.
 */
async function findUserByEmail(email: string) {
  const prisma = getPrismaClient()
  return prisma.user.findUnique({ where: { email } })
}

// ─── POST /api/projects/save ─────────────────────────────────────────────────

export async function POST(req: Request): Promise<NextResponse> {
  // 1. 인증 확인 — getClaims 는 비대칭 키(ES256) 서명을 JWKS(캐시)로 로컬 검증해 Auth 서버 왕복이 없다.
  //    대칭 키 토큰이면 내부에서 getUser 로 폴백한다. 세션 취소는 토큰 만료(최대 1시간)까지 반영되지 않지만
  //    탈퇴자는 아래 guardDeletedUser(DB)가 막는다. 자동저장이 가장 자주 부르는 경로라 여기만 적용.
  const supabase = await createWebServerClient()
  const { data: claimsData, error: authError } = await supabase.auth.getClaims()
  const email = claimsData?.claims.email

  if (authError || typeof email !== 'string' || email.length === 0) {
    return jsonError('로그인이 필요합니다.', 401)
  }

  // 2. Prisma 사용자 조회 (이메일 기준)
  const dbUser = await findUserByEmail(email)
  if (!dbUser) {
    // 인증은 됐지만 DB row 없음 — 회원가입 직후 동기화 지연 케이스
    return jsonError('사용자 정보를 찾을 수 없습니다. 잠시 후 다시 시도해 주세요.', 404)
  }

  // FOLLOWUP-69: 탈퇴(soft-deleted) 심층방어 — 미들웨어 fail-open 대비 서버 재검증
  const deletedGuard = guardDeletedUser(dbUser)
  if (deletedGuard) return deletedGuard

  // 3. 요청 바디 파싱 + Zod 검증
  let body: SaveProjectBody
  try {
    const raw: unknown = await req.json()
    body = SaveProjectBodySchema.parse(raw)
  } catch {
    return jsonError('요청 형식이 올바르지 않습니다.', 400)
  }

  const { projectId, title, pages, incremental } = body
  if (!incremental && pages.length === 0) return jsonError('요청 형식이 올바르지 않습니다.', 400)
  if (incremental) {
    if (!projectId) return jsonError('요청 형식이 올바르지 않습니다.', 400)
    const seen = new Set<number>()
    for (const p of pages) {
      if (p.index >= incremental.pageCount || seen.has(p.index)) {
        return jsonError('요청 형식이 올바르지 않습니다.', 400)
      }
      seen.add(p.index)
    }
  }
  // preset:b5-novel 형태의 클라이언트 ID → DB ID (preset-b5-novel) 로 정규화
  const formatId = resolveFormatId(body.formatId)
  const prisma = getPrismaClient()
  const now = new Date()
  // 표지 설정 → Project.settings Json (cover 미사용 시 null 로 명시 저장)
  const settings = { cover: body.cover ?? null }

  // 3.5. 각 페이지 fabricJson 을 PageJsonV1 스키마로 사전 검증 (빈 페이지 {} = 신규 페이지라 허용)
  for (const page of pages) {
    if (
      Object.keys(page.fabricJson).length > 0 &&
      !PageJsonV1Schema.safeParse(page.fabricJson).success
    ) {
      return jsonError(`페이지 데이터 형식이 올바르지 않습니다 (index=${page.index}).`, 400)
    }
  }

  // 4. Format 존재 확인
  const format = await prisma.format.findUnique({ where: { id: formatId } })
  if (!format) {
    return jsonError(
      `지원하지 않는 판형입니다 (formatId=${body.formatId}). 관리자에게 문의하세요.`,
      400,
    )
  }

  // 4-b. 산출물 모드는 **판형 단위계에서 도출한다** (MODE-04c).
  // 클라이언트가 보낸 mode 를 믿으면 `mode=pod + unit=px` 같은 모순 레코드가 남는다 —
  // 판형이 유일한 진실이고 mode 는 그 파생값이다.
  const projectMode: 'pod' | 'webtoon' = format.unit === 'px' ? 'webtoon' : 'pod'

  // 4-c. px(웹툰) 판형 가드 (MODE-02) — 편집기 스트립(MODE-04b)은 준비됐지만
  // 이미지 export(MODE-05)가 없어 만들어도 내보낼 수 없다. 게이트는 MODE-05 와 한 세트로 연다.
  if (format.unit !== 'mm') {
    return jsonError('웹툰(px) 판형 프로젝트 생성은 준비 중입니다.', 400)
  }

  try {
    let savedProjectId: string

    if (projectId) {
      // ── 기존 프로젝트 업데이트 ────────────────────────────────────────────

      // 소유권 확인
      const existing = await prisma.project.findUnique({ where: { id: projectId } })
      if (!existing) {
        return jsonError('프로젝트를 찾을 수 없습니다.', 404)
      }
      if (existing.ownerId !== dbUser.id) {
        return jsonError('이 프로젝트에 접근할 권한이 없습니다.', 403)
      }

      if (incremental) {
        // ── 증분 저장: 버전이 맞을 때만 바뀐 페이지만 반영 ────────────────────
        const applied = await prisma.$transaction(async (tx) => {
          // 버전 확인과 갱신을 한 문장으로 — 사이에 다른 저장이 끼면 count 0
          const updated = await tx.project.updateMany({
            where: { id: projectId, updatedAt: new Date(incremental.baseRevision) },
            data: { title, formatId, mode: projectMode, settings, updatedAt: now },
          })
          if (updated.count === 0) return false
          await tx.page.deleteMany({
            where: { projectId, index: { gte: incremental.pageCount } },
          })
          for (const p of pages) {
            const fabricJson = p.fabricJson as Parameters<
              typeof prisma.page.create
            >[0]['data']['fabricJson']
            await tx.page.upsert({
              where: { projectId_index: { projectId, index: p.index } },
              create: { projectId, index: p.index, fabricJson, thumbnail: p.thumbnail ?? null },
              update: { fabricJson, thumbnail: p.thumbnail ?? null },
            })
          }
          return true
        })
        if (!applied) {
          return jsonError('다른 곳에서 먼저 저장된 작품입니다. 전체를 다시 저장합니다.', 409)
        }
        return NextResponse.json({
          projectId,
          savedAt: now.toISOString(),
        } satisfies SaveProjectResponse)
      }

      // 프로젝트 메타 업데이트 + 페이지 재생성을 단일 트랜잭션으로 원자 처리.
      // (비원자 처리 시 deleteMany 성공 후 createMany 실패하면 작품 페이지가 전멸 →
      //  사용자 창작물 조용한 영구 소실. audit: projects/save 비원자적 저장 수정.)
      // 페이지 전략: 기존 전체 삭제 후 재생성(순서/index 정합 보장).
      await prisma.$transaction([
        prisma.project.update({
          where: { id: projectId },
          // 판형을 바꾸면 mode 도 함께 따라가야 한다 (MODE-04c) — 안 그러면 판형만 px 로
          // 바뀌고 mode 는 pod 로 남아 모순 레코드가 된다
          data: { title, formatId, mode: projectMode, settings, updatedAt: now },
        }),
        prisma.page.deleteMany({ where: { projectId } }),
        prisma.page.createMany({
          data: pages.map((p) => ({
            projectId,
            index: p.index,
            // Prisma InputJsonValue 캐스팅: Record<string,unknown> → JSON
            fabricJson: p.fabricJson as Parameters<
              typeof prisma.page.create
            >[0]['data']['fabricJson'],
            thumbnail: p.thumbnail ?? null,
          })),
        }),
      ])

      savedProjectId = projectId
    } else {
      // ── 신규 프로젝트 생성 ────────────────────────────────────────────────

      const defaultTitle =
        title ||
        `이름 없는 작품 — ${now.toLocaleDateString('ko-KR', { year: 'numeric', month: '2-digit', day: '2-digit' })}`

      const created = await prisma.project.create({
        data: {
          ownerId: dbUser.id,
          formatId,
          title: defaultTitle,
          // 판형 단위계에서 도출한 모드 — 판형과 항상 정합한다 (MODE-04c)
          mode: projectMode,
          status: 'drafting',
          settings,
          // 응답 savedAt 과 같은 값으로 — 다음 증분 저장의 baseRevision 이 된다
          updatedAt: now,
          pages: {
            create: pages.map((p) => ({
              index: p.index,
              fabricJson: p.fabricJson as Parameters<
                typeof prisma.page.create
              >[0]['data']['fabricJson'],
              thumbnail: p.thumbnail ?? null,
            })),
          },
        },
      })

      savedProjectId = created.id
    }

    const response: SaveProjectResponse = {
      projectId: savedProjectId,
      savedAt: now.toISOString(),
    }
    return NextResponse.json(response)
  } catch (err) {
    console.error('[api/projects/save] DB 오류:', err)
    return jsonError('저장 중 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.', 500)
  }
}
