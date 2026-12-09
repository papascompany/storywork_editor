/**
 * scripts/bench/save-load.ts — M9-04 부하/벤치: 동시 편집 100 (작품 저장 경로)
 *
 * 협업 편집(Yjs)은 아직 없으므로 "동시 편집 100"은 사용자 100명이 각자 자기 작품을 편집하며
 * 서버 autosave(편집이 멈춘 뒤 30초, `useSaveProject` SERVER_AUTOSAVE_DEBOUNCE_MS)를 보내는 상황이다.
 * 저장은 매번 전체 페이지를 보내고, 서버는 인증 → 사용자·판형 조회 → 트랜잭션(프로젝트 갱신 +
 * 페이지 전체 삭제·재생성)을 한다.
 *
 * 전제: web 이 production 빌드로 떠 있고(`NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321`),
 * DATABASE_URL 의 DB 에 마이그레이션 + 판형 시드(`scripts/seed-formats.ts`)가 적용돼 있다.
 * **prod 에 돌리지 말 것** — 사용자 100명과 작품을 DB 에 만든다. 기본은 localhost 만 허용한다.
 *
 * 시나리오
 *   1. create  — 100명이 동시에 첫 저장(새 작품 생성)
 *   2. steady  — 30초 주기 저장(평시), 기본 180초
 *   3. headroom— 5초 주기 저장(평시의 6배), 기본 120초
 *   4. burst   — 100명이 같은 순간 저장 × 5회
 *   5. heavy   — 16p×200레이어(≈3.7MB) 25명 동시 × 2회
 *   6. size    — 1명이 페이로드 크기별 저장(Vercel 요청 본문 한도 4.5MB 대비)
 *
 * 페이로드: prod 실측(2026-12-08) 레이어 1개 ≈ 1.15KB, 첫 페이지 썸네일(JPEG data URL) ≈ 1.5KB.
 * 평시 작품은 16페이지 × 20레이어(≈370KB)로 둔다.
 *
 * 실행: pnpm bench:save  (옵션 env: BENCH_BASE_URL, BENCH_USERS, BENCH_STEADY_SEC, BENCH_HEADROOM_SEC,
 *       BENCH_AUTH_LATENCY_MS, BENCH_CONNECTION_LIMIT(기록용 — web 쪽 풀 크기), BENCH_OUT)
 * 판정: 5xx·네트워크 오류가 1건이라도 있으면 exit 1. 지연은 리포트만(공용 러너 편차가 커서 게이트로 안 씀).
 */
