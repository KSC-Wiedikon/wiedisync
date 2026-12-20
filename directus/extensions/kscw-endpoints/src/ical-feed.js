/**
 * iCal Feed — ported from ical_feed_lib.js
 * GET /kscw/ical — all sports
 * GET /kscw/ical/volleyball — volleyball only
 * GET /kscw/ical/basketball — basketball only
 * GET /kscw/ical/me?token=… — personal: the member's own teams, resolved per request
 * Query: ?source=games-home,trainings,events,closures,hall&team=1,2,3
 */

import { randomBytes } from 'node:crypto'
import { writeUserLog } from './activity-log.js'
import { seasonStartDate } from './season.js'
import { publicEventsScope } from './public-events.js'
import { isTournamentLeague } from './tournament.js'

// Frontend app base for the "view roster" deep-link on duty events. Overridable
// per environment; defaults to prod.
const APP_BASE = (process.env.PUBLIC_APP_URL || 'https://wiedisync.kscw.ch').replace(/\/$/, '')

// Duty roles → assigned-member FK on `games`, with the German label shown in the
// calendar and whether the role grants roster access (only the SCORER roles do).
const DUTY_ROLES = [
  { member: 'scorer_member', label: 'Schreiben', roster: true },
  { member: 'scoreboard_member', label: 'Tafel', roster: false },
  { member: 'scorer_scoreboard_member', label: 'Schreiben/Tafel', roster: true },
  { member: 'referee_member', label: 'Schiedsrichter', roster: false },
  { member: 'bb_scorer_member', label: 'Anschreiben', roster: true },
  { member: 'bb_timekeeper_member', label: 'Zeitnehmen', roster: false },
  { member: 'bb_24s_official', label: '24-Sekunden', roster: false },
]

const newIcalToken = () => randomBytes(24).toString('hex') // 48 hex chars (≤ varchar(64))

const pad = (n) => String(n).padStart(2, '0')
const fmtUTC = (d) => `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`
// Normalize date: Date objects → YYYY-MM-DD string, then strip dashes
const toISO = (v) => v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10)
const fmtDate = (s) => toISO(s).replace(/-/g, '')
const isoDate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const fmtLocal = (d, t) => { const [h, m] = String(t).split(':'); return fmtDate(d) + 'T' + pad(+h) + pad(+m) + '00' }
const fmtOff = (d, t, off) => { const [h, m] = String(t).split(':'); return fmtDate(d) + 'T' + pad(+h + off) + pad(+m) + '00' }
const esc = (s) => String(s || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n')

// Convert a UTC-stored timestamptz value to a Zurich-local iCal datetime string (YYYYMMDDTHHMMSS).
// Used for events path only — games/trainings/hall-events use TZ-naive date+time columns via fmtLocal.
function toZurichICSLocal(input) {
  const d = input instanceof Date ? input : new Date(input)
  if (Number.isNaN(d.getTime())) return ''
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Zurich',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
  }).formatToParts(d)
  const g = (t) => parts.find((x) => x.type === t).value
  return `${g('year')}${g('month')}${g('day')}T${g('hour')}${g('minute')}${g('second')}`
}

function nextDay(dateStr) {
  const d = new Date(dateStr); d.setDate(d.getDate() + 1); return isoDate(d)
}

// Today in Zurich (YYYY-MM-DD) — the container clock is UTC, so deriving the
// calendar date from it would roll over an hour or two early in winter.
const zurichToday = () => new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Zurich', year: 'numeric', month: '2-digit', day: '2-digit',
}).format(new Date())

/**
 * Date floor for every feed source: the current season only. A subscribed
 * calendar is a live view, not an archive — without this it accumulated every
 * game, training and (the reason this exists) every duty assignment the member
 * had ever been given, so last season's duties kept reappearing in their
 * calendar app. The in-app calendar keeps full history; this bounds the feed.
 *
 * Between the Jun 1 season cutover and Sep 1 the season start is still in the
 * future, so the floor is the EARLIER of (season start, today) — flooring at
 * Sep 1 alone would blank out June–August's fixtures for three months.
 */
export function feedFloor(today = zurichToday()) {
  // `${today}T12:00:00Z` keeps the Zurich date stable when season.js converts
  // back — midnight would be the previous day in UTC-negative offsets.
  const seasonStart = seasonStartDate(new Date(`${today}T12:00:00Z`))
  return seasonStart < today ? seasonStart : today
}

