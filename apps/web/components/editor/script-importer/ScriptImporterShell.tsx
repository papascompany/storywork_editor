'use client'

/**
 * ScriptImporterShell — 대본 → 자동 페이지 생성 Wizard 메인 (M4-04 Step 2)
 * React 명시 import: vitest JSX transform 호환
 *
 * Wizard 5단계 흐름 (CONTI-03: 대본 → 콘티 확정 → 페이지 생성):
 *   Step 1 (input)        : 대본 입력 + 판형 선택
 *   Step 2 (format-check) : 판형 + 자동 감지 형식 확인
 *   Step 3 (character-map): 화자 → 캐릭터 매핑
 *   Step 4 (conti)        : 무영속 분석 → 컷 확인·제외·재생성 후 확정
 *   Step 5 (preview)      : 생성 결과 미리보기 + warnings
 *   → /editor?projectId=...
 *
 * 영속화(full-pipeline)는 콘티 확정 후 1회만 일어난다 — 되돌아가 재생성해도
 * SceneDoc/Page 를 덮어쓰지 않는다 (research 2026-07-21 §2.2).
 *
 * 시드(ADR-0007): 초기 0 고정. 콘티 단계 "다르게 재생성"만 +1.
 *
 * M4-05 영역(alternatives UI)과 충돌하지 않도록
 * alternatives 관련 UI 는 이 파일에 포함하지 않는다.
 */

import { useRouter } from 'next/navigation'
import React, { useCallback, useEffect, useState } from 'react'

import { CharacterMappingTable } from './CharacterMappingTable'
import { ContiBoard } from './ContiBoard'
import { ImportLoginNotice, takeImportDraft } from './ImportLoginNotice'
import { PipelineWarnings } from './PipelineWarnings'
import { PreviewPages } from './PreviewPages'
import { ScriptInputArea } from './ScriptInputArea'
import { FORMAT_PRESETS } from './types'
import type {
  CharacterMapEntry,
  ContiAnalyzeResponse,
  FullPipelineResponse,
  WizardState,
  WizardStep,
} from './types'

// ─── 캐릭터 매핑 행 ─────────────────────────────────────────────────────────

/**
 * 콘티 분석의 캐릭터(언급 많은 순) → 매핑 행. 재분석해도 이미 고른 매핑은 이름으로 이어받는다.
 * (종전 클라이언트 정규식은 "이름: 대사" 줄만 잡아 지문 속 화자가 매핑에서 빠졌다)
 */
export function toCharacterEntries(
  characters: ContiAnalyzeResponse['characters'],
  previous: CharacterMapEntry[],
): CharacterMapEntry[] {
  const chosen = new Map(previous.map((e) => [e.scriptName, e.characterId]))
  return characters.slice(0, 10).map(({ name }) => ({
    scriptName: name,
    characterId: chosen.get(name) ?? null, // null = 더미맨
  }))
}

// ─── Wizard 스텝 레이블 ───────────────────────────────────────────────────────

const STEP_LABELS: Record<WizardStep, string> = {
  input: '대본 입력',
  'format-check': '판형 확인',
  'character-map': '캐릭터 매핑',
  conti: '콘티 확정',
  preview: '미리보기',
}

const STEP_ORDER: WizardStep[] = ['input', 'format-check', 'character-map', 'conti', 'preview']

// ─── ScriptImporterShell ─────────────────────────────────────────────────────

export type ScriptImporterShellProps = {
  /** 서버에서 확인한 로그인 여부 — false 면 첫 화면부터 로그인 안내를 보인다(기본 true: 안내 없음) */
  isAuthenticated?: boolean
}

