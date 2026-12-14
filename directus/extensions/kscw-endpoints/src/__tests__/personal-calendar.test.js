import { describe, it, expect } from 'vitest'
import { normalizeFeedUrl, isPrivateIp, looksLikeClub, parseBusyBlocks, parseSettings, providerOf, zurichWall } from '../personal-calendar.js'

const VTZ = `BEGIN:VTIMEZONE
TZID:Europe/Zurich
BEGIN:STANDARD
DTSTART:19701025T030000
RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU
TZOFFSETFROM:+0200
TZOFFSETTO:+0100
END:STANDARD
BEGIN:DAYLIGHT
DTSTART:19700329T020000
RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU
TZOFFSETFROM:+0100
TZOFFSETTO:+0200
END:DAYLIGHT
END:VTIMEZONE`
const cal = (...events) => ['BEGIN:VCALENDAR', 'VERSION:2.0', VTZ, ...events, 'END:VCALENDAR'].join('\r\n')
const ev = (lines) => ['BEGIN:VEVENT', ...lines, 'END:VEVENT'].join('\r\n')
const from = new Date('2026-12-14T00:00:00Z')
const iso = (blocks) => blocks.map((b) => [b.starts_at.toISOString(), b.ends_at.toISOString(), b.all_day])

describe('normalizeFeedUrl', () => {
  it('accepts https and webcal, refuses the rest', () => {
    expect(normalizeFeedUrl('webcal://p01-caldav.icloud.com/published/2/abc')).toBe('https://p01-caldav.icloud.com/published/2/abc')
    expect(normalizeFeedUrl(' https://calendar.google.com/calendar/ical/x/private-y/basic.ics ')).toContain('calendar.google.com')
    expect(normalizeFeedUrl('http://calendar.google.com/x.ics')).toBe(null)
    expect(normalizeFeedUrl('https://user:pw@example.com/x.ics')).toBe(null)
    expect(normalizeFeedUrl('https://10.0.0.5/x.ics')).toBe(null)
    expect(normalizeFeedUrl('https://directus.kscw.ch/kscw/ical/me?token=x')).toBe(null)
    expect(normalizeFeedUrl('file:///etc/passwd')).toBe(null)
    expect(normalizeFeedUrl('')).toBe(null)
  })
  it('names the provider', () => {
    expect(providerOf('https://calendar.google.com/x')).toBe('google')
    expect(providerOf('https://p01-caldav.icloud.com/x')).toBe('icloud')
    expect(providerOf('https://outlook.office365.com/owa/calendar/x/reachcalendar.ics')).toBe('outlook')
    expect(providerOf('https://example.org/x')).toBe('other')
  })
})

describe('isPrivateIp', () => {
  it.each(['127.0.0.1', '10.1.2.3', '172.20.0.1', '192.168.1.1', '169.254.169.254', '100.64.1.1', '::1', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1', '0.0.0.0'])('%s is private', (ip) => {
    expect(isPrivateIp(ip)).toBe(true)
  })
  it.each(['8.8.8.8', '142.250.1.1', '2a00:1450::1'])('%s is public', (ip) => {
    expect(isPrivateIp(ip)).toBe(false)
  })
})

describe('looksLikeClub', () => {
  it('club words, stems and own team names', () => {
    expect(looksLikeClub('Game')).toBe(true)
    expect(looksLikeClub('Spiel gegen Volero')).toBe(true)
    expect(looksLikeClub('Volleyballtraining')).toBe(true)
    expect(looksLikeClub('Match à Lausanne')).toBe(true)
    expect(looksLikeClub('Entraînement')).toBe(true)
    expect(looksLikeClub('H3 auswärts', ['H3'])).toBe(true)
    expect(looksLikeClub('Herren 3', ['Herren 3'])).toBe(true)
  })
  it('everything else is a real appointment', () => {
    expect(looksLikeClub('Schauspielhaus')).toBe(false)
    expect(looksLikeClub('Zahnarzt')).toBe(false)
    expect(looksLikeClub('Dinner with Anna')).toBe(false)
    expect(looksLikeClub('H34 Bus', ['H3'])).toBe(false)
    expect(looksLikeClub('')).toBe(false)
  })
})

