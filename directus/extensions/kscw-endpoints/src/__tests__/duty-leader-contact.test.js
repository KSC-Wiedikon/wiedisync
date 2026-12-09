/**
 * Duty emergency banner — "I'll be late" / "I can't come" + note. Only a first
 * press or a new status/note may alert anyone again.
 */
import { describe, it, expect } from 'vitest'
import { mergeAlert } from '../duty-leader-contact.js'

describe('mergeAlert', () => {
  it('first plain press alerts', () => {
    expect(mergeAlert(undefined, null, '')).toEqual({ status: null, note: null, changed: true })
  })
  it('a repeated plain press is silent', () => {
    expect(mergeAlert({ at: 'x' }, null, '').changed).toBe(false)
  })
  it('a status after the plain press alerts again', () => {
    expect(mergeAlert({ at: 'x' }, 'late', 'Train late')).toEqual({ status: 'late', note: 'Train late', changed: true })
  })
  it('the same status and note twice is silent', () => {
    expect(mergeAlert({ status: 'late', note: 'Train late' }, 'late', 'Train late').changed).toBe(false)
  })
  it('switching late to absent alerts and keeps the note', () => {
    expect(mergeAlert({ status: 'late', note: 'Train late' }, 'absent', '')).toEqual({ status: 'absent', note: 'Train late', changed: true })
  })
  it('a plain press never clears an earlier status', () => {
    expect(mergeAlert({ status: 'absent', note: 'Sick' }, null, '')).toEqual({ status: 'absent', note: 'Sick', changed: false })
  })
})