export function ScriptImporterShell({ isAuthenticated = true }: ScriptImporterShellProps = {}) {
  const router = useRouter()

  const [state, setState] = useState<WizardState>({
    step: 'input',
    scriptRaw: '',
    selectedFormatId: FORMAT_PRESETS[0]?.id ?? 'preset-b5-novel',
    detectedFormat: null,
    characterEntries: [],
    // ADR-0007: 시드 0 고정 — 같은 대본은 언제나 같은 콘티로 시작.
    // 변주는 콘티 단계의 "다르게 재생성"(+1)으로만.
    seed: 0,
    isGenerating: false,
    generationError: null,
    conti: null,
    analyzedScriptRaw: null,
    excludedSceneIndices: [],
    sceneOrder: [],
    projectId: null,
    result: null,
  })

  const updateState = useCallback((partial: Partial<WizardState>) => {
    setState((prev) => ({ ...prev, ...partial }))
  }, [])

  // 로그인·회원가입에서 돌아오면, 넘어가기 전에 입력하던 대본과 판형을 한 번 복원한다
  useEffect(() => {
    const draft = takeImportDraft()
    if (draft) updateState({ scriptRaw: draft.scriptRaw, selectedFormatId: draft.selectedFormatId })
  }, [updateState])

  // ── Step 1 → 2: 판형 확인 ────────────────────────────────────────────────
  const handleStep1Next = useCallback(() => {
    updateState({ step: 'format-check' })
  }, [updateState])

  // ── 콘티 분석 (무영속 — DB 를 건드리지 않음) ────────────────────────────
  // 판형 확인 → 캐릭터 매핑으로 넘어갈 때 분석하고, 매핑할 캐릭터 목록도 이 결과에서 가져온다.
  // 화자 목록과 콘티 컷 화자가 같은 분석에서 나와야 지문 속 화자("…" 은채가 물었다)가 빠지지 않는다
  const runAnalyze = useCallback(
    async (seed: number, nextStep: 'character-map' | 'conti') => {
      updateState({ isGenerating: true, generationError: null })

      try {
        const res = await fetch('/api/script/analyze', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            scriptRaw: state.scriptRaw,
            seed,
            format: 'auto',
            // LLM 사용 여부는 서버 env(STORYWORK_LLM)가 결정 — 클라이언트는 끄는 방향만 가능
            maxAlternatives: 0,
          }),
        })

        if (!res.ok) {
          const err = (await res.json()) as { error?: string }
          updateState({
            isGenerating: false,
            generationError: err.error ?? `오류 발생 (${res.status})`,
          })
          return
        }

        const data = (await res.json()) as ContiAnalyzeResponse
        // 컷 구조가 실제로 바뀐 경우에만 제외 목록 초기화 — 동일 결과가
        // 돌아왔는데 사용자의 제외 작업을 지우지 않는다 (리뷰 후속)
        setState((prev) => {
          // slug 는 index 에서 유도되므로 내용 필드(summary·대사 수)를 포함해야
          // '컷 개수만 같은 다른 대본'을 동일 콘티로 오판하지 않는다 (리뷰 후속)
          const signature = (scenes: ContiAnalyzeResponse['scenes']): string =>
            scenes.map((s) => `${s.index}:${s.summary}:${s.lines.length}`).join('|')
          const unchanged =
            prev.conti !== null &&
            prev.analyzedScriptRaw === prev.scriptRaw &&
            signature(prev.conti.scenes) === signature(data.scenes)
          return {
            ...prev,
            isGenerating: false,
            conti: data,
            analyzedScriptRaw: prev.scriptRaw,
            seed,
            excludedSceneIndices: unchanged ? prev.excludedSceneIndices : [],
            sceneOrder: unchanged ? prev.sceneOrder : data.scenes.map((s) => s.index),
            characterEntries: toCharacterEntries(data.characters, prev.characterEntries),
            step: nextStep,
          }
        })
      } catch (err) {
        updateState({
          isGenerating: false,
          generationError: err instanceof Error ? err.message : '알 수 없는 오류가 발생했습니다.',
        })
      }
    },
    [state.scriptRaw, updateState],
  )

  // ADR-0007: 같은 입력 + 같은 seed = 같은 콘티 — 이미 분석한 대본이면 네트워크 왕복과 제외 목록 초기화 없이 넘어간다
  const isAnalyzed = state.conti !== null && state.analyzedScriptRaw === state.scriptRaw

  // ── Step 2 → 3: 캐릭터 매핑 (여기서 분석) ───────────────────────────────
  const handleStep2Next = useCallback(() => {
    if (isAnalyzed) {
      updateState({ step: 'character-map', generationError: null })
      return
    }
    void runAnalyze(state.seed, 'character-map')
  }, [isAnalyzed, state.seed, runAnalyze, updateState])

  // ── Step 3 → 4: 콘티 확정 ───────────────────────────────────────────────
  const handleEnterConti = useCallback(() => {
    if (isAnalyzed) {
      updateState({ step: 'conti', generationError: null })
      return
    }
    void runAnalyze(state.seed, 'conti')
  }, [isAnalyzed, state.seed, runAnalyze, updateState])

  // ── 콘티 재생성 (시드 +1 — ADR-0007 결정론 유지) ─────────────────────────
  const handleRegenerate = useCallback(() => {
    void runAnalyze(state.seed + 1, 'conti')
  }, [runAnalyze, state.seed])

  // ── 컷 제외/복원 토글 ─────────────────────────────────────────────────────
  const handleToggleExclude = useCallback((sceneIndex: number) => {
    setState((prev) => ({
      ...prev,
      excludedSceneIndices: prev.excludedSceneIndices.includes(sceneIndex)
        ? prev.excludedSceneIndices.filter((i) => i !== sceneIndex)
        : [...prev.excludedSceneIndices, sceneIndex],
    }))
  }, [])

  // 스크린리더 통지용 보조 메시지 (순서 이동 등 — aria-live 영역에서 낭독)
  const [liveMessage, setLiveMessage] = useState('')

  // ── 컷 재정렬 (DnD / 위·아래 버튼 — 표시 순서 이동) ──────────────────────
  const handleReorder = useCallback((fromPos: number, toPos: number) => {
    setLiveMessage(`컷을 ${toPos + 1}번째 위치로 이동했습니다.`)
    setState((prev) => {
      if (
        fromPos === toPos ||
        fromPos < 0 ||
        toPos < 0 ||
        fromPos >= prev.sceneOrder.length ||
        toPos >= prev.sceneOrder.length
      ) {
        return prev
      }
      const next = [...prev.sceneOrder]
      const [moved] = next.splice(fromPos, 1)
      if (moved === undefined) return prev
      next.splice(toPos, 0, moved)
      return { ...prev, sceneOrder: next }
    })
  }, [])

  // ── Step 4 → 5: 콘티 확정 → 페이지 생성 (여기서만 영속화) ────────────────
  const handleGenerate = useCallback(async () => {
    updateState({ isGenerating: true, generationError: null })

    const characterMapping: Record<string, string> = {}
    for (const entry of state.characterEntries) {
      if (entry.characterId) {
        characterMapping[entry.scriptName] = entry.characterId
      }
    }

    try {
      const res = await fetch('/api/script/full-pipeline', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scriptRaw: state.scriptRaw,
          // 재확정 시 기존 프로젝트 재사용(덮어쓰기) — '새 콘티' 중복 누적 방지
          ...(state.projectId ? { projectId: state.projectId } : {}),
          formatId: state.selectedFormatId,
          title: `새 콘티 — ${new Date().toLocaleDateString('ko-KR')}`,
          characterMapping,
          seed: state.seed,
          // CONTI-01: LLM 이 채운 콘티 메타를 되돌려 보내 확정 단계 LLM 재호출을 막는다
          ...(state.conti && state.conti.modelVersion !== 'rule-only'
            ? {
                sceneMetaHints: state.conti.scenes
                  .filter((sc) => Object.keys(sc.meta).length > 0)
                  .map((sc) => ({ index: sc.index, ...sc.meta })),
              }
            : {}),
          excludeSceneIndices: state.excludedSceneIndices,
          sceneOrder: state.sceneOrder,
        }),
      })

      if (!res.ok) {
        const err = (await res.json()) as { error?: string; code?: string }
        if (err.code === 'SCENE_ORDER_MISMATCH') {
          // 서버 분석 결과가 콘티와 어긋남(배포 간 파서 변경 등) —
          // 오래된 콘티를 버리고 자동 재분석으로 복구 (막다른 길 방지)
          setState((prev) => ({
            ...prev,
            conti: null,
            analyzedScriptRaw: null,
            excludedSceneIndices: [],
            sceneOrder: [],
            generationError: '콘티가 최신 분석과 달라 다시 분석했습니다. 순서를 확인해 주세요.',
          }))
          void runAnalyze(state.seed, 'conti')
          return
        }
        updateState({
          isGenerating: false,
          generationError: err.error ?? `오류 발생 (${res.status})`,
        })
        return
      }

      const data = (await res.json()) as FullPipelineResponse
      updateState({
        isGenerating: false,
        result: data,
        projectId: data.projectId,
        step: 'preview',
      })
    } catch (err) {
      updateState({
        isGenerating: false,
        generationError: err instanceof Error ? err.message : '알 수 없는 오류가 발생했습니다.',
      })
    }
  }, [state, updateState, runAnalyze])

  // ── 편집기 진입 ───────────────────────────────────────────────────────────
  const handleOpenEditor = useCallback(() => {
    if (!state.result) return
    router.push(state.result.redirectTo)
  }, [state.result, router])

  // ── 현재 판형 레이블 ─────────────────────────────────────────────────────
  const selectedFormat = FORMAT_PRESETS.find((f) => f.id === state.selectedFormatId)
  const formatLabel = selectedFormat?.label ?? state.selectedFormatId

  // ── step 인덱스 ───────────────────────────────────────────────────────────
  const currentStepIndex = STEP_ORDER.indexOf(state.step)

  return (
    <div className="min-h-screen bg-neutral-50 py-8">
      <div className="mx-auto max-w-2xl px-4">
        {/* 헤더 */}
        <div className="mb-8">
          <h1 className="text-2xl font-bold text-neutral-900">대본으로 시작하기</h1>
          <p className="mt-1 text-sm text-neutral-500">
            대본을 붙여넣으면 AI 가 자동으로 스토리보드 페이지를 생성합니다.
          </p>
        </div>

        {/* 진행 표시 — 640px 미만에서는 현재 단계만 라벨을 보이고, 연결선이 남는 폭을 나눠 가진다 */}
        <ol aria-label="진행 단계" className="mb-6 flex items-center gap-2">
          {STEP_ORDER.map((step, idx) => (
            <React.Fragment key={step}>
              <li
                aria-current={idx === currentStepIndex ? 'step' : undefined}
                className="flex shrink-0 items-center gap-2"
              >
                <div
                  aria-hidden="true"
                  className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold ${
                    idx < currentStepIndex
                      ? 'bg-blue-600 text-white'
                      : idx === currentStepIndex
                        ? 'bg-blue-600 text-white ring-2 ring-blue-200'
                        : 'bg-neutral-200 text-neutral-400'
                  }`}
                >
                  {idx < currentStepIndex ? '✓' : idx + 1}
                </div>
                <span
                  className={`whitespace-nowrap text-xs ${
                    idx === currentStepIndex
                      ? 'font-semibold text-neutral-800'
                      : 'sr-only text-neutral-400 sm:not-sr-only'
                  }`}
                >
                  {STEP_LABELS[step]}
                </span>
              </li>
              {idx < STEP_ORDER.length - 1 && (
                <li
                  aria-hidden="true"
                  className="h-px min-w-2 flex-1 bg-neutral-200 sm:w-4 sm:flex-none"
                />
              )}
            </React.Fragment>
          ))}
        </ol>

        {!isAuthenticated && (
          <ImportLoginNotice
            draft={{ scriptRaw: state.scriptRaw, selectedFormatId: state.selectedFormatId }}
          />
        )}

        {/* 카드 */}
        <div className="rounded-xl border border-neutral-200 bg-white p-6 shadow-sm">
          {/* Step 1: 대본 입력 */}
          {state.step === 'input' && (
            <ScriptInputArea
              scriptRaw={state.scriptRaw}
              onScriptChange={(v) => updateState({ scriptRaw: v })}
              selectedFormatId={state.selectedFormatId}
              onFormatChange={(id) => updateState({ selectedFormatId: id })}
              onNext={handleStep1Next}
            />
          )}

          {/* Step 2: 판형 확인 */}
          {state.step === 'format-check' && selectedFormat && (
            <div className="flex flex-col gap-6">
              <div className="flex flex-col gap-1">
                <h3 className="text-sm font-semibold text-neutral-700">판형 확인</h3>
                <p className="text-xs text-neutral-500">
                  선택한 판형과 대본 미리보기를 확인해 주세요.
                </p>
              </div>

              {/* 선택된 판형 요약 */}
              <div className="rounded-lg border border-blue-200 bg-blue-50 px-4 py-3">
                <p className="text-sm font-semibold text-blue-800">{selectedFormat.label}</p>
                <p className="mt-0.5 text-xs text-blue-600">{selectedFormat.description}</p>
                <p className="mt-1 text-xs text-blue-500">
                  {selectedFormat.widthMm} × {selectedFormat.heightMm}mm · {selectedFormat.dpi}dpi
                </p>
              </div>

              {/* 대본 미리보기 */}
              <div className="flex flex-col gap-1">
                <p className="text-xs font-medium text-neutral-500">대본 미리보기</p>
                <div className="max-h-40 overflow-y-auto rounded-lg border border-neutral-200 bg-neutral-50 px-4 py-3 font-mono text-xs text-neutral-700 leading-relaxed whitespace-pre-wrap">
                  {state.scriptRaw.slice(0, 500)}
                  {state.scriptRaw.length > 500 && (
                    <span className="text-neutral-400"> …({state.scriptRaw.length}자)</span>
                  )}
                </div>
              </div>

              {state.generationError && (
                <div
                  role="alert"
                  className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
                >
                  {state.generationError}
                </div>
              )}

              <div className="flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => updateState({ step: 'input', generationError: null })}
                  disabled={state.isGenerating}
                  className="text-sm text-neutral-500 hover:text-neutral-700 disabled:opacity-50"
                >
                  ← 이전
                </button>
                <button
                  type="button"
                  onClick={handleStep2Next}
                  disabled={state.isGenerating}
                  className="rounded-lg bg-blue-600 px-6 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  다음 →
                </button>
              </div>

              {state.isGenerating && (
                <div className="flex items-center justify-center gap-2 text-sm text-neutral-500">
                  <span className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-neutral-300 border-t-blue-600" />
                  대본에서 등장인물과 장면을 분석 중입니다…
                </div>
              )}
            </div>
          )}

          {/* Step 3: 캐릭터 매핑 */}
          {state.step === 'character-map' && (
            <>
              {state.generationError && (
                <div
                  role="alert"
                  className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
                >
                  {state.generationError}
                </div>
              )}
              <CharacterMappingTable
                entries={state.characterEntries}
                isGenerating={state.isGenerating}
                onBack={() => updateState({ step: 'format-check', generationError: null })}
                onNext={handleEnterConti}
              />
              {state.isGenerating && (
                <div className="mt-4 flex items-center justify-center gap-2 text-sm text-neutral-500">
                  <span className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-neutral-300 border-t-blue-600" />
                  대본을 콘티로 분석 중입니다…
                </div>
              )}
            </>
          )}

          {/* Step 4: 콘티 확정 (CONTI-03) */}
          {state.step === 'conti' && state.conti && (
            <>
              {state.generationError && (
                <div
                  role="alert"
                  className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
                >
                  {state.generationError}
                </div>
              )}
              <ContiBoard
                conti={state.conti}
                excludedSceneIndices={state.excludedSceneIndices}
                sceneOrder={state.sceneOrder}
                onReorder={handleReorder}
                onToggleExclude={handleToggleExclude}
                onRegenerate={handleRegenerate}
                showRegenerate={state.conti.modelVersion !== 'rule-only'}
                onConfirm={() => {
                  void handleGenerate()
                }}
                onBack={() => updateState({ step: 'character-map', generationError: null })}
                isGenerating={state.isGenerating}
                seed={state.seed}
              />
            </>
          )}

          {/* Step 5: 미리보기 */}
          {state.step === 'preview' && state.result && (
            <>
              <PipelineWarnings warnings={state.result.warnings} />
              {state.result.warnings.length > 0 && <div className="mt-4" />}
              <PreviewPages
                result={state.result}
                formatLabel={formatLabel}
                onOpenEditor={handleOpenEditor}
                onBack={() =>
                  // 시드 유지한 채 콘티로 복귀 — 랜덤 재시드 제거 (ADR-0007)
                  updateState({ step: 'conti', result: null, generationError: null })
                }
              />
            </>
          )}
        </div>

        {/* 스크린리더 진행 상태 알림 (aria-live) */}
        <div role="status" aria-live="polite" className="sr-only">
          {state.isGenerating
            ? state.step === 'conti'
              ? '페이지를 생성하고 있습니다.'
              : '대본을 콘티로 분석하고 있습니다.'
            : liveMessage}
        </div>

        {/* 하단 링크 */}
        <div className="mt-4 text-center text-xs text-neutral-400">
          <a href="/editor" className="hover:text-neutral-600 hover:underline">
            빈 캔버스에서 직접 시작하기
          </a>
        </div>
      </div>
    </div>
  )
}
