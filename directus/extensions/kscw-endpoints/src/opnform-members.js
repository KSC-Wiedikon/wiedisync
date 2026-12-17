/**
 * OpnForm → Wiedisync member checks (server to server, internal network only)
 *
 *   POST /kscw/opnform/v1/member-lookup  { email, name?, form_slug? }
 *        → { status: 'found', name, sections, teams, signed_up? } | { status: 'not_found' } | { status: 'ambiguous' }
 *          signed_up = { status: 'confirmed' | 'waitlisted', place? } when the member already
 *          signed up for a live event bound to form_slug (place = waiting-list position)
 *   POST /kscw/opnform/v1/signup         { form_slug, submission_id?, email, name? }
 *        → { status, events: [eventId, …] }
 *
 * Called only by our OpnForm fork (forms.kscw.ch). An email field there can be set to
 * "check in Wiedisync": the respondent must use the address Wiedisync or ClubDesk knows,
 * and the form gets the member's section and teams filled in server-side. On submit the
 * fork calls /signup, which signs the member into every event bound to that form
 * (`events.signup_form_slug`) that is marked `form_signup_only` (migration 434): the
 * member is added to `events_members` (so the private event becomes visible to them)
 * and gets a confirmed RSVP they cannot change.
 *
 * Auth: same model as the WiePlay service routes — a shared token whose SHA-256 sits in
 * `OPNFORM_SERVICE_TOKEN_HASH`, sent in `x-kscw-service-token` (not `Authorization`, which
 * Directus would try to read as one of its own tokens). Anything arriving through
 * Cloudflare (`cf-connecting-ip`) gets a 404: the OpnForm API reaches Directus over the
 * Docker network, so a request from outside is never legitimate.
 *
 * Privacy: the lookup answers for any address the caller sends, so it lives behind the
 * service token, and the fork decides per form whether the respondent ever sees the
 * section/teams (default: no — they are only written into the stored submission).
 */

import { normalizeEmail } from './normalize.js'
import { REAL_PERSON } from './season-health-sql.js'
import { serviceTokenOk } from './wieplay-bridge.js'
import { writeUserLog } from './activity-log.js'
import { sendWaitlistEmail } from '../../kscw-hooks/src/waitlist-email.js'
import { FRONTEND_URL } from './email-template.js'

export const SERVICE_TOKEN_HEADER = 'x-kscw-service-token'

const SPORT_LABELS = { volleyball: 'Volleyball', basketball: 'Basketball' }
const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,80}$/i