// Zurich calendar date (YYYY-MM-DD) for a timestamptz instant. All-day events are
// stored at the Zurich-midnight boundary (e.g. 22:00Z = 00:00 the next day in summer),
// so the raw UTC date (toISO) is a day early. Mirrors the frontend toZurichDateString.
// Safe for plain date strings too — a midnight-UTC date never crosses the Zurich boundary.
function toZurichDate(input) {
  const d = input instanceof Date ? input : new Date(input)
  if (Number.isNaN(d.getTime())) return toISO(input)
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Zurich', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(d)
}

/**
 * One all-day VEVENT for a team's tournament day: the league as the title, every match
 * with its kick-off (and score once played) in the description, the venue(s) as LOCATION.
 * The UID is per team and day, so a subscribed calendar updates the one entry in place.
 */
export function tournamentDayEvent({ team, date, games }, { now, hallById = {} }) {
  const sorted = [...games].sort((a, b) => String(a.time || '').localeCompare(String(b.time || '')))
  const first = sorted[0]
  const ours = first.type === 'home' ? first.home_team : first.away_team
  const leagues = [...new Set(sorted.map((g) => g.league).filter(Boolean))]
  const title = `${ours || 'KSC Wiedikon'} – ${leagues.join(' / ') || 'Turnier'}`

  const venues = []
  for (const g of sorted) {
    let venue = g.hall ? hallById[g.hall] : null
    if (!venue && g.away_hall_json) {
      venue = g.away_hall_json
      if (typeof venue === 'string') { try { venue = JSON.parse(venue) } catch { venue = null } }
    }
    const loc = venue
      ? [venue.name, venue.address, venue.city].map((x) => String(x || '').trim()).filter(Boolean).join(', ')
      : ''
    if (loc && !venues.includes(loc)) venues.push(loc)
  }

  const matchLines = sorted.map((g) => {
    const time = g.time ? String(g.time).slice(0, 5) : '--:--'
    let line = `${time} ${g.home_team || ''} - ${g.away_team || ''}`
    if (g.status === 'completed') line += ` (${g.home_score}:${g.away_score})`
    if (g.status === 'postponed') line += ' [VERSCHOBEN]'
    return line
  })
  const desc = [`Turnier: ${sorted.length} ${sorted.length === 1 ? 'Spiel' : 'Spiele'}`, ...matchLines].join('\n')

  const out = [
    'BEGIN:VEVENT', `UID:tournament-${team ?? 'x'}-${date}@kscw.ch`, `DTSTAMP:${now}`,
    `DTSTART;VALUE=DATE:${fmtDate(date)}`, `DTEND;VALUE=DATE:${fmtDate(nextDay(date))}`,
    `SUMMARY:${esc(title)}`,
  ]
  if (venues.length) out.push(`LOCATION:${esc(venues.join(' / '))}`)
  out.push(`DESCRIPTION:${esc(desc)}`, 'END:VEVENT')
  return out
}

