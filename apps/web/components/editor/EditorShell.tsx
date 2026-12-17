'use client'
/* eslint-disable @typescript-eslint/no-explicit-any */

// ─────────────────────────────────────────────
// EditorShell — 편집기 최상위 레이아웃 + 조립
//
// M1-08c: ToolBar 11종 + FeatureSidebar 슬라이드 패널 통합
// M1-08d: RightPanel (ControlBar + LayerPanel 통합) 교체
// M1-08f: CommandPalette(⌘K) + KeyboardShortcutsModal(?) + 글로벌 단축키
// Page System: FormatPickerModal + PagePanel + 페이지 전환 + 자동저장 통합
//
// 레이아웃 (데스크톱 md+):
//   [TopBar                                          ]
//   [ToolBar(72px) | FeatureSidebar(0~290px) | Canvas | RightPanel(280px)]
//
// 모바일(md 미만): TopBar + Canvas + MobileBottomSheet
//
// 글로벌 keydown 핸들러:
//   ⌘K          → CommandPalette 열기
//   ?           → KeyboardShortcutsModal 열기 (input focus 아닐 때)
//   V/T/P/B/Q/W/D/S/X/U/I → setActiveTool
//   ⌘⇧N        → 새 페이지 추가
//   ⌘→ / ⌘←   → 다음/이전 페이지
//   storywork:open-shortcuts  → Custom Event (builtins.ts 에서 dispatch)
//   storywork:toggle-theme    → Custom Event
// ─────────────────────────────────────────────

import type { StoryCanvas } from '@storywork/editor-core'
import { exportJson } from '@storywork/editor-export'
import { AddObjectCommand } from '@storywork/editor-history'
import type { LayerNodeJson, LayerTree } from '@storywork/editor-layers'
import type { PageJsonV1 } from '@storywork/schema/editor'
import { useTheme, useToast } from '@storywork/ui'
import { FabricImage, Rect } from 'fabric'
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import type { ResourceSummary } from '../../app/api/_lib/search-types'
import type { CoverConfig } from '../../lib/cover-config'
import { effectivePageFormat } from '../../lib/cover-config'
import { DEFAULT_FORMAT, SEED_BACKGROUND_FILL, SEED_POSE_PNG_DATA_URL } from '../../lib/editor/seed'

import { CommandPalette } from './CommandPalette'
import { EditorCanvas } from './EditorCanvas'
import { EditorContext } from './EditorContext'
import { FeatureSidebar } from './FeatureSidebar'
import { fitToViewport, Footer } from './Footer'
import { swapImagesOnCanvas } from './hooks/swap-uploaded-images'
import { useAutosave } from './hooks/useAutosave'
import { useHistory } from './hooks/useHistory'
import { useProjectImport } from './hooks/useProjectImport'
import { consumePendingSave, useSaveProject } from './hooks/useSaveProject'
import { useSelection } from './hooks/useSelection'
import type { EditorRefs } from './hooks/useStoryCanvas'
import { useStoryCanvas } from './hooks/useStoryCanvas'
import { KeyboardShortcutsModal } from './KeyboardShortcutsModal'
import { MobileBottomSheet } from './MobileBottomSheet'
import { FormatPickerModal } from './page-system/FormatPickerModal'
import { captureThumbnail } from './page-system/thumbnail'
import { RightPanel } from './RightPanel'
import { SaveLoginGateModal } from './SaveLoginGateModal'
import {
  createDebouncedSave,
  loadLatestProject,
  saveProjectToLocalStorage,
} from './store/page-persistence'
import type { AlternativeCandidate, LayerAlternativesMeta } from './store/useAlternativesStore'
import { useAlternativesStore } from './store/useAlternativesStore'
import { usePageStore } from './store/usePageStore'
import { useToolStore } from './store/useToolStore'
import { ToolBar } from './ToolBar'
import { TopBar } from './TopBar'
import type { HistoryRef as History } from './types'
import { StripCanvas } from './webtoon/StripCanvas'
import type { WebtoonExportSource } from './webtoon/webtoonExport'

/**
 * EditorShell
 *
 * M1-08f: CommandPalette + KeyboardShortcutsModal + 글로벌 단축키 통합
 */
