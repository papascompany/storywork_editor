/**
 * enhance-chunk.test.ts — CONTI-01 LLM 보강: 컨텍스트 확대 · view 병합 · 묶음 병렬/부분 실패
 *
 * generateObject 를 mock 해 실제 LLM 호출 없이 검증한다. 캐시는 끈다(STORYWORK_LLM_CACHE=0).
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { AnalyzeResult, AnalyzedScene } from '../src/types.js'

const generateObject = vi.fn()
vi.mock('ai', () => ({ generateObject: (...args: unknown[]) => generateObject(...args) }))

function makeScene(index: number, text = `장면 ${index} 대사`): AnalyzedScene {
  return {
    index,
    slug: `scene-${index}`,
    summary: `요약 ${index}`,
    meta: {},
    lines: [{ index: 0, speaker: '철수', text }],
    characters: ['철수'],
    confidence: 0.5,
  }
}

function makeBase(sceneCount: number): AnalyzeResult {
  return {
    format: 'novel',
    scenes: Array.from({ length: sceneCount }, (_, i) => makeScene(i)),
    characters: [{ name: '철수', mentionCount: sceneCount }],
    seed: 0,
    modelVersion: 'rule-only',
  }
}

interface MockRequest {
  messages: Array<{
    role: string
    content: string | Array<{ text: string }>
    providerOptions?: unknown
  }>
}

/** 묶음당 가짜 usage — 첫 호출은 캐시 쓰기, 이후는 캐시 읽기를 흉내 낸다 */
const MOCK_USAGE = {
  inputTokens: 3000,
  outputTokens: 800,
  inputTokenDetails: { noCacheTokens: 1800, cacheReadTokens: 1200, cacheWriteTokens: 0 },
}

/** 요청 메시지에 담긴 장면 index 를 읽어 cameraAngle/view 를 채운 응답을 돌려준다 */
function respondFromRequest(args: MockRequest) {
  const user = args.messages.find((m) => m.role === 'user')
  const text = Array.isArray(user?.content) ? (user?.content[0]?.text ?? '{}') : '{}'
  const payload = JSON.parse(text) as {
    scenes: Array<{ index: number }>
  }
  return Promise.resolve({
    usage: MOCK_USAGE,
    object: {
      scenes: payload.scenes.map((s) => ({
        index: s.index,
        cameraAngle: s.index % 2 === 0 ? 'closeup' : 'wide',
        view: 'side',
      })),
      characters: [{ name: '철수', suggestedBodyType: 'M' }],
      confidence: 0.8,
    },
  })
}

const savedEnv = { ...process.env }

beforeEach(() => {
  generateObject.mockReset()
  process.env['STORYWORK_LLM_CACHE'] = '0'
  process.env['ANTHROPIC_API_KEY'] = 'test-key'
})

afterEach(() => {
  process.env = { ...savedEnv }
})

describe('sceneContext / buildUserMessage', () => {
  it('장면 원문을 화자와 함께 담고 상한에서 자른다', async () => {
    const { sceneContext, buildUserMessage } = await import('../src/llm/enhance.js')
    const long = makeScene(0, '가'.repeat(1000))
    const ctx = sceneContext(long, 50)
    expect(ctx.startsWith('철수: 가')).toBe(true)
    expect(ctx.length).toBe(51) // 50자 + 말줄임표

    const msg = JSON.parse(buildUserMessage('대본', [makeScene(3)], [], 10)) as {
      totalScenes: number
      scenes: Array<{ index: number; text: string; speakers: string[] }>
    }
    expect(msg.totalScenes).toBe(10)
    expect(msg.scenes[0]).toMatchObject({ index: 3, text: '철수: 장면 3 대사', speakers: ['철수'] })
  })
})

