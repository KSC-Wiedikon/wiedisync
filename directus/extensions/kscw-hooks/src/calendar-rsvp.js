/**
 * Personal calendar → automatic RSVP: the deciding half (migration 464; owner
 * 14.12.2026). The link, the reading and the routes are in
 * kscw-endpoints/src/personal-calendar.js; this file compares the member's busy
 * blocks with their upcoming activities and writes the result.
 *
 * Rules (per member, from member_calendars):
 *   - all-day entry on the activity's day              → all_day_status (default Maybe)
 *   - timed entry overlapping the activity              → overlap_status (default No)
 *   - timed entry within buffer_minutes before / after  → Maybe
 *   The strongest wins (No over Maybe). A game counts from GAME_BEFORE_MINUTES
 *   before its start (warm-up) for GAME_MINUTES.
 *
 * What happens with a clash:
 *   - no answer yet, deadline open        → the calendar answers (participations
 *     row with auto_by_calendar = true). A Maybe is not written on an activity
 *     with a seat limit (it would take a seat) — that becomes an alert instead.
 *   - an answer the member gave (Yes, or Maybe where the calendar says No), or
 *     the deadline has passed               → an alert (calendar_conflicts): bell +
 *     push once, and the row flashes on Home until dismissed (owner: "never
 *     override, never write after the deadline — send a note instead").
 *   A row the calendar wrote follows the calendar while the deadline is open
 *   (removed when the entry goes, switched when the rule changes). Once anyone
 *   changes its status the trigger clears auto_by_calendar and it is theirs.
 *
 * Who is "on" an activity is the same set the email reminders use: a team's
 * roster without guests, its coaches and team responsibles, a game's called-up
 * players, and an event's invited people. Events with per-day / per-session
 * answers are left out (one answer per day, not one per event).
 */
import { teamPeopleSql } from '../../kscw-endpoints/src/activity-roster-sql.js'
import { refreshMemberCalendar } from '../../kscw-endpoints/src/personal-calendar.js'

export const GAME_BEFORE_MINUTES = 45
export const GAME_MINUTES = 120
export const TRAINING_DEFAULT_MINUTES = 90
const HORIZON_DAYS = 60

const RANK = { tentative: 1, declined: 2 }

/**
 * What the calendar would answer for one activity, or null.
 * @param {{ startsAt: Date, endsAt: Date, dayStart: Date, dayEnd: Date }} act
 * @param {{ startsAt: Date, endsAt: Date, allDay: boolean }[]} blocks
 * @param {{ allDayStatus: string, overlapStatus: string, bufferMinutes: number }} rules
 */
export function wantedStatus(act, blocks, rules) {
  let wanted = null
  const take = (s) => { if (!wanted || RANK[s] > RANK[wanted]) wanted = s }
  const buf = Math.max(0, rules.bufferMinutes || 0) * 60000
  for (const b of blocks) {
    if (b.allDay) {
      if (b.startsAt < act.dayEnd && b.endsAt > act.dayStart) take(rules.allDayStatus)
    } else if (b.startsAt < act.endsAt && b.endsAt > act.startsAt) {
      take(rules.overlapStatus)
    } else if (buf && b.startsAt.getTime() < act.endsAt.getTime() + buf && b.endsAt.getTime() > act.startsAt.getTime() - buf) {
      take('tentative')
    }
    if (wanted === 'declined') break
  }
  return wanted
}

/**
 * The writes for one member. Pure — unit-tested.
 * @param {object[]} acts rows of activitiesQuery, dates as Date
 * @param {object[]} blocks
 * @param {object|null} cal member_calendars row (null / disabled → only take back)
 * @param {Date} now
 */