describe('parseBusyBlocks', () => {
  it('expands repeats with a skipped and a moved date, in Zurich time', () => {
    const text = cal(
      ev(['UID:a1', 'SUMMARY:Choir', 'DTSTART;TZID=Europe/Zurich:20261215T190000', 'DTEND;TZID=Europe/Zurich:20261215T210000',
        'RRULE:FREQ=WEEKLY;COUNT=4', 'EXDATE;TZID=Europe/Zurich:20261222T190000']),
      ev(['UID:a1', 'RECURRENCE-ID;TZID=Europe/Zurich:20261229T190000', 'SUMMARY:Choir',
        'DTSTART;TZID=Europe/Zurich:20261229T200000', 'DTEND;TZID=Europe/Zurich:20261229T220000']),
    )
    expect(iso(parseBusyBlocks(text, { from }))).toEqual([
      ['2026-12-15T18:00:00.000Z', '2026-12-15T20:00:00.000Z', false],
      ['2026-12-29T19:00:00.000Z', '2026-12-29T21:00:00.000Z', false],
      ['2027-01-05T18:00:00.000Z', '2027-01-05T20:00:00.000Z', false],
    ])
  })

  it('all-day and floating times are Zurich wall time', () => {
    const text = cal(
      ev(['UID:b', 'SUMMARY:Xmas', 'DTSTART;VALUE=DATE:20261224', 'DTEND;VALUE=DATE:20261226']),
      ev(['UID:c', 'SUMMARY:Dentist', 'DTSTART:20261216T180000', 'DTEND:20261216T190000']),
    )
    expect(iso(parseBusyBlocks(text, { from }))).toEqual([
      ['2026-12-23T23:00:00.000Z', '2026-12-25T23:00:00.000Z', true],
      ['2026-12-16T17:00:00.000Z', '2026-12-16T18:00:00.000Z', false],
    ])
  })

  it('drops the club itself, cancelled, free, zero-length and out-of-window entries', () => {
    const text = cal(
      ev(['UID:123@kscw.ch', 'SUMMARY:Friendly', 'DTSTART:20261216T180000Z', 'DTEND:20261216T200000Z']),
      ev(['UID:g', 'SUMMARY:Game', 'DTSTART;VALUE=DATE:20261212', 'DTEND;VALUE=DATE:20261213']),
      ev(['UID:x', 'SUMMARY:Party', 'STATUS:CANCELLED', 'DTSTART:20261216T180000Z', 'DTEND:20261216T200000Z']),
      ev(['UID:f', 'SUMMARY:Maybe lunch', 'TRANSP:TRANSPARENT', 'DTSTART:20261216T110000Z', 'DTEND:20261216T120000Z']),
      ev(['UID:r', 'SUMMARY:Call mum', 'DTSTART:20261216T110000Z']),
      ev(['UID:o', 'SUMMARY:Old', 'DTSTART:20261201T110000Z', 'DTEND:20261201T120000Z']),
      ev(['UID:l', 'SUMMARY:Later', 'DTSTART:20270401T110000Z', 'DTEND:20270401T120000Z']),
      ev(['UID:k', 'SUMMARY:Holiday', 'TRANSP:TRANSPARENT', 'DTSTART;VALUE=DATE:20261231', 'DTEND;VALUE=DATE:20270101']),
    )
    expect(iso(parseBusyBlocks(text, { from }))).toEqual([['2026-12-30T23:00:00.000Z', '2026-12-31T23:00:00.000Z', true]])
  })

  it('refuses something that is not a calendar', () => {
    expect(() => parseBusyBlocks('<html>login</html>', { from })).toThrow('not_calendar')
  })

  it('zurichWall handles summer time', () => {
    expect(zurichWall(2027, 7, 1, 19, 0).toISOString()).toBe('2027-07-01T17:00:00.000Z')
  })
})

describe('parseSettings', () => {
  it('validates each field', () => {
    expect(parseSettings({ all_day_status: 'declined', buffer_minutes: 30, affects: ['games'] }))
      .toEqual({ all_day_status: 'declined', buffer_minutes: 30, affects: '["games"]' })
    expect(parseSettings({ overlap_status: 'confirmed' })).toBe(null)
    expect(parseSettings({ buffer_minutes: 999 })).toBe(null)
    expect(parseSettings({ affects: ['parties'] })).toBe(null)
    expect(parseSettings({ enabled: 'yes' })).toBe(null)
  })
})