export function registerICalFeed(router, { database, logger }) {
  const log = logger.child({ endpoint: 'ical-feed' })

  /**
   * The member's current teams — player (any guest level), coach and team
   * responsible, active teams only. The same set as the app's own team context
   * (AuthProvider: memberTeamIds ∪ coachTeamIds) and the subscribe modal's picker.
   */
  async function memberTeamIds(memberId) {
    const [player, coach, responsible] = await Promise.all([
      database('member_teams').where('member', memberId).select('team'),
      database('teams_coaches').where('members_id', memberId).select('teams_id'),
      database('teams_responsibles').where('members_id', memberId).select('teams_id'),
    ])
    const ids = [...new Set([
      ...player.map((r) => r.team),
      ...coach.map((r) => r.teams_id),
      ...responsible.map((r) => r.teams_id),
    ].filter((id) => id != null).map(String))]
    if (!ids.length) return []
    const active = await database('teams').whereIn('id', ids).where('active', true).select('id')
    return active.map((r) => String(r.id))
  }

  /**
   * @param {string|null} sportFilter
   * @param {{ personal?: boolean }} [opts] personal = the /ical/me feed: the token
   *   is required and the teams come from the member's current roster, never from
   *   the URL. That is what makes the link permanent — joining a team, coaching
   *   one, the season rollover and call-ups all show up on the next refresh, with
   *   nothing baked into the link that can go stale.
   */
  async function handleFeed(req, res, sportFilter, { personal = false } = {}) {
    try {
      // `source` and `team` accept three shapes, in any mix:
      //   • repeated params   ?source=games-home&source=trainings   (Express → array)
      //   • comma list        ?source=games-home,trainings          (legacy — existing subscriptions)
      //   • the `all` keyword  ?source=all  → every event-type source (games + trainings
      //                        + events). The admin-ish closures/hall stay opt-in by name.
      const toList = (v) => (Array.isArray(v) ? v : v != null ? [v] : [])
        .flatMap((s) => String(s).split(','))
        .map((s) => s.trim())
        .filter(Boolean)

      const ALL_SOURCES = ['games-home', 'games-away', 'trainings', 'events']
      // `duties` is personal (token-scoped) and never part of `all` — it stays
      // opt-in by name so the public team feed can't leak who has which duty.
      const VALID_SOURCES = new Set([...ALL_SOURCES, 'closures', 'hall', 'duties'])
      const requested = toList(req.query.source)
      const resolved = requested.includes('all')
        ? ALL_SOURCES
        : requested.filter((s) => VALID_SOURCES.has(s))
      const sources = resolved.length
        ? Object.fromEntries(resolved.map((s) => [s, true]))
        : personal
          ? Object.fromEntries(ALL_SOURCES.map((s) => [s, true]))
          : { 'games-home': true, 'games-away': true }

      // The subscriber, when the URL carries their personal token.
      const feedToken = String(req.query.token || '').trim()
      const tokenMember = feedToken
        ? await database('members').where('ical_token', feedToken).first('id')
        : null
      if (personal && !tokenMember) {
        // A rotated or mistyped token. An empty 200 would look like a member
        // with nothing on — the silent failure this feed exists to end.
        return res.status(404).type('text/plain').send('Unknown calendar link')
      }

      let teamIds = personal
        ? await memberTeamIds(tokenMember.id)
        : toList(req.query.team).filter((s) => /^\d+$/.test(s))

      // ── Season-rollover follow-through ──────────────────────────────────
      // A subscription URL is PERMANENT and bakes raw team ids, so once the
      // rollover archives those teams and mints new ids the feed matches
      // nothing and every subscriber's calendar silently empties — 200 OK, no
      // error, no expiry, nothing prompting a re-subscribe, and the calendar
      // keeps its old title. This is the only stale team derivation that
      // survives a hard refresh and a re-login, because the cache IS the URL.
      // `team_id` (e.g. vb_12747) is stable across seasons and is the
      // rollover's own idempotency key, so hop each archived id to the active
      // row that shares it. Same device as /public/team/:id (index.js).
      if (!personal && teamIds.length) {
        const requested = await database('teams')
          .whereIn('id', teamIds).select('id', 'active', 'team_id', 'name', 'sport')
        const archived = requested.filter((r) => !r.active)
        if (archived.length) {
          const keys = archived.map((r) => r.team_id).filter(Boolean)
          const successors = keys.length
            ? await database('teams').whereIn('team_id', keys).where('active', true).select('id', 'team_id')
            : []
          const byKey = new Map(successors.map((r) => [r.team_id, String(r.id)]))
          // Fall back to name+sport for the handful of rows with no team_id —
          // the same fallback the rollover itself uses (`name:${team.name}`).
          const namelessKeys = archived.filter((r) => !r.team_id)
          let byName = new Map()
          if (namelessKeys.length) {
            const rows = await database('teams')
              .whereIn('name', namelessKeys.map((r) => r.name))
              .where('active', true).select('id', 'name', 'sport')
            byName = new Map(rows.map((r) => [`${r.name}|${r.sport}`, String(r.id)]))
          }
          teamIds = teamIds.map((id) => {
            const row = requested.find((r) => String(r.id) === id)
            if (!row || row.active) return id
            return byKey.get(row.team_id) ?? byName.get(`${row.name}|${row.sport}`) ?? id
          })
        }
      }

      // Capture the user's explicit team selection BEFORE the sport filter below
      // expands an empty selection to every team — the calendar name should only
      // name teams the subscriber actually asked for. Taken AFTER the rollover
      // hop so the calendar title names the live team, not the archived one.
      const explicitTeamIds = personal ? [] : [...teamIds]

      // Sport filter
      if (sportFilter) {
        const sportTeams = await database('teams').where('sport', sportFilter).where('active', true).select('id')
        const sportIds = new Set(sportTeams.map(t => String(t.id)))
        teamIds = teamIds.length ? teamIds.filter(id => sportIds.has(id)) : [...sportIds]
      }
      // An empty team list means "every team" on the public feeds — but on the
      // personal feed it means the member has no team, so it must match none.
      const scoped = personal || teamIds.length > 0

      // Friendlier calendar name — full club name, plus the team(s) when the
      // subscriber filtered to one, so their calendar app shows e.g.
      // "KSC Wiedikon – H1" instead of a generic "KSCW - Kalender".
      let teamLabel = ''
      if (explicitTeamIds.length) {
        const rows = await database('teams').whereIn('id', explicitTeamIds).select('name')
        teamLabel = rows.map((r) => r.name).filter(Boolean).join(', ')
      }
      const sportLabel = sportFilter === 'volleyball' ? 'Volleyball' : sportFilter === 'basketball' ? 'Basketball' : ''
      let calName = 'KSC Wiedikon'
      if (sportLabel) calName += ` – ${sportLabel}`
      if (teamLabel) calName += ` – ${teamLabel}`
      // Not the team names: some calendar apps keep the name from the day you
      // subscribed, and the teams behind this link change.
      if (personal) calName += ' – Mein Kalender'
      const now = fmtUTC(new Date())
      const from = feedFloor()
      const lines = [
        'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//KSCW//Calendar//EN',
        'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', `X-WR-CALNAME:${calName}`,
        'X-WR-TIMEZONE:Europe/Zurich', 'REFRESH-INTERVAL;VALUE=DURATION:PT6H',
      ]

      // Games
      if (sources['games-home'] || sources['games-away']) {
        // Games this member was invited to as a guest (migration 271). They are filed
        // under another team's `kscw_team`, so the team filter below drops them — yet
        // they are exactly the fixtures a borrowed player must not miss. Token-scoped:
        // a public/team feed has no subscriber and stays unchanged.
        const guestGameIds = tokenMember
          ? (await database('game_guests').where('member', tokenMember.id).select('game')).map((r) => r.game)
          : []

        // Games another team owns but one of THESE teams was called up for. The
        // Mobiliar Cup is entered under H1's name and played by H3, so `kscw_team`
        // says H1 forever and the filter above alone never shows H3 the tie.
        // `game_guest_teams` is the club's statement of the call-up — the table the
        // in-app team calendar reads (useTeamGuestGameIds). Team-level on purpose:
        // the per-member `game_guests` rows above only reach a tokened link of a
        // regular player, never a token-less team link or a coach. Leaks nothing a
        // team feed doesn't already publish — only that this team plays the game.
        let q = database('games').where('date', '>=', from)
        if (scoped) {
          const calledUpGameIds = database('game_guest_teams').whereIn('team', teamIds).select('game')
          // One parenthesised group, so the OR branches stay under the date floor
          // and the home/away filter below.
          q = q.where((qb) => {
            qb.whereIn('kscw_team', teamIds).orWhereIn('id', calledUpGameIds)
            if (guestGameIds.length) qb.orWhereIn('id', guestGameIds)
          })
        }
        if (sources['games-home'] && !sources['games-away']) q = q.where('type', 'home')
        else if (sources['games-away'] && !sources['games-home']) q = q.where('type', 'away')
        const games = await q.orderBy('date')

        // Hall lookup → LOCATION (venue name + address), mirroring the duties feed.
        const hallById = games.some((g) => g.hall)
          ? Object.fromEntries(
              (await database('halls').select('id', 'name', 'address', 'city')).map((h) => [h.id, h]),
            )
          : {}

        // Tournament days (SM Quali …) are one all-day event per team and day, not a
        // row of short matches (owner, 13.11.2026). Collected here, written after the loop.
        const tournamentDays = new Map()

        for (const g of games) {
          if (!g.date) continue
          const d = toISO(g.date)
          if (isTournamentLeague(g.league)) {
            const key = `${g.kscw_team ?? ''}|${d}`
            if (!tournamentDays.has(key)) tournamentDays.set(key, { team: g.kscw_team, date: d, games: [] })
            tournamentDays.get(key).games.push(g)
            continue
          }
          let title = `${g.home_team || ''} - ${g.away_team || ''}`
          if (g.status === 'completed') title += ` (${g.home_score}:${g.away_score})`

          // Referees from the SVRZ importer as [{ name, id }] — the json column may
          // surface as a string or a parsed array depending on the driver. Rendered
          // as "F. Lastname" (first initial + remainder of the name).
          let refs = g.referees_json
          if (typeof refs === 'string') { try { refs = JSON.parse(refs) } catch { refs = [] } }
          const shortRef = (full) => {
            // First initial + everything after the first name, so compound /
            // multi-part surnames ("von der Heide") are kept in full.
            const s = String(full).trim()
            const i = s.indexOf(' ')
            return i > 0 ? `${s[0]}. ${s.slice(i + 1)}` : s
          }
          const refNames = (Array.isArray(refs) ? refs : []).map((r) => r?.name).filter(Boolean).map(shortRef)

          const descParts = [g.league || '']
          if (g.status === 'postponed') descParts[0] += ' [VERSCHOBEN]'
          if (refNames.length) descParts.push(`Schiedsrichter: ${refNames.join(', ')}`)
          const desc = descParts.filter(Boolean).join('\n')

          // Venue: KSCW home games carry a hall FK; away games store the opponent
          // venue inline as away_hall_json. Fall back to it so away fixtures also
          // get a LOCATION (the case where directions actually matter).
          let venue = g.hall ? hallById[g.hall] : null
          if (!venue && g.away_hall_json) {
            venue = g.away_hall_json
            if (typeof venue === 'string') { try { venue = JSON.parse(venue) } catch { venue = null } }
          }
          const location = venue
            ? [venue.name, venue.address, venue.city].map((s) => String(s || '').trim()).filter(Boolean).join(', ')
            : ''

          lines.push('BEGIN:VEVENT', `UID:${g.id}@kscw.ch`, `DTSTAMP:${now}`)
          if (g.time) {
            lines.push(`DTSTART;TZID=Europe/Zurich:${fmtLocal(d, g.time)}`)
            lines.push(`DTEND;TZID=Europe/Zurich:${fmtOff(d, g.time, 2)}`)
          } else {
            lines.push(`DTSTART;VALUE=DATE:${fmtDate(d)}`, `DTEND;VALUE=DATE:${fmtDate(nextDay(d))}`)
          }
          lines.push(`SUMMARY:${esc(title)}`)
          if (location) lines.push(`LOCATION:${esc(location)}`)
          if (desc) lines.push(`DESCRIPTION:${esc(desc)}`)
          lines.push('END:VEVENT')
        }

        for (const day of tournamentDays.values()) {
          lines.push(...tournamentDayEvent(day, { now, hallById }))
        }
      }

      // Trainings
      if (sources['trainings']) {
        let q = database('trainings').where('date', '>=', from)
        if (scoped) q = q.whereIn('team', teamIds)
        const trainings = await q.orderBy('date')
        const teamNames = Object.fromEntries(
          (await database('teams').select('id', 'name')).map(t => [t.id, t.name])
        )

        for (const tr of trainings) {
          if (!tr.date) continue
          const d = toISO(tr.date)
          let title = `Training${teamNames[tr.team] ? ' ' + teamNames[tr.team] : ''}`
          if (tr.cancelled) title = '[ABGESAGT] ' + title

          lines.push('BEGIN:VEVENT', `UID:training-${tr.id}@kscw.ch`, `DTSTAMP:${now}`)
          if (tr.start_time) {
            lines.push(`DTSTART;TZID=Europe/Zurich:${fmtLocal(d, tr.start_time)}`)
            lines.push(`DTEND;TZID=Europe/Zurich:${tr.end_time ? fmtLocal(d, tr.end_time) : fmtOff(d, tr.start_time, 2)}`)
          } else {
            lines.push(`DTSTART;VALUE=DATE:${fmtDate(d)}`, `DTEND;VALUE=DATE:${fmtDate(nextDay(d))}`)
          }
          lines.push(`SUMMARY:${esc(title)}`)
          if (tr.cancelled && tr.cancel_reason) lines.push(`DESCRIPTION:${esc(tr.cancel_reason)}`)
          lines.push('END:VEVENT')
        }
      }

      // Events — club-wide only. Team-/member-scoped events (e.g. a tournament
      // limited to H3) stay internal to the member app and never reach the feed.
      // NOT EXISTS, not NOT IN: the junction events_id columns are nullable, and
      // a single NULL row in a NOT IN subquery makes the predicate never true
      // (SQL three-valued logic) — silently emptying the whole section.
      if (sources['events']) {
        // coalesce(end_date, start_date), not start_date: a multi-day event that
        // began before the floor but is still running must stay in the feed.
        // Same scope rules as /kscw/public/events — one definition, because this
        // copy had drifted: it checked the two junctions but not `event_type`,
        // not `invited_roles`, and not even `cancelled`, so /kscw/ical (which
        // needs no token) syndicated cancelled and role-targeted events into
        // every subscribed calendar (audit 2026-08-08, finding 6).
        // NB: no `cancelled` filter — cancelled events are emitted below with
        // STATUS:CANCELLED so subscribers' calendars clear the entry. Dropping
        // them would leave a cancelled event sitting in every calendar forever.
        const events = await publicEventsScope(database)
          .whereRaw('coalesce(end_date, start_date) >= ?', [from])
          .orderBy('start_date')
        for (const ev of events) {
          if (!ev.start_date) continue
          const d = toISO(ev.start_date)
          lines.push('BEGIN:VEVENT', `UID:event-${ev.id}@kscw.ch`, `DTSTAMP:${now}`)

          if (ev.all_day) {
            // Use the Zurich calendar day so subscribers see the same day as the app —
            // the raw UTC date is one day early for boundary-stored all-day events.
            const startZ = toZurichDate(ev.start_date)
            lines.push(`DTSTART;VALUE=DATE:${fmtDate(startZ)}`)
            const endZ = ev.end_date ? toZurichDate(ev.end_date) : startZ
            lines.push(`DTEND;VALUE=DATE:${fmtDate(nextDay(endZ))}`)
          } else {
            const dtStart = toZurichICSLocal(ev.start_date)
            if (dtStart) {
              lines.push(`DTSTART;TZID=Europe/Zurich:${dtStart}`)
              if (ev.end_date) {
                lines.push(`DTEND;TZID=Europe/Zurich:${toZurichICSLocal(ev.end_date)}`)
              } else {
                // Fallback: 2-hour duration derived from Zurich-local start
                const startMs = (ev.start_date instanceof Date ? ev.start_date : new Date(ev.start_date)).getTime()
                lines.push(`DTEND;TZID=Europe/Zurich:${toZurichICSLocal(new Date(startMs + 2 * 60 * 60 * 1000))}`)
              }
            } else {
              lines.push(`DTSTART;VALUE=DATE:${fmtDate(d)}`, `DTEND;VALUE=DATE:${fmtDate(nextDay(d))}`)
            }
          }
          let title = ev.title || 'Event'
          if (ev.cancelled) title = '[ABGESAGT] ' + title
          lines.push(`SUMMARY:${esc(title)}`)
          if (ev.location) lines.push(`LOCATION:${esc(ev.location)}`)
          const desc = [ev.cancelled ? ev.cancel_reason : null, ev.description].filter(Boolean).join('\n')
          if (desc) lines.push(`DESCRIPTION:${esc(desc)}`)
          // Cancelled events stay in the feed with RFC 5545 STATUS:CANCELLED so
          // subscribed calendars retract the entry instead of keeping a stale copy.
          if (ev.cancelled) lines.push('STATUS:CANCELLED')
          lines.push('END:VEVENT')
        }
      }

      // Hall closures
      if (sources['closures']) {
        const closures = await database('hall_closures')
          .whereRaw('coalesce(end_date, start_date) >= ?', [from])
          .orderBy('start_date')
        const hallNames = Object.fromEntries(
          (await database('halls').select('id', 'name')).map(h => [h.id, h.name])
        )
        for (const cl of closures) {
          if (!cl.start_date) continue
          lines.push('BEGIN:VEVENT', `UID:closure-${cl.id}@kscw.ch`, `DTSTAMP:${now}`)
          lines.push(`DTSTART;VALUE=DATE:${fmtDate(cl.start_date)}`)
          lines.push(`DTEND;VALUE=DATE:${fmtDate(nextDay(toISO(cl.end_date || cl.start_date)))}`)
          lines.push(`SUMMARY:${esc('Hallensperrung' + (hallNames[cl.hall] ? ': ' + hallNames[cl.hall] : ''))}`)
          if (cl.reason) lines.push(`DESCRIPTION:${esc(cl.reason)}`)
          lines.push('END:VEVENT')
        }
      }

      // Hall events
      if (sources['hall']) {
        const hallEvents = await database('hall_events').where('date', '>=', from).orderBy('date')
        for (const he of hallEvents) {
          if (!he.date) continue
          const d = toISO(he.date)
          lines.push('BEGIN:VEVENT', `UID:hall-${he.id}@kscw.ch`, `DTSTAMP:${now}`)
          if (he.all_day || !he.start_time) {
            lines.push(`DTSTART;VALUE=DATE:${fmtDate(d)}`, `DTEND;VALUE=DATE:${fmtDate(nextDay(d))}`)
          } else {
            lines.push(`DTSTART;TZID=Europe/Zurich:${fmtLocal(d, he.start_time)}`)
            lines.push(`DTEND;TZID=Europe/Zurich:${he.end_time ? fmtLocal(d, he.end_time) : fmtOff(d, he.start_time, 2)}`)
          }
          lines.push(`SUMMARY:${esc(he.title || '')}`)
          if (he.location) lines.push(`LOCATION:${esc(he.location)}`)
          lines.push('END:VEVENT')
        }
      }

      // Personal duties (scorer / täfeler / referee / BB officials) — AUTO-included
      // in ANY feed that carries a valid personal token, regardless of the `source`
      // filter (`source=duties` is no longer required; kept in VALID_SOURCES only
      // for backward compat). The token is the member's own secret, so their own
      // duties always belong in their subscription. Token-less public/team feeds
      // never include duties (dutyMember stays null → nothing leaks).
      // Events are marked busy + confirmed so they auto-populate as accepted
      // entries in a subscribed calendar (a feed has no RSVP step).
      {
        const dutyMember = tokenMember
        if (dutyMember) {
          const dutyGames = await database('games')
            .where('date', '>=', from)
            .where((qb) => { for (const r of DUTY_ROLES) qb.orWhere(r.member, dutyMember.id) })
            .orderBy('date')
          const hallNames = dutyGames.length
            ? Object.fromEntries((await database('halls').select('id', 'name')).map((h) => [h.id, h.name]))
            : {}
          for (const g of dutyGames) {
            if (!g.date) continue
            const d = toISO(g.date)
            for (const r of DUTY_ROLES) {
              if (g[r.member] == null || Number(g[r.member]) !== Number(dutyMember.id)) continue
              const matchup = `${g.home_team || ''} - ${g.away_team || ''}`
              // E-scored games (migration 467) say so on the scorer's entry.
              const eScored = g.escoring && (r.member === 'scorer_member' || r.member === 'scorer_scoreboard_member')
              const summary = `Einsatz ${r.label}${eScored ? ' (eScoresheet)' : ''}: ${matchup}`
              const rosterUrl = `${APP_BASE}/scorer?roster=${g.id}`
              lines.push('BEGIN:VEVENT', `UID:duty-${g.id}-${r.member}@kscw.ch`, `DTSTAMP:${now}`)
              if (g.time) {
                lines.push(`DTSTART;TZID=Europe/Zurich:${fmtLocal(d, g.time)}`)
                lines.push(`DTEND;TZID=Europe/Zurich:${fmtOff(d, g.time, 2)}`)
              } else {
                lines.push(`DTSTART;VALUE=DATE:${fmtDate(d)}`, `DTEND;VALUE=DATE:${fmtDate(nextDay(d))}`)
              }
              lines.push(`SUMMARY:${esc(summary)}`)
              if (g.hall && hallNames[g.hall]) lines.push(`LOCATION:${esc(hallNames[g.hall])}`)
              const descParts = [g.league || '', matchup]
              if (r.roster) descParts.push(`Aufstellung: ${rosterUrl}`)
              lines.push(`DESCRIPTION:${esc(descParts.filter(Boolean).join('\n'))}`)
              if (r.roster) lines.push(`URL:${rosterUrl}`)
              // Auto-accepted / busy in subscribed calendar apps.
              lines.push('STATUS:CONFIRMED', 'TRANSP:OPAQUE', 'X-MICROSOFT-CDO-BUSYSTATUS:BUSY')
              // Remind 1h before (covers the 30-min arrival rule + travel).
              lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${esc(summary)}`, 'TRIGGER:-PT60M', 'END:VALARM')
              lines.push('END:VEVENT')
            }
          }
        }
      }

      lines.push('END:VCALENDAR')

      const slug = (s) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
      const fnameParts = ['kscw']
      if (sportFilter) fnameParts.push(sportFilter)
      if (personal) fnameParts.push('mein-kalender')
      if (explicitTeamIds.length === 1 && teamLabel) fnameParts.push(slug(teamLabel))
      const fname = fnameParts.join('-')
      res.set('Content-Type', 'text/calendar; charset=utf-8')
      res.set('Content-Disposition', `inline; filename="${fname}.ics"`)
      // A tokened feed is one member's data behind a capability URL — keep it out
      // of shared caches, as the Pages proxy in front of it already does.
      res.set('Cache-Control', feedToken ? 'private, max-age=3600' : 'public, max-age=3600')
      res.send(lines.join('\r\n'))
    } catch (err) {
      log.error({
        msg: `ical-feed: ${err.message}`,
        endpoint: 'ical-feed',
        method: req.method,
        query: { source: req.query?.source, team: req.query?.team, sport: sportFilter },
        stack: err.stack,
      })
      res.status(500).json({ error: 'Internal error' })
    }
  }

  router.get('/ical', (req, res) => handleFeed(req, res, null))
  router.get('/ical/volleyball', (req, res) => handleFeed(req, res, 'volleyball'))
  router.get('/ical/basketball', (req, res) => handleFeed(req, res, 'basketball'))
  router.get('/ical/me', (req, res) => handleFeed(req, res, null, { personal: true }))

  // Personal iCal token — the caller's own subscription secret. The app reads it
  // to build the `?source=duties&token=…` link; lazily generated for members
  // created after migration 125.
  // ⚠ DELIBERATELY IGNORES "View as member" — unlike /finance/my-invoices, which
  // takes an explicit ?member= for support. This route returns AND MINTS a bearer
  // token that grants ongoing calendar access; handing one to an impersonating
  // superadmin would leak a long-lived secret and silently create it as a side
  // effect. The real session's token is the only correct answer here.
  router.get('/me/ical-token', async (req, res) => {
    try {
      const userId = req.accountability?.user
      if (!userId) return res.status(401).json({ error: 'Authentication required' })
      // ⚠⚠ This route MINTS a long-lived bearer token on READ. Handed to a
      // guardian it would be a permanent, unrevocable feed of a child's fixtures
      // that outlives the household link. Refused while acting; a combined
      // household feed is the clean way to offer this later.
      if (req.accountability?.kscwGuardian) {
        return res.status(403).json({ error: 'Not available while using another account', code: 'acting_forbidden' })
      }
      const m = await database('members').where('user', userId).first('id', 'ical_token')
      if (!m) return res.status(404).json({ error: 'No member for this account' })
      let token = m.ical_token
      if (!token) {
        token = newIcalToken()
        await database('members').where('id', m.id).update({ ical_token: token })
      }
      res.json({ data: { token } })
    } catch (err) {
      log.error({ msg: `me/ical-token: ${err.message}`, endpoint: 'me/ical-token', userId: req.accountability?.user || null, stack: err.stack })
      res.status(500).json({ error: 'Internal error' })
    }
  })

  // Rotate the token — invalidates the old subscription URL. Audit-logged.
  router.post('/me/ical-token/rotate', async (req, res) => {
    try {
      const userId = req.accountability?.user
      if (!userId) return res.status(401).json({ error: 'Authentication required' })
      // Same reasoning as the mint above.
      if (req.accountability?.kscwGuardian) {
        return res.status(403).json({ error: 'Not available while using another account', code: 'acting_forbidden' })
      }
      const m = await database('members').where('user', userId).first('id')
      if (!m) return res.status(404).json({ error: 'No member for this account' })
      const token = newIcalToken()
      await database('members').where('id', m.id).update({ ical_token: token })
      await writeUserLog(database, log, {
        accountability: req.accountability,
        action: 'rotate',
        collection: 'members',
        recordId: m.id,
        data: { what: 'ical_token_rotate' },
      })
      res.json({ data: { token } })
    } catch (err) {
      log.error({ msg: `me/ical-token/rotate: ${err.message}`, endpoint: 'me/ical-token/rotate', userId: req.accountability?.user || null, stack: err.stack })
      res.status(500).json({ error: 'Internal error' })
    }
  })
}