export function planCalendarRsvp(acts, blocks, cal, now) {
  const active = Boolean(cal && cal.enabled && cal.url_enc)
  const affects = active ? (Array.isArray(cal.affects) ? cal.affects : JSON.parse(cal.affects || '[]')) : []
  const rules = active
    ? { allDayStatus: cal.all_day_status, overlapStatus: cal.overlap_status, bufferMinutes: cal.buffer_minutes }
    : null
  const inserts = []
  const deletes = []
  const conflicts = []
  for (const a of acts) {
    const wanted = active && affects.includes(a.affects_key) ? wantedStatus({
      startsAt: a.starts_at, endsAt: a.ends_at, dayStart: a.day_start, dayEnd: a.day_end,
    }, blocks, rules) : null
    const open = !a.deadline || a.deadline > now
    const seatTaken = wanted === 'tentative' && a.capped

    if (a.part_id && a.auto_by_calendar) {
      if (!open || wanted === a.part_status) continue // after the deadline the row is final
      deletes.push(a.part_id)
      if (wanted && !seatTaken) inserts.push({ act: a, status: wanted })
      else if (wanted) conflicts.push({ act: a, wanted, reason: 'capacity' })
      continue
    }
    if (!wanted) continue
    if (!a.part_id) {
      if (!open) conflicts.push({ act: a, wanted, reason: 'deadline' })
      else if (seatTaken) conflicts.push({ act: a, wanted, reason: 'capacity' })
      else inserts.push({ act: a, status: wanted })
    } else if (a.part_status === 'confirmed' || a.part_status === 'waitlisted'
      || (a.part_status === 'tentative' && wanted === 'declined')) {
      conflicts.push({ act: a, wanted, reason: 'answered' })
    }
  }
  return { inserts, deletes, conflicts }
}

/** Upcoming activities of one member with their own (whole-activity) answer. */
export function activitiesQuery(h) {
  const today = `(p.ts AT TIME ZONE 'Europe/Zurich')::date`
  const sql = `
    WITH p AS (SELECT ?::timestamptz AS ts, ?::integer AS member),
    acts AS (
      SELECT 'training'::text AS activity_type, t.id::text AS activity_id, 'trainings'::text AS affects_key,
             ((t.date + t.start_time) AT TIME ZONE 'Europe/Zurich') AS starts_at,
             ((t.date + COALESCE(t.end_time, t.start_time + interval '${TRAINING_DEFAULT_MINUTES} minutes')) AT TIME ZONE 'Europe/Zurich') AS ends_at,
             (t.date::timestamp AT TIME ZONE 'Europe/Zurich') AS day_start,
             ((t.date + 1)::timestamp AT TIME ZONE 'Europe/Zurich') AS day_end,
             ${h.effectiveDeadlineSql('t.respond_by', 't.start_time')} AS deadline,
             COALESCE(t.max_participants, 0) > 0 AS capped,
             mt.is_staff, t.date AS day, tm.name::text AS team_name, NULL::text AS title,
             NULL::text AS home_team, NULL::text AS away_team
      FROM trainings t
      CROSS JOIN p
      JOIN teams tm ON tm.id = t.team
      JOIN LATERAL ${teamPeopleSql('t.team')} mt ON mt.member = p.member
      WHERE t.cancelled = false AND t.start_time IS NOT NULL AND mt.guest_level = 0
        AND t.date BETWEEN ${today} AND ${today} + ${HORIZON_DAYS}
      UNION ALL
      SELECT 'game', g.id::text, 'games',
             ((g.date + g."time") AT TIME ZONE 'Europe/Zurich') - interval '${GAME_BEFORE_MINUTES} minutes',
             ((g.date + g."time") AT TIME ZONE 'Europe/Zurich') + interval '${GAME_MINUTES} minutes',
             (g.date::timestamp AT TIME ZONE 'Europe/Zurich'),
             ((g.date + 1)::timestamp AT TIME ZONE 'Europe/Zurich'),
             ${h.effectiveDeadlineSql('g.respond_by', 'g."time"')},
             false, mt.is_staff, g.date, tm.name::text, NULL, g.home_team::text, g.away_team::text
      FROM games g
      CROSS JOIN p
      JOIN teams tm ON tm.id = g.kscw_team
      ${h.gameSquadJoin}
      WHERE mt.member = p.member AND COALESCE(mt.guest_level, 0) = 0
        AND g."time" IS NOT NULL
        AND COALESCE(g.status, '') NOT IN ('completed', 'postponed', 'cancelled')
        AND g.date BETWEEN ${today} AND ${today} + ${HORIZON_DAYS}
      UNION ALL
      SELECT 'event', e.id::text, 'events',
             CASE WHEN e.all_day THEN ((e.start_date AT TIME ZONE 'Europe/Zurich')::date::timestamp AT TIME ZONE 'Europe/Zurich') ELSE e.start_date END,
             CASE WHEN e.all_day
                  THEN (((COALESCE(e.end_date, e.start_date) AT TIME ZONE 'Europe/Zurich')::date + 1)::timestamp AT TIME ZONE 'Europe/Zurich')
                  ELSE COALESCE(NULLIF(e.end_date, e.start_date), e.start_date + interval '2 hours') END,
             ((e.start_date AT TIME ZONE 'Europe/Zurich')::date::timestamp AT TIME ZONE 'Europe/Zurich'),
             (((COALESCE(e.end_date, e.start_date) AT TIME ZONE 'Europe/Zurich')::date + 1)::timestamp AT TIME ZONE 'Europe/Zurich'),
             ${h.effectiveDeadlineSql('e.respond_by', `(e.start_date AT TIME ZONE 'Europe/Zurich')::time`)},
             COALESCE(e.max_players, 0) > 0, ${h.eventStaffOnlySql('e.id', 'p.member')},
             (e.start_date AT TIME ZONE 'Europe/Zurich')::date, NULL, e.title::text, NULL, NULL
      FROM events e
      CROSS JOIN p
      WHERE e.cancelled = false AND e.form_signup_only = false
        AND (e.participation_mode IS NULL OR e.participation_mode = 'whole')
        AND e.start_date > p.ts AND e.start_date <= p.ts + interval '${HORIZON_DAYS} days'
        AND ${h.eventEligibilitySql('e.id', 'p.member')}
    )
    SELECT DISTINCT ON (a.activity_type, a.activity_id) a.*,
           pa.id AS part_id, pa.status AS part_status, pa.auto_by_calendar
    FROM acts a
    CROSS JOIN p
    LEFT JOIN participations pa
      ON pa.activity_type = a.activity_type AND pa.activity_id = a.activity_id
     AND pa.member = p.member AND pa.session_id IS NULL
    WHERE a.starts_at > p.ts
    ORDER BY a.activity_type, a.activity_id, a.is_staff`
  return sql
}

