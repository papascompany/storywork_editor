'use client'

/**
 * useSaveProject — 편집기 서버 저장 훅
 *
 * 역할:
 *  1. 저장 클릭 시 인증 상태 확인
 *  2. 미인증 → sessionStorage 백업 + 로그인 게이트 모달 트리거
 *  3. 인증 → POST /api/projects/save → projectId 받아 URL 업데이트
 *  4. 보내기 전 작품 안의 사진(data URL)을 Storage 에 올리고 URL 로 바꾼다 (image-upload)
 *  5. 보내기 전 본문 크기 확인 — Vercel 4.5MB 한도 근처면 경고, 넘으면 전송 안 함 (save-payload)
 *
 * 자동저장(로그인):
 *  - 30초 디바운스로 백그라운드 저장 (로그인 상태일 때만)
 *  - 미인증이면 localStorage 기반 자동저장만 (기존 동작 유지)
 *
 * sessionStorage 키: 'editor-pending-save'
 */

import { showToast } from '@storywork/ui'
import { useCallback, useEffect, useRef, useState } from 'react'

import type { ProjectData } from '../store/usePageStore'

import { replaceDataImages } from './image-upload'
import {
  classifyPayloadSize,
  measureBodyBytes,
  PAYLOAD_WARN_MESSAGE,
  PayloadTooLargeError,
  SERVER_413_MESSAGE,
  type PayloadSizeLevel,
} from './save-payload'
import {
  baselineFromPages,
  buildIncrementalPayload,
  type SaveBaseline,
  type SavePage,
  type SavePayload,
} from './save-sync'
import { swapImagesInAutosaveDraft, swapImagesInPageStore } from './swap-uploaded-images'

import { createWebBrowserClient } from '@/lib/supabase/client'

// ─── 상수 ─────────────────────────────────────────────────────────────────────

/** 로그인 후 복원을 위한 sessionStorage 키 */
export const PENDING_SAVE_KEY = 'editor-pending-save'

/** 서버 자동저장 디바운스 (로그인 상태) */
const SERVER_AUTOSAVE_DEBOUNCE_MS = 30_000

// ─── 타입 ─────────────────────────────────────────────────────────────────────

export type ServerSaveStatus = 'idle' | 'saving' | 'saved' | 'error'

export type UseSaveProjectReturn = {
  /** 서버 저장 상태 */
  serverSaveStatus: ServerSaveStatus
  /** 현재 서버에 저장된 projectId (없으면 null — 익명 편집 중) */
  serverProjectId: string | null
  /** 수동 저장 트리거 — 미인증이면 게이트 모달 요청 */
  triggerSave: () => Promise<void>
  /** 로그인 게이트 모달 표시 여부 */
  showLoginGate: boolean
  /** 로그인 게이트 닫기 */
  closeLoginGate: () => void
  /** 현재 로그인 상태 */
  isAuthenticated: boolean
}

// ─── 직렬화 헬퍼 ─────────────────────────────────────────────────────────────

/**
 * ProjectData 를 sessionStorage 에 백업한다.
 * 로그인 후 복원 시 사용.
 */
export function backupToSessionStorage(project: ProjectData): void {
  try {
    sessionStorage.setItem(PENDING_SAVE_KEY, JSON.stringify(project))
  } catch (e) {
    console.warn('[useSaveProject] sessionStorage 백업 실패:', e)
  }
}

/**
 * sessionStorage 에서 pending save 데이터를 읽고 제거한다.
 * 복원 성공 시 반환, 없으면 null.
 */
export function consumePendingSave(): ProjectData | null {
  try {
    const raw = sessionStorage.getItem(PENDING_SAVE_KEY)
    if (!raw) return null
    sessionStorage.removeItem(PENDING_SAVE_KEY)
    return JSON.parse(raw) as ProjectData
  } catch {
    return null
  }
}

/**
 * sessionStorage 에 pending save 데이터가 있는지 확인한다 (읽기 전용).
 */
export function hasPendingSave(): boolean {
  try {
    return sessionStorage.getItem(PENDING_SAVE_KEY) !== null
  } catch {
    return false
  }
}

// ─── 서버 저장 함수 ──────────────────────────────────────────────────────────

function buildSavePayload(project: ProjectData, projectId: string | null): SavePayload {
  return {
    projectId: projectId ?? undefined,
    title: project.title,
    formatId: project.formatId,
    cover: project.cover ?? null,
    pages: project.pages.map((p) => ({
      index: p.index,
      fabricJson: p.fabricJson,
      thumbnail: p.thumbnail,
    })),
  }
}

/**
 * 직렬화한 본문을 보낸다. 크기 판정은 호출 전에 끝나 있어야 한다.
 * Vercel 이 본문 한도 초과로 거절하면(413) JSON 이 아닐 수 있어 전용 안내로 바꾼다.
 */
/** 증분 저장 409 — 다른 곳에서 먼저 저장됨. 전체 저장으로 다시 보낸다 */
export class SaveConflictError extends Error {
  constructor() {
    super('save conflict')
    this.name = 'SaveConflictError'
  }
}

