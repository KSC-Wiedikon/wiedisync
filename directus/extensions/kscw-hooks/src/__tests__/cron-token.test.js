import { describe, it, expect, beforeEach, vi } from 'vitest'
import { getCronAccessToken, _resetCronTokenCache } from '../cron-token.js'

const log = { warn: vi.fn() }
const ok = (token, expires = 900_000) => ({ ok: true, json: async () => ({ data: { access_token: token, expires } }) })

describe('getCronAccessToken', () => {
  beforeEach(() => {
    _resetCronTokenCache()
    process.env.DIRECTUS_SYNC_EMAIL = 'sync@x'
    process.env.DIRECTUS_SYNC_PASSWORD = 'pw'
  })

  it('logs in once for crons starting together and reuses the token', async () => {
    const f = vi.fn(async () => ok('t1'))
    const tokens = await Promise.all([1, 2, 3].map(() => getCronAccessToken(log, 'x', f)))
    expect(tokens).toEqual(['t1', 't1', 't1'])
    expect(await getCronAccessToken(log, 'x', f)).toBe('t1')
    expect(f).toHaveBeenCalledTimes(1)
  })

  it('logs in again once the token is near expiry', async () => {
    const f = vi.fn().mockResolvedValueOnce(ok('t1', 30_000)).mockResolvedValueOnce(ok('t2'))
    expect(await getCronAccessToken(log, 'x', f)).toBe('t1')
    expect(await getCronAccessToken(log, 'x', f)).toBe('t2')
  })

  it('does not cache a failed login', async () => {
    const f = vi.fn()
      .mockResolvedValueOnce({ ok: false, status: 503, text: async () => 'Under pressure' })
      .mockResolvedValueOnce(ok('t2'))
    await expect(getCronAccessToken(log, 'x', f)).rejects.toThrow('auth/login 503')
    expect(await getCronAccessToken(log, 'x', f)).toBe('t2')
  })

  it('returns null without credentials', async () => {
    delete process.env.DIRECTUS_SYNC_PASSWORD
    expect(await getCronAccessToken(log, 'x', vi.fn())).toBeNull()
  })
})
