/**
 * speaker-fallback.test.ts — SCRIPT-KO-02 3층 Claude 화자·청자 폴백
 *
 * generateObject 를 mock 해 실제 LLM 호출 없이 검증한다. 캐시는 끈다(STORYWORK_LLM_CACHE=0).
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { AnalyzedLine, AnalyzedScene } from '../src/types.js'

const generateObject = vi.fn()
vi.mock('ai', () => ({ generateObject: (...args: unknown[]) => generateObject(...args) }))

function dialogue(index: number, text: string, extra: Partial<AnalyzedLine> = {}): AnalyzedLine {
  return { index, text, kind: 'dialogue', ...extra }
}

function scene(index: number, lines: AnalyzedLine[], characters: string[] = []): AnalyzedScene {
  return {
    index,
    slug: `scene-${index}`,
    summary: '',
    meta: {},
    lines,
    characters,
    confidence: 0.5,
  }
}

/** 1층: q1 확신(explicit) · q2 화자 없음 · q3 행동 귀속(저신뢰) */
function makeScenes(): AnalyzedScene[] {
  return [
    scene(
      0,
      [
        dialogue(0, '안녕?', {
          speaker: '민지',
          speakerSource: 'explicit',
          speakerConfidence: 0.95,
        }),
        { index: 1, text: '민지는 창밖을 봤다.', kind: 'narration' },
        dialogue(2, '응, 안녕.'),
        dialogue(3, '비 온대.', {
          speaker: '민지',
          speakerSource: 'action',
          speakerConfidence: 0.6,
        }),
      ],
      ['민지'],
    ),
  ]
}

