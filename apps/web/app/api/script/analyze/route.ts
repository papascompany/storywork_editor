/**
 * POST /api/script/analyze
 *
 * 대본 텍스트를 분석해 SceneDoc + Scene[] 를 DB 에 저장하고
 * AnalyzeResult JSON 을 반환한다.
 *
 * 요청:
 *   { projectId?: string, scriptRaw: string, seed?: number, format?: ScriptInputFormat, llmEnabled?: boolean }
 *
 *   projectId 미지정 시(CONTI-03 콘티 미리보기): DB 를 일절 건드리지 않는
 *   무영속(stateless) 분석 — 마법사의 "대본 → 콘티 확정" 단계가 사용한다.
 *
 * 응답:
 *   AnalyzeResult JSON (scenes, characters, alternatives, seed, modelVersion)
 *
 * 인증:
 *   - Supabase 세션 확인 → 미인증 401
 *   - projectId 지정 시 본인 Project 소유권 확인 → 403
 *
 * Rate limit (placeholder):
 *   - 분당 N=10회 제한 (추후 plan 별 차등)
 *   - 현재는 콘솔 로그만 남기는 placeholder
 *
 * LLM 비용 보호:
 *   - STORYWORK_LLM=0 (기본) → 룰-only 분석
 *   - 요청 body llmEnabled=false 로 명시 오버라이드 가능
 */

/* eslint-disable import/order */
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createWebServerClient } from '@/lib/supabase/server'
import { analyze, llmUsageMeta, toPersistedSceneMetas } from '@storywork/ai-script'
import type { AnalyzeResult, ScriptInputFormat } from '@storywork/ai-script'
import { getPrismaClient } from '../../_lib/prisma'
import { checkRateLimit } from '../../_lib/rate-limit'
/* eslint-enable import/order */

// ─── 상수 ─────────────────────────────────────────────────────────────────────

const RATE_LIMIT_PER_MIN = 10

// LLM 활성 시 장면 묶음별 호출(호출당 40s 타임아웃 → 룰 폴백)이 끝날 시간 — full-pipeline 과 동일
export const maxDuration = 60

// ─── 요청 스키마 ──────────────────────────────────────────────────────────────

const AnalyzeRequestSchema = z.object({
  /** 미지정 시 무영속(stateless) 분석 — CONTI-03 콘티 미리보기 */
  projectId: z.string().min(1).optional(),
  scriptRaw: z
    .string()
    .min(1)
    .max(50_000)
    .refine((s) => s.trim().length > 0, { message: '대본 내용이 비어 있습니다.' }),
  seed: z.number().int().optional(),
  format: z
    .enum(['auto', 'novel', 'screenplay', 'essay', 'diary', 'light-novel'])
    .optional()
    .default('auto'),
  llmEnabled: z.boolean().optional(),
  maxAlternatives: z.number().int().min(0).max(5).optional(),
})

// ─── 에러 응답 헬퍼 ───────────────────────────────────────────────────────────

function jsonError(message: string, status: number): NextResponse {
  return NextResponse.json({ error: message }, { status })
}

// ─── 사용자 조회 헬퍼 (이메일 기준) ──────────────────────────────────────────

async function findUserByEmail(email: string) {
  const prisma = getPrismaClient()
  return prisma.user.findUnique({ where: { email } })
}

// ─── Rate limit — 인메모리 슬라이딩 윈도 (Upstash 이관 전 스톱갭) ────────────

function enforceRateLimit(userId: string): NextResponse | null {
  const check = checkRateLimit(`analyze:${userId}`, RATE_LIMIT_PER_MIN, 60_000)
  if (!check.allowed) {
    return NextResponse.json(
      { error: '요청이 너무 잦습니다. 잠시 후 다시 시도해 주세요.' },
      { status: 429, headers: { 'Retry-After': String(check.retryAfterSec) } },
    )
  }
  return null
}

// ─── SceneDoc + Scene DB 저장 ────────────────────────────────────────────────

