/**
 * image-upload — 저장 직전 data URL → Storage URL 치환, 업로드 한도 맞추기, 캐시
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  fitBlobForUpload,
  ImageUploadError,
  isQuotaExceeded,
  replaceDataImages,
  resetImageUploadCache,
  uploadDataUrl,
} from '../components/editor/hooks/image-upload'
import { sniffImageKind, userImagePath } from '../lib/uploads/user-image'

const A = 'data:image/png;base64,iVBORw0KGgo='
const B = 'data:image/jpeg;base64,/9j/4AAQ'

function page(src: unknown) {
  return {
    objects: [
      { type: 'image', src },
      { type: 'group', objects: [{ type: 'image', src }] },
    ],
  }
}

describe('user-image 규칙', () => {
  it('매직바이트로 PNG/JPEG 만 판별한다', () => {
    expect(sniffImageKind(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe(
      'png',
    )
    expect(sniffImageKind(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe('jpeg')
    expect(sniffImageKind(new TextEncoder().encode('GIF89a'))).toBeNull()
    expect(sniffImageKind(new Uint8Array([]))).toBeNull()
  })
  it('경로는 사용자 폴더 아래', () => {
    expect(userImagePath('u1', 'id', 'jpeg')).toBe('u1/id.jpg')
    expect(userImagePath('u1', 'id', 'png')).toBe('u1/id.png')
  })
})

describe('replaceDataImages', () => {
  it('중첩된 src 의 data URL 을 모두 바꾸고, 같은 사진은 한 번만 올린다', async () => {
    const upload = vi.fn(async (d: string) => (d === A ? 'https://s/a.png' : 'https://s/b.jpg'))
    const input = { pages: [{ fabricJson: page(A) }, { fabricJson: page(B) }], thumbnail: A }
    const { value, replaced, failed } = await replaceDataImages(input, upload)
    expect(upload).toHaveBeenCalledTimes(2)
    expect(replaced).toBe(2)
    expect(failed).toBe(0)
    expect(JSON.stringify(value)).not.toContain('data:image/png;base64,iVBOR"')
    expect(value.pages[0]?.fabricJson.objects[0]?.src).toBe('https://s/a.png')
    expect(value.pages[1]?.fabricJson.objects[1]?.objects?.[0]?.src).toBe('https://s/b.jpg')
    // src 가 아닌 필드(페이지 썸네일)는 건드리지 않는다
    expect(value.thumbnail).toBe(A)
    // 원본은 그대로
    expect(input.pages[0]?.fabricJson.objects[0]?.src).toBe(A)
  })

  it('data URL 이 없으면 같은 객체를 돌려주고 업로드하지 않는다', async () => {
    const upload = vi.fn()
    const input = { objects: [{ src: 'https://s/pose.png' }] }
    const result = await replaceDataImages(input, upload)
    expect(result.value).toBe(input)
    expect(upload).not.toHaveBeenCalled()
  })

  it('실패한 사진은 data URL 로 남긴다', async () => {
    const upload = vi.fn(async (d: string) => {
      if (d === B) throw new ImageUploadError('x', 502)
      return 'https://s/a.png'
    })
    const { value, replaced, failed } = await replaceDataImages({ a: page(A), b: page(B) }, upload)
    expect(replaced).toBe(1)
    expect(failed).toBe(1)
    expect(value.b.objects[0]?.src).toBe(B)
  })

  it('401 이면 나머지는 시도하지 않는다', async () => {
    const many = Array.from({ length: 10 }, (_, i) => ({ src: `${A}${i}` }))
    const upload = vi.fn(async () => {
      throw new ImageUploadError('login', 401)
    })
    const result = await replaceDataImages({ objects: many }, upload)
    expect(result.unauthorized).toBe(true)
    expect(result.failed).toBe(10)
    // 동시 3개까지만 출발하고 이후는 건너뛴다
    expect(upload.mock.calls.length).toBeLessThanOrEqual(3)
  })

  it('업로드 한도 초과면 나머지는 시도하지 않고 안내 문구를 돌려준다', async () => {
    const many = Array.from({ length: 10 }, (_, i) => ({ src: `${A}${i}` }))
    const upload = vi.fn(async () => {
      throw new ImageUploadError('저장 공간이 가득 찼습니다', 413, 'quota_exceeded')
    })
    const result = await replaceDataImages({ objects: many }, upload)
    expect(result.quotaExceeded).toBe(true)
    expect(result.quotaMessage).toBe('저장 공간이 가득 찼습니다')
    expect(result.failed).toBe(10)
    expect(upload.mock.calls.length).toBeLessThanOrEqual(3)
  })

  it('파일 1장 용량 초과(413)는 한도 초과로 보지 않는다', async () => {
    expect(isQuotaExceeded(new ImageUploadError('big', 413))).toBe(false)
    expect(isQuotaExceeded(new ImageUploadError('full', 413, 'quota_exceeded'))).toBe(true)
  })
})

describe('fitBlobForUpload', () => {
  it('4MB 이하면 그대로', async () => {
    const shrink = vi.fn()
    const blob = new Blob([new Uint8Array(10)], { type: 'image/png' })
    expect(await fitBlobForUpload(blob, shrink)).toBe(blob)
    expect(shrink).not.toHaveBeenCalled()
  })
  it('넘으면 한도 안에 들 때까지 줄인다', async () => {
    const shrink = vi.fn(
      async (b: Blob) => new Blob([new Uint8Array(Math.floor(b.size * 0.5))], { type: b.type }),
    )
    const out = await fitBlobForUpload(new Blob([new Uint8Array(9_000_000)]), shrink)
    expect(out.size).toBeLessThanOrEqual(4_000_000)
    expect(shrink).toHaveBeenCalledTimes(2)
  })
  it('네 번 줄여도 크면 413', async () => {
    const shrink = vi.fn(async (b: Blob) => b)
    await expect(
      fitBlobForUpload(new Blob([new Uint8Array(5_000_000)]), shrink),
    ).rejects.toMatchObject({
      status: 413,
    })
  })
})

describe('uploadDataUrl', () => {
  const fetchMock = vi.fn()
  beforeEach(() => {
    resetImageUploadCache()
    fetchMock.mockReset()
    vi.stubGlobal('fetch', fetchMock)
  })
  afterEach(() => vi.unstubAllGlobals())

  it('업로드 URL 을 돌려주고 같은 data URL 은 다시 올리지 않는다', async () => {
    fetchMock.mockImplementation(async () => Response.json({ url: 'https://s/a.png' }))
    expect(await uploadDataUrl(A)).toBe('https://s/a.png')
    expect(await uploadDataUrl(A)).toBe('https://s/a.png')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('/api/uploads/image')
    expect((init.headers as Record<string, string>)['Content-Type']).toBe('image/png')
  })

  it('서버 오류는 상태 코드와 함께 던진다', async () => {
    fetchMock.mockResolvedValue(Response.json({ error: '로그인이 필요합니다.' }, { status: 401 }))
    await expect(uploadDataUrl(B)).rejects.toMatchObject({
      status: 401,
      message: '로그인이 필요합니다.',
    })
  })

  it('한도 초과 응답의 code 를 전달한다', async () => {
    fetchMock.mockResolvedValue(
      Response.json({ error: '가득 찼습니다', code: 'quota_exceeded' }, { status: 413 }),
    )
    await expect(uploadDataUrl(B)).rejects.toMatchObject({ status: 413, code: 'quota_exceeded' })
  })
})