describe('enhanceWithLLM — 묶음 병렬', () => {
  it('45장면 → 20개 단위 3회 호출, cameraAngle·view 가 모든 장면에 병합', async () => {
    generateObject.mockImplementation(respondFromRequest)
    const { enhanceWithLLM } = await import('../src/llm/enhance.js')
    const result = await enhanceWithLLM('대본', makeBase(45), { seed: 0 })

    expect(generateObject).toHaveBeenCalledTimes(3)
    expect(result.scenes.every((s) => s.meta.view === 'side')).toBe(true)
    expect(result.scenes[0]?.meta.cameraAngle).toBe('closeup')
    expect(result.scenes[1]?.meta.cameraAngle).toBe('wide')
    expect(result.characters[0]?.suggestedBodyType).toBe('M')
    expect(result.modelVersion).toBe('claude-sonnet-4-6')
    // AI-ACT-03: 묶음 usage 합산
    expect(result.llmUsage).toEqual({
      calls: 3,
      noCacheInputTokens: 5400,
      cacheReadTokens: 3600,
      cacheWriteTokens: 0,
      outputTokens: 2400,
    })
  })

  it('시스템 프롬프트에 캐시 지점(cacheControl ephemeral)을 찍는다 — AI-ACT-03', async () => {
    generateObject.mockImplementation(respondFromRequest)
    const { enhanceWithLLM } = await import('../src/llm/enhance.js')
    await enhanceWithLLM('대본', makeBase(3), { seed: 0 })

    const req = generateObject.mock.calls[0]?.[0] as MockRequest & { system?: unknown }
    expect(req.system).toBeUndefined()
    expect(req.messages[0]).toMatchObject({
      role: 'system',
      providerOptions: { anthropic: { cacheControl: { type: 'ephemeral' } } },
    })
    expect(req.messages[1]?.role).toBe('user')
  })

  it('STORYWORK_LLM_MODEL env 로 모델을 바꾼다', async () => {
    process.env['STORYWORK_LLM_MODEL'] = 'claude-sonnet-5-5'
    generateObject.mockImplementation(respondFromRequest)
    const { enhanceWithLLM } = await import('../src/llm/enhance.js')
    const result = await enhanceWithLLM('대본', makeBase(2), { seed: 0 })
    expect(result.modelVersion).toBe('claude-sonnet-5-5')
    // Claude 5 세대는 temperature 를 400 으로 거부 → 보내지 않는다
    expect(generateObject.mock.calls[0]?.[0]).not.toHaveProperty('temperature')
  })

  it('기본 모델(sonnet-4-6)은 temperature 0 을 보낸다', async () => {
    generateObject.mockImplementation(respondFromRequest)
    const { enhanceWithLLM } = await import('../src/llm/enhance.js')
    await enhanceWithLLM('대본', makeBase(2), { seed: 0 })
    expect(generateObject.mock.calls[0]?.[0]).toMatchObject({ temperature: 0 })
  })

  it('일부 묶음 실패 → 성공한 묶음만 병합, 실패 장면은 룰 메타 유지', async () => {
    let call = 0
    generateObject.mockImplementation((args: Parameters<typeof respondFromRequest>[0]) => {
      call++
      return call === 2
        ? Promise.reject(new Error('timeout'))
        : respondFromRequest(args as MockRequest)
    })
    const { enhanceWithLLM } = await import('../src/llm/enhance.js')
    const result = await enhanceWithLLM('대본', makeBase(45), { seed: 0 })

    const enhanced = result.scenes.filter((s) => s.meta.view === 'side').length
    expect(enhanced).toBe(25) // 3묶음(20·20·5) 중 하나(20) 실패
    expect(result.modelVersion).toBe('claude-sonnet-4-6')
    expect(result.llmUsage?.calls).toBe(2) // 성공 묶음만 집계
  })

  it('전 묶음 실패 → throw (analyze.ts 가 rule-only 로 폴백)', async () => {
    generateObject.mockRejectedValue(new Error('down'))
    const { enhanceWithLLM } = await import('../src/llm/enhance.js')
    await expect(enhanceWithLLM('대본', makeBase(5), { seed: 0 })).rejects.toThrow('down')
  })
})

describe('응답 관용 파싱 — Claude 5 세대 출력 차이', () => {
  it('null·목록 밖 값은 그 필드만 버리고 장면은 살린다', async () => {
    generateObject.mockResolvedValue({
      usage: MOCK_USAGE,
      object: {
        scenes: [
          {
            index: 0,
            cameraAngle: 'over-the-shoulder',
            timeOfDay: null,
            mood: 'calm',
            view: 'side',
          },
          { index: 1, cameraAngle: 'wide', props: null },
        ],
        characters: [{ name: '철수', suggestedBodyType: null }],
        confidence: 0.8,
      },
    })
    const { enhanceWithLLM } = await import('../src/llm/enhance.js')
    const result = await enhanceWithLLM('대본', makeBase(2), { seed: 0 })
    expect(result.scenes[0]?.meta).toMatchObject({ mood: 'calm', view: 'side' })
    expect(result.scenes[0]?.meta.cameraAngle).toBeUndefined()
    expect(result.scenes[0]?.meta).not.toHaveProperty('timeOfDay')
    expect(result.scenes[1]?.meta.cameraAngle).toBe('wide')
    expect(result.llmUsage).toBeDefined()
  })

  it('모델에 보내는 JSON 스키마는 enum 목록을 그대로 담는다', async () => {
    const { z } = await import('zod')
    const { EnhanceResponseSchema } = await import('../src/llm/enhance.js')
    const json = JSON.stringify(z.toJSONSchema(EnhanceResponseSchema, { io: 'input' }))
    expect(json).toContain('"closeup"')
    expect(json).toContain('"low-angle"')
  })
})