export function EditorShell() {
  const containerRef = useRef<HTMLDivElement>(null)

  // ── H5: 인스턴스는 ref 로 유지 (리렌더 트리거 X) ────────────────
  const canvasRef = useRef<StoryCanvas | null>(null)
  const layerTreeRef = useRef<LayerTree | null>(null)
  const historyRef = useRef<History | null>(null)

  const [readyTick, setReadyTick] = useState(0)

  // ── 페이지 시스템 상태 ─────────────────────────────────────────
  const project = usePageStore((s) => s.project)
  const {
    createProject,
    loadProject,
    setCurrentPage,
    updateCurrentPageJson,
    updatePageJson,
    addPage,
  } = usePageStore()

  /**
   * 웹툰(px) 프로젝트인가 — 판형 단위계가 곧 분기 조건 (MODE-04b).
   * 별도 플래그를 두면 판형과 어긋나 mm 프로젝트가 스트립으로 열리는 사고가 난다.
   */
  const isWebtoonProject = project?.format.unit === 'px'

  /**
   * 웹툰 이미지 출력 공급자 (MODE-05). 스트립 세그먼트는 언마운트 때만 스토어로 flush 하므로,
   * 내보내기 직전에 라이브 세그먼트를 먼저 flush 하고 스토어를 **그 자리에서** 다시 읽는다
   * (렌더 시점의 `project` 를 캡처하면 방금 flush 한 편집이 빠진다).
   */
  const stripFlushAllRef = useRef<(() => void) | null>(null)
  const webtoonFormat = isWebtoonProject ? project?.format : undefined
  const webtoonExport = useMemo<WebtoonExportSource | null>(() => {
    if (!webtoonFormat) return null
    return {
      format: webtoonFormat,
      getPages: () => {
        stripFlushAllRef.current?.()
        return (usePageStore.getState().project?.pages ?? []).map((p) => p.fabricJson)
      },
    }
  }, [webtoonFormat])
  const [formatPickerOpen, setFormatPickerOpen] = useState(false)
  const [recoveryToastShown, setRecoveryToastShown] = useState(false)

  // 페이지 전환 중 중복 실행 방지 플래그
  const pageTransitionRef = useRef(false)

  // 자동저장 debounce
  const debouncedSaveRef = useRef(createDebouncedSave(5000))

  const onReady = useCallback((refs: EditorRefs) => {
    if (!refs.canvas || !refs.layerTree || !refs.history) return
    canvasRef.current = refs.canvas
    layerTreeRef.current = refs.layerTree
    historyRef.current = refs.history
    setReadyTick((t) => t + 1)
  }, [])

  useStoryCanvas(containerRef, DEFAULT_FORMAT, onReady)

  // ── 도구/선택/히스토리/자동저장 ──────────────────────
  const { show: showToastFn } = useToast()
  const { toggleTheme } = useTheme()

  const showToast = useCallback(
    (msg: string, variant?: 'success' | 'warning' | 'error' | 'info') => {
      showToastFn({ message: msg, variant: variant ?? 'info' })
    },
    [showToastFn],
  )

  // ── M4-04: URL projectId query param 로드 (자동생성 페이지 → 편집기 진입) ──
  const { loadedProjectId, loadedSnapshot } = useProjectImport(
    canvasRef as React.RefObject<{ loadJson: (json: PageJsonV1) => Promise<void> } | null>,
    loadProject,
    showToast,
    readyTick,
  )

  const { active: activeTool, setActive: setActiveTool } = useToolStore()

  const [mobileCloseRequest, setMobileCloseRequest] = useState(0)

  const requestMobileClose = useCallback(() => {
    setMobileCloseRequest((n) => n + 1)
  }, [])

  const {
    selectedIds,
    props: selectionProps,
    updateProps,
    clearSelection,
  } = useSelection(canvasRef.current)
  const { canUndo, canRedo, undo, redo } = useHistory(historyRef.current)

  // ── M4-05: alternatives store 연동 ─────────────────────────────
  // 선택된 layer 의 meta.alternatives 를 읽어 store 에 로드
  const { loadAlternatives, clear: clearAlternatives } = useAlternativesStore()

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || selectedIds.length !== 1) {
      clearAlternatives()
      return
    }
    const layerId = selectedIds[0]
    if (!layerId) {
      clearAlternatives()
      return
    }
    // canvas.getObjectData 로 layer meta 접근
    const objectData = canvas.getObjectData(layerId)
    const meta = (objectData?.meta as LayerAlternativesMeta | undefined) ?? null
    loadAlternatives(layerId, meta)
  }, [selectedIds, readyTick, loadAlternatives, clearAlternatives])

  // 한 클릭 교체 콜백 — fabricObj 의 속성을 candidate 로 갱신
  const handleApplyAlternative = useCallback(
    (candidate: AlternativeCandidate) => {
      const canvas = canvasRef.current
      const history = historyRef.current
      if (!canvas || !history) return

      const layerId = useAlternativesStore.getState().current?.layerId
      if (!layerId) return

      const fabricObj = canvas.getObject(layerId) as any
      if (!fabricObj) return

      void import('@storywork/editor-history').then(
        ({ TransformObjectCommand, snapshotFromFabricObject }) => {
          const before = snapshotFromFabricObject(fabricObj)

          // kind 별 속성 적용
          const kind = useAlternativesStore.getState().current?.layerKind
          if (kind === 'bg' && candidate.tone) {
            const toneColorMap: Record<string, string> = {
              cream: '#FFF8F0',
              mint: '#E8F5F0',
              lilac: '#EEE8F8',
              pink: '#FDE8F0',
              navy: '#1A2540',
              white: '#FFFFFF',
            }
            fabricObj.set({ fill: toneColorMap[candidate.tone] ?? '#FFFFFF' })
          } else if (kind === 'bubble' && candidate.shape) {
            // bubble Group 내부 path 에 shape 변경은 복잡하므로 meta 갱신만
            // (실제 shape 교체는 M5 편집기에서 구현 예정)
            const objectData = canvas.getObjectData(layerId)
            if (objectData?.meta) {
              ;(objectData.meta as Record<string, unknown>).shape = candidate.shape
            }
          } else if (kind === 'pose' && candidate.thumbnail) {
            // pose: 새 이미지 URL 로 교체
            void FabricImage.fromURL(candidate.thumbnail, { crossOrigin: 'anonymous' })
              .then((img) => {
                const currentLeft = fabricObj.left ?? 0
                const currentTop = fabricObj.top ?? 0
                const currentScaleX = fabricObj.scaleX ?? 1
                const currentScaleY = fabricObj.scaleY ?? 1

                img.set({
                  left: currentLeft,
                  top: currentTop,
                  scaleX: (currentScaleX * (fabricObj.width ?? 1)) / (img.width ?? 1),
                  scaleY: (currentScaleY * (fabricObj.height ?? 1)) / (img.height ?? 1),
                })

                const removeCmd = new (require('@storywork/editor-history').RemoveObjectCommand)({
                  canvas,
                  id: layerId,
                  fabricObj,
                  objectData: canvas.getObjectData(layerId) ?? {},
                })
                const addCmd = new (require('@storywork/editor-history').AddObjectCommand)({
                  canvas,
                  fabricObj: img,
                  dataOverrides: {
                    kind: 'pose',
                    resourceId: candidate.resourceId,
                    meta: {
                      ...canvas.getObjectData(layerId)?.meta,
                      resourceId: candidate.resourceId,
                    },
                  },
                })
                history.push(removeCmd)
                history.push(addCmd)
                showToast(`${candidate.label} 적용됨`, 'success')
              })
              .catch(() => {
                showToast('이미지 교체에 실패했습니다.', 'error')
              })
            return
          }

          canvas._fabricCanvas.requestRenderAll()
          const after = snapshotFromFabricObject(fabricObj)
          const cmd = new TransformObjectCommand({ canvas, id: layerId, before, after })
          history.push(cmd)
          showToast(`${candidate.label} 적용됨`, 'success')
        },
      )
    },
    [showToast],
  )
  const { saveStatus, lastSavedAt, failReason } = useAutosave(
    canvasRef.current,
    layerTreeRef.current,
    historyRef.current,
  )

  // 저장 중 올린 사진(data URL → URL)을 캔버스 객체에도 반영 — 자동저장 초안이 사진 크기만큼 무거워지지 않게
  const swapCanvasImages = useCallback((replacements: ReadonlyMap<string, string>) => {
    const canvas = canvasRef.current
    if (!canvas || canvas.isDisposed) return
    void swapImagesOnCanvas(canvas._fabricCanvas, replacements)
  }, [])

  // PR7: 서버 저장 게이트
  const { serverSaveStatus, triggerSave, showLoginGate, closeLoginGate, isAuthenticated } =
    useSaveProject(project, loadedSnapshot, { onImagesUploaded: swapCanvasImages })

  // 프로젝트 이름을 파일명 상태에 동기화
  const [fileName, setFileName] = useState(project?.title ?? '새 콘티')

  // ── 모달 상태 ────────────────────────────────────────────────────
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false)
  const [shortcutsModalOpen, setShortcutsModalOpen] = useState(false)

  // ── H6: body[data-route="editor"] ──────────────────────────────
  useEffect(() => {
    document.body.dataset.route = 'editor'
    return () => {
      delete document.body.dataset.route
    }
  }, [])

  // ── 페이지 시스템 초기화: 복구 또는 FormatPickerModal 노출 ──────
  useEffect(() => {
    if (!readyTick) return // canvas 아직 미준비
    if (project) return // 이미 프로젝트 있음
    // M4-04: URL projectId 가 있으면 useProjectImport 가 처리 — 여기서는 패스
    if (loadedProjectId) return

    // PR7: sessionStorage 에 pending save 가 있으면 먼저 복원
    // (로그인 후 /editor 로 돌아온 경우 — 로그인 전 작품 데이터 복원)
    const pending = consumePendingSave()
    if (pending) {
      loadProject(pending)
      setFileName(pending.title)
      const currentPage = pending.pages[pending.currentPageIndex]
      if (currentPage && canvasRef.current) {
        void canvasRef.current.loadJson(currentPage.fabricJson as PageJsonV1).catch((err) => {
          console.warn('[EditorShell] pending save 복원 실패:', err)
        })
      }
      if (!recoveryToastShown) {
        setRecoveryToastShown(true)
        showToast('"로그인 전 작품" 복원됨. 저장 버튼으로 클라우드에 저장하세요.', 'success')
      }
      return
    }

    // localStorage 에서 최근 프로젝트 복구 시도
    const latest = loadLatestProject()
    if (latest) {
      loadProject(latest)
      setFileName(latest.title)

      // 현재 페이지 JSON 복원
      const currentPage = latest.pages[latest.currentPageIndex]
      if (currentPage && canvasRef.current) {
        void canvasRef.current
          .loadJson(currentPage.fabricJson as PageJsonV1)
          .then(() => {
            if (
              layerTreeRef.current &&
              Array.isArray((currentPage.fabricJson as { layers?: unknown[] }).layers)
            ) {
              layerTreeRef.current.loadJson(
                (currentPage.fabricJson as { layers?: LayerNodeJson[] }).layers ?? [],
              )
            }
          })
          .catch((err) => {
            console.warn('[EditorShell] 페이지 복원 실패:', err)
          })

        // 복구 토스트 1회만 표시
        if (!recoveryToastShown) {
          setRecoveryToastShown(true)
          showToast(`"${latest.title}" 복구됨`, 'success')
        }
      }
      return
    }

    // 복구 불가 → FormatPickerModal 표시
    setFormatPickerOpen(true)
    // 의도적 의존성 축소: project 변경 시 재실행 방지 (마운트/복구 1회용 효과)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readyTick])

  // ── 프로젝트 생성 시 파일명 동기화 ──────────────────────────────
  useEffect(() => {
    if (project?.title) {
      setFileName(project.title)
    }
  }, [project?.title])

  // ── 페이지 전환 처리 ────────────────────────────────────────────
  const prevPageIndexRef = useRef<number | null>(null)

  useEffect(() => {
    if (!project || !canvasRef.current) return
    const { currentPageIndex, pages } = project
    const prev = prevPageIndexRef.current

    if (prev === null) {
      prevPageIndexRef.current = currentPageIndex
      return
    }
    if (prev === currentPageIndex) return
    if (pageTransitionRef.current) return

    pageTransitionRef.current = true

    const canvas = canvasRef.current

    // 1. 이전 페이지 JSON 저장 (전환 직전 상태)
    const prevPage = pages[prev]
    if (prevPage) {
      try {
        const result = exportJson(canvas, layerTreeRef.current ?? undefined)
        updateCurrentPageJson(result.page as Record<string, unknown>)
      } catch (e) {
        console.warn('[EditorShell] 페이지 JSON 저장 실패:', e)
      }
    }

    // 1.5 FOLLOWUP-COVER-02: 표지(index 0)↔본문 전환 시 캔버스 치수 동기화
    //     (표지 독립 치수 — canvas.format 단일 소스이므로 여기서만 갱신하면
    //      포즈 배치/배경/익스포트 등 모든 소비자가 자동 추종)
    const prevEff = effectivePageFormat(project.format, project.cover, prev)
    const nextEff = effectivePageFormat(project.format, project.cover, currentPageIndex)
    if (prevEff.widthMm !== nextEff.widthMm || prevEff.heightMm !== nextEff.heightMm) {
      canvas.setFormat({
        id: project.formatId,
        // 단위계 전달 필수 — 빠지면 px 판형이 mm 로 되돌아가 캔버스가 2.8배로 튄다 (MODE-04)
        unit: project.format.unit,
        widthMm: nextEff.widthMm,
        heightMm: nextEff.heightMm,
        dpi: project.format.dpi,
      })
      fitToViewport(canvas)
    }

    // 2. 새 페이지 JSON 로드
    const newPage = pages[currentPageIndex]
    if (newPage) {
      const fabricJson = newPage.fabricJson
      const isEmpty = !fabricJson || Object.keys(fabricJson).length === 0

      if (isEmpty) {
        canvas._fabricCanvas.clear()
        canvas._fabricCanvas.requestRenderAll()
        if (historyRef.current) {
          // 페이지 전환 시 history clear (글로벌 단순화 전략)
          historyRef.current.clear()
        }
        pageTransitionRef.current = false
        prevPageIndexRef.current = currentPageIndex
      } else {
        void canvas
          .loadJson(fabricJson as PageJsonV1)
          .then(() => {
            if (historyRef.current) {
              historyRef.current.clear()
            }
          })
          .catch((err) => {
            console.warn('[EditorShell] 페이지 로드 실패:', err)
          })
          .finally(() => {
            pageTransitionRef.current = false
            prevPageIndexRef.current = currentPageIndex
          })
      }
    } else {
      pageTransitionRef.current = false
      prevPageIndexRef.current = currentPageIndex
    }
    // 의도적: currentPageIndex 변경 시만 실행 (project/updateCurrentPageJson 추가 시 페이지 전환 중복 실행)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project?.currentPageIndex])

  // ── 페이지 자동 저장 (canvas 변경 감지 → debounce) ─────────────
  useEffect(() => {
    if (!canvasRef.current || !project) return
    const fabricCanvas = canvasRef.current._fabricCanvas

    const handleChange = () => {
      if (!canvasRef.current || !project) return
      try {
        const result = exportJson(canvasRef.current, layerTreeRef.current ?? undefined)
        updateCurrentPageJson(result.page as Record<string, unknown>)
        // 썸네일 비동기 캡처
        void captureThumbnail(canvasRef.current as StoryCanvas).then((thumb) => {
          if (thumb) {
            usePageStore.getState().updateCurrentPageThumbnail(thumb)
          }
        })
        // localStorage debounce 저장
        const updatedProject = usePageStore.getState().project
        if (updatedProject) {
          debouncedSaveRef.current.schedule(updatedProject)
        }
      } catch (e) {
        console.warn('[EditorShell] 페이지 자동저장 실패:', e)
      }
    }

    fabricCanvas.on('object:added', handleChange)
    fabricCanvas.on('object:modified', handleChange)
    fabricCanvas.on('object:removed', handleChange)

    return () => {
      fabricCanvas.off('object:added', handleChange)
      fabricCanvas.off('object:modified', handleChange)
      fabricCanvas.off('object:removed', handleChange)
    }
    // 의도적: canvas 마운트 또는 프로젝트 변경 시만 (handleChange 가 최신 store getState 사용)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canvasRef.current, project?.id])

  // ── FormatPickerModal: 프로젝트 생성 ────────────────────────────
  const handleFormatSelect = useCallback(
    (
      format: Parameters<typeof createProject>[0],
      formatId: string,
      title: string,
      cover: CoverConfig | null,
    ) => {
      createProject(format, formatId, title, { cover })
      setFormatPickerOpen(false)
      setFileName(title)

      const canvas = canvasRef.current
      if (canvas) {
        // FOLLOWUP-42: 판형 변경 → canvas.setFormat() → fabric dimensions 갱신
        // FOLLOWUP-COVER-02: 표지 사용 시 첫 페이지(index 0)=표지 → 표지 치수로 시작
        const eff = effectivePageFormat(format, cover, 0)
        canvas.setFormat({
          id: formatId,
          unit: format.unit,
          widthMm: eff.widthMm,
          heightMm: eff.heightMm,
          dpi: format.dpi,
        })
        canvas._fabricCanvas.clear()
        canvas._fabricCanvas.requestRenderAll()

        // fit-to-screen 줌 적용 (판형 변경 후 전체 페이지 보이도록)
        fitToViewport(canvas)
      }
      prevPageIndexRef.current = 0
    },
    [createProject],
  )

  // ── FOLLOWUP-42: format 변경 감지 → canvas.setFormat() ──────────
  // project.format 이 바뀌면 (localStorage 복구 포함) canvas 크기를 갱신한다.
  const prevFormatIdRef = useRef<string | null>(null)
  useEffect(() => {
    const canvas = canvasRef.current
    const format = project?.format
    const formatId = project?.formatId
    if (!canvas || !format || !formatId) return
    // 첫 마운트 or format 변경 시에만 실행
    if (prevFormatIdRef.current === formatId) return
    prevFormatIdRef.current = formatId

    // FOLLOWUP-COVER-02: 현재 페이지가 표지(index 0)면 표지 치수 적용
    const eff = effectivePageFormat(format, project?.cover, project?.currentPageIndex ?? 0)
    canvas.setFormat({
      id: formatId,
      unit: format.unit,
      widthMm: eff.widthMm,
      heightMm: eff.heightMm,
      dpi: format.dpi,
    })
    fitToViewport(canvas)
    // formatId 변경 시에만 실행 (cover/currentPageIndex 는 prevFormatIdRef 가드로 의도적 제외)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project?.formatId])

  // ── 페이지 네비게이션 헬퍼 ──────────────────────────────────────
  const handlePrevPage = useCallback(() => {
    if (!project) return
    const newIdx = project.currentPageIndex - 1
    if (newIdx >= 0) setCurrentPage(newIdx)
  }, [project, setCurrentPage])

  const handleNextPage = useCallback(() => {
    if (!project) return
    const newIdx = project.currentPageIndex + 1
    if (newIdx < project.pages.length) setCurrentPage(newIdx)
  }, [project, setCurrentPage])

  const handleAddPage = useCallback(() => {
    if (!project) return
    addPage({ afterIndex: project.currentPageIndex })
  }, [project, addPage])

  // ── 파일명 변경 → 프로젝트 이름 동기화 ─────────────────────────
  const handleFileNameChange = useCallback((name: string) => {
    setFileName(name)
    usePageStore.getState().renameProject(name)
    const updatedProject = usePageStore.getState().project
    if (updatedProject) {
      saveProjectToLocalStorage(updatedProject)
    }
  }, [])

  // ── H8: unhandledrejection 글로벌 핸들러 ─────────────────────
  useEffect(() => {
    const onReject = (e: PromiseRejectionEvent): void => {
      console.error('[unhandled]', e.reason)
      e.preventDefault()
    }
    window.addEventListener('unhandledrejection', onReject)
    return () => {
      window.removeEventListener('unhandledrejection', onReject)
    }
  }, [])

  // ── 글로벌 키보드 단축키 ─────────────────────────────────────
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement
      const isInput =
        target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable

      // ⌘S / Ctrl+S → 저장 (PR7: 게이트 포함)
      if ((e.metaKey || e.ctrlKey) && e.key === 's') {
        e.preventDefault()
        void triggerSave()
        return
      }

      // ⌘K / Ctrl+K → CommandPalette
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
        e.preventDefault()
        setCommandPaletteOpen((v) => !v)
        return
      }

      // ⌘→ / ⌘ArrowRight → 다음 페이지
      if ((e.metaKey || e.ctrlKey) && e.key === 'ArrowRight') {
        e.preventDefault()
        handleNextPage()
        return
      }

      // ⌘← / ⌘ArrowLeft → 이전 페이지
      if ((e.metaKey || e.ctrlKey) && e.key === 'ArrowLeft') {
        e.preventDefault()
        handlePrevPage()
        return
      }

      // ⌘⇧N → 새 페이지 추가
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key === 'n') {
        e.preventDefault()
        handleAddPage()
        return
      }

      // 모달이 열려있으면 하위 단축키 무시
      if (commandPaletteOpen || shortcutsModalOpen) return

      // ? → ShortcutsModal (input 아닐 때)
      if (!isInput && e.key === '?') {
        e.preventDefault()
        setShortcutsModalOpen(true)
        return
      }

      // input focus 중이면 나머지 무시
      if (isInput) return

      // 도구 단축키(V/T/P/B/Q/W/D/S/X/U/I)는 ToolBar 가 단독 처리한다(잠긴 도구 안내 포함).
      // 여기서도 tapTool 을 부르면 같은 키에 두 번 토글돼 패널이 열렸다 바로 닫혔다 (M9-02).

      // ⌘A / Ctrl+A → 전체 선택
      if ((e.metaKey || e.ctrlKey) && e.key === 'a') {
        e.preventDefault()
        const fc = canvasRef.current?._fabricCanvas
        if (fc) {
          const objs = fc.getObjects()
          if (objs.length > 0) {
            void import('fabric').then(({ ActiveSelection }) => {
              fc.discardActiveObject()
              const sel = new ActiveSelection(objs, { canvas: fc })
              fc.setActiveObject(sel)
              fc.requestRenderAll()
            })
          }
        }
        return
      }

      // ⌘C / Ctrl+C → 복사
      if ((e.metaKey || e.ctrlKey) && e.key === 'c') {
        const fc = canvasRef.current?._fabricCanvas
        if (fc?.getActiveObject()) {
          e.preventDefault()
          const canvas = canvasRef.current
          if (canvas) {
            void import('./lib/clipboard').then(({ copySelection }) => {
              void copySelection(canvas)
            })
          }
        }
        return
      }

      // ⌘V / Ctrl+V → 붙여넣기
      if ((e.metaKey || e.ctrlKey) && e.key === 'v') {
        const canvas = canvasRef.current
        const history = historyRef.current
        if (canvas && history) {
          e.preventDefault()
          void import('./lib/clipboard').then(({ paste }) => {
            void paste(canvas, history)
          })
        }
        return
      }

      // ⌘D / Ctrl+D → 복제
      if ((e.metaKey || e.ctrlKey) && e.key === 'd') {
        e.preventDefault()
        const canvas = canvasRef.current
        const history = historyRef.current
        if (canvas && history) {
          void import('./lib/clipboard').then(({ duplicateSelection }) => {
            void duplicateSelection(canvas, history)
          })
        }
        return
      }

      // ⌘Z / Ctrl+Z → Undo
      if ((e.metaKey || e.ctrlKey) && e.key === 'z' && !e.shiftKey) {
        e.preventDefault()
        if (historyRef.current?.canUndo()) historyRef.current.undo()
        return
      }

      // ⌘⇧Z / Ctrl+⇧Z → Redo
      if ((e.metaKey || e.ctrlKey) && e.key === 'z' && e.shiftKey) {
        e.preventDefault()
        if (historyRef.current?.canRedo()) historyRef.current.redo()
        return
      }

      // ⌘G / Ctrl+G → 그룹
      if ((e.metaKey || e.ctrlKey) && e.key === 'g' && !e.shiftKey) {
        e.preventDefault()
        const fc = canvasRef.current?._fabricCanvas
        const canvas = canvasRef.current
        const layerTree = layerTreeRef.current
        const history = historyRef.current
        if (fc && canvas && layerTree && history) {
          void import('fabric').then(({ ActiveSelection }) => {
            const active = fc.getActiveObject()
            if (!(active instanceof ActiveSelection)) return
            const objs = active.getObjects()
            const ids = objs
              .map((o) => (o as { data?: { id?: string } }).data?.id)
              .filter((id): id is string => Boolean(id))
            if (ids.length < 2) return
            void import('@storywork/editor-history').then(({ GroupCommand }) => {
              const cmd = new GroupCommand({ layerTree, ids })
              history.push(cmd)
              fc.discardActiveObject()
              fc.requestRenderAll()
            })
          })
        }
        return
      }

      // ⌘⇧G / Ctrl+⇧G → 그룹 해제
      if ((e.metaKey || e.ctrlKey) && e.key === 'g' && e.shiftKey) {
        e.preventDefault()
        const fc = canvasRef.current?._fabricCanvas
        const layerTree = layerTreeRef.current
        const history = historyRef.current
        if (fc && layerTree && history) {
          const active = fc.getActiveObject()
          if (active) {
            const groupId = (active as { data?: { id?: string } }).data?.id
            if (groupId) {
              const node = layerTree.getNode(groupId)
              if (node?.kind === 'group') {
                void import('@storywork/editor-history').then(({ UngroupCommand }) => {
                  const cmd = new UngroupCommand({
                    layerTree,
                    groupId,
                    groupNodeSnapshot: { ...node },
                  })
                  history.push(cmd)
                  fc.discardActiveObject()
                  fc.requestRenderAll()
                })
              }
            }
          }
        }
        return
      }

      // Del → 선택 객체 삭제
      if (e.key === 'Delete' || e.key === 'Backspace') {
        const fc = canvasRef.current?._fabricCanvas
        const canvas = canvasRef.current
        const history = historyRef.current
        if (fc) {
          const active = fc.getActiveObject()
          if (active) {
            e.preventDefault()
            if (history && canvas) {
              void import('fabric').then(({ ActiveSelection }) => {
                void import('@storywork/editor-history').then(({ RemoveObjectCommand }) => {
                  const targets = active instanceof ActiveSelection ? active.getObjects() : [active]
                  fc.discardActiveObject()
                  for (const obj of targets) {
                    const dataTyped = (obj as { data?: { id?: string; kind?: string } }).data
                    const id = dataTyped?.id
                    const objectData = id ? canvas.getObjectData(id) : undefined
                    if (id && objectData) {
                      history.push(
                        new RemoveObjectCommand({ canvas, id, fabricObj: obj, objectData }),
                      )
                    } else {
                      fc.remove(obj)
                    }
                  }
                  fc.requestRenderAll()
                })
              })
            } else {
              fc.remove(active)
              fc.discardActiveObject()
              fc.requestRenderAll()
            }
          }
        }
        return
      }

      // 레이어 순서 단축키 (ZOrderCommand 기반)
      const fc = canvasRef.current?._fabricCanvas
      const layerTree = layerTreeRef.current
      const history = historyRef.current
      if (fc) {
        const obj = fc.getActiveObject()
        const id = obj ? (obj as { data?: { id?: string } }).data?.id : undefined
        if (obj && !e.metaKey && !e.ctrlKey) {
          if (e.key === ']') {
            if (layerTree && history && id) {
              void import('@storywork/editor-history').then(({ ZOrderCommand }) => {
                const parentId = layerTree.getNode(id)?.parentId ?? null
                const siblings = parentId
                  ? (layerTree.getNode(parentId)?.childrenIds ?? [])
                  : layerTree.getRootNodes().map((n) => n.id)
                history.push(
                  new ZOrderCommand({
                    layerTree,
                    id,
                    action: 'bringForward',
                    siblingsBefore: siblings,
                    parentId,
                  }),
                )
              })
            } else {
              fc.bringObjectForward(obj)
              fc.requestRenderAll()
            }
          }
          if (e.key === '[') {
            if (layerTree && history && id) {
              void import('@storywork/editor-history').then(({ ZOrderCommand }) => {
                const parentId = layerTree.getNode(id)?.parentId ?? null
                const siblings = parentId
                  ? (layerTree.getNode(parentId)?.childrenIds ?? [])
                  : layerTree.getRootNodes().map((n) => n.id)
                history.push(
                  new ZOrderCommand({
                    layerTree,
                    id,
                    action: 'sendBackward',
                    siblingsBefore: siblings,
                    parentId,
                  }),
                )
              })
            } else {
              fc.sendObjectBackwards(obj)
              fc.requestRenderAll()
            }
          }
        }
        if (obj && (e.metaKey || e.ctrlKey)) {
          if (e.key === ']') {
            e.preventDefault()
            if (layerTree && history && id) {
              void import('@storywork/editor-history').then(({ ZOrderCommand }) => {
                const parentId = layerTree.getNode(id)?.parentId ?? null
                const siblings = parentId
                  ? (layerTree.getNode(parentId)?.childrenIds ?? [])
                  : layerTree.getRootNodes().map((n) => n.id)
                history.push(
                  new ZOrderCommand({
                    layerTree,
                    id,
                    action: 'bringToFront',
                    siblingsBefore: siblings,
                    parentId,
                  }),
                )
              })
            } else {
              fc.bringObjectToFront(obj)
              fc.requestRenderAll()
            }
          }
          if (e.key === '[') {
            e.preventDefault()
            if (layerTree && history && id) {
              void import('@storywork/editor-history').then(({ ZOrderCommand }) => {
                const parentId = layerTree.getNode(id)?.parentId ?? null
                const siblings = parentId
                  ? (layerTree.getNode(parentId)?.childrenIds ?? [])
                  : layerTree.getRootNodes().map((n) => n.id)
                history.push(
                  new ZOrderCommand({
                    layerTree,
                    id,
                    action: 'sendToBack',
                    siblingsBefore: siblings,
                    parentId,
                  }),
                )
              })
            } else {
              fc.sendObjectToBack(obj)
              fc.requestRenderAll()
            }
          }
        }
      }

      // F → Fit to viewport
      if (e.key === 'f' || e.key === 'F') {
        const cv = canvasRef.current
        if (cv) {
          void import('./Footer').then(({ fitToViewport }) => {
            fitToViewport(cv)
          })
        }
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [
    commandPaletteOpen,
    shortcutsModalOpen,
    handleNextPage,
    handlePrevPage,
    handleAddPage,
    triggerSave,
  ])

  // ── Custom Events (builtins.ts 에서 dispatch) ────────────────
  useEffect(() => {
    const onOpenShortcuts = () => setShortcutsModalOpen(true)
    const onToggleTheme = () => toggleTheme()

    window.addEventListener('storywork:open-shortcuts', onOpenShortcuts)
    window.addEventListener('storywork:toggle-theme', onToggleTheme)
    return () => {
      window.removeEventListener('storywork:open-shortcuts', onOpenShortcuts)
      window.removeEventListener('storywork:toggle-theme', onToggleTheme)
    }
  }, [toggleTheme])

  // ── 포즈 리소스 → 캔버스 추가 (PosePanel + 드래그앤드롭 공통) ─────────────
  const addPoseFromResource = useCallback(
    async (pose: ResourceSummary) => {
      const canvas = canvasRef.current
      const history = historyRef.current
      if (!canvas || !history) {
        showToast('편집기가 준비되지 않았습니다.', 'error')
        return
      }

      // thumbUrl 을 우선 사용 (실제 고해상도 fileUrl 은 M3+에서 연결)
      const url = pose.thumbUrl
      if (!url) {
        showToast('포즈 이미지를 불러올 수 없습니다.', 'error')
        return
      }

      try {
        const img = await FabricImage.fromURL(url, { crossOrigin: 'anonymous' })

        // B.2 fix: canvas.format 으로 실제 판형 크기 사용 (DEFAULT_FORMAT 하드코드 제거)
        const format = canvas.format
        const canvasWidthPx = canvas.mmToPx(format.widthMm)
        const canvasHeightPx = canvas.mmToPx(format.heightMm)

        // ADR-0011a: lowDpi 자산은 페이지 한 변의 1/2 이하로 자동 크기 조정
        const maxFraction = pose.lowDpi ? 0.5 : 0.65
        const naturalW = img.width ?? 1
        const naturalH = img.height ?? 1
        const maxW = canvasWidthPx * maxFraction
        const maxH = canvasHeightPx * maxFraction
        const scale = Math.min(1, maxW / naturalW, maxH / naturalH)
        const scaledW = naturalW * scale
        const scaledH = naturalH * scale

        img.set({
          left: (canvasWidthPx - scaledW) / 2,
          top: (canvasHeightPx - scaledH) / 3,
          scaleX: scale,
          scaleY: scale,
        })

        const cmd = new AddObjectCommand({
          canvas,
          fabricObj: img,
          dataOverrides: {
            kind: 'pose',
            resourceId: pose.id,
          } as any,
        })
        history.push(cmd)

        // 추가 후 자동 선택
        const addedId = cmd.assignedId
        if (addedId) {
          const fabricObj = canvas.getObject(addedId)
          if (fabricObj) {
            canvas._fabricCanvas.setActiveObject(fabricObj)
            canvas._fabricCanvas.requestRenderAll()
          }
        }

        showToast(
          `${pose.slug.replace(/-/g, ' ')} 추가됨${pose.lowDpi ? ' (저해상도 — 작게 배치됨)' : ''}`,
          'success',
        )
      } catch (err) {
        console.error('[EditorShell] 포즈 추가 실패:', err)
        showToast('포즈 추가에 실패했습니다.', 'error')
      }
    },
    [showToast],
  )

  // ── 포즈 추가 (MobileBottomSheet 레거시 핸들러) ───────────────
  const handleAddPose = useCallback(async () => {
    const canvas = canvasRef.current
    const history = historyRef.current
    if (!canvas || !history) return

    try {
      const img = await FabricImage.fromURL(SEED_POSE_PNG_DATA_URL, {
        crossOrigin: 'anonymous',
      })

      // B.2 fix: canvas.format 으로 실제 판형 기준 좌표 계산
      const format = canvas.format
      const centerXPx = canvas.mmToPx(format.widthMm / 2)
      const centerYPx = canvas.mmToPx(format.heightMm / 3)
      const widthPx = canvas.mmToPx(40)
      const heightPx = canvas.mmToPx(40)

      img.set({
        left: centerXPx - widthPx / 2,
        top: centerYPx - heightPx / 2,
        scaleX: widthPx / (img.width ?? 1),
        scaleY: heightPx / (img.height ?? 1),
      })

      const cmd = new AddObjectCommand({
        canvas,
        fabricObj: img,
        dataOverrides: { kind: 'pose' },
      })
      history.push(cmd)
    } catch (err) {
      console.error('[EditorShell] 포즈 추가 실패:', err)
      showToast('포즈 추가에 실패했습니다.', 'error')
    }

    requestMobileClose()
  }, [requestMobileClose, showToast])

  // ── 배경 추가 (MobileBottomSheet 레거시 핸들러) ───────────────
  const handleAddBackground = useCallback(() => {
    const canvas = canvasRef.current
    const history = historyRef.current
    const layerTree = layerTreeRef.current
    if (!canvas || !history) return

    // B.1 fix: 기존 background 객체가 있으면 fill 만 교체 (누적 방지)
    const existingBg = canvas._fabricCanvas
      .getObjects()
      .find((o) => (o as { data?: { kind?: string } }).data?.kind === 'background')

    if (existingBg) {
      existingBg.set({ fill: SEED_BACKGROUND_FILL })
      canvas._fabricCanvas.sendObjectToBack(existingBg)
      canvas._fabricCanvas.requestRenderAll()
      requestMobileClose()
      return
    }

    const format = canvas.format
    const widthPx = canvas.mmToPx(format.widthMm)
    const heightPx = canvas.mmToPx(format.heightMm)

    const rect = new Rect({
      left: 0,
      top: 0,
      width: widthPx,
      height: heightPx,
      fill: SEED_BACKGROUND_FILL,
      selectable: true,
    })

    const cmd = new AddObjectCommand({
      canvas,
      fabricObj: rect,
      dataOverrides: { kind: 'background' },
    })
    history.push(cmd)

    // 배경은 맨 뒤로 — fabric API + layerTree 양쪽 동기화
    const id = cmd.assignedId
    if (id) {
      canvas._fabricCanvas.sendObjectToBack(rect)
      canvas._fabricCanvas.requestRenderAll()
      if (layerTree) layerTree.sendToBack(id)
    }

    requestMobileClose()
  }, [requestMobileClose])

  // ── CommandContext ─────────────────────────────────────────────
  const commandCtx = {
    canvas: canvasRef.current,
    layerTree: layerTreeRef.current,
    history: historyRef.current,
    setActiveTool,
    showToast,
  }

  // ── Context 값 ────────────────────────────────────────────────
  const ctxValue = {
    canvas: canvasRef.current,
    layerTree: layerTreeRef.current,
    history: historyRef.current,
    readyTick,
  }

  return (
    <EditorContext.Provider value={ctxValue}>
      <div
        className="flex h-dvh flex-col overflow-hidden bg-[var(--editor-panel,var(--color-surface))]"
        role="application"
        aria-label="StoryWork 편집기"
      >
        {/* TopBar — 모바일/데스크톱 공통, 모바일 48px */}
        <TopBar
          fileName={fileName}
          onFileNameChange={handleFileNameChange}
          saveStatus={saveStatus}
          lastSavedAt={lastSavedAt}
          failReason={failReason}
          canUndo={canUndo}
          canRedo={canRedo}
          onUndo={undo}
          onRedo={redo}
          canvas={canvasRef.current}
          layerTree={layerTreeRef.current}
          currentPage={project ? project.currentPageIndex + 1 : 1}
          totalPages={project ? project.pages.length : 1}
          onPrevPage={handlePrevPage}
          onNextPage={handleNextPage}
          onOpenCommandPalette={() => setCommandPaletteOpen(true)}
          onOpenShortcuts={() => setShortcutsModalOpen(true)}
          isAuthenticated={isAuthenticated}
          serverSaveStatus={serverSaveStatus}
          onSave={() => void triggerSave()}
          webtoonExport={webtoonExport}
        />

        {/* 중앙 영역: ToolBar | FeatureSidebar | Canvas | RightPanel */}
        <div className="flex flex-1 overflow-hidden">
          {/* ToolBar — 데스크톱(md+) only */}
          <ToolBar />

          {/* FeatureSidebar — 데스크톱(md+) only */}
          <FeatureSidebar
            canvas={canvasRef.current}
            history={historyRef.current as any}
            layerTree={layerTreeRef.current}
            onAddPoseToCanvas={addPoseFromResource}
          />

          {/* Canvas — 모바일/데스크톱 공통.
              웹툰(px) 판형은 페이지 전환이 아니라 세로 스트립으로 훑는다 (MODE-04b).
              판형 단위계가 곧 분기 조건 — 별도 플래그를 두면 둘이 어긋난다. */}
          <div className="relative flex flex-1 flex-col overflow-hidden">
            {isWebtoonProject && project ? (
              <StripCanvas
                pages={project.pages}
                format={project.format}
                activeIndex={project.currentPageIndex}
                onActiveIndexChange={setCurrentPage}
                onSegmentFlush={updatePageJson}
                flushAllRef={stripFlushAllRef}
              />
            ) : (
              <EditorCanvas
                containerRef={containerRef}
                canvas={canvasRef.current}
                history={historyRef.current as any}
                layerTree={layerTreeRef.current}
                selectedIds={selectedIds}
                onClearSelection={clearSelection}
                onAddPoseToCanvas={addPoseFromResource}
              />
            )}
            {/* Footer — 데스크톱(md+) 전용 */}
            <Footer
              canvas={canvasRef.current}
              currentPage={project ? project.currentPageIndex + 1 : 1}
              totalPages={project ? project.pages.length : 1}
              onPrevPage={handlePrevPage}
              onNextPage={handleNextPage}
              onGoToPage={(idx) => setCurrentPage(idx)}
            />
          </div>

          {/* RightPanel (Inspector + LayerPanel + PagePanel 통합) — 데스크톱(md+) only */}
          <RightPanel
            props={selectionProps}
            canvas={canvasRef.current}
            layerTree={layerTreeRef.current}
            history={historyRef.current as any}
            selectedIds={selectedIds}
            onPageChange={(idx) => setCurrentPage(idx)}
            onApplyAlternative={handleApplyAlternative}
          />
        </div>

        {/* MobileBottomSheet — 모바일(md 미만) only */}
        <div className="md:hidden">
          <MobileBottomSheet
            activeTool={activeTool}
            onToolChange={() => {
              /* ToolStore 에서 관리 */
            }}
            onAddPose={handleAddPose}
            onAddBackground={handleAddBackground}
            selectionProps={selectionProps}
            onUpdateProps={updateProps}
            layerTree={layerTreeRef.current}
            canvas={canvasRef.current}
            history={historyRef.current as any}
            selectedIds={selectedIds}
            closeRequest={mobileCloseRequest}
            onPageChange={(idx) => setCurrentPage(idx)}
            onApplyAlternative={handleApplyAlternative}
            onAddPoseToCanvas={addPoseFromResource}
          />
        </div>

        {/* CommandPalette — 글로벌 */}
        <CommandPalette
          open={commandPaletteOpen}
          onClose={() => setCommandPaletteOpen(false)}
          ctx={commandCtx}
        />

        {/* KeyboardShortcutsModal — 글로벌 */}
        <KeyboardShortcutsModal
          open={shortcutsModalOpen}
          onClose={() => setShortcutsModalOpen(false)}
        />

        {/* FormatPickerModal — 첫 진입 또는 새 프로젝트 */}
        <FormatPickerModal
          open={formatPickerOpen}
          dismissable={!!project}
          onSelect={handleFormatSelect}
          onClose={() => setFormatPickerOpen(false)}
        />

        {/* SaveLoginGateModal — 미인증 상태에서 저장 시도 시 */}
        <SaveLoginGateModal open={showLoginGate} onClose={closeLoginGate} />
      </div>
    </EditorContext.Provider>
  )
}

// ─────────────────────────────────────────────
// 레거시 타입 (로컬 참조용)
// ─────────────────────────────────────────────

// PageJsonV1 및 LayerNodeJson 은 EditorShell 내에서 동적 import 로 처리함
// (restoreFromLocalStorage 는 page-persistence + usePageStore 로 대체됨)