async function upsertSceneDoc(
  projectId: string,
  scriptRaw: string,
  result: AnalyzeResult,
): Promise<void> {
  const prisma = getPrismaClient()

  // 트랜잭션으로 SceneDoc + Scene[] + Line[] 일괄 저장
  await prisma.$transaction(async (tx) => {
    // 기존 SceneDoc 삭제 (재분석 시 덮어쓰기)
    await tx.sceneDoc.deleteMany({ where: { projectId } })

    // SceneDoc 생성
    const sceneDoc = await tx.sceneDoc.create({
      data: {
        projectId,
        scriptRaw,
        meta: {
          format: result.format,
          seed: result.seed,
          modelVersion: result.modelVersion,
          characterCount: result.characters.length,
          // CONTI-01: 장면별 전체 메타 (full-pipeline 과 같은 형식)
          metaSource: result.modelVersion === 'rule-only' ? 'rule' : 'llm',
          sceneMeta: toPersistedSceneMetas(result.scenes),
          // AI-ACT-03: 대본 1건당 LLM 사용량·분석비 (대안 분석 포함)
          ...llmUsageMeta(result),
        },
      },
    })

    // Scene[] + Line[] 생성
    for (const scene of result.scenes) {
      const created = await tx.scene.create({
        data: {
          sceneDocId: sceneDoc.id,
          index: scene.index,
          slug: scene.slug,
          summary: scene.summary,
          emotion: scene.meta.emotion,
          view: scene.meta.view,
        },
      })

      // Line[] 생성
      if (scene.lines.length > 0) {
        await tx.line.createMany({
          data: scene.lines.map((line: { index: number; speaker?: string; text: string }) => ({
            sceneId: created.id,
            index: line.index,
            speaker: line.speaker ?? null,
            text: line.text,
          })),
        })
      }
    }
  })
}

// ─── POST /api/script/analyze ────────────────────────────────────────────────

export async function POST(req: Request): Promise<NextResponse> {
  // 1. 인증 확인
  const supabase = await createWebServerClient()
  const {
    data: { user: authUser },
    error: authError,
  } = await supabase.auth.getUser()

  if (authError || !authUser?.email) {
    return jsonError('로그인이 필요합니다.', 401)
  }

  // 2. DB 사용자 조회
  const dbUser = await findUserByEmail(authUser.email)
  if (!dbUser) {
    return jsonError('사용자를 찾을 수 없습니다.', 401)
  }

  // 3. 요청 파싱 + 검증
  let body: unknown
  try {
    body = await req.json()
  } catch {
    return jsonError('요청 본문이 유효하지 않습니다.', 400)
  }

  const parsed = AnalyzeRequestSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json(
      { error: '요청 파라미터가 유효하지 않습니다.', details: parsed.error.flatten() },
      { status: 400 },
    )
  }

  const { projectId, scriptRaw, seed, format, llmEnabled, maxAlternatives } = parsed.data

  // 4. 소유권 검증 (projectId 지정 시에만 — 무영속 모드는 건너뜀)
  if (projectId) {
    const prisma = getPrismaClient()
    const project = await prisma.project.findUnique({
      where: { id: projectId },
      select: { id: true, ownerId: true },
    })

    if (!project) {
      return jsonError('프로젝트를 찾을 수 없습니다.', 404)
    }

    if (project.ownerId !== dbUser.id) {
      return jsonError('접근 권한이 없습니다.', 403)
    }
  }

  // 5. Rate limit (인메모리 슬라이딩 윈도 — 인스턴스별 한계는 rate-limit.ts 참조)
  const limited = enforceRateLimit(dbUser.id)
  if (limited) return limited

  // 6. LLM 게이트 — env 가 하드 게이트. 클라이언트 body 는 "끄는 방향"만 가능
  //    (STORYWORK_LLM=0 인데 body llmEnabled:true 로 비용 게이트를 우회하는 것 차단)
  const envLlm = process.env['STORYWORK_LLM'] === '1' || process.env['STORYWORK_LLM'] === 'true'
  const effectiveLlm = envLlm && (llmEnabled ?? true)
  console.warn(
    `[ai-script] analyze start: projectId=${projectId}, format=${format}, llmEnabled=${effectiveLlm}, seed=${seed ?? 0}`,
  )

  // 7. 대본 분석
  let result: AnalyzeResult
  try {
    result = await analyze(scriptRaw, {
      seed: seed ?? 0,
      format: format as ScriptInputFormat,
      maxAlternatives: maxAlternatives ?? 3,
      llmEnabled: effectiveLlm,
    })
  } catch (err) {
    console.error('[ai-script] analyze 실패:', err)
    return jsonError('대본 분석 중 오류가 발생했습니다.', 500)
  }

  // 8. LLM 사용량·분석비 로그 (AI-ACT-03) — LLM 호출이 없으면 생략
  const usageMeta = llmUsageMeta(result)
  console.warn(
    `[ai-script] analyze done: projectId=${projectId}, scenes=${result.scenes.length}, modelVersion=${result.modelVersion}` +
      ('llmUsage' in usageMeta ? ` llm=${JSON.stringify(usageMeta)}` : ''),
  )

  // 9. DB 저장 (SceneDoc + Scene + Line) — projectId 지정 시에만.
  //    무영속 모드(CONTI-03)는 분석 결과만 반환하고 DB 를 건드리지 않는다.
  if (projectId) {
    try {
      await upsertSceneDoc(projectId, scriptRaw, result)
    } catch (err) {
      console.error('[ai-script] DB 저장 실패:', err)
      // DB 저장 실패해도 분석 결과는 반환 (클라이언트 활용 가능)
      return NextResponse.json({ ...result, _dbSaveError: true })
    }
  }

  return NextResponse.json(result)
}
