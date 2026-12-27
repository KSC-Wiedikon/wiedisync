import { describe, it, expect, vi } from 'vitest'
import { isLeakedPassword } from '../password-check.js'

// SHA-1 of "password": 5BAA6 1E4C9B93F3F0682250B6CF8331B7EE68FD8
const reply = (text, ok = true) => vi.fn(async () => ({ ok, text: async () => text }))

describe('isLeakedPassword', () => {
  it('finds a listed password and sends only the hash prefix', async () => {
    const f = reply('0018A45C4D1DEF81644B54AB7F969B88D65:1\r\n1E4C9B93F3F0682250B6CF8331B7EE68FD8:52256179\r\n')
    expect(await isLeakedPassword('password', f)).toBe(true)
    expect(f.mock.calls[0][0]).toBe('https://api.pwnedpasswords.com/range/5BAA6')
  })
  it('ignores padding rows and unlisted passwords', async () => {
    expect(await isLeakedPassword('password', reply('1E4C9B93F3F0682250B6CF8331B7EE68FD8:0'))).toBe(false)
    expect(await isLeakedPassword('password', reply('0018A45C4D1DEF81644B54AB7F969B88D65:9'))).toBe(false)
  })
  it('never blocks when the service is down', async () => {
    expect(await isLeakedPassword('password', reply('', false))).toBe(false)
    expect(await isLeakedPassword('password', vi.fn(async () => { throw new Error('offline') }))).toBe(false)
  })
})