type SaveResult = { projectId: string; savedAt: string }

async function postSaveBody(body: string): Promise<SaveResult> {
  const res = await fetch('/api/projects/save', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body,
  })

  if (!res.ok) {
    if (res.status === 413) throw new Error(SERVER_413_MESSAGE)
    if (res.status === 409) throw new SaveConflictError()
    const data = (await res.json().catch(() => ({ error: 'unknown' }))) as { error?: string }
    throw new Error(data.error ?? `저장 실패 (${res.status})`)
  }

  return res.json() as Promise<SaveResult>
}

// ─── useSaveProject ───────────────────────────────────────────────────────────

/** 서버에서 불러온 순간의 작품 — 증분 저장 기준선과 서버 projectId 의 출처 */
export type LoadedServerSnapshot = {
  projectId: string
  /** Project.updatedAt ISO */
  revision: string
  pages: SavePage[]
}

export type UseSaveProjectOptions = {
  /**
   * 저장 중 data URL 사진을 올려 URL 로 바꿨을 때 — 캔버스 객체도 바꾸라고 알린다(EditorShell).
   * 페이지 저장소와 로컬 자동저장 초안은 이 훅이 직접 바꾼다
   */
  onImagesUploaded?: (replacements: ReadonlyMap<string, string>) => void
}

