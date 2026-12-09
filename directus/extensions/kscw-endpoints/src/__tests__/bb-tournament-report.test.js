import { describe, it, expect } from 'vitest'
import { reportStatus, parseRecipients, reportDue, buildReport } from '../bb-tournament-report.js'

describe('reportStatus', () => {
  it.each([
    [{ on_list: true, last_result: 'unconfirmed' }, 'registered'],
    [{ on_list: false, last_result: 'full' }, 'full'],
    [{ on_list: false, last_result: 'not_offered' }, 'not_offered'],
    [{ on_list: false, last_result: 'unconfirmed' }, 'check'],
    [{ on_list: false, last_result: null, registration_open: true }, 'waiting'],
    [{ on_list: false, last_result: 'dry_run', registration_open: false }, 'not_open'],
  ])('%o → %s', (row, want) => expect(reportStatus(row)).toBe(want))
})

describe('parseRecipients', () => {
  it('keeps valid addresses, once, lower case', () => {
    expect(parseRecipients('A@x.ch, a@x.ch; b@y.org nope')).toEqual(['a@x.ch', 'b@y.org'])
  })
})

describe('reportDue', () => {
  const at = '2026-12-16T17:32:00Z'
  const now = new Date('2026-12-16T17:33:00Z')
  it('is due once the time passed and it was not sent for this time', () => {
    expect(reportDue({ report_to: 'a@x.ch', report_at: at, report_sent_at: null }, now)).toBe(true)
    expect(reportDue({ report_to: 'a@x.ch', report_at: at, report_sent_at: '2026-12-16T17:32:30Z' }, now)).toBe(false)
    expect(reportDue({ report_to: 'a@x.ch', report_at: at, report_sent_at: '2026-12-09T10:00:00Z' }, now)).toBe(true)
    expect(reportDue({ report_to: 'a@x.ch', report_at: at }, new Date('2026-12-16T17:31:00Z'))).toBe(false)
    expect(reportDue({ report_to: null, report_at: at }, now)).toBe(false)
  })
})

describe('buildReport', () => {
  it('counts and lists every pick', () => {
    const r = buildReport([
      { team_name: 'MU10', date: '2027-02-07', host_club: 'BC Wetzikon', on_list: true },
      { team_name: 'DU12', date: '2027-01-24', host_club: 'Zug <Basket>', on_list: false, last_result: 'full' },
    ], new Date('2026-12-16T17:32:00Z'))
    expect(r.subject).toBe('Tournament registrations: 1 registered, 1 full, 0 to check, 0 not registered yet')
    expect(r.text).toContain('07.02.2027  BC Wetzikon  MU10: Registered')
    expect(r.html).toContain('Zug &lt;Basket&gt;')
  })
})
