/**
 * 대본 가져오기 비로그인 안내 (2026-11-30 prod 점검 후속)
 *
 * 검증:
 *   - 비로그인일 때만 첫 화면에 안내 + 로그인·회원가입 링크(next=/editor/import)
 *   - 로그인 링크를 누르면 입력한 대본·판형을 저장, 돌아오면 한 번 복원
 *   - 저장된 초안은 24시간 뒤 만료, 빈 대본은 저장하지 않음
 */

import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('next/navigation', () => ({
  useRouter: vi.fn(() => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() })),
}))

import {
  saveImportDraft,
  takeImportDraft,
} from '../../components/editor/script-importer/ImportLoginNotice'
import { ScriptImporterShell } from '../../components/editor/script-importer/ScriptImporterShell'

const DRAFT_KEY = 'sw-import-draft'

afterEach(() => {
  window.localStorage.clear()
})

describe('ScriptImporterShell — 비로그인 안내', () => {
  it('비로그인이면 첫 화면에 안내와 로그인·회원가입 링크를 보인다', () => {
    render(<ScriptImporterShell isAuthenticated={false} />)
    expect(
      screen.getByRole('heading', { name: '로그인하면 콘티를 만들 수 있어요' }),
    ).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '로그인' })).toHaveAttribute(
      'href',
      '/login?next=%2Feditor%2Fimport',
    )
    expect(screen.getByRole('link', { name: '회원가입' })).toHaveAttribute(
      'href',
      '/signup?next=%2Feditor%2Fimport',
    )
  })

  it('로그인 상태(기본값)에서는 안내가 없다', () => {
    render(<ScriptImporterShell />)
    expect(screen.queryByRole('heading', { name: '로그인하면 콘티를 만들 수 있어요' })).toBeNull()
  })

  it('로그인 링크를 누르면 입력한 대본과 판형을 저장한다', async () => {
    const user = userEvent.setup()
    render(<ScriptImporterShell isAuthenticated={false} />)
    await user.type(screen.getByRole('textbox'), '철수: 안녕?')
    fireEvent.click(screen.getByRole('link', { name: '로그인' }))
    const saved = JSON.parse(window.localStorage.getItem(DRAFT_KEY) ?? '{}') as {
      scriptRaw?: string
      selectedFormatId?: string
    }
    expect(saved.scriptRaw).toBe('철수: 안녕?')
    expect(typeof saved.selectedFormatId).toBe('string')
  })

  it('돌아오면 저장된 대본을 한 번 복원하고 지운다', async () => {
    saveImportDraft({ scriptRaw: '영희: 반가워.', selectedFormatId: 'preset-b5-novel' })
    render(<ScriptImporterShell />)
    await waitFor(() => expect(screen.getByRole('textbox')).toHaveValue('영희: 반가워.'))
    expect(window.localStorage.getItem(DRAFT_KEY)).toBeNull()
  })
})

describe('saveImportDraft · takeImportDraft', () => {
  it('빈 대본은 저장하지 않는다', () => {
    saveImportDraft({ scriptRaw: '   ', selectedFormatId: 'x' })
    expect(window.localStorage.getItem(DRAFT_KEY)).toBeNull()
  })

  it('24시간이 지나면 만료되어 복원하지 않는다', () => {
    const t0 = 1_000_000
    saveImportDraft({ scriptRaw: '대본', selectedFormatId: 'x' }, t0)
    expect(takeImportDraft(t0 + 24 * 60 * 60 * 1000 + 1)).toBeNull()
    expect(window.localStorage.getItem(DRAFT_KEY)).toBeNull()
  })

  it('손상된 값은 무시한다', () => {
    window.localStorage.setItem(DRAFT_KEY, '{not json')
    expect(takeImportDraft()).toBeNull()
  })
})