const MOCK_USAGE = {
  inputTokens: 1000,
  outputTokens: 200,
  inputTokenDetails: { noCacheTokens: 1000, cacheReadTokens: 0, cacheWriteTokens: 0 },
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

describe('needsSpeakerFallback · buildSpeakerTranscript', () => {
  it('저신뢰·무화자 대사가 있으면 폴백 대상, 모두 확신이면 아니다', async () => {
    const { needsSpeakerFallback } = await import('../src/llm/speaker.js')
    expect(needsSpeakerFallback(makeScenes())).toBe(true)
    const confident = [
      scene(0, [dialogue(0, '안녕?', { speaker: '민지', speakerConfidence: 0.95 })]),
    ]
    expect(needsSpeakerFallback(confident)).toBe(false)
  })

  it('확신 대사만 화자를 표시하고, id 는 시작 번호부터 매긴다', async () => {
    const { buildSpeakerTranscript } = await import('../src/llm/speaker.js')
    const { transcript, refs } = buildSpeakerTranscript(makeScenes(), 10)
    expect(transcript).toContain('[Q11 화자=민지] "안녕?"')
    expect(transcript).toContain('[Q12] "응, 안녕."')
    expect(transcript).toContain('[Q13] "비 온대."') // 행동 귀속(0.6)은 표시하지 않는다
    expect(transcript).toContain('민지는 창밖을 봤다.')
    expect(refs).toEqual([
      { id: 'Q11', scene: 0, line: 0 },
      { id: 'Q12', scene: 0, line: 2 },
      { id: 'Q13', scene: 0, line: 3 },
    ])
  })
})

describe('toSpeakerPatches · applySpeakerPatches', () => {
  it('확신 화자는 유지하고 청자만, 저신뢰 화자는 LLM 판정으로 바꾼다', async () => {
    const { applySpeakerPatches, buildSpeakerTranscript, toSpeakerPatches } =
      await import('../src/llm/speaker.js')
    const scenes = makeScenes()
    const { refs } = buildSpeakerTranscript(scenes)
    const patches = toSpeakerPatches(scenes, refs, [
      { id: 'Q1', speaker: '준호', confidence: 0.9, alternatives: [], addressees: ['준호'] },
      {
        id: 'Q2',
        speaker: '준호',
        confidence: 0.8,
        alternatives: ['민지', '준호'],
        addressees: ['민지', '준호'],
      },
      { id: 'Q3', speaker: '준호', confidence: 0.55, alternatives: [], addressees: ['민지'] },
    ])
    const [out] = applySpeakerPatches(scenes, patches)
    const lines = out?.lines ?? []

    // Q1: 1층 확신(0.95) → 화자 유지, 청자만
    expect(lines[0]).toMatchObject({
      speaker: '민지',
      speakerSource: 'explicit',
      addressees: ['준호'],
    })
    // Q2: 화자 없음 → LLM 화자. 대안에서 자기 자신, 청자에서 화자 제거
    expect(lines[2]).toMatchObject({
      speaker: '준호',
      speakerSource: 'llm',
      speakerConfidence: 0.8,
      speakerAlternatives: ['민지'],
      addressees: ['민지'],
    })
    // Q3: 1층 0.6 > LLM 0.55 → 1층 유지
    expect(lines[3]).toMatchObject({ speaker: '민지', speakerSource: 'action', addressees: [] })
    // 새 화자는 장면 등장인물에 추가
    expect(out?.characters).toEqual(['민지', '준호'])
  })

  it('패치가 없으면 같은 배열을 돌려준다', async () => {
    const { applySpeakerPatches } = await import('../src/llm/speaker.js')
    const scenes = makeScenes()
    expect(applySpeakerPatches(scenes, [])).toBe(scenes)
  })
})

describe('refineSpeakersWithLLM', () => {
  it('폴백이 필요 없으면 호출하지 않는다', async () => {
    const { refineSpeakersWithLLM } = await import('../src/llm/speaker.js')
    const confident = [
      scene(0, [dialogue(0, '안녕?', { speaker: '민지', speakerConfidence: 0.95 })]),
    ]
    const r = await refineSpeakersWithLLM('대본', confident, [], { seed: 0 })
    expect(generateObject).not.toHaveBeenCalled()
    expect(r.patches).toEqual([])
    expect(r.llmUsage).toBeUndefined()
  })

  it('시스템 프롬프트에 캐시 지점, 결과를 패치·사용량으로 돌려준다', async () => {
    generateObject.mockResolvedValue({
      usage: MOCK_USAGE,
      object: {
        quotes: [
          { id: 'Q1', speaker: '민지', confidence: 0.95, alternatives: [], addressees: ['준호'] },
          { id: 'Q2', speaker: '준호', confidence: 0.85, alternatives: [], addressees: ['민지'] },
          { id: 'Q3', speaker: '민지', confidence: 0.7, alternatives: [], addressees: ['준호'] },
        ],
      },
    })
    const { refineSpeakersWithLLM } = await import('../src/llm/speaker.js')
    const r = await refineSpeakersWithLLM(
      '대본',
      makeScenes(),
      [{ name: '민지', mentionCount: 3 }],
      {
        seed: 0,
      },
    )
    expect(generateObject).toHaveBeenCalledTimes(1)
    const req = generateObject.mock.calls[0]?.[0] as {
      messages: Array<{ role: string; providerOptions?: unknown; content: unknown }>
    }
    expect(req.messages[0]).toMatchObject({
      role: 'system',
      providerOptions: { anthropic: { cacheControl: { type: 'ephemeral' } } },
    })
    expect(r.patches.find((p) => p.line === 2)?.speaker).toBe('준호')
    expect(r.llmUsage).toMatchObject({ calls: 1, noCacheInputTokens: 1000, outputTokens: 200 })
  })

  it('STORYWORK_LLM_SPEAKER_MODEL 로 화자 판정만 다른 모델', async () => {
    process.env['STORYWORK_LLM_SPEAKER_MODEL'] = 'claude-haiku-5-5'
    generateObject.mockResolvedValue({
      usage: MOCK_USAGE,
      object: {
        quotes: [{ id: 'Q2', speaker: '준호', confidence: 0.8, alternatives: [], addressees: [] }],
      },
    })
    const { refineSpeakersWithLLM } = await import('../src/llm/speaker.js')
    const r = await refineSpeakersWithLLM('대본', makeScenes(), [], { seed: 0 })
    expect(r.modelId).toBe('claude-haiku-5-5')
    expect(generateObject.mock.calls[0]?.[0]).not.toHaveProperty('temperature')
  })

  it('호출이 모두 실패하면 throw (analyze 가 1층 유지)', async () => {
    generateObject.mockRejectedValue(new Error('down'))
    const { refineSpeakersWithLLM } = await import('../src/llm/speaker.js')
    await expect(refineSpeakersWithLLM('대본', makeScenes(), [], { seed: 0 })).rejects.toThrow(
      'down',
    )
  })
})

describe('analyze 통합 — 메타 보강과 화자 폴백 병렬', () => {
  const NOVEL =
    '민지가 창가에 섰다. "비 온대." 민지가 말했다.\n\n"우산 챙겼어?"\n\n준호가 고개를 저었다.'

  /** system 프롬프트로 어느 호출인지 가려 응답한다 */
  function respond(args: { messages: Array<{ role: string; content: unknown }> }) {
    const system = String(args.messages.find((m) => m.role === 'system')?.content ?? '')
    if (system.includes('화자(말한 사람)')) {
      return Promise.resolve({
        usage: MOCK_USAGE,
        object: {
          quotes: [
            { id: 'Q1', speaker: '민지', confidence: 0.95, alternatives: [], addressees: ['준호'] },
            {
              id: 'Q2',
              speaker: '준호',
              confidence: 0.8,
              alternatives: ['민지'],
              addressees: ['민지'],
            },
          ],
        },
      })
    }
    return Promise.resolve({
      usage: MOCK_USAGE,
      object: { scenes: [{ index: 0, cameraAngle: 'medium' }], characters: [], confidence: 0.8 },
    })
  }

  it('LLM 활성 → 두 호출, 화자 패치 반영, 사용량 합산', async () => {
    generateObject.mockImplementation(respond)
    const { analyze } = await import('../src/analyze.js')
    const r = await analyze(NOVEL, {
      seed: 0,
      format: 'novel',
      maxAlternatives: 0,
      llmEnabled: true,
    })
    expect(generateObject).toHaveBeenCalledTimes(2)
    const dialogueLines = r.scenes.flatMap((s) => s.lines.filter((l) => l.kind === 'dialogue'))
    expect(dialogueLines[1]).toMatchObject({
      speaker: '준호',
      speakerSource: 'llm',
      addressees: ['민지'],
    })
    expect(r.characters.map((c) => c.name)).toContain('준호')
    expect(r.llmUsage?.calls).toBe(2)
    expect(r.modelVersion).toBe('claude-sonnet-4-6')
  })

  it('STORYWORK_LLM_SPEAKER=0 → 화자 폴백 호출 없음', async () => {
    process.env['STORYWORK_LLM_SPEAKER'] = '0'
    generateObject.mockImplementation(respond)
    const { analyze } = await import('../src/analyze.js')
    const r = await analyze(NOVEL, {
      seed: 0,
      format: 'novel',
      maxAlternatives: 0,
      llmEnabled: true,
    })
    expect(generateObject).toHaveBeenCalledTimes(1)
    expect(r.llmUsage?.calls).toBe(1)
  })

  it('화자 폴백만 실패해도 메타 보강 결과는 남는다', async () => {
    generateObject.mockImplementation((args: Parameters<typeof respond>[0]) => {
      const system = String(args.messages.find((m) => m.role === 'system')?.content ?? '')
      return system.includes('화자(말한 사람)') ? Promise.reject(new Error('down')) : respond(args)
    })
    const { analyze } = await import('../src/analyze.js')
    const r = await analyze(NOVEL, {
      seed: 0,
      format: 'novel',
      maxAlternatives: 0,
      llmEnabled: true,
    })
    expect(r.scenes[0]?.meta.cameraAngle).toBe('medium')
    expect(r.modelVersion).toBe('claude-sonnet-4-6')
  })
})