/* eslint-disable no-console -- CLI 벤치 스크립트: 진행 상황과 결과를 표준 출력으로 보고한다 */
import { mkdirSync, appendFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

import { PrismaClient } from '@prisma/client'

import { benchCookieHeader, benchEmail, startFakeSupabaseMulti } from './fake-supabase-multi.js'

// ─── 설정 ─────────────────────────────────────────────────────────────────────

const BASE_URL = process.env['BENCH_BASE_URL'] ?? 'http://localhost:3000'
const USERS = Number(process.env['BENCH_USERS'] ?? 100)
const STEADY_SEC = Number(process.env['BENCH_STEADY_SEC'] ?? 180)
const HEADROOM_SEC = Number(process.env['BENCH_HEADROOM_SEC'] ?? 120)
const AUTH_LATENCY_MS = Number(process.env['BENCH_AUTH_LATENCY_MS'] ?? 0)
const OUT = process.env['BENCH_OUT'] ?? 'tmp/bench/save-load.json'
const FORMAT_ID = 'preset:b5-novel'
const VERCEL_BODY_LIMIT = 4_500_000
const TYPICAL = { pages: 16, layers: 20 }
const HEAVY = { pages: 16, layers: 200 }

if (!/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(BASE_URL)) {
  console.error(
    `BENCH_BASE_URL 은 localhost 만 허용합니다(받은 값: ${BASE_URL}). prod 에 돌리지 마세요.`,
  )
  process.exit(2)
}

// ─── 페이로드 ─────────────────────────────────────────────────────────────────

const PAGE_FORMAT = { id: 'preset-b5-novel', unit: 'mm', widthMm: 182, heightMm: 257, dpi: 300 }
const LAYER_TARGET_BYTES = 1150

/** fabric v6 Image 직렬화와 비슷한 키 구성의 레이어. prod 실측 크기(≈1.15KB)에 맞춰 메모로 채운다. */
function makeLayer(page: number, i: number) {
  const layer = {
    id: `l-${page}-${i}`,
    kind: 'pose' as const,
    data: { resourceId: `res${String(page * 1000 + i).padStart(21, '0')}`, meta: { note: '' } },
    fabric: {
      type: 'Image',
      version: '6.4.3',
      originX: 'left',
      originY: 'top',
      left: 40 + (i % 10) * 70,
      top: 60 + Math.floor(i / 10) * 90,
      width: 750,
      height: 750,
      fill: 'rgb(0,0,0)',
      stroke: null,
      strokeWidth: 0,
      strokeDashArray: null,
      strokeLineCap: 'butt',
      strokeDashOffset: 0,
      strokeLineJoin: 'miter',
      strokeUniform: false,
      strokeMiterLimit: 4,
      scaleX: 0.31,
      scaleY: 0.31,
      angle: (i * 7) % 360,
      flipX: false,
      flipY: false,
      opacity: 1,
      shadow: null,
      visible: true,
      backgroundColor: '',
      fillRule: 'nonzero',
      paintFirst: 'fill',
      globalCompositeOperation: 'source-over',
      skewX: 0,
      skewY: 0,
      cropX: 0,
      cropY: 0,
      src: `https://example.supabase.co/storage/v1/object/public/poses/webp2x/pose-${(page * 31 + i) % 1260}.webp`,
      crossOrigin: 'anonymous',
      filters: [],
      leftMm: 12.5 + i,
      topMm: 20.25 + page,
      widthMm: 58.1,
      heightMm: 58.1,
    },
  }
  const pad = LAYER_TARGET_BYTES - JSON.stringify(layer).length
  if (pad > 0) layer.data.meta.note = 'x'.repeat(pad)
  return layer
}

const THUMBNAIL = `data:image/jpeg;base64,${'A'.repeat(1450)}`

function makePage(p: number, layers: number, edit = 0) {
  const fabricJson = {
    v: 1,
    format: PAGE_FORMAT,
    layers: Array.from({ length: layers }, (_, i) => makeLayer(p, i)),
  }
  // 편집 흉내 — 첫 레이어 위치만 바꾼다(크기는 그대로)
  const first = fabricJson.layers[0]
  if (edit && first) first.fabric.left += edit
  return { index: p, fabricJson, ...(p === 0 ? { thumbnail: THUMBNAIL } : {}) }
}

/** 증분 저장 본문 — 페이지 1장만 바뀐 경우 (useSaveProject 의 증분 페이로드와 같은 모양) */
function makeIncrementalBody(
  shape: { pages: number; layers: number },
  projectId: string,
  baseRevision: string,
  editedPage: number,
  edit: number,
) {
  return JSON.stringify({
    projectId,
    title: '벤치 작품',
    formatId: FORMAT_ID,
    cover: null,
    pages: [makePage(editedPage, shape.layers, edit)],
    incremental: { baseRevision, pageCount: shape.pages },
  })
}

function makeProjectBody(shape: { pages: number; layers: number }, projectId?: string) {
  const pages = Array.from({ length: shape.pages }, (_, p) => makePage(p, shape.layers))
  return JSON.stringify({
    ...(projectId ? { projectId } : {}),
    title: '벤치 작품',
    formatId: FORMAT_ID,
    cover: null,
    pages,
  })
}

// ─── 측정 ─────────────────────────────────────────────────────────────────────

type Sample = { ms: number; status: number }
type ScenarioResult = {
  name: string
  requests: number
  durationSec: number
  rps: number
  bodyBytes: number
  status: Record<string, number>
  errors: number
  latencyMs: { p50: number; p95: number; p99: number; max: number; mean: number }
  dbConnectionsMax: number
}

function pct(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)] ?? 0
}

async function save(
  user: number,
  body: string,
): Promise<Sample & { projectId?: string; savedAt?: string }> {
  const t0 = performance.now()
  try {
    const res = await fetch(`${BASE_URL}/api/projects/save`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: benchCookieHeader(user) },
      body,
      redirect: 'manual',
    })
    const text = await res.text()
    const ms = performance.now() - t0
    let projectId: string | undefined
    let savedAt: string | undefined
    if (res.ok)
      ({ projectId, savedAt } = JSON.parse(text) as { projectId?: string; savedAt?: string })
    else if (res.status >= 500)
      console.error(`  ! user ${user} HTTP ${res.status}: ${text.slice(0, 200)}`)
    return { ms, status: res.status, projectId, savedAt }
  } catch (err) {
    console.error(`  ! user ${user} 네트워크 오류: ${String(err)}`)
    return { ms: performance.now() - t0, status: 0 }
  }
}

