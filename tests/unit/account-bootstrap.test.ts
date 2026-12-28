import { beforeEach, describe, expect, it, vi } from 'vitest'
import { readBootstrap } from '../../utils/accountBootstrap'

const down = { data: null, error: { message: 'canceling statement due to statement timeout' }, status: 500 }
const mine = { data: { team_member: { id: 'x' } }, error: null, status: 200 }

describe('readBootstrap', () => {
  beforeEach(() => void vi.spyOn(console, 'error').mockImplementation(() => {}))

  it('says the read failed, rather than that there is no clinic', async () => {
    const ask = vi.fn().mockResolvedValue(down)
    expect(await readBootstrap(ask, 0)).toEqual({ boot: null, failed: true })
    expect(ask).toHaveBeenCalledTimes(2)
  })
  it('gets over one dropped connection', async () => {
    const ask = vi.fn().mockResolvedValueOnce({ ...down, status: 0 }).mockResolvedValueOnce(mine)
    expect(await readBootstrap(ask, 0)).toEqual({ boot: mine.data, failed: false })
  })
  it('takes a refused session as an answer, without asking again', async () => {
    const ask = vi.fn().mockResolvedValue({ data: null, error: { message: 'JWT expired' }, status: 401 })
    expect(await readBootstrap(ask, 0)).toEqual({ boot: null, failed: false })
    expect(ask).toHaveBeenCalledTimes(1)
  })
  it('leaves somebody with no clinic as they are', async () => {
    const none = { data: { two_factor: 'ok', team_member: null }, error: null, status: 200 }
    expect(await readBootstrap(vi.fn().mockResolvedValue(none), 0)).toEqual({ boot: none.data, failed: false })
  })
})
