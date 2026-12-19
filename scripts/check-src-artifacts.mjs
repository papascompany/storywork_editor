#!/usr/bin/env node
/**
 * src 안에 남은 tsc 산출물 검사 (FOLLOWUP-61).
 *
 * `foo.ts` 옆에 `foo.js` 가 있으면 vitest·Next 는 `import './foo.js'` 를 **그 .js 로** 푼다 —
 * 소스를 고쳐도 오래된 빌드 결과로 테스트·개발 서버가 돈다(2026-12-20: shared-schema 의 5월 v1.js 가
 * 웹툰 `unit` 필드를 지워 로컬 테스트만 CI 와 다르게 돌던 것 발견). .gitignore 로 커밋은 막혀 있어
 * CI 에는 없고 로컬에만 생기므로, turbo 의 lint·typecheck·test 앞에서 로컬을 검사한다.
 *
 * 같은 이름의 .ts/.tsx 가 있는 .js/.js.map/.d.ts/.d.ts.map 만 산출물로 본다(손으로 쓴 .js 는 건드리지 않는다).
 * 지우지 않고 목록만 보여 준다 — 확인 후 직접 지우면 된다.
 */
import { existsSync, readdirSync } from 'node:fs'
import { join, relative } from 'node:path'

const ROOT = new URL('..', import.meta.url).pathname
const SKIP_DIRS = new Set([
  'node_modules',
  'dist',
  '.next',
  '.turbo',
  'coverage',
  'storybook-static',
])
const ARTIFACT = /^(.*?)(\.d)?\.(js|ts)(\.map)?$/

function sourceStem(file) {
  if (file.endsWith('.d.ts') || file.endsWith('.d.ts.map'))
    return file.replace(/\.d\.ts(\.map)?$/, '')
  if (file.endsWith('.js') || file.endsWith('.js.map')) return file.replace(/\.js(\.map)?$/, '')
  return null
}

function walk(dir, out) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) walk(join(dir, entry.name), out)
      continue
    }
    if (!ARTIFACT.test(entry.name)) continue
    const stem = sourceStem(entry.name)
    if (!stem) continue
    if (existsSync(join(dir, `${stem}.ts`)) || existsSync(join(dir, `${stem}.tsx`))) {
      out.push(join(dir, entry.name))
    }
  }
}

const found = []
for (const group of ['packages', 'apps']) {
  const base = join(ROOT, group)
  if (!existsSync(base)) continue
  for (const pkg of readdirSync(base, { withFileTypes: true })) {
    if (!pkg.isDirectory()) continue
    const src = join(base, pkg.name, 'src')
    if (existsSync(src)) walk(src, found)
  }
}

if (found.length > 0) {
  console.error(
    '[check-src-artifacts] src 안에 빌드 산출물이 있습니다 — import 가 소스 대신 이 파일로 풀립니다:',
  )
  for (const f of found) console.error(`  ${relative(ROOT, f)}`)
  console.error('확인 후 지우세요(.gitignore 대상이라 커밋엔 없습니다).')
  process.exit(1)
}