/** DB 연결 수(이 벤치 자신의 연결 1개 제외)를 주기적으로 샘플링한다. */
function watchConnections(prisma: PrismaClient) {
  let max = 0
  let stopped = false
  const loop = async () => {
    while (!stopped) {
      try {
        const rows = await prisma.$queryRawUnsafe<Array<{ n: number }>>(
          `select count(*)::int n from pg_stat_activity where datname = current_database() and pid <> pg_backend_pid()`,
        )
        max = Math.max(max, rows[0]?.n ?? 0)
      } catch {
        /* 샘플링 실패는 무시 */
      }
      await new Promise((r) => setTimeout(r, 250))
    }
  }
  const done = loop()
  return {
    reset: () => {
      max = 0
    },
    read: () => max,
    stop: async () => {
      stopped = true
      await done
    },
  }
}

function summarize(
  name: string,
  samples: Sample[],
  durationSec: number,
  bodyBytes: number,
  dbMax: number,
): ScenarioResult {
  const ms = samples.map((s) => s.ms).sort((a, b) => a - b)
  const status: Record<string, number> = {}
  for (const s of samples) status[String(s.status)] = (status[String(s.status)] ?? 0) + 1
  const errors = samples.filter((s) => s.status === 0 || s.status >= 500).length
  const r1 = (n: number) => Math.round(n * 10) / 10
  const result: ScenarioResult = {
    name,
    requests: samples.length,
    durationSec: r1(durationSec),
    rps: r1(samples.length / Math.max(durationSec, 0.001)),
    bodyBytes,
    status,
    errors,
    latencyMs: {
      p50: r1(pct(ms, 50)),
      p95: r1(pct(ms, 95)),
      p99: r1(pct(ms, 99)),
      max: r1(ms[ms.length - 1] ?? 0),
      mean: r1(ms.reduce((a, b) => a + b, 0) / Math.max(ms.length, 1)),
    },
    dbConnectionsMax: dbMax,
  }
  console.log(
    `  → ${name}: ${result.requests}건 ${result.rps} rps · p50 ${result.latencyMs.p50} / p95 ${result.latencyMs.p95} / p99 ${result.latencyMs.p99} ms · 오류 ${errors} · DB 연결 최대 ${dbMax} · ${JSON.stringify(status)}`,
  )
  return result
}

/** 각 사용자가 intervalSec 마다 저장(시작 시점은 첫 주기 안에서 고르게 분산). */
async function periodic(
  projectIds: string[],
  intervalSec: number,
  durationSec: number,
  body: (pid: string) => string,
) {
  const samples: Sample[] = []
  const t0 = performance.now()
  const endAt = t0 + durationSec * 1000
  await Promise.all(
    projectIds.map(async (pid, idx) => {
      const user = idx + 1
      await new Promise((r) => setTimeout(r, (idx / projectIds.length) * intervalSec * 1000))
      const b = body(pid)
      while (performance.now() < endAt) {
        const started = performance.now()
        samples.push(await save(user, b))
        const wait = intervalSec * 1000 - (performance.now() - started)
        if (wait > 0) await new Promise((r) => setTimeout(r, wait))
      }
    }),
  )
  return { samples, durationSec: (performance.now() - t0) / 1000 }
}

async function burst(projectIds: string[], rounds: number, body: (pid: string) => string) {
  const samples: Sample[] = []
  const bodies = projectIds.map((pid) => body(pid))
  const t0 = performance.now()
  for (let r = 0; r < rounds; r++) {
    const res = await Promise.all(projectIds.map((_, idx) => save(idx + 1, bodies[idx] ?? '')))
    samples.push(...res)
    await new Promise((r2) => setTimeout(r2, 2000))
  }
  return { samples, durationSec: (performance.now() - t0) / 1000 - rounds * 2 }
}

