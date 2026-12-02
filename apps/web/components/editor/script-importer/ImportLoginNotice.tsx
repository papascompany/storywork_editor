'use client'

/**
 * ImportLoginNotice — 대본 가져오기 화면의 비로그인 안내
 *
 * 대본 분석·페이지 생성 API 는 로그인이 필요한데, 종전에는 대본 입력·판형·캐릭터 매핑 3단계를 다 거친 뒤
 * "콘티 생성"에서야 "로그인이 필요합니다"가 떴다(2026-11-30 prod 점검). 첫 화면부터 알린다.
 *
 * 익명 사용자가 이 화면에 오는 경우는 데모 모드(admin 토글, middleware DEMO_BYPASS_PREFIXES)뿐이다 — 평시에는
 * /editor/* 가 보호 경로라 미들웨어가 먼저 로그인 화면으로 보낸다.
 *
 * 로그인·회원가입으로 넘어가기 직전에 입력한 대본과 판형을 저장해 두고, 돌아오면 한 번 복원한다.
 * localStorage 를 쓰는 이유: 회원가입은 이메일 인증 링크로 돌아오는데 보통 새 탭으로 열려 sessionStorage 가 비어 있다.
 */

import Link from 'next/link'
import React from 'react'

const DRAFT_KEY = 'sw-import-draft'
const DRAFT_TTL_MS = 24 * 60 * 60 * 1000
const RETURN_PATH = '/editor/import'

export type ImportDraft = {
  scriptRaw: string
  selectedFormatId: string
}

type StoredDraft = ImportDraft & { savedAt: number }

/** 로그인 이동 직전 저장 — 빈 대본은 저장하지 않는다. 저장 실패(사생활 보호 모드 등)는 무시 */
export function saveImportDraft(draft: ImportDraft, now: number = Date.now()): void {
  if (!draft.scriptRaw.trim()) return
  try {
    const stored: StoredDraft = { ...draft, savedAt: now }
    window.localStorage.setItem(DRAFT_KEY, JSON.stringify(stored))
  } catch {
    // 저장 불가 환경 — 복원만 못 할 뿐 흐름은 그대로
  }
}

/** 저장된 초안을 한 번 꺼내고 지운다. 없거나 만료·손상이면 null */
export function takeImportDraft(now: number = Date.now()): ImportDraft | null {
  try {
    const raw = window.localStorage.getItem(DRAFT_KEY)
    if (raw === null) return null
    window.localStorage.removeItem(DRAFT_KEY)
    const parsed = JSON.parse(raw) as Partial<StoredDraft>
    if (
      typeof parsed.scriptRaw !== 'string' ||
      typeof parsed.selectedFormatId !== 'string' ||
      typeof parsed.savedAt !== 'number' ||
      now - parsed.savedAt > DRAFT_TTL_MS
    ) {
      return null
    }
    return { scriptRaw: parsed.scriptRaw, selectedFormatId: parsed.selectedFormatId }
  } catch {
    return null
  }
}

export type ImportLoginNoticeProps = {
  /** 지금 입력 중인 대본·판형 — 로그인 이동 직전에 저장한다 */
  draft: ImportDraft
}

export function ImportLoginNotice({ draft }: ImportLoginNoticeProps) {
  const next = encodeURIComponent(RETURN_PATH)
  const keepDraft = () => saveImportDraft(draft)

  return (
    <section
      aria-labelledby="import-login-notice-title"
      className="mb-6 flex flex-col gap-3 rounded-xl border border-amber-200 bg-amber-50 px-5 py-4 sm:flex-row sm:items-center sm:justify-between"
    >
      <div className="min-w-0">
        <h2 id="import-login-notice-title" className="text-sm font-semibold text-amber-900">
          로그인하면 콘티를 만들 수 있어요
        </h2>
        <p className="mt-1 text-xs text-amber-800">
          대본 분석과 페이지 생성은 로그인 후에 이용할 수 있어요. 입력한 대본은 로그인한 뒤에도
          그대로 남아 있습니다.
        </p>
      </div>
      <div className="flex shrink-0 gap-2">
        <Link
          href={`/login?next=${next}`}
          onClick={keepDraft}
          className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
        >
          로그인
        </Link>
        <Link
          href={`/signup?next=${next}`}
          onClick={keepDraft}
          className="rounded-lg border border-neutral-300 bg-white px-4 py-2 text-sm font-semibold text-neutral-700 hover:bg-neutral-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
        >
          회원가입
        </Link>
      </div>
    </section>
  )
}