const DAY_FMT = new Intl.DateTimeFormat('de-CH', { timeZone: 'Europe/Zurich', day: '2-digit', month: '2-digit', year: 'numeric' })
const TIME_FMT = new Intl.DateTimeFormat('de-CH', { timeZone: 'Europe/Zurich', hour: '2-digit', minute: '2-digit', hour12: false })

/** {what, date} for the bell / push text of one clash. */
export function conflictVars(act) {
  const shown = act.activity_type === 'game'
    ? new Date(act.starts_at.getTime() + GAME_BEFORE_MINUTES * 60000)
    : act.starts_at
  const what = act.activity_type === 'training' ? (act.team_name || '')
    : act.activity_type === 'game' ? [act.home_team, act.away_team].filter(Boolean).join(' – ')
    : (act.title || '')
  return { what, date: `${DAY_FMT.format(shown)} ${TIME_FMT.format(shown)}` }
}

/**
 * @param {object} deps
 * @param {import('knex').Knex} deps.database
 * @param {object} deps.log
 * @param {object} deps.sql { gameSquadJoin, eventEligibilitySql, eventStaffOnlySql, effectiveDeadlineSql }
 * @param {(memberId: number, items: {act: object, vars: object}[]) => Promise<void>} deps.notify
 */
export function createCalendarRsvp({ database, log, sql: h, notify }) {
  const query = activitiesQuery(h)

  async function applyForMember(memberId, now = new Date()) {
    const cal = await database('member_calendars').where('member', memberId).first()
    const res = await database.raw(query, [now.toISOString(), memberId])
    const acts = (res?.rows || []).map((r) => ({
      ...r,
      starts_at: new Date(r.starts_at), ends_at: new Date(r.ends_at),
      day_start: new Date(r.day_start), day_end: new Date(r.day_end),
      deadline: r.deadline ? new Date(r.deadline) : null,
    }))
    const blocks = cal?.enabled && cal?.url_enc
      ? (await database('member_busy_blocks').where('member', memberId).where('ends_at', '>', now)
        .select('starts_at', 'ends_at', 'all_day'))
        .map((b) => ({ startsAt: new Date(b.starts_at), endsAt: new Date(b.ends_at), allDay: b.all_day }))
      : []
    const plan = planCalendarRsvp(acts, blocks, cal, now)

    const fresh = []
    await database.transaction(async (trx) => {
      if (plan.deletes.length) {
        // Re-checked in SQL: a member who answered meanwhile cleared the marker.
        await trx('participations').whereIn('id', plan.deletes).where('auto_by_calendar', true).delete()
      }
      for (const { act, status } of plan.inserts) {
        await trx.raw(`
          INSERT INTO participations (member, activity_type, activity_id, status, note, guest_count, is_staff, auto_by_calendar)
          SELECT ?, ?, ?, ?, '', 0, ?, true
          WHERE NOT EXISTS (
            SELECT 1 FROM participations p
            WHERE p.activity_type = ? AND p.activity_id = ? AND p.member = ? AND p.session_id IS NULL
          )
          ON CONFLICT DO NOTHING`,
        [memberId, act.activity_type, act.activity_id, status, Boolean(act.is_staff),
          act.activity_type, act.activity_id, memberId])
      }
      // Alerts: keep the ones that still hold (dismissed stay dismissed), drop the rest.
      const keep = plan.conflicts.map((c) => `${c.act.activity_type}:${c.act.activity_id}`)
      const existing = await trx('calendar_conflicts').where('member', memberId).select('id', 'activity_type', 'activity_id')
      const gone = existing.filter((r) => !keep.includes(`${r.activity_type}:${r.activity_id}`)).map((r) => r.id)
      if (gone.length) await trx('calendar_conflicts').whereIn('id', gone).delete()
      for (const c of plan.conflicts) {
        const ins = await trx('calendar_conflicts')
          .insert({ member: memberId, activity_type: c.act.activity_type, activity_id: c.act.activity_id, wanted_status: c.wanted, reason: c.reason })
          .onConflict(['member', 'activity_type', 'activity_id']).ignore()
          .returning('id')
        if (ins.length) fresh.push(c)
      }
      if (cal && !cal.url_enc) await trx('member_calendars').where('member', memberId).delete()
      else if (cal) await trx('member_calendars').where('member', memberId).update({ apply_requested: false })
    })

    if (fresh.length) {
      try {
        await notify(memberId, fresh.map((c) => ({ act: c.act, vars: conflictVars(c.act) })))
      } catch (err) {
        log.warn({ msg: `[calendar-rsvp] notify member ${memberId}: ${err.message}`, event: 'calendar_rsvp_notify' })
      }
    }
    return { inserted: plan.inserts.length, removed: plan.deletes.length, alerts: fresh.length }
  }

  /** Members whose calendar or settings changed (every minute). */
  async function applyRequested() {
    const ids = await database('member_calendars').where('apply_requested', true).pluck('member')
    for (const id of ids) {
      try {
        await applyForMember(id)
      } catch (err) {
        log.error({ msg: `[calendar-rsvp] apply member ${id}: ${err.message}`, event: 'calendar_rsvp_apply', stack: err.stack })
      }
    }
    return ids.length
  }

  /** Re-read every linked calendar, then apply (every 2 hours; new activities are caught here too). */
  async function refreshAll() {
    const ids = await database('member_calendars').where('enabled', true).whereNot('url_enc', '').pluck('member')
    let ok = 0
    for (const id of ids) {
      const out = await refreshMemberCalendar(database, id, log)
      if (out.ok) ok += 1
      // A calendar that could not be read keeps its old blocks; new activities still get compared.
      else await database('member_calendars').where('member', id).update({ apply_requested: true })
    }
    await applyRequested()
    return { linked: ids.length, read: ok }
  }

  return { applyForMember, applyRequested, refreshAll }
}
