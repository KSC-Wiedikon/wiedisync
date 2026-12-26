import { describe, it, expect } from 'vitest'
import { isDeadlineRefusal } from './rsvpError'

describe('isDeadlineRefusal', () => {
  it('recognises the server refusal by message or by code in the cause', () => {
    expect(isDeadlineRefusal(new Error('The deadline to answer has passed'))).toBe(true)
    const e = new Error('Forbidden') as Error & { cause?: unknown }
    e.cause = { errors: [{ message: 'x', extensions: { code: 'RSVP_DEADLINE_PASSED' } }] }
    expect(isDeadlineRefusal(e)).toBe(true)
  })
  it('does not match other failures', () => {
    expect(isDeadlineRefusal(new Error('Failed to fetch'))).toBe(false)
    expect(isDeadlineRefusal(null)).toBe(false)
  })
})
