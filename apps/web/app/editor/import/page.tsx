/**
 * /editor/import — 대본 임포트 Wizard 페이지 (M4-04 Step 2)
 *
 * 사용자 흐름:
 *   1. 대본 입력 + 판형 선택
 *   2. 판형 + 형식 자동감지 확인
 *   3. 캐릭터 매핑 (자동 추출 + 더미맨 기본)
 *   4. "자동 생성" → 페이지 N개 미리보기 + warnings
 *   5. "편집기에서 열기" → /editor?projectId=...
 *
 * 서버 컴포넌트 — ScriptImporterShell 은 'use client'
 */

import type { Metadata } from 'next'

import { ScriptImporterShell } from '../../../components/editor/script-importer/ScriptImporterShell'

import { createWebServerClient } from '@/lib/supabase/server'

export const metadata: Metadata = {
  title: '대본으로 시작하기 — StoryWork',
  description: '대본을 붙여넣으면 AI 가 자동으로 스토리보드 페이지를 생성합니다.',
}

export default async function EditorImportPage() {
  // 로그인 여부를 서버에서 확인해 첫 렌더부터 안내를 보인다(클라이언트 확인은 안내가 늦게 나타나 화면이 밀린다).
  // 대본 분석·페이지 생성 API 가 로그인을 요구하는데, 종전에는 3단계를 다 거친 뒤에야 알 수 있었다.
  // 익명으로 여기 오는 건 데모 모드(미들웨어가 /editor 익명 허용)일 때뿐이다
  let isAuthenticated = false
  try {
    const supabase = await createWebServerClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()
    isAuthenticated = !!user
  } catch {
    // 인증 서버를 못 읽으면 안내를 보인다 — 로그인 사용자에겐 무해한 쪽으로
  }
  return <ScriptImporterShell isAuthenticated={isAuthenticated} />
}