// ─── 메인 ─────────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  const prisma = new PrismaClient()
  const fake = await startFakeSupabaseMulti({ latencyMs: AUTH_LATENCY_MS })
  const results: ScenarioResult[] = []
  let exitCode = 0
  try {
    // 0. 사용자 시드(멱등)
    await prisma.user.createMany({
      data: Array.from({ length: USERS }, (_, i) => ({
        email: benchEmail(i + 1),
        name: `bench ${i + 1}`,
      })),
      skipDuplicates: true,
    })
    const format = await prisma.format.findUnique({ where: { id: 'preset-b5-novel' } })
    if (!format)
      throw new Error(
        '판형 preset-b5-novel 이 없습니다 — scripts/seed-formats.ts 를 먼저 실행하세요',
      )

    const typicalBytes = Buffer.byteLength(makeProjectBody(TYPICAL, 'x'.repeat(25)))
    const heavyBytes = Buffer.byteLength(makeProjectBody(HEAVY, 'x'.repeat(25)))
    console.log(
      `사용자 ${USERS}명 · 평시 페이로드 ${TYPICAL.pages}p×${TYPICAL.layers} = ${(typicalBytes / 1024).toFixed(0)}KB · 대형 ${HEAVY.pages}p×${HEAVY.layers} = ${(heavyBytes / 1024 / 1024).toFixed(2)}MB · 인증 지연 ${AUTH_LATENCY_MS}ms`,
    )

    const conn = watchConnections(prisma)

    // 1. create
    console.log('1) create — 동시 첫 저장')
    conn.reset()
    const t = performance.now()
    const created = await Promise.all(
      Array.from({ length: USERS }, (_, i) => save(i + 1, makeProjectBody(TYPICAL))),
    )
    results.push(
      summarize('create', created, (performance.now() - t) / 1000, typicalBytes, conn.read()),
    )
    const projectIds = created.map((c) => c.projectId).filter((id): id is string => Boolean(id))
    if (projectIds.length !== USERS)
      throw new Error(
        `작품 생성 ${projectIds.length}/${USERS} — 이후 시나리오를 진행할 수 없습니다`,
      )

    const typicalBody = (pid: string) => makeProjectBody(TYPICAL, pid)

    // 2. steady
    console.log(`2) steady — 30초 주기 × ${STEADY_SEC}초`)
    conn.reset()
    let r = await periodic(projectIds, 30, STEADY_SEC, typicalBody)
    results.push(summarize('steady-30s', r.samples, r.durationSec, typicalBytes, conn.read()))

    // 3. headroom
    console.log(`3) headroom — 5초 주기 × ${HEADROOM_SEC}초`)
    conn.reset()
    r = await periodic(projectIds, 5, HEADROOM_SEC, typicalBody)
    results.push(summarize('headroom-5s', r.samples, r.durationSec, typicalBytes, conn.read()))

    // 4. burst
    console.log('4) burst — 100명 동시 × 5회')
    conn.reset()
    r = await burst(projectIds, 5, typicalBody)
    results.push(summarize('burst-100', r.samples, r.durationSec, typicalBytes, conn.read()))

    // 4-b. burst incremental — 같은 몰림을 증분 저장(바뀐 페이지 1장)으로
    console.log('4b) burst-incremental — 100명 동시 × 5회, 바뀐 페이지 1장만 전송')
    // 기준 버전 확보(측정 제외): 전체 저장 1회
    const revisions = (
      await Promise.all(projectIds.map((pid, idx) => save(idx + 1, typicalBody(pid))))
    ).map((x) => x.savedAt ?? '')
    conn.reset()
    {
      const samples: Sample[] = []
      const t0 = performance.now()
      let bytes = 0
      for (let round = 0; round < 5; round++) {
        const res = await Promise.all(
          projectIds.map((pid, idx) => {
            const body = makeIncrementalBody(
              TYPICAL,
              pid,
              revisions[idx] ?? '',
              round % TYPICAL.pages,
              round + 1,
            )
            bytes = Buffer.byteLength(body)
            return save(idx + 1, body)
          }),
        )
        res.forEach((x, idx) => {
          if (x.savedAt) revisions[idx] = x.savedAt
        })
        samples.push(...res)
        await new Promise((r2) => setTimeout(r2, 2000))
      }
      const sec = (performance.now() - t0) / 1000 - 5 * 2
      results.push(summarize('burst-100-incremental', samples, sec, bytes, conn.read()))
      const conflicts = samples.filter((x) => x.status === 409).length
      if (conflicts > 0) {
        console.error(`  ! 증분 저장 409 ${conflicts}건 — 버전 추적이 어긋남`)
        exitCode = 1
      }
    }

    // 5. heavy
    const heavyN = Math.min(25, projectIds.length)
    console.log(`5) heavy — ${HEAVY.pages}p×${HEAVY.layers} ${heavyN}명 동시 × 2회`)
    conn.reset()
    r = await burst(projectIds.slice(0, heavyN), 2, (pid) => makeProjectBody(HEAVY, pid))
    results.push(summarize('heavy-25', r.samples, r.durationSec, heavyBytes, conn.read()))

    // 6. size sweep (1명, 각 3회)
    console.log('6) size — 페이로드 크기별 단건 저장')
    const sizes: Array<{
      pages: number
      layers: number
      bytes: number
      overVercelLimit: boolean
      p50Ms: number
    }> = []
    const pid0 = projectIds[0] ?? ''
    for (const layers of [20, 50, 100, 200, 250]) {
      const body = makeProjectBody({ pages: 16, layers }, pid0)
      const ms: number[] = []
      for (let k = 0; k < 3; k++) {
        const s = await save(1, body)
        if (s.status === 0 || s.status >= 500) exitCode = 1
        ms.push(s.ms)
      }
      ms.sort((a, b) => a - b)
      const bytes = Buffer.byteLength(body)
      sizes.push({
        pages: 16,
        layers,
        bytes,
        overVercelLimit: bytes > VERCEL_BODY_LIMIT,
        p50Ms: Math.round(ms[1] ?? 0),
      })
      console.log(
        `  → 16p×${layers}: ${(bytes / 1024 / 1024).toFixed(2)}MB${bytes > VERCEL_BODY_LIMIT ? ' (Vercel 4.5MB 초과)' : ''} · p50 ${Math.round(ms[1] ?? 0)}ms`,
      )
    }

    await conn.stop()

    const counts = await prisma.$queryRawUnsafe<Array<{ projects: number; pages: number }>>(
      `select (select count(*)::int from "Project") projects, (select count(*)::int from "Page") pages`,
    )
    if (results.some((x) => x.errors > 0)) exitCode = 1

    const report = {
      generatedAt: new Date().toISOString(),
      env: {
        baseUrl: BASE_URL,
        users: USERS,
        authLatencyMs: AUTH_LATENCY_MS,
        connectionLimit: process.env['BENCH_CONNECTION_LIMIT'] ?? 'default',
        node: process.version,
        runner: process.env['RUNNER_NAME'] ?? 'local',
        commit: process.env['GITHUB_SHA'] ?? null,
      },
      payload: {
        typical: { ...TYPICAL, bytes: typicalBytes },
        heavy: { ...HEAVY, bytes: heavyBytes },
      },
      fakeSupabase: fake.stats,
      scenarios: results,
      sizes,
      db: counts[0] ?? null,
      pass: exitCode === 0,
    }
    mkdirSync(dirname(OUT), { recursive: true })
    writeFileSync(OUT, JSON.stringify(report, null, 2))
    const md = toMarkdown(report.scenarios, sizes, typicalBytes)
    console.log(`\n${md}\n결과: ${OUT}`)
    const summary = process.env['GITHUB_STEP_SUMMARY']
    if (summary) appendFileSync(summary, md)
  } finally {
    await fake.close()
    await prisma.$disconnect()
  }
  process.exit(exitCode)
}

