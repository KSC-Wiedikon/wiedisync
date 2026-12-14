import { describe, it, expect } from 'vitest'
import { wantedStatus, planCalendarRsvp, activitiesQuery, conflictVars } from '../calendar-rsvp.js'

const d = (s) => new Date(s)
// Training Tue 15.12.2026 19:00–21:00 Zurich (CET = UTC+1)
const training = {
  activity_type: 'training', activity_id: '7', affects_key: 'trainings',
  starts_at: d('2026-12-15T18:00:00Z'), ends_at: d('2026-12-15T20:00:00Z'),
  day_start: d('2026-12-14T23:00:00Z'), day_end: d('2026-12-15T23:00:00Z'),
  deadline: d('2026-12-15T12:00:00Z'), capped: false, is_staff: false, team_name: 'H3',
  part_id: null, part_status: null, auto_by_calendar: false,
}
const act = { startsAt: training.starts_at, endsAt: training.ends_at, dayStart: training.day_start, dayEnd: training.day_end }
const rules = { allDayStatus: 'tentative', overlapStatus: 'declined', bufferMinutes: 60 }
const cal = { enabled: true, url_enc: 'v1:x', all_day_status: 'tentative', overlap_status: 'declined', buffer_minutes: 60, affects: ['trainings', 'games', 'events'] }
const now = d('2026-12-14T10:00:00Z')
const timed = (s, e) => ({ startsAt: d(s), endsAt: d(e), allDay: false })

describe('wantedStatus', () => {
  it('overlap → the overlap rule', () => {
    expect(wantedStatus(act, [timed('2026-12-15T17:30:00Z', '2026-12-15T18:30:00Z')], rules)).toBe('declined')
  })
  it('ends 30 min before the start → Maybe (buffer)', () => {
    expect(wantedStatus(act, [timed('2026-12-15T16:30:00Z', '2026-12-15T17:30:00Z')], rules)).toBe('tentative')
  })
  it('ends exactly at the start → only near, not an overlap', () => {
    expect(wantedStatus(act, [timed('2026-12-15T17:00:00Z', '2026-12-15T18:00:00Z')], rules)).toBe('tentative')
  })
  it('two hours away → nothing; no buffer → nothing', () => {
    const b = [timed('2026-12-15T14:00:00Z', '2026-12-15T16:00:00Z')]
    expect(wantedStatus(act, b, rules)).toBe(null)
    expect(wantedStatus(act, [timed('2026-12-15T16:30:00Z', '2026-12-15T17:30:00Z')], { ...rules, bufferMinutes: 0 })).toBe(null)
  })
  it('all-day entry on the day → the all-day rule; the day before → nothing', () => {
    const allDay = (s, e) => ({ startsAt: d(s), endsAt: d(e), allDay: true })
    expect(wantedStatus(act, [allDay('2026-12-14T23:00:00Z', '2026-12-15T23:00:00Z')], rules)).toBe('tentative')
    expect(wantedStatus(act, [allDay('2026-12-13T23:00:00Z', '2026-12-14T23:00:00Z')], rules)).toBe(null)
  })
  it('No wins over Maybe', () => {
    const b = [timed('2026-12-15T16:30:00Z', '2026-12-15T17:30:00Z'), timed('2026-12-15T19:00:00Z', '2026-12-15T19:30:00Z')]
    expect(wantedStatus(act, b, rules)).toBe('declined')
  })
})