export function useSaveProject(
  project: ProjectData | null,
  loadedSnapshot: LoadedServerSnapshot | null = null,
  options: UseSaveProjectOptions = {},
): UseSaveProjectReturn {
  // 콜백은 렌더마다 바뀔 수 있어 ref 로 최신값만 쓴다(sendSave 의존성에서 제외)
  const onImagesUploadedRef = useRef(options.onImagesUploaded)
  onImagesUploadedRef.current = options.onImagesUploaded
  const [serverSaveStatus, setServerSaveStatus] = useState<ServerSaveStatus>('idle')
  const [serverProjectId, setServerProjectId] = useState<string | null>(null)
  const [showLoginGate, setShowLoginGate] = useState(false)
  const [isAuthenticated, setIsAuthenticated] = useState(false)

  // 서버 자동저장 타이머 ref
  const autoSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  // 마지막으로 안내한 용량 단계 — 자동저장마다 같은 토스트가 반복되지 않게 단계가 바뀔 때만 알린다
  const sizeLevelRef = useRef<PayloadSizeLevel>('ok')
  // 업로드 한도 초과 안내 — 자동저장마다 반복하지 않게 세션당 1회(수동 저장은 매번)
  const quotaNoticeShownRef = useRef(false)
  // 증분 저장 기준선 — 서버에 확실히 있는 페이지 내용 (save-sync.ts)
  const baselineRef = useRef<SaveBaseline | null>(null)

  // 서버에서 작품을 불러왔으면 그 작품을 갱신하도록 projectId 를 잡고 기준선을 만든다.
  // (이전에는 serverProjectId 가 null 로 시작해, 불러온 작품을 저장하면 새 작품이 생겼다)
  useEffect(() => {
    if (!loadedSnapshot) return
    setServerProjectId(loadedSnapshot.projectId)
    baselineRef.current = !loadedSnapshot.revision
      ? null
      : baselineFromPages(loadedSnapshot.projectId, loadedSnapshot.revision, loadedSnapshot.pages)
  }, [loadedSnapshot])

  /** 직렬화 → 크기 확인 → 전송 */
  const checkedPost = useCallback(async (payload: SavePayload, manual: boolean) => {
    const body = JSON.stringify(payload)
    const bytes = measureBodyBytes(body)
    const level = classifyPayloadSize(bytes)
    const changed = level !== sizeLevelRef.current
    sizeLevelRef.current = level

    if (level === 'over') {
      const err = new PayloadTooLargeError(bytes)
      if (manual || changed) showToast(err.message, 'error', 6000)
      throw err
    }
    if (level === 'warn' && changed) {
      showToast(PAYLOAD_WARN_MESSAGE(bytes), 'warning', 6000)
    }
    return postSaveBody(body)
  }, [])

  /**
   * 사진 업로드 → (가능하면) 증분 → 전송. 크기 확인은 실제로 보내는 본문 기준(checkedPost).
   *  - 한도 근처(warn): 단계가 바뀔 때 경고 토스트 1회 후 전송
   *  - 한도 초과(over): 보내지 않고 PayloadTooLargeError (manual 이면 매번, 자동이면 단계 변경 시 토스트)
   */
  const sendSave = useCallback(
    async (rawPayload: SavePayload, manual: boolean) => {
      // 작품 안에 남은 사진을 먼저 올린다. 실패분은 data URL 로 남고 아래 크기 검사가 판단한다
      const {
        value: payload,
        failed,
        quotaMessage,
        replacements,
      } = await replaceDataImages(rawPayload)
      if (failed > 0) console.warn(`[useSaveProject] 사진 ${failed}장 업로드 실패 — 작품 안에 남김`)
      // 올린 사진은 편집기 상태에서도 URL 로 — 로컬 초안이 가벼워지고 다음 세션에 다시 올리지 않는다
      if (replacements.size > 0) {
        swapImagesInPageStore(replacements)
        swapImagesInAutosaveDraft(replacements)
        onImagesUploadedRef.current?.(replacements)
      }
      if (quotaMessage && (manual || !quotaNoticeShownRef.current)) {
        quotaNoticeShownRef.current = true
        showToast(quotaMessage, 'warning', 8000)
      }

      // 바뀐 페이지만 보낸다. 기준선이 없거나(첫 저장 등) 서버가 409 면 전체 저장
      const incremental = buildIncrementalPayload(payload, baselineRef.current)
      let result: SaveResult
      try {
        result = await checkedPost(incremental ?? payload, manual)
      } catch (err) {
        if (!(incremental && err instanceof SaveConflictError)) throw err
        baselineRef.current = null
        result = await checkedPost(payload, manual)
      }
      baselineRef.current = baselineFromPages(result.projectId, result.savedAt, payload.pages)
      return result
    },
    [checkedPost],
  )

  // ── 인증 상태 초기 확인 ───────────────────────────────────────────────────
  useEffect(() => {
    const checkAuth = async () => {
      try {
        const supabase = createWebBrowserClient()
        const {
          data: { user },
        } = await supabase.auth.getUser()
        setIsAuthenticated(!!user)
      } catch {
        setIsAuthenticated(false)
      }
    }

    void checkAuth()

    // 탭 포커스 시 재확인 (로그인 후 돌아온 경우 대비)
    const onFocus = () => void checkAuth()
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [])

  // ── 수동 저장 트리거 ─────────────────────────────────────────────────────
  const triggerSave = useCallback(async () => {
    if (!project) return

    // 인증 상태 재확인 (세션 만료 가드)
    let authed = false
    try {
      const supabase = createWebBrowserClient()
      const {
        data: { user },
      } = await supabase.auth.getUser()
      authed = !!user
      setIsAuthenticated(authed)
    } catch {
      authed = false
    }

    if (!authed) {
      // 미인증 → sessionStorage 백업 + 게이트 모달
      backupToSessionStorage(project)
      setShowLoginGate(true)
      return
    }

    // 인증됨 → 서버 저장
    setServerSaveStatus('saving')
    try {
      const result = await sendSave(buildSavePayload(project, serverProjectId), true)
      setServerProjectId(result.projectId)
      setServerSaveStatus('saved')

      // URL 에 projectId 반영 (북마크/새로고침 대비)
      const url = new URL(window.location.href)
      url.searchParams.set('projectId', result.projectId)
      window.history.replaceState(null, '', url.toString())

      // 3초 후 idle 복귀
      setTimeout(() => setServerSaveStatus('idle'), 3000)
    } catch (err) {
      console.error('[useSaveProject] 서버 저장 실패:', err)
      setServerSaveStatus('error')
      // 용량 초과는 sendSave 가 이미 안내했다
      if (!(err instanceof PayloadTooLargeError)) {
        showToast(err instanceof Error ? err.message : '저장에 실패했습니다.', 'error')
      }
    }
  }, [project, serverProjectId, sendSave])

  // ── 로그인 상태일 때 서버 자동저장 (30초 디바운스) ──────────────────────
  useEffect(() => {
    if (!isAuthenticated || !project) return

    // 이전 타이머 취소
    if (autoSaveTimerRef.current) {
      clearTimeout(autoSaveTimerRef.current)
    }

    autoSaveTimerRef.current = setTimeout(() => {
      // 백그라운드 자동저장 — 일반 실패는 UI 방해 안 함. 용량 초과만 알린다(sendSave)
      void sendSave(buildSavePayload(project, serverProjectId), false)
        .then((result) => {
          setServerProjectId(result.projectId)
          // 용량을 줄여 다시 성공했으면 이전 실패 표시를 지운다
          setServerSaveStatus((prev) => (prev === 'error' ? 'idle' : prev))
          // URL 반영
          const url = new URL(window.location.href)
          url.searchParams.set('projectId', result.projectId)
          window.history.replaceState(null, '', url.toString())
        })
        .catch((err) => {
          console.warn('[useSaveProject] 백그라운드 자동저장 실패:', err)
          // 용량 초과는 다음 자동저장에서도 반복 실패하므로 저장 버튼에 실패 상태를 남긴다
          if (err instanceof PayloadTooLargeError) setServerSaveStatus('error')
        })
    }, SERVER_AUTOSAVE_DEBOUNCE_MS)

    return () => {
      if (autoSaveTimerRef.current) {
        clearTimeout(autoSaveTimerRef.current)
      }
    }
  }, [isAuthenticated, project, serverProjectId, sendSave])

  const closeLoginGate = useCallback(() => {
    setShowLoginGate(false)
  }, [])

  return {
    serverSaveStatus,
    serverProjectId,
    triggerSave,
    showLoginGate,
    closeLoginGate,
    isAuthenticated,
  }
}