function toMarkdown(
  scenarios: ScenarioResult[],
  sizes: Array<{
    pages: number
    layers: number
    bytes: number
    overVercelLimit: boolean
    p50Ms: number
  }>,
  typicalBytes: number,
): string {
  const rows = scenarios.map(
    (s) =>
      `| ${s.name} | ${s.requests} | ${s.rps} | ${s.latencyMs.p50} | ${s.latencyMs.p95} | ${s.latencyMs.p99} | ${s.latencyMs.max} | ${s.errors} | ${s.dbConnectionsMax} |`,
  )
  const sizeRows = sizes.map(
    (s) =>
      `| ${s.pages}p×${s.layers} | ${(s.bytes / 1024 / 1024).toFixed(2)} | ${s.overVercelLimit ? '초과' : '-'} | ${s.p50Ms} |`,
  )
  return [
    `## M9-04 저장 벤치 — 동시 편집 ${USERS}`,
    '',
    `평시 페이로드 ${TYPICAL.pages}p×${TYPICAL.layers} = ${(typicalBytes / 1024).toFixed(0)}KB · 인증 지연 ${AUTH_LATENCY_MS}ms`,
    '',
    '| 시나리오 | 요청 | rps | p50 ms | p95 ms | p99 ms | max ms | 오류 | DB 연결 최대 |',
    '|---|---|---|---|---|---|---|---|---|',
    ...rows,
    '',
    '| 페이로드 | MB | Vercel 4.5MB | p50 ms |',
    '|---|---|---|---|',
    ...sizeRows,
    '',
  ].join('\n')
}

main().catch((err: unknown) => {
  console.error(err)
  process.exit(1)
})