describe('planCalendarRsvp', () => {
  const clash = [timed('2026-12-15T18:30:00Z', '2026-12-15T19:00:00Z')]

  it('no answer + open deadline → the calendar answers', () => {
    const p = planCalendarRsvp([training], clash, cal, now)
    expect(p.inserts).toEqual([{ act: training, status: 'declined' }])
    expect(p.conflicts).toEqual([])
  })

  it('deadline passed → never writes, alerts instead', () => {
    const p = planCalendarRsvp([training], clash, cal, d('2026-12-15T13:00:00Z'))
    expect(p.inserts).toEqual([])
    expect(p.conflicts).toEqual([{ act: training, wanted: 'declined', reason: 'deadline' }])
  })

  it('an own Yes is never changed — alert', () => {
    const a = { ...training, part_id: 5, part_status: 'confirmed' }
    const p = planCalendarRsvp([a], clash, cal, now)
    expect(p.inserts).toEqual([])
    expect(p.deletes).toEqual([])
    expect(p.conflicts[0].reason).toBe('answered')
  })

  it('own No or own Maybe vs a Maybe clash → nothing to say', () => {
    const near = [timed('2026-12-15T16:30:00Z', '2026-12-15T17:30:00Z')]
    expect(planCalendarRsvp([{ ...training, part_id: 5, part_status: 'declined' }], clash, cal, now).conflicts).toEqual([])
    expect(planCalendarRsvp([{ ...training, part_id: 5, part_status: 'tentative' }], near, cal, now).conflicts).toEqual([])
  })

  it('a Maybe on a training with a seat limit → alert, not a seat', () => {
    const near = [timed('2026-12-15T16:30:00Z', '2026-12-15T17:30:00Z')]
    const p = planCalendarRsvp([{ ...training, capped: true }], near, cal, now)
    expect(p.inserts).toEqual([])
    expect(p.conflicts[0].reason).toBe('capacity')
  })

  it('own calendar row: entry gone → removed; rule changed → replaced; after deadline → kept', () => {
    const mine = { ...training, part_id: 9, part_status: 'declined', auto_by_calendar: true }
    expect(planCalendarRsvp([mine], [], cal, now).deletes).toEqual([9])
    const near = [timed('2026-12-15T16:30:00Z', '2026-12-15T17:30:00Z')]
    const p = planCalendarRsvp([mine], near, cal, now)
    expect(p.deletes).toEqual([9])
    expect(p.inserts).toEqual([{ act: mine, status: 'tentative' }])
    expect(planCalendarRsvp([mine], [], cal, d('2026-12-15T13:00:00Z')).deletes).toEqual([])
    expect(planCalendarRsvp([mine], clash, cal, now)).toEqual({ inserts: [], deletes: [], conflicts: [] })
  })

  it('paused or disconnected → takes its own answers back, nothing else', () => {
    const mine = { ...training, part_id: 9, part_status: 'declined', auto_by_calendar: true }
    expect(planCalendarRsvp([mine, training], clash, { ...cal, enabled: false }, now))
      .toEqual({ inserts: [], deletes: [9], conflicts: [] })
    expect(planCalendarRsvp([mine], clash, { ...cal, url_enc: '' }, now).deletes).toEqual([9])
    expect(planCalendarRsvp([mine], clash, null, now).deletes).toEqual([9])
  })

  it('activity kinds switched off are ignored', () => {
    expect(planCalendarRsvp([training], clash, { ...cal, affects: ['games'] }, now).inserts).toEqual([])
  })
})

describe('activitiesQuery / conflictVars', () => {
  const h = {
    gameSquadJoin: 'JOIN game_squad mt ON mt.game = g.id',
    eventEligibilitySql: (e, m) => `eligible(${e}, ${m})`,
    eventStaffOnlySql: (e, m) => `staff_only(${e}, ${m})`,
    effectiveDeadlineSql: (col, start) => `deadline(${col}, ${start})`,
  }
  it('uses the shared helpers and only whole-activity answers', () => {
    const sql = activitiesQuery(h)
    expect(sql).toContain('JOIN game_squad mt ON mt.game = g.id')
    expect(sql).toContain('eligible(e.id, p.member)')
    expect(sql).toContain('staff_only(e.id, p.member)')
    expect(sql).toContain('pa.session_id IS NULL')
    expect(sql).toContain("e.participation_mode = 'whole'")
  })
  it('game time is shown without the warm-up', () => {
    const game = { activity_type: 'game', starts_at: d('2026-12-12T18:15:00Z'), home_team: 'KSC Wiedikon H3', away_team: 'VBC Züri' }
    expect(conflictVars(game)).toEqual({ what: 'KSC Wiedikon H3 – VBC Züri', date: '12.12.2026 20:00' })
    expect(conflictVars(training)).toEqual({ what: 'H3', date: '15.12.2026 19:00' })
  })
})
