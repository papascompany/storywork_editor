/* global process, __dirname, console */
/**
 * check-route-modules.cjs — 빌드된 web API 라우트가 Vercel 런타임에서 로드되는지 확인
 *
 * Vercel 런타임은 ESM 패키지를 require() 로 읽지 못한다(ERR_REQUIRE_ESM). 로컬 Node 22+ 는
 * require(esm) 를 허용해 로컬·CI 테스트에선 안 보인다 — 2026-11-30 prod 에서 analyze · full-pipeline ·
 * compose · recommend · publish 라우트가 500 이었던 원인(ai-script 를 webpack externals 로 뺐었다).
 *
 * 실행(web 빌드 후): node --no-experimental-require-module scripts/check-route-modules.cjs
 * ERR_REQUIRE_ESM 만 실패로 본다. 다른 로드 오류(env 누락 등)는 경고로 출력한다.
 */

const fs = require('node:fs')
const path = require('node:path')

const ROOT = path.join(__dirname, '..', 'apps/web/.next/server/app/api')

if (!process.execArgv.includes('--no-experimental-require-module')) {
  console.error(
    '--no-experimental-require-module 플래그로 실행해야 Vercel 런타임과 같은 조건이 된다',
  )
  process.exit(2)
}
if (!fs.existsSync(ROOT)) {
  console.error(`빌드 결과가 없습니다: ${ROOT} — pnpm --filter @storywork/web build 먼저`)
  process.exit(2)
}

function routeFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) return routeFiles(p)
    return e.name === 'route.js' ? [p] : []
  })
}

const files = routeFiles(ROOT)
const esmFailures = []
let warnings = 0
for (const file of files) {
  const rel = path.relative(ROOT, file)
  try {
    require(file)
  } catch (err) {
    if (err && err.code === 'ERR_REQUIRE_ESM') {
      esmFailures.push(`${rel}: ${String(err.message).split('\n')[0]}`)
    } else {
      warnings++
      console.warn(`경고 ${rel}: ${err && err.code ? err.code : String(err).slice(0, 120)}`)
    }
  }
}

console.log(
  `API 라우트 ${files.length}개 로드 확인 — ESM require 실패 ${esmFailures.length} · 기타 경고 ${warnings}`,
)
if (esmFailures.length > 0) {
  for (const f of esmFailures) console.error(`✗ ${f}`)
  console.error(
    'ESM 패키지를 externals 로 빼지 말고 transpilePackages 로 번들할 것 (apps/web/next.config.ts)',
  )
  process.exit(1)
}
