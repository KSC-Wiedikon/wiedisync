import { describe, it, expect, vi } from 'vitest'
import { createFailedLoginLimiter, registerLoginGuard } from '../login-guard.js'
import { passwordCheck } from '../../../kscw-endpoints/src/password-check.js'

const post = (ip) => ({ method: 'POST', headers: { 'cf-connecting-ip': ip } })
function call(limiter, req) {
  const res = { set: vi.fn(), status: vi.fn(() => res), json: vi.fn(() => res) }
  const next = vi.fn()
  limiter.middleware(req, res, next)
  return next.mock.calls.length ? 'next' : res.status.mock.calls[0][0]
}

describe('failed sign-ins per address', () => {
  it('blocks the address after max failures, nobody else, and only for the window', () => {
    let t = 0
    const limiter = createFailedLoginLimiter({ max: 3, windowMs: 1000, now: () => t })
    for (let i = 0; i < 2; i++) limiter.failed('203.0.113.1')
    expect(call(limiter, post('203.0.113.1'))).toBe('next')
    limiter.failed('203.0.113.1')
    expect(call(limiter, post('203.0.113.1'))).toBe(429)
    expect(call(limiter, post('203.0.113.2'))).toBe('next')
    expect(call(limiter, { ...post('203.0.113.1'), method: 'GET' })).toBe('next')
    t = 1000
    expect(call(limiter, post('203.0.113.1'))).toBe('next')
  })
})

function setup(env = {}, member = null) {
  const filters = {}
  registerLoginGuard(
    { init: () => {}, action: () => {}, filter: (ev, fn) => { filters[ev] = fn } },
    { env, log: { info: () => {} } },
  )
  const chain = { where: () => chain, select: () => chain, first: async () => member }
  const jwt = (payload, meta = { type: 'login', user: 'u' }) =>
    filters['auth.jwt'](payload, meta, { database: () => chain })
  return { filters, jwt }
}

describe('sign-in without an address (WebSocket)', () => {
  it('is refused, but an endpoint re-checking a password passes', () => {
    const { filters } = setup()
    expect(() => filters['auth.login']({ email: 'a' }, {}, { accountability: null })).toThrow()
    expect(filters['auth.login']({ email: 'a' }, {}, { accountability: { ip: '1' } })).toEqual({ email: 'a' })
    expect(passwordCheck.run(true, () => filters['auth.login']({ email: 'a' }, {}, { accountability: null }))).toEqual({ email: 'a' })
  })
})

describe('ADMIN_PASSKEY_REQUIRED', () => {
  it('is off unless set to on', () => {
    expect(setup().filters['auth.jwt']).toBeUndefined()
    expect(setup({ ADMIN_PASSKEY_REQUIRED: 'off' }).filters['auth.jwt']).toBeUndefined()
  })
  it('refuses a password sign-in for admins only', async () => {
    const on = { ADMIN_PASSKEY_REQUIRED: 'on' }
    await expect(setup(on, { role: ['user', 'superuser'] }).jwt({ admin_access: true })).rejects.toMatchObject({ code: 'PASSKEY_REQUIRED' })
    await expect(setup(on, { role: ['vb_admin'] }).jwt({ admin_access: false })).rejects.toMatchObject({ status: 403 })
    const token = { admin_access: false }
    expect(await setup(on, { role: ['user', 'coach'] }).jwt(token)).toBe(token)
    // Service account: admin without a member row.
    const service = { admin_access: true }
    expect(await setup(on, undefined).jwt(service)).toBe(service)
    // A passkey session comes in as a refresh; a password re-check is not a sign-in.
    const admin = setup(on, { role: ['admin'] })
    expect(await admin.jwt(service, { type: 'refresh', user: 'u' })).toBe(service)
    expect(await passwordCheck.run(true, () => admin.jwt(service))).toBe(service)
  })
})