/** "Müller-Lüdi  Anna" → ['muller', 'ludi', 'anna'] — accent-, case- and hyphen-blind. */
export function nameTokens(raw) {
  return String(raw ?? '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
}

/**
 * Narrow members who share one email (siblings on a parent's address are normal here —
 * there is deliberately no unique index on members.email) by the typed name. A candidate
 * matches when every token of its first + last name appears in the typed name, so
 * "Anna Müller", "Müller Anna" and "Anna Maria Müller" all find Anna Müller.
 */
export function pickByName(candidates, typedName) {
  const typed = new Set(nameTokens(typedName))
  if (typed.size === 0) return []
  return candidates.filter((c) => {
    const own = nameTokens(`${c.first_name ?? ''} ${c.last_name ?? ''}`)
    return own.length > 0 && own.every((t) => typed.has(t))
  })
}

/**
 * Current members whose email — Wiedisync's primary, the ClubDesk address kept in
 * `vm_email`, or a ClubDesk contact's E-Mail / E-Mail Alternativ — is `email`.
 * Former members (`kscw_membership_active = false`) and service rows are not members.
 */
export async function findMembersByEmail(database, email) {
  const res = await database.raw(`
    SELECT m.id, m.first_name, m.last_name, m.club_section, m."user"
    FROM members m
    WHERE m.kscw_membership_active = true
      AND ${REAL_PERSON}
      AND (LOWER(BTRIM(m.email)) = ?
           OR LOWER(BTRIM(m.vm_email)) = ?
           OR (m.clubdesk_id IS NOT NULL AND m.clubdesk_id IN (
                 SELECT BTRIM(cx.clubdesk_id) FROM clubdesk_export cx
                 WHERE LOWER(BTRIM(cx.email)) = ? OR LOWER(BTRIM(cx.email_alternative)) = ?)))
    ORDER BY m.id
  `, [email, email, email, email])
  return res?.rows ?? []
}

/** Resolve one member: { status: 'found', member } | { status: 'not_found' | 'ambiguous' }. */
export async function resolveMember(database, rawEmail, name) {
  const email = normalizeEmail(rawEmail)
  if (!email.ok || !email.value) return { status: 'not_found' }
  const candidates = await findMembersByEmail(database, email.value)
  if (candidates.length === 0) return { status: 'not_found' }
  if (candidates.length === 1) return { status: 'found', member: candidates[0] }
  const named = pickByName(candidates, name)
  return named.length === 1 ? { status: 'found', member: named[0] } : { status: 'ambiguous' }
}

/** "Anna Müller" — first + last name as Wiedisync holds them. */
export function memberDisplayName(member) {
  return [member.first_name, member.last_name].map((s) => String(s ?? '').trim()).filter(Boolean).join(' ')
}

/** Active teams the member plays in, coaches or is responsible for, plus their sections. */
export async function memberTeamsAndSections(database, member) {
  const res = await database.raw(`
    SELECT DISTINCT t.name, LOWER(t.sport) AS sport
    FROM teams t
    WHERE t.active = true
      AND t.id IN (
        SELECT team FROM member_teams WHERE member = ?
        UNION SELECT teams_id FROM teams_coaches WHERE members_id = ?
        UNION SELECT teams_id FROM teams_responsibles WHERE members_id = ?)
    ORDER BY sport, t.name
  `, [member.id, member.id, member.id])
  const rows = res?.rows ?? []
  const sports = [...new Set(rows.map((r) => r.sport).filter((s) => SPORT_LABELS[s]))]
  // No team (passive member, new joiner): fall back to the ClubDesk Sektion.
  if (sports.length === 0 && SPORT_LABELS[member.club_section]) sports.push(member.club_section)
  return {
    sections: sports.map((s) => SPORT_LABELS[s]),
    teams: rows.map((r) => r.name),
  }
}

/**
 * A member's form submission is their RSVP to every live event bound to `slug`
 * (`events.signup_form_slug`): a confirmed participation. A `form_signup_only` (private)
 * event also gets the audience row, which is what makes it visible to them; an ordinary
 * event keeps its audience as it is — adding a row there would turn a club-wide event
 * into an invite-only one. Idempotent — a resubmitted form, a retried job or a re-sync
 * changes nothing the second time. Per-session events get no whole-event RSVP.
 */
export async function signUpForFormEvents(database, slug, member, { revive = true } = {}) {
  const events = await database('events')
    .where({ signup_form_slug: slug })
    .andWhere((q) => q.where('cancelled', false).orWhereNull('cancelled'))
    .select('id', 'participation_mode', 'form_signup_only')
  const added = []
  for (const event of events) {
    await database.transaction(async (trx) => {
      if (event.form_signup_only) {
        await trx('events_members')
          .insert({ events_id: event.id, members_id: member.id })
          .onConflict(['events_id', 'members_id']).ignore()
      }
      if (event.participation_mode && event.participation_mode !== 'whole') return
      // Targetless ON CONFLICT: the uniques are partial (session_id IS NULL / NOT NULL).
      await trx.raw(`
        INSERT INTO participations (member, activity_type, activity_id, status, note, guest_count, is_staff)
        VALUES (?, 'event', ?::text, 'confirmed', '', 0, false)
        ON CONFLICT DO NOTHING
      `, [member.id, String(event.id)])
      // An older row (an absence auto-decline, an RSVP from before the event went
      // form-only) must not outrank the form: the submission is the answer.
      // A fresh submission is the member's newest answer, so it also undoes their own
      // sign-out; a re-sync of OLD submissions (revive: false) leaves a deliberate No.
      await trx('participations')
        .where({ activity_type: 'event', activity_id: String(event.id), member: member.id })
        .whereNull('session_id')
        .whereNotIn('status', ['confirmed', 'waitlisted', 'tentative'])
        .modify((q) => { if (!revive) q.where((w) => w.whereNot('status', 'declined').orWhereNotNull('auto_declined_by')) })
        .update({ status: 'confirmed', waitlisted_at: null, auto_declined_by: null })
    })
    added.push(event.id)
  }
  return added
}

/**
 * Sign in everyone who already submitted the form (connecting a form to an event, or the
 * admins' "Sync sign-ups"). `submissions` is listAllSubmissions' shape. The email answer
 * is the form's first email question; a "Name" text question, when there is one, tells
 * siblings on a shared address apart. Guests (not members) are simply not signed in.
 */
export async function syncFormSignups(database, slug, submissions) {
  const fields = Array.isArray(submissions?.fields) ? submissions.fields : []
  const emailField = fields.find((f) => f?.type === 'email')
  const nameField = fields.find((f) => f?.type === 'text' && /name/i.test(String(f.name ?? '')))
  const result = { submissions: 0, signed_in: 0, not_members: 0, ambiguous: 0, events: [] }
  if (!emailField) return { ...result, error: 'no_email_question' }
  const events = new Set()
  for (const row of submissions?.data ?? []) {
    result.submissions++
    // ⚠ OpnForm nests the answers: { id, data: { <field id>: answer } } (see scorer-exam.js
    // answersOf). Reading row[fieldId] matched nobody — "signed in: 0" on 30.10.2026.
    const answers = (row && row.data) || row || {}
    const found = await resolveMember(database, answers[emailField.id], nameField ? answers[nameField.id] : null)
    if (found.status === 'not_found') { result.not_members++; continue }
    if (found.status === 'ambiguous') { result.ambiguous++; continue }
    const added = await signUpForFormEvents(database, slug, found.member, { revive: false })
    if (added.length) result.signed_in++
    added.forEach((id) => events.add(id))
  }
  result.events = [...events]
  return result
}

/**
 * Is a live, capped event bound to `slug` full? Then the form shows "Join waiting
 * list". Seats as in kscw_rebalance_capacity (437/438): Yes + Maybe + waiting rows of
 * non-staff, each with their +1s — a waiting row alone means full.
 */
export async function formEventFull(database, slug) {
  const res = await database.raw(`
    SELECT EXISTS (
      SELECT 1 FROM events e
       WHERE e.signup_form_slug = ? AND NOT COALESCE(e.cancelled, false) AND e.max_players > 0
         AND (e.participation_mode IS NULL OR e.participation_mode = 'whole')
         AND COALESCE(e.end_date, e.start_date, now()) >= now()
         AND (SELECT COALESCE(SUM(1 + COALESCE(p.guest_count, 0)), 0) FROM participations p
               WHERE p.activity_type = 'event' AND p.activity_id = e.id::text AND p.session_id IS NULL
                 AND NOT COALESCE(p.is_staff, false) AND p.status IN ('confirmed', 'tentative', 'waitlisted')
             ) >= e.max_players
    ) AS full`, [slug])
  return res?.rows?.[0]?.full === true
}

/** The member's waiting-list rows among `eventIds`, with what the email shows. */
export async function waitlistedFormEvents(database, memberId, eventIds) {
  if (!eventIds.length) return []
  const res = await database.raw(`
    SELECT e.id, e.title,
           to_char(e.start_date AT TIME ZONE 'Europe/Zurich', 'DD.MM.YYYY') AS date,
           to_char(e.start_date AT TIME ZONE 'Europe/Zurich', 'HH24:MI') AS time
      FROM events e
      JOIN participations p ON p.activity_type = 'event' AND p.activity_id = e.id::text
                           AND p.session_id IS NULL AND p.member = ? AND p.status = 'waitlisted'
     WHERE e.id = ANY(?::int[])`, [memberId, eventIds])
  return res?.rows ?? []
}

/**
 * The member's existing sign-up for a live whole-event bound to `slug`, so the form can
 * say "already signed up" instead of taking a second submission. `place` mirrors the
 * waiting-list order of kscw_rebalance_capacity (guest level, then claimed_at, then id).
 */
export async function existingFormSignup(database, slug, memberId) {
  const res = await database.raw(`
    SELECT w.status, w.place FROM (
      SELECT p.member, p.status,
             CASE WHEN p.status = 'waitlisted' THEN row_number() OVER (
               PARTITION BY e.id, p.status
               ORDER BY (lvl.v > 0), lvl.v, p.claimed_at NULLS FIRST, p.id) END AS place
        FROM events e
        JOIN participations p ON p.activity_type = 'event' AND p.activity_id = e.id::text
                             AND p.session_id IS NULL AND NOT COALESCE(p.is_staff, false)
        CROSS JOIN LATERAL (SELECT kscw_capacity_guest_level('event', e.id::text,
               (SELECT c.team FROM kscw_activity_capacity('event', e.id::text) c), p.member) AS v) lvl
       WHERE e.signup_form_slug = ? AND NOT COALESCE(e.cancelled, false)
         AND (e.participation_mode IS NULL OR e.participation_mode = 'whole')
         AND COALESCE(e.end_date, e.start_date, now()) >= now()
         AND p.status IN ('confirmed', 'tentative', 'waitlisted')
    ) w
    WHERE w.member = ?
    ORDER BY (w.status = 'waitlisted') LIMIT 1`, [slug, memberId])
  const row = res?.rows?.[0]
  if (!row) return null
  return row.status === 'waitlisted'
    ? { status: 'waitlisted', place: Number(row.place) }
    : { status: 'confirmed' }
}

export function registerOpnformMembers(router, { database, logger, services, getSchema }) {
  const log = logger.child({ endpoint: 'opnform-members' })

  const service = (route, handler) => async (req, res) => {
    res.set('Cache-Control', 'no-store')
    const hash = String(process.env.OPNFORM_SERVICE_TOKEN_HASH ?? '').trim().toLowerCase()
    if (!hash) return res.status(503).json({ error: 'Not configured' })
    if (req.headers['cf-connecting-ip']) return res.status(404).json({ error: 'Not found' })
    if (!serviceTokenOk(req.headers[SERVICE_TOKEN_HEADER], hash)) {
      return res.status(401).json({ error: 'Invalid service token' })
    }
    try {
      await handler(req, res)
    } catch (err) {
      log.error(`[${route}] ${err?.message || err}`)
      res.status(500).json({ error: 'Internal error' })
    }
  }

  router.post('/opnform/v1/member-lookup', service('member-lookup', async (req, res) => {
    const { email, name, form_slug: slug } = req.body ?? {}
    const found = await resolveMember(database, email, name)
    if (found.status !== 'found') return res.json({ status: found.status })
    const signedUp = slug && SLUG_RE.test(String(slug))
      ? await existingFormSignup(database, String(slug), found.member.id)
      : null
    res.json({
      status: 'found',
      // Fills the form's name field when the respondent left it empty.
      name: memberDisplayName(found.member),
      ...(await memberTeamsAndSections(database, found.member)),
      ...(signedUp ? { signed_up: signedUp } : {}),
    })
  }))

  router.post('/opnform/v1/signup', service('signup', async (req, res) => {
    const { form_slug: slug, submission_id: submissionId, email, name } = req.body ?? {}
    if (!slug || !SLUG_RE.test(String(slug))) return res.status(400).json({ error: 'Invalid form_slug' })
    const found = await resolveMember(database, email, name)
    if (found.status !== 'found') {
      // The fork validated the email on submit, so this means the member changed in
      // between (or two members now share the address). Nothing to sign in; say so.
      log.warn(`[signup] ${slug}: submission ${submissionId ?? '?'} matched ${found.status}`)
      return res.json({ status: found.status, events: [] })
    }
    const events = await signUpForFormEvents(database, String(slug), found.member)
    if (events.length > 0) {
      log.info(`[signup] ${slug}: member ${found.member.id} signed into event(s) ${events.join(', ')}`)
      // Actor = the member themself (they submitted the form); no app account → container log only.
      if (found.member.user) {
        for (const eventId of events) {
          await writeUserLog(database, log, {
            accountability: { user: found.member.user },
            action: 'create',
            collection: 'participations',
            recordId: eventId,
            data: { via: 'opnform_signup', form_slug: slug, submission_id: submissionId ?? null },
          })
        }
      }
    }
    // The event was full: the sign-up landed on the waiting list. Tell them (the form's
    // thank-you page was shown before this ran). Every submission gets the reply.
    if (services && getSchema) {
      for (const ev of await waitlistedFormEvents(database, found.member.id, events)) {
        await sendWaitlistEmail({
          database, services, getSchema, log, memberId: found.member.id, move: 'joined', activityType: 'event',
          vars: { title: ev.title || '', date: ev.date || '', time: ev.time || '' }, url: `${FRONTEND_URL}/events/${ev.id}`,
        })
      }
    }
    res.json({ status: 'found', events })
  }))

  router.post('/opnform/v1/form-status', service('form-status', async (req, res) => {
    const slug = req.body?.form_slug
    if (!slug || !SLUG_RE.test(String(slug))) return res.status(400).json({ error: 'Invalid form_slug' })
    res.json({ waitlist: await formEventFull(database, String(slug)) })
  }))
}
