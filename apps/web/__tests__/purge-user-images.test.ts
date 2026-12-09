/**
 * purgeUserImages — 탈퇴 사용자의 user-images/{userId}/ 파기
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const M = vi.hoisted(() => ({ list: vi.fn(), remove: vi.fn(), from: vi.fn() }))
vi.mock('@/lib/supabase-admin', () => ({
  getAdminClient: () => ({ storage: { from: M.from } }),
}))

import { purgeUserImages, purgeUserPdfs } from '../lib/uploads/purge-user-images'

describe('purgeUserImages', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    M.from.mockReturnValue({ list: M.list, remove: M.remove })
    M.remove.mockResolvedValue({ error: null })
  })

  it('사용자 폴더의 파일을 지우고 개수를 돌려준다', async () => {
    M.list
      .mockResolvedValueOnce({ data: [{ name: 'a.png' }, { name: 'b.jpg' }], error: null })
      .mockResolvedValueOnce({ data: [], error: null })
    expect(await purgeUserImages('u1')).toBe(2)
    expect(M.from).toHaveBeenCalledWith('user-images')
    expect(M.list).toHaveBeenCalledWith('u1', { limit: 1000 })
    expect(M.remove).toHaveBeenCalledWith(['u1/a.png', 'u1/b.jpg'])
  })

  it('버킷이 아직 없으면 0건', async () => {
    M.list.mockResolvedValue({ data: null, error: { message: 'Bucket not found' } })
    expect(await purgeUserImages('u1')).toBe(0)
    expect(M.remove).not.toHaveBeenCalled()
  })

  it('그 밖의 오류는 던진다', async () => {
    M.list.mockResolvedValue({ data: null, error: { message: 'timeout' } })
    await expect(purgeUserImages('u1')).rejects.toThrow('timeout')
  })

  it('1000개를 넘으면 반복해서 지운다', async () => {
    const page = Array.from({ length: 1000 }, (_, i) => ({ name: `${i}.png` }))
    M.list
      .mockResolvedValueOnce({ data: page, error: null })
      .mockResolvedValueOnce({ data: [{ name: 'x.png' }], error: null })
    expect(await purgeUserImages('u1')).toBe(1001)
    expect(M.remove).toHaveBeenCalledTimes(2)
  })

  it('출판 PDF 는 storywork 버킷 pdfs/{userId}/ 를 지운다', async () => {
    M.list
      .mockResolvedValueOnce({ data: [{ name: 'p1-1.pdf' }], error: null })
      .mockResolvedValueOnce({ data: [], error: null })
    expect(await purgeUserPdfs('u1')).toBe(1)
    expect(M.from).toHaveBeenCalledWith('storywork')
    expect(M.list).toHaveBeenCalledWith('pdfs/u1', { limit: 1000 })
    expect(M.remove).toHaveBeenCalledWith(['pdfs/u1/p1-1.pdf'])
  })
})
