import { describe, expect, it } from 'vitest'
import { bulkKey, bulkSkipReason, planBulkRsvp, type BulkRsvpItem } from './bulkRsvp'

const NOW = new Date('2026-12-18T12:00:00Z')
const FUTURE = '2026-12-25'
const PAST = '2026-12-01'

function item(over: Partial<BulkRsvpItem> = {}): BulkRsvpItem {
  return {
    key: bulkKey('training', 1),
    activityType: 'training',
    activityId: '1',
    respondBy: '',
    activityTime: '19:00',
    open: true,
    canAnswer: true,
    perSession: false,
    formSignupOnly: false,
    allowMaybe: true,
    requireNote: false,
    isStaff: false,
    existing: null,
    ...over,
  }
}

describe('bulkSkipReason', () => {
  it('writes a fresh answer on an open activity with no deadline', () => {
    expect(bulkSkipReason(item(), 'confirmed', '', NOW)).toBeNull()
  })

  it('skips closed (cancelled / played) and not-allowed items first', () => {
    expect(bulkSkipReason(item({ open: false }), 'confirmed', '', NOW)).toBe('closed')
    expect(bulkSkipReason(item({ canAnswer: false }), 'confirmed', '', NOW)).toBe('notAllowed')
  })

  it('skips per-session and form-only events', () => {
    expect(bulkSkipReason(item({ perSession: true }), 'confirmed', '', NOW)).toBe('perSession')
    expect(bulkSkipReason(item({ formSignupOnly: true }), 'confirmed', '', NOW)).toBe('formSignup')
  })

  it('reports unchanged when the row already holds the answer and no note is typed', () => {
    const existing = { id: '9', status: 'confirmed' as const, note: '', promoted_at: null }
    expect(bulkSkipReason(item({ existing }), 'confirmed', '', NOW)).toBe('unchanged')
    // a typed, different note is a real change
    expect(bulkSkipReason(item({ existing }), 'confirmed', 'late', NOW)).toBeNull()
  })

  it('refuses Maybe where the event turns it off', () => {
    expect(bulkSkipReason(item({ allowMaybe: false }), 'tentative', '', NOW)).toBe('maybeOff')
    expect(bulkSkipReason(item({ allowMaybe: false }), 'confirmed', '', NOW)).toBeNull()
  })

  it('needs a note for Maybe or No when the event requires one, counting the saved note', () => {
    const it1 = item({ requireNote: true })
    expect(bulkSkipReason(it1, 'declined', '', NOW)).toBe('noteRequired')
    expect(bulkSkipReason(it1, 'declined', 'sick', NOW)).toBeNull()
    const saved = item({ requireNote: true, existing: { id: '3', status: 'tentative', note: 'Maybe later', promoted_at: null } })
    expect(bulkSkipReason(saved, 'declined', '', NOW)).toBeNull()
    expect(bulkSkipReason(it1, 'confirmed', '', NOW)).toBeNull()
  })

  it('locks every answer after the deadline', () => {
    const late = item({ respondBy: PAST })
    expect(bulkSkipReason(late, 'confirmed', '', NOW)).toBe('deadline')
    expect(bulkSkipReason(late, 'declined', '', NOW)).toBe('deadline')
    expect(bulkSkipReason(item({ respondBy: FUTURE }), 'confirmed', '', NOW)).toBeNull()
  })

  it('lets a waitlisted member decline after the deadline, as the card does', () => {
    const waitlisted = item({
      respondBy: PAST,
      existing: { id: '5', status: 'waitlisted', note: '', promoted_at: null },
    })
    expect(bulkSkipReason(waitlisted, 'declined', '', NOW)).toBeNull()
    expect(bulkSkipReason(waitlisted, 'confirmed', '', NOW)).toBe('deadline')
  })
})

describe('planBulkRsvp', () => {
  it('splits picked items into writes and skips, keeping the reasons', () => {
    const open = item({ key: bulkKey('game', '1'), activityType: 'game', activityId: '1' })
    const closed = item({ key: bulkKey('game', 2), activityType: 'game', activityId: '2', open: false })
    const late = item({ key: bulkKey('training', 3), activityId: '3', respondBy: PAST })
    const plan = planBulkRsvp([open, closed, late], 'confirmed', '', NOW)
    expect(plan.writes.map((i) => i.key)).toEqual([open.key])
    expect(plan.skipped.map((s) => s.reason)).toEqual(['closed', 'deadline'])
  })
})
