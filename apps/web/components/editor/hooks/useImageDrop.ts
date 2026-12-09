'use client'

// ─────────────────────────────────────────────
// useImageDrop — 이미지 파일 드래그앤드롭 훅
//
// 캔버스 영역 전체에 onDragOver/onDragEnter/onDragLeave/onDrop 핸들러를 제공.
// 드래그 활성 시: isDragging = true → 호출자가 시각 안내 렌더.
// 이미지 파일 드롭 시: 긴 변 2400px 로 축소·재인코딩(image-downscale) → Storage 업로드(image-upload)
//   → 공개 URL → fabric Image → addObject.
// 비로그인(401)이면 조용히, 그 밖의 업로드 실패면 안내 후 data URL 을 그대로 넣는다(저장 직전에 다시 업로드 시도).
// 제한: 데스크톱 10MB / 모바일 4MB (Storige BUG-006 기준)
// ─────────────────────────────────────────────

import type { StoryCanvas } from '@storywork/editor-core'
import { AddObjectCommand } from '@storywork/editor-history'
import { showToast } from '@storywork/ui'
import { FabricImage } from 'fabric'
import { useCallback, useRef, useState } from 'react'

import type { HistoryRef as History } from '../types'

import { prepareImageDataUrl } from './image-downscale'
import { ImageUploadError, isQuotaExceeded, uploadDataUrl } from './image-upload'

const ACCEPTED_MIME = new Set(['image/png', 'image/jpeg', 'image/webp'])
const MAX_SIZE_DESKTOP = 10 * 1024 * 1024 // 10MB
const MAX_SIZE_MOBILE = 4 * 1024 * 1024 // 4MB (BUG-006)

function isCoarsePointer(): boolean {
  if (typeof window === 'undefined') return false
  return window.matchMedia('(pointer: coarse)').matches
}

function getMaxSize(): number {
  return isCoarsePointer() ? MAX_SIZE_MOBILE : MAX_SIZE_DESKTOP
}

async function loadImage(src: string): Promise<FabricImage> {
  return FabricImage.fromURL(src, { crossOrigin: 'anonymous' })
}

/**
 * 업로드한 URL 을, 실패하면 data URL 을 돌려준다.
 * 업로드 한도 초과면 null — data URL 로 넣으면 저장 요청이 다시 커지므로 넣지 않고 안내한다
 */
async function resolveImageSrc(dataUrl: string, fileName: string): Promise<string | null> {
  try {
    return await uploadDataUrl(dataUrl)
  } catch (err) {
    if (isQuotaExceeded(err)) {
      showToast(err.message, 'error', 8000)
      return null
    }
    if (!(err instanceof ImageUploadError && err.status === 401)) {
      console.warn('[useImageDrop] 업로드 실패 — 작품 안에 직접 넣습니다:', err)
      showToast(
        `"${fileName}" 을 서버에 올리지 못해 작품 안에 넣었습니다. 저장할 때 다시 올립니다.`,
        'warning',
      )
    }
    return dataUrl
  }
}

type UseImageDropOptions = {
  canvas: StoryCanvas | null
  history: History | null
}

export type UseImageDropResult = {
  isDragging: boolean
  onDragEnter: (e: React.DragEvent) => void
  onDragLeave: (e: React.DragEvent) => void
  onDragOver: (e: React.DragEvent) => void
  onDrop: (e: React.DragEvent) => void
}

export function useImageDrop({ canvas, history }: UseImageDropOptions): UseImageDropResult {
  const [isDragging, setIsDragging] = useState(false)
  // 드래그 카운터: dragenter/dragleave 는 자식 요소 진입/이탈마다 발생하므로 카운터로 관리
  const dragCounterRef = useRef(0)

  const onDragEnter = useCallback((e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    dragCounterRef.current += 1
    if (dragCounterRef.current === 1) setIsDragging(true)
  }, [])

  const onDragLeave = useCallback((e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    dragCounterRef.current -= 1
    if (dragCounterRef.current <= 0) {
      dragCounterRef.current = 0
      setIsDragging(false)
    }
  }, [])

  const onDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    // 파일 드롭 허용 표시
    e.dataTransfer.dropEffect = 'copy'
  }, [])

  const onDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault()
      e.stopPropagation()
      dragCounterRef.current = 0
      setIsDragging(false)

      if (!canvas || !history) return

      const files = Array.from(e.dataTransfer.files)
      const maxSize = getMaxSize()
      let addedCount = 0

      for (const file of files) {
        // MIME 타입 검증
        if (!ACCEPTED_MIME.has(file.type)) {
          showToast(`"${file.name}" 은 지원하지 않는 파일 형식입니다.`, 'warning')
          continue
        }

        // 크기 검증
        if (file.size > maxSize) {
          const limitMb = maxSize / 1024 / 1024
          showToast(`"${file.name}" 은 ${limitMb}MB 제한을 초과합니다.`, 'warning')
          continue
        }

        // 파일 읽기(필요하면 축소·재인코딩) + 캔버스 추가
        void (async () => {
          try {
            const dataUrl = await prepareImageDataUrl(file)
            const src = await resolveImageSrc(dataUrl, file.name)
            if (src === null) return
            const img = await loadImage(src)

            // 캔버스 중앙에 배치 (최대 너비/높이 60% 제한)
            const canvasWidth = canvas._fabricCanvas.getWidth()
            const canvasHeight = canvas._fabricCanvas.getHeight()
            const maxW = canvasWidth * 0.6
            const maxH = canvasHeight * 0.6
            const naturalW = img.width ?? 1
            const naturalH = img.height ?? 1
            const scale = Math.min(1, maxW / naturalW, maxH / naturalH)

            img.set({
              left: (canvasWidth - naturalW * scale) / 2,
              top: (canvasHeight - naturalH * scale) / 2,
              scaleX: scale,
              scaleY: scale,
            })

            // ObjectKind 에 'image' 없음 → 사용자 업로드는 'prop' 으로 분류 (M7 에서 upload 종류 추가 예정)
            const cmd = new AddObjectCommand({
              canvas,
              fabricObj: img,
              dataOverrides: { kind: 'prop' },
            })
            history.push(cmd)

            // 추가 후 선택
            const addedId = cmd.assignedId
            if (addedId) {
              const fabricObj = canvas.getObject(addedId)
              if (fabricObj) {
                canvas._fabricCanvas.setActiveObject(fabricObj)
                canvas._fabricCanvas.requestRenderAll()
              }
            }

            addedCount++
            if (
              files.length === 1 ||
              addedCount ===
                files.filter((f) => ACCEPTED_MIME.has(f.type) && f.size <= maxSize).length
            ) {
              showToast(
                addedCount === 1 ? '이미지 추가됨' : `이미지 ${addedCount}개 추가됨`,
                'success',
              )
            }
          } catch (err) {
            console.error('[useImageDrop] 이미지 로드 실패:', err)
            showToast(`"${file.name}" 을 불러오는 데 실패했습니다.`, 'error')
          }
        })()
      }
    },
    [canvas, history],
  )

  return { isDragging, onDragEnter, onDragLeave, onDragOver, onDrop }
}
