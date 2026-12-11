import { describe, it, expect } from 'vitest'
import { lateRsvpRefused, deadlineQuery } from '../rsvp-deadline.js'

const now = new Date('2026-12-11T08:00:00Z')
const past = new Date('2026-12-08T19:00:00Z')
const future = new Date('2026-12-12T19:00:00Z')

describe('lateRsvpRefused', () => {
  it('allows anything before the deadline or without one', () => {
    expect(lateRsvpRefused({ status: 'declined' }, 'confirmed', future, now)).toBe(false)
    expect(lateRsvpRefused(null, 'confirmed', null, now)).toBe(false)
  })
  it('refuses a first answer and a status change after the deadline', () => {
    expect(lateRsvpRefused(null, 'confirmed', past, now)).toBe(true)
    expect(lateRsvpRefused({ status: 'declined' }, 'confirmed', past, now)).toBe(true)
    expect(lateRsvpRefused({ status: 'confirmed' }, 'declined', past, now)).toBe(true)
  })
  it('allows note / +1 writes that keep the status', () => {
    expect(lateRsvpRefused({ status: 'confirmed' }, undefined, past, now)).toBe(false)
    expect(lateRsvpRefused({ status: 'confirmed' }, 'confirmed', past, now)).toBe(false)
  })
  it('lets the waiting list hand back its seat (migration 438)', () => {
    expect(lateRsvpRefused({ status: 'waitlisted' }, 'declined', past, now)).toBe(false)
    expect(lateRsvpRefused({ status: 'confirmed', promoted_at: '2026-12-09T10:00:00Z' }, 'declined', past, now)).toBe(false)
    expect(lateRsvpRefused({ status: 'confirmed', promoted_at: '2026-12-01T10:00:00Z' }, 'declined', past, now)).toBe(true)
    expect(lateRsvpRefused({ status: 'waitlisted' }, 'confirmed', past, now)).toBe(true)
  })
})

describe('deadlineQuery', () => {
  const eff = (c, s) => `EFF(${c},${s})`
  it('uses each table and its start column', () => {
    expect(deadlineQuery(eff, 'training')).toContain('EFF(respond_by,start_time) AS d FROM trainings')
    expect(deadlineQuery(eff, 'game')).toContain('EFF(respond_by,"time") AS d FROM games')
    expect(deadlineQuery(eff, 'event')).toContain('FROM events')
    expect(deadlineQuery(eff, 'other')).toBeNull()
  })
})
