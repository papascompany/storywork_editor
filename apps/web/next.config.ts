import path from 'path'

import type { NextConfig } from 'next'

const nextConfig: NextConfig = {
  // 모노레포 루트를 명시해 lockfile 감지 경고 제거
  outputFileTracingRoot: path.join(__dirname, '../../'),

  // PDF 한글 렌더용 Pretendard 폰트를 서버리스 번들에 포함
  // (pdf-engine loadPretendardFont 가 cwd candidates 로 자동 발견 — 키는 micromatch
  //  글롭이라 [id] 동적 세그먼트는 * 로 매칭)
  outputFileTracingIncludes: {
    '/api/projects/*/publish': ['../../packages/pdf-engine/assets/fonts/**/*'],
    '/api/inngest': ['../../packages/pdf-engine/assets/fonts/**/*'],
  },

  // 외부 이미지 도메인 허용 (Supabase Storage)
  images: {
    remotePatterns: [
      {
        protocol: 'https',
        hostname: 'wjpyeqckuxyfeytuzgon.supabase.co',
        pathname: '/storage/v1/object/public/**',
      },
    ],
  },

  // Transpile monorepo packages
  // NOTE: @storywork/ai-script 도 번들에 포함한다(서버 API 라우트에서만 import — node:crypto/fs/path 는
  //   서버 번들에서 Node 내장으로 남는다). 예전엔 webpack externals 로 빼서 런타임 require() 로 불렀는데,
  //   ai-script 는 ESM("type": "module")이라 Vercel 런타임이 ERR_REQUIRE_ESM 으로 거부해 analyze ·
  //   full-pipeline · compose · recommend · publish 라우트가 500 이었다(로컬 Node 26 은 require(esm) 를
  //   허용해 로컬·CI 에선 안 보였다). 회귀 확인: node --no-experimental-require-module 로 라우트 모듈 로드.
  transpilePackages: [
    '@storywork/ai-script',
    '@storywork/editor-core',
    '@storywork/editor-layers',
    '@storywork/editor-history',
    '@storywork/editor-template',
    '@storywork/editor-pose',
    '@storywork/editor-text',
    '@storywork/editor-bubble',
    '@storywork/editor-effects',
    '@storywork/editor-export',
    '@storywork/editor-ui',
    '@storywork/ai-recommend',
    '@storywork/ai-layout',
    '@storywork/pdf-engine',
    '@storywork/schema',
    '@storywork/ui',
    '@storywork/utils',
  ],
  experimental: {
    // React 19 + Server Actions
    serverActions: {
      allowedOrigins: ['localhost:3000'],
    },
  },
  webpack: (config) => {
    // .js import 를 .ts/.tsx 로 resolve (ESM TypeScript 소스 직접 컴파일 지원)
    config.resolve = config.resolve ?? {}
    config.resolve.extensionAlias = {
      '.js': ['.ts', '.tsx', '.js'],
      '.jsx': ['.tsx', '.jsx'],
    }

    return config
  },
}

export default nextConfig
