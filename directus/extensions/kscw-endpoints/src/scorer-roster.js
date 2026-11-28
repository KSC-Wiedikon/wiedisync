/**
 * The match sheet for one game.
 *   GET  /kscw/scorer/game/:gameId/roster   — read it
 *   POST /kscw/scorer/game/:gameId/roster   — the coach adjusts it (coach/TR only); a change
 *                                             of players also writes the RSVPs (migration 446)
 *   POST /kscw/scorer/game/:gameId/officials — the coach sets C/AC1/AC2/P/M (migration 372)
 *   GET  /kscw/scorer/game/:gameId/official-candidates?q= — club members to add as officials
 *   DELETE /kscw/scorer/game/:gameId/roster — revert players AND officials to the sources
 *
 * Returns the playing team's sheet — jersey number, last name, first initial, and FULL
 * date of birth for every player, plus the team's officials, so the sheet can be filled.
 * This is the ONE sanctioned place that exposes full DoB (including minors): the club's
 * public team API strips under-18 PII in three layers, but the people at the table
 * legitimately need ages. It is therefore gated by WHO you are and WHEN you ask.
 *
 * TWO AUDIENCES, different gates:
 *
 *   scorer — the assigned Schreiber. SCORER roles only (scorer / scorer_scoreboard /
 *            bb_scorer); the pure Täfeler / timekeeper / 24s roles do NOT get the sheet.
 *            Window: kickoff −40min … +3h (opens once RSVPs are final, stays for the
 *            match). Home games only — the sheet we hold is the home team's.
 *            READ ONLY: a scorer never edits the sheet.
 *
 *   coach  — a coach or team responsible of the playing team. Window: kickoff −24h … +3h.
 *            Full dates of birth only from −6h: they prepare before they travel and a hall
 *            has no signal (the app pre-loads while they still have bars). Home AND away.
 *            MAY EDIT (see POST below).
 *
 *   guest_coach — a coach or TR of a team this game was opened to (migration 271). Window:
 *            kickoff −6h … +3h — they travel too, and need to verify the SAME sheet at the
 *            SAME table. READ ONLY: `bench` (the add-from-squad pool) and `can_edit` stay
 *            keyed to `coach`/`admin` only, so being lent players for one fixture never
 *            becomes a standing power to edit the host team's sheet.
 *
 *   board  — the hall's LedBox scoreboard (the `ledbox-board@kscw.ch` service user, which
 *            holds the `KSCW LedBox Publisher` policy). Its tablet console shows the sheet to
 *            the scorer, behind the board's scorer PIN, so they can copy it into the
 *            eScoresheet. Window: kickoff −6h … +3h — most halls give the board
 *            no uplink, so it must be able to fetch while one is briefly there and keep the
 *            copy. Home games only, like the scorer. READ ONLY.
 *
 * Directus admins bypass all of them. Every read is audit-logged (writeUserLog) precisely
 * because it surfaces minor PII — a deliberate exception to the "reads need no actor
 * capture" rule.
 *
 * TWO SOURCES, in order:
 *   - `saved` — a snapshot in `game_rosters`, written the first time a coach edits this
 *               game. If rows exist they ARE the sheet: the coach has already looked at
 *               it and corrected it.
 *   - `rsvp`  — confirmed RSVPs (confirmed guests included).
 * The response's `source` is always 'rsvp': both come from the RSVPs.
 *
 * WHAT THE COACH MAY CHANGE
 * -------------------------
 * number / is_captain / is_libero are ours. Adding or dropping a PLAYER is the one way to
 * change who plays (owner, 06.11.2026): it writes the RSVP (a No or a Yes, no fine, no
 * email, raw knex so no hooks run).
 */

import { writeUserLog } from './activity-log.js'
import { seasonForYmd } from './season.js'

// SCORER roles → assigned-member FK on `games`. Täfeler/timekeeper/24s excluded on
// purpose — they don't fill the match sheet, so they don't get the roster.
const ROSTER_ROLE_COLS = ['scorer_member', 'scorer_scoreboard_member', 'bb_scorer_member']

// Scorer: opens once RSVPs are final, stays for the length of a match.
const SCORER_WINDOW_BEFORE_MS = 40 * 60 * 1000
const SCORER_WINDOW_AFTER_MS = 3 * 60 * 60 * 1000

// Coach: wider on the near side — they prepare before leaving, and halls have no signal, so
// the app must be able to pre-load while they still have a connection.
//
// ⚠ MUST be >= PRELOAD_BEFORE_MS in identity-document.js. The Show-IDs screen reads THIS
// endpoint to learn who is on the sheet before it fetches their documents, so a narrower
// window here silently breaks the ID pre-load: the coach taps "download for offline", the
// roster 403s, and nothing downloads — with no error that points at the cause.
const PREPARE_WINDOW_BEFORE_MS = 6 * 60 * 60 * 1000
const COACH_WINDOW_AFTER_MS = 3 * 60 * 60 * 1000

// The coach's own window opens a day before kickoff.
const COACH_WINDOW_BEFORE_MS = 24 * 60 * 60 * 1000

// The policy the board's service user holds (setup-permissions.mjs §5b). A user holding it
// is the board, whatever else it is — there is exactly one such user, and it has no member row.
export const LEDBOX_POLICY_NAME = 'KSCW LedBox Publisher'

/** Is this Directus user the LedBox board? */
export async function isLedboxBoard(database, userId) {
  if (!userId) return false
  const row = await database('directus_access')
    .join('directus_policies', 'directus_policies.id', 'directus_access.policy')
    .where('directus_access.user', userId)
    .where('directus_policies.name', LEDBOX_POLICY_NAME)
    .first('directus_access.id')
  return !!row
}

/** Does `access` see the sheet at `nowMs`, for a game kicking off at `startMs`? Admins always. */
export function inRosterWindow(access, startMs, nowMs) {
  if (access === 'admin') return true
  if (startMs == null) return false
  const wide = access === 'coach' || access === 'guest_coach' || access === 'board'
  const before = access === 'coach'
    ? COACH_WINDOW_BEFORE_MS
    : (wide ? PREPARE_WINDOW_BEFORE_MS : SCORER_WINDOW_BEFORE_MS)
  const after = wide ? COACH_WINDOW_AFTER_MS : SCORER_WINDOW_AFTER_MS
  return nowMs >= startMs - before && nowMs <= startMs + after
}

/**
 * A coach's wider window is for changing who plays. It hands out nothing new: full dates of
 * birth, minors' included, keep the −6h they always had. Admins always.
 */
export function birthdatesVisible(access, startMs, nowMs) {
  return access !== 'coach' || startMs == null || nowMs >= startMs - PREPARE_WINDOW_BEFORE_MS
}

const dateYMD = (v) => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v ?? '').slice(0, 10))

// Offset (localZurich − UTC) in ms at a given UTC instant.
function zurichOffsetMs(instantMs) {
  const p = {}
  const dtf = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Zurich', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  })
  for (const x of dtf.formatToParts(new Date(instantMs))) p[x.type] = x.value
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - instantMs
}

// Zurich wall-clock (date+time on a game row) → absolute UTC epoch ms.
// Exported: several jobs need the same kickoff instant, and `games` stores
// date and time as separate DST-naive columns — re-deriving this is how you get a
// job that fires an hour late for half the year.
export function gameStartMs(game) {
  const ymd = dateYMD(game.date)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return null
  const [hh, mm] = String(game.time ?? '').split(':')
  if (hh == null || mm == null || hh === '') return null
  const [y, mo, d] = ymd.split('-').map(Number)
  const guess = Date.UTC(y, mo - 1, d, Number(hh), Number(mm))
  const corrected = guess - zurichOffsetMs(guess)
  return guess - zurichOffsetMs(corrected)
}

// Season string ("YYYY/YY") containing a given YYYY-MM-DD. Delegates to the
// shared module — this was the FIFTH inline copy of the Jun-1 cutover and the
// only one no test covered. It is still needed because the season is persisted
// into the saved match-sheet snapshot; it is no longer used to FILTER a roster.
const seasonForDate = seasonForYmd

const firstInitial = (name) => {
  const s = String(name ?? '').trim()
  return s ? s.charAt(0).toUpperCase() + '.' : ''
}

// Jersey 0 is not a legal volleyball number — in `members` it means "never set",
// so render it as blank rather than a column of zeros on the sheet.
const jersey = (n) => (n == null || Number(n) === 0 ? null : Number(n))

// Jersey number ascending, as the scorer reads them off the sheet; unnumbered
// players (staff, late entries) last.
const byJersey = (a, b) => (a.number == null ? Infinity : a.number) - (b.number == null ? Infinity : b.number)

/**
 * Libero is a per-MATCH designation in the rules, not a property of a person — but the
 * only thing we hold is `members.position`, a club-wide json array. So it seeds the
 * flag, and the coach corrects it per game (which is the whole point of game_rosters).
 */
function seedLibero(position) {
  if (!position) return false
  const raw = typeof position === 'string' ? position : JSON.stringify(position)
  return /libero/i.test(raw)
}

/** Members who RSVP'd "confirmed" (confirmed guests included). */
async function loadRsvpRoster(database, game, gameId, season, captainId) {
  const confirmedRows = await database('participations')
    .where('activity_type', 'game')
    .where('activity_id', String(gameId))
    .where('status', 'confirmed')
    .select('member')
  const confirmedIds = new Set(confirmedRows.map((r) => Number(r.member)))

  const rows = await squadRows(database, game.kscw_team, season, gameId)

  const roster = rows
    .filter((r) => confirmedIds.has(Number(r.id)))
    .map((r) => ({
      member: Number(r.id),
      number: jersey(r.number),
      last_name: r.last_name || '',
      first_initial: firstInitial(r.first_name),
      birthdate: r.birthdate ? dateYMD(r.birthdate) : null,
      is_captain: captainId != null && Number(r.id) === captainId,
      is_libero: seedLibero(r.position),
      licence: null,
      eligible: true,
      added: false,
      dropped: false,
    }))
    .sort(byJersey)

  return { source: 'rsvp', roster, coaches: [], closed_at: null }
}

/**
 * The full squad available for one game — the pool the coach may add from, and the
 * set the RSVP fallback resolves confirmations against.
 *
 * That is the team's season roster PLUS anyone the coach opened this game to
 * (migration 271). Guests are the whole reason the emergency pool exists: a borrowed
 * player has no `member_teams` row on this team, so without the union they RSVP
 * "confirmed", vanish from the sheet, and are rejected as an invalid `added`
 * player at line 515 — silently un-selectable for the one game they were invited to.
 *
 * `gameId` is optional so a caller with only a team in hand still gets the plain
 * roster; every in-tree caller passes it.
 */
async function squadRows(database, teamId, season, gameId = null) {
  const memberCols = [
    'members.id as id',
    'members.number as number',
    'members.position as position',
    'members.first_name as first_name',
    'members.last_name as last_name',
    'members.birthdate as birthdate',
  ]

  // ⚠ No season predicate: `teamId` is game.kscw_team, and a teams row belongs
  // to exactly one season by construction, so the FK already pins it. The season
  // filter could only SUBTRACT — dropping a player whose stamp lagged out of the
  // RSVP fallback roster, the bench and the server-side add-player validation.
  const rostered = await database('member_teams')
    .join('members', 'members.id', 'member_teams.member')
    .where('member_teams.team', teamId)
    .select(memberCols)

  if (gameId == null) return rostered

  // Players only: a called-up team's coaches / TRs (migration 408) come as staff,
  // and staff never fill a playing line. They stay in officialPoolIds below.
  const guests = await database('game_guests')
    .join('members', 'members.id', 'game_guests.member')
    .where('game_guests.game', gameId)
    .where('game_guests.is_staff', false)
    .select(memberCols)

  // The migration-271 skip trigger already keeps a player off `game_guests` when
  // they are on the game's own team, but the two lists can still overlap.
  // Dedupe on member id.
  const seen = new Set(rostered.map((r) => Number(r.id)))
  return [...rostered, ...guests.filter((g) => !seen.has(Number(g.id)))]
}

/**
 * The coach's saved sheet. When rows exist they ARE the sheet — a coach has looked at
 * this game and corrected it.
 */
async function loadSavedSheet(database, gameId) {
  const rows = await database('game_rosters').where('game', gameId).select('*')
  if (!rows.length) return null

  const roster = rows
    .map((r) => ({
      member: r.member == null ? null : Number(r.member),
      number: jersey(r.number),
      last_name: r.last_name || '',
      first_initial: r.first_initial || '',
      birthdate: r.birthdate ? dateYMD(r.birthdate) : null,
      is_captain: r.is_captain === true,
      is_libero: r.is_libero === true,
      licence: r.licence,
      eligible: r.eligible !== false,
      added: r.added === true,
      dropped: r.dropped === true,
    }))
    .sort(byJersey)

  return {
    source: 'rsvp',
    roster,
    coaches: [],
    closed_at: null,
    edited_by: rows[0].edited_by_name || null,
    edited_at: rows[0].date_updated || null,
  }
}

/**
 * Team officials from our own DB. Our `teams_coaches` junction has NO role column, so
 * these come back unlabelled until the coach assigns one.
 */
async function dbCoaches(database, teamId) {
  const rows = await database('teams_coaches')
    .join('members', 'members.id', 'teams_coaches.members_id')
    .where('teams_coaches.teams_id', teamId)
    .select('members.id as id', 'members.first_name as first_name', 'members.last_name as last_name', 'members.birthdate as birthdate')
  return rows.map((r) => ({
    ref: `m:${r.id}`,
    member: Number(r.id),
    last_name: r.last_name || '',
    first_initial: firstInitial(r.first_name),
    birthdate: r.birthdate ? dateYMD(r.birthdate) : null,
    role: null,
  }))
}

// The scoresheet's order: Coach, Assistant coach 1 & 2, Physiotherapist, Medical doctor.
// An unassigned official (a teams_coaches fallback row) sorts last.
const OFFICIAL_ROLES = ['coach', 'assistant_coach_1', 'assistant_coach_2', 'physio', 'doctor']
const roleRank = (role) => {
  const i = OFFICIAL_ROLES.indexOf(role)
  return i === -1 ? OFFICIAL_ROLES.length : i
}
const sortOfficials = (list) => [...list].sort((a, b) => roleRank(a.role) - roleRank(b.role))

/**
 * The coach's saved officials. When rows exist they ARE the officials — same snapshot
 * rule as the players (loadSavedSheet), in their own table (migration 372).
 */
async function loadSavedOfficials(database, gameId) {
  const rows = await database('game_roster_officials').where('game', gameId).select('*')
  if (!rows.length) return null
  return rows.map((r) => ({
    ref: r.member != null ? `m:${r.member}` : `s:${r.id}`,
    member: r.member == null ? null : Number(r.member),
    last_name: r.last_name || '',
    first_initial: r.first_initial || '',
    birthdate: r.birthdate ? dateYMD(r.birthdate) : null,
    role: r.role ?? null,
  }))
}

/** Written on the RSVP of a player the coach takes off the sheet, unless they left a note. */
export const SHEET_DROP_NOTE = 'Taken off the match sheet by the coach'

/** Who left the sheet and who joined it. Both sides are member ids. */
export function sheetMembershipChange(before, after) {
  const was = new Set(before)
  const now = new Set(after)
  return {
    leaving: [...was].filter((id) => !now.has(id)),
    joining: [...now].filter((id) => !was.has(id)),
  }
}

/**
 * The RSVP follows the sheet: off it is a No, on it is a Yes (owner, 06.11.2026). Raw knex on
 * purpose: no fine, no email and no bell for the player, the coach only made a call about the
 * list. The database triggers still run. A guest on this team's roster cannot be a Yes
 * (trg_participations_guest_block); they are on the list through the sheet anyway, and guests
 * do not count in the comparison.
 */
export async function writeSheetRsvps(trx, { gameId, teamId, leaving, joining, userId }) {
  const members = [...leaving, ...joining]
  if (!members.length) return { declined: 0, confirmed: 0 }
  const activity = { activity_type: 'game', activity_id: String(gameId) }
  const [rows, guests] = await Promise.all([
    trx('participations').where(activity).whereNull('session_id').whereIn('member', members)
      .select('id', 'member', 'status', 'note'),
    trx('member_teams').where('team', teamId).where('guest_level', '>', 0).whereIn('member', members).pluck('member'),
  ])
  const byMember = new Map(rows.map((r) => [Number(r.member), r]))
  const guestIds = new Set(guests.map(Number))
  const now = new Date()
  const edited = { last_status_edited_by: userId ?? null, last_status_edited_at: now, date_updated: now }

  async function write(member, status, note) {
    const row = byMember.get(member)
    const noted = { note, last_note_edited_by: userId ?? null, last_note_edited_at: now }
    if (!row) {
      await trx('participations').insert({ ...activity, member, status, ...edited, ...(note ? noted : {}), date_created: now })
    } else if (note !== undefined && note !== row.note) {
      await trx('participations').where('id', row.id).update({ status, ...edited, ...noted })
    } else {
      await trx('participations').where('id', row.id).update({ status, ...edited })
    }
  }

  let declined = 0
  for (const member of leaving) {
    const row = byMember.get(member)
    if (row?.status === 'declined') continue
    await write(member, 'declined', row?.note?.trim() ? row.note : SHEET_DROP_NOTE)
    declined += 1
  }
  let confirmed = 0
  for (const member of joining) {
    const row = byMember.get(member)
    if (guestIds.has(member) || row?.status === 'confirmed') continue
    await write(member, 'confirmed', row?.note === SHEET_DROP_NOTE ? null : undefined)
    confirmed += 1
  }
  return { declined, confirmed }
}

/** The saved sheet is replaced whole: rows exist → they are the sheet. */
async function writeSheetRows(trx, gameId, rows, { source, actorName, actorEmail, createdAt, now }) {
  await trx('game_rosters').where('game', gameId).del()
  if (!rows.length) return
  await trx('game_rosters').insert(rows.map((r) => ({
    game: Number(gameId),
    member: r.member,
    last_name: r.last_name,
    first_initial: r.first_initial,
    birthdate: r.birthdate,
    licence: r.licence,
    eligible: r.eligible !== false,
    number: r.number,
    is_captain: r.is_captain === true,
    is_libero: r.is_libero === true,
    added: r.added === true,
    dropped: r.dropped === true,
    source,
    edited_by_name: actorName,
    edited_by_email: actorEmail,
    date_created: createdAt,
    date_updated: now,
  })))
}

/** Is this member a coach or team responsible of the playing team? */
/**
 * Member ids a coach may add as a match-sheet official: the playing team's staff
 * (coaches + TRs), its roster and this game's called-up guests. The GET already
 * hands a coach every one of those people's DoB (bench / officials), so adding them
 * reveals nothing new. It used to be ANY active club member — which turned
 * "add as official, re-read the sheet" into a club-wide birthdate lookup
 * (2026-09-28 audit).
 */
export async function officialPoolIds(database, teamId, gameId) {
  if (teamId == null) return new Set()
  const team = await database('teams').where('id', teamId).first('sport')
  const sport = team?.sport === 'volleyball' || team?.sport === 'basketball' ? team.sport : null
  const [roster, guests, coaches, trs, club] = await Promise.all([
    database('member_teams').where('team', teamId).pluck('member'),
    database('game_guests').where('game', gameId).pluck('member'),
    database('teams_coaches').where('teams_id', teamId).pluck('members_id'),
    database('teams_responsibles').where('teams_id', teamId).pluck('members_id'),
    // Any active member of the team's sport may sit on the bench (owner 28.11.2026):
    // a coach from another team helping out. sport_section 'both' (dual or unknown)
    // is allowed, like every other sport-scope check (member-sport.js).
    sport
      ? database('members').where('kscw_membership_active', true)
        .whereIn('sport_section', [sport, 'both']).pluck('id')
      : [],
  ])
  return new Set([...roster, ...guests, ...coaches, ...trs, ...club].filter((x) => x != null).map(Number))
}

export async function isTeamLeader(database, memberId, teamId) {
  if (memberId == null || teamId == null) return false
  // Active teams only (audit 2026-09-28 F31) — a seat left on an archived
  // team is not a coach of anything playing now.
  const active = await database('teams').where({ id: teamId, active: true }).first('id')
  if (!active) return false
  const [coach, tr] = await Promise.all([
    database('teams_coaches').where({ teams_id: teamId, members_id: memberId }).first('id'),
    database('teams_responsibles').where({ teams_id: teamId, members_id: memberId }).first('id'),
  ])
  return !!coach || !!tr
}

/**
 * Is this member a coach or TR of a team this specific game was opened to as a guest
 * (migration 271)? Deliberately checks EVERY opening on the game, not just one — a game
 * opened to two teams at once puts three staffs at the same check-in.
 */
export async function isGuestTeamLeader(database, memberId, gameId) {
  if (memberId == null || gameId == null) return false
  const openings = await database('game_guest_teams').where('game', gameId).select('team')
  for (const o of openings) {
    if (await isTeamLeader(database, memberId, o.team)) return true
  }
  return false
}

/**
 * Member ids on this game's playing sheet — the same two sources, in the same order,
 * as the match sheet itself: the coach's saved snapshot (minus dropped players), else
 * confirmed RSVPs. Officials are left out on purpose; callers that want the staff check
 * isTeamLeader themselves.
 *
 * Exported for live scoring (live-scoring.js), the participant check (game-participant.js)
 * and Show IDs (identity-document.js): "on the sheet" must mean the people the scorer's
 * sheet would list, not a second definition that drifts.
 */
export async function gameSheetMemberIds(database, game) {
  const saved = await loadSavedSheet(database, game.id)
  if (saved) {
    return new Set(saved.roster.filter((r) => !r.dropped && r.member != null).map((r) => r.member))
  }
  // Confirmed RSVPs count only from the squad (roster ∪ called-up guests), exactly
  // as loadRsvpRoster builds the sheet. Any member may RSVP to any game, so the bare
  // RSVP list let a stranger become a "participant" (audit 2026-10-11, H1).
  const rows = await database('participations')
    .where('activity_type', 'game')
    .where('activity_id', String(game.id))
    .where('status', 'confirmed')
    .pluck('member')
  const squad = new Set((await squadRows(database, game.kscw_team, null, game.id)).map((r) => Number(r.id)))
  return new Set(rows.filter((x) => x != null).map(Number).filter((id) => squad.has(id)))
}

export function registerScorerRoster(router, { database, logger }) {
  const log = logger.child({ endpoint: 'scorer-roster' })

  /**
   * Resolve caller → { access, member, game } or an error response.
   * access: 'admin' | 'coach' | 'guest_coach' | 'scorer' | 'board'
   */
  async function authorize(req, res) {
    const isAdmin = req.accountability?.admin === true
    const userId = req.accountability?.user
    if (!userId && !isAdmin) {
      res.status(401).json({ error: 'Authentication required' })
      return null
    }

    const gameId = req.params.gameId
    const game = await database('games').where('id', gameId).first('*')
    if (!game) {
      res.status(404).json({ error: 'Game not found' })
      return null
    }

    const member = userId ? await database('members').where('user', userId).first('id') : null

    const isScorer = !!member && ROSTER_ROLE_COLS.some(
      (col) => game[col] != null && Number(game[col]) === Number(member.id),
    )
    const isCoach = !!member && await isTeamLeader(database, Number(member.id), game.kscw_team)
    const isGuestCoach = !isCoach && !!member && await isGuestTeamLeader(database, Number(member.id), game.id)

    const isBoard = !isAdmin && !member && await isLedboxBoard(database, userId)

    const access = isAdmin ? 'admin'
      : (isCoach ? 'coach' : (isGuestCoach ? 'guest_coach' : (isScorer ? 'scorer' : (isBoard ? 'board' : null))))
    if (!access) {
      res.status(403).json({
        error: 'Not the assigned scorer, coach or team responsible for this game',
        code: 'not_scorer',
      })
      return null
    }

    // Time window — per audience. Admins bypass.
    if (access !== 'admin') {
      const startMs = gameStartMs(game)
      if (startMs == null) {
        res.status(403).json({ error: 'Game has no scheduled time', code: 'no_time' })
        return null
      }
      if (!inRosterWindow(access, startMs, Date.now())) {
        res.status(403).json({ error: 'Roster is not available at this time', code: 'outside_window' })
        return null
      }
    }

    // The sheet we hold is the PLAYING team's. A scorer only ever scores a home game;
    // a coach travels to away games too.
    if (game.kscw_team == null) {
      res.status(422).json({ error: 'Game has no KSCW team', code: 'not_home' })
      return null
    }
    if ((access === 'scorer' || access === 'board') && game.type !== 'home') {
      res.status(422).json({ error: 'Roster is only available for home games', code: 'not_home' })
      return null
    }

    return { access, member, game, gameId }
  }

  /**
   * The sheet as it stands. Players: saved snapshot if the coach edited them, else RSVP.
   * Officials: saved snapshot, else the team's teams_coaches.
   */
  async function buildSheet(game, gameId, season, captainId) {
    const [saved, savedOfficials] = await Promise.all([
      loadSavedSheet(database, gameId),
      loadSavedOfficials(database, gameId),
    ])
    const sheet = saved
      ? { ...saved, edited: true }
      : { ...(await loadRsvpRoster(database, game, gameId, season, captainId)), edited: false }
    const officials = savedOfficials ?? await dbCoaches(database, game.kscw_team)
    return { ...sheet, coaches: sortOfficials(officials), officials_edited: savedOfficials != null }
  }

  // ── GET: read the sheet ───────────────────────────────────────────────────
  router.get('/scorer/game/:gameId/roster', async (req, res) => {
    try {
      const auth = await authorize(req, res)
      if (!auth) return
      const { access, game, gameId } = auth

      const season = seasonForDate(dateYMD(game.date))
      const teamRow = await database('teams').where('id', game.kscw_team).first('captain')
      const captainId = teamRow?.captain != null ? Number(teamRow.captain) : null

      const sheet = await buildSheet(game, gameId, season, captainId)
      const coaches = sheet.coaches

      // The pool the coach may add from, in an emergency. Scorers never add, so they
      // don't get a squad list they have no business seeing.
      let bench = []
      if (access === 'coach' || access === 'admin') {
        const onSheet = new Set(sheet.roster.map((r) => r.member).filter((m) => m != null))
        bench = (await squadRows(database, game.kscw_team, season, gameId))
          .filter((r) => !onSheet.has(Number(r.id)))
          .map((r) => ({
            member: Number(r.id),
            number: jersey(r.number),
            last_name: r.last_name || '',
            first_initial: firstInitial(r.first_name),
            birthdate: r.birthdate ? dateYMD(r.birthdate) : null,
            is_libero: seedLibero(r.position),
          }))
          .sort(byJersey)
      }

      const startMs = gameStartMs(game)
      const withBirthdate = birthdatesVisible(access, startMs, Date.now())
      const dob = (r) => (withBirthdate ? r : { ...r, birthdate: null })
      sheet.roster = sheet.roster.map(dob)
      bench = bench.map(dob)

      await writeUserLog(database, log, {
        accountability: req.accountability,
        action: 'read',
        collection: 'games',
        recordId: gameId,
        data: {
          what: 'match_sheet',
          as: access,
          team: game.kscw_team,
          season,
          source: sheet.source,
          edited: sheet.edited,
          count: sheet.roster.length,
          coaches: coaches.length,
        },
      })

      res.json({
        data: {
          game: {
            id: game.id,
            home_team: game.home_team,
            away_team: game.away_team,
            date: dateYMD(game.date),
            time: game.time ? String(game.time).slice(0, 5) : null,
          },
          access,
          can_edit: access === 'coach' || access === 'admin',
          birthdates_hidden: !withBirthdate,
          source: sheet.source,
          edited: sheet.edited,
          edited_by: sheet.edited_by ?? null,
          officials_edited: sheet.officials_edited,
          closed_at: sheet.closed_at,
          roster: sheet.roster,
          coaches: coaches.map(dob),
          bench,
        },
      })
    } catch (err) {
      log.error({
        msg: `GET scorer/game/:id/roster: ${err.message}`,
        endpoint: 'scorer/game/:gameId/roster',
        userId: req.accountability?.user || null,
        method: req.method,
        stack: err.stack,
      })
      res.status(500).json({ error: 'Internal error' })
    }
  })

  // ── POST: the coach adjusts the sheet ─────────────────────────────────────
  //
  // Body: { players: [{ member, number, is_captain, is_libero, dropped }], added: [memberId] }
  //
  // Identity (name / DoB / licence) is NEVER taken from the request — it is re-derived
  // server-side from the base sheet and from `members`. The client may only move the
  // three flags the coach owns, strike a player off, or add one from the team's own squad.
  router.post('/scorer/game/:gameId/roster', async (req, res) => {
    try {
      const auth = await authorize(req, res)
      if (!auth) return
      const { access, member, game, gameId } = auth

      // Fail-closed allow-list, not a deny-list: a `guest_coach` reads the same sheet as the
      // host coach (see file header) but must never edit it — being lent players for one
      // fixture is not a standing power over the host team's roster.
      if (access !== 'admin' && access !== 'coach') {
        return res.status(403).json({ error: 'Not authorized to edit the sheet', code: 'read_only' })
      }

      const body = req.body ?? {}
      const edits = Array.isArray(body.players) ? body.players : []
      const addedIds = Array.isArray(body.added) ? body.added.map(Number).filter(Number.isInteger) : []

      const season = seasonForDate(dateYMD(game.date))
      const teamRow = await database('teams').where('id', game.kscw_team).first('captain')
      const captainId = teamRow?.captain != null ? Number(teamRow.captain) : null

      // Re-derive the base sheet from the RSVPs, not from the saved snapshot — otherwise an
      // edit compounds on an edit.
      const base = await loadRsvpRoster(database, game, gameId, season, captainId)

      // An added player must actually be in the team's squad this season. Without this a
      // coach could put any member of the club onto their sheet.
      const squad = await squadRows(database, game.kscw_team, season, gameId)
      const squadById = new Map(squad.map((r) => [Number(r.id), r]))
      const onBase = new Set(base.roster.map((r) => r.member).filter((m) => m != null))
      // Also whoever the sheet keeps on it although the base no longer names them: the base
      // follows the RSVPs, so someone struck off earlier has left it, and
      // putting them back is an add.
      const keptOn = edits.filter((e) => e && e.dropped === false).map((e) => Number(e.member))
      const validAdded = [...new Set([...addedIds, ...keptOn])].filter((id) => squadById.has(id) && !onBase.has(id))

      const editByMember = new Map(
        edits
          .filter((e) => e && Number.isInteger(Number(e.member)))
          .map((e) => [Number(e.member), e]),
      )

      const clampNumber = (n) => {
        const v = Number(n)
        return Number.isInteger(v) && v >= 1 && v <= 99 ? v : null
      }

      const rows = base.roster.map((r) => {
        const e = r.member != null ? editByMember.get(r.member) : null
        return {
          ...r,
          number: e && 'number' in e ? clampNumber(e.number) : r.number,
          is_captain: e ? e.is_captain === true : r.is_captain,
          is_libero: e ? e.is_libero === true : r.is_libero,
          dropped: e ? e.dropped === true : false,
        }
      })

      for (const id of validAdded) {
        const m = squadById.get(id)
        const e = editByMember.get(id)
        rows.push({
          member: id,
          number: e && 'number' in e ? clampNumber(e.number) : jersey(m.number),
          last_name: m.last_name || '',
          first_initial: firstInitial(m.first_name),
          birthdate: m.birthdate ? dateYMD(m.birthdate) : null,
          is_captain: e ? e.is_captain === true : false,
          is_libero: e ? e.is_libero === true : seedLibero(m.position),
          licence: null,
          eligible: true,
          added: true,
          dropped: false,
        })
      }

      // Captain is exclusive on a match sheet — keep the first, drop the rest.
      let seenCaptain = false
      for (const r of rows) {
        if (!r.is_captain || r.dropped) { r.is_captain = false; continue }
        if (seenCaptain) r.is_captain = false
        else seenCaptain = true
      }

      // Actor capture: raw-knex writes bypass Directus's revision trail, so the acting
      // user is lost unless we persist it (CLAUDE.md → Audit logging).
      const userRow = req.accountability?.user
        ? await database('directus_users')
          .where('id', req.accountability.user)
          .first('first_name', 'last_name', 'email')
        : null
      const actorName = userRow
        ? [userRow.first_name, userRow.last_name].filter(Boolean).join(' ') || null
        : null
      const actorEmail = userRow?.email ?? null

      // Who actually moved in this save, against the sheet as it stood. Only a volleyball
      // sheet moves RSVPs; a basketball sheet stays what it was.
      const isVb = String(game.game_id ?? '').startsWith('vb_')
      const previous = await loadSavedSheet(database, gameId)
      const onSheet = (list) => list.filter((r) => !r.dropped && r.member != null).map((r) => r.member)
      const { leaving, joining } = isVb
        ? sheetMembershipChange(onSheet(previous?.roster ?? base.roster), onSheet(rows))
        : { leaving: [], joining: [] }

      const now = new Date()
      const rsvps = await database.transaction(async (trx) => {
        await writeSheetRows(trx, gameId, rows, { source: base.source, actorName, actorEmail, createdAt: now, now })
        return writeSheetRsvps(trx, {
          gameId, teamId: game.kscw_team, leaving, joining, userId: req.accountability?.user,
        })
      })

      const dropped = rows.filter((r) => r.dropped).length
      const added = rows.filter((r) => r.added).length

      await writeUserLog(database, log, {
        accountability: req.accountability,
        action: 'update',
        collection: 'game_rosters',
        recordId: gameId,
        data: {
          what: 'match_sheet_edit',
          team: game.kscw_team,
          season,
          source: base.source,
          count: rows.length,
          added,
          dropped,
          left_sheet: leaving,
          joined_sheet: joining,
          rsvps,
          by_member: member ? Number(member.id) : null,
        },
      })

      res.json({
        data: {
          saved: true,
          count: rows.length,
          added,
          dropped,
          rsvps,
        },
      })
    } catch (err) {
      log.error({
        msg: `POST scorer/game/:id/roster: ${err.message}`,
        endpoint: 'scorer/game/:gameId/roster',
        userId: req.accountability?.user || null,
        method: req.method,
        stack: err.stack,
      })
      res.status(500).json({ error: 'Internal error' })
    }
  })

  // ── POST: the coach sets the officials ────────────────────────────────────
  //
  // Body: { officials: [{ ref, role }] }
  //   ref  — `m:<memberId>` (a club member), `s:<rowId>` (an unlinked official already in
  //          this game's saved snapshot). Opaque to the client; the GET hands each official
  //          its ref.
  //   role — coach | assistant_coach_1 | assistant_coach_2 | physio | doctor | null.
  //
  // Identity (name / DoB) is NEVER taken from the request — re-derived from `members`
  // or the snapshot, exactly as the players POST does. Anyone active in the CLUB may
  // be added, not only the team's staff: a physio or a stand-in coach from another team
  // is precisely who this is for.
  router.post('/scorer/game/:gameId/officials', async (req, res) => {
    try {
      const auth = await authorize(req, res)
      if (!auth) return
      const { access, member, game, gameId } = auth
      if (access !== 'admin' && access !== 'coach') {
        return res.status(403).json({ error: 'Not authorized to edit the sheet', code: 'read_only' })
      }

      const input = Array.isArray(req.body?.officials) ? req.body.officials : null
      if (!input || input.length > 10) {
        return res.status(400).json({ error: 'officials must be an array of at most 10', code: 'invalid' })
      }

      const [baseList, saved, pool] = await Promise.all([
        dbCoaches(database, game.kscw_team),
        loadSavedOfficials(database, gameId),
        officialPoolIds(database, game.kscw_team, gameId),
      ])
      // Members already on the bench (team / snapshot) may stay even if they are
      // not flagged club-active — dropping the team's own coach on a flag would be absurd.
      const known = new Map()
      for (const o of [...baseList, ...(saved ?? [])]) known.set(o.ref, o)

      const memberIds = input
        .map((o) => /^m:(\d+)$/.exec(String(o?.ref ?? ''))?.[1])
        .filter(Boolean)
        .map(Number)
      const memberRows = memberIds.length
        ? await database('members')
          .whereIn('id', memberIds)
          .select('id', 'first_name', 'last_name', 'birthdate', 'kscw_membership_active')
        : []
      const memberById = new Map(memberRows.map((m) => [Number(m.id), m]))

      const rows = []
      const seenRef = new Set()
      const seenRole = new Set()
      for (const o of input) {
        const ref = String(o?.ref ?? '')
        const role = o?.role == null || o.role === '' ? null : String(o.role)
        if (role != null && !OFFICIAL_ROLES.includes(role)) {
          return res.status(400).json({ error: `Unknown role ${role}`, code: 'invalid_role' })
        }
        if (role != null && seenRole.has(role)) {
          return res.status(400).json({ error: `Role ${role} assigned twice`, code: 'duplicate_role' })
        }
        if (seenRef.has(ref)) continue
        const mid = /^m:(\d+)$/.exec(ref)?.[1]
        let identity = null
        if (mid) {
          const m = memberById.get(Number(mid))
          // Known (team / snapshot) always; otherwise only the team's own people.
          if (m && (known.has(ref) || (m.kscw_membership_active === true && pool.has(Number(m.id))))) {
            identity = {
              member: Number(m.id),
              last_name: m.last_name || '',
              first_initial: firstInitial(m.first_name),
              birthdate: m.birthdate ? dateYMD(m.birthdate) : null,
            }
          }
        } else if (known.has(ref)) {
          const k = known.get(ref)
          identity = { member: null, last_name: k.last_name, first_initial: k.first_initial, birthdate: k.birthdate }
        }
        if (!identity) {
          return res.status(400).json({ error: `Unknown official ${ref}`, code: 'invalid_official' })
        }
        seenRef.add(ref)
        if (role != null) seenRole.add(role)
        rows.push({ ...identity, role })
      }

      const userRow = req.accountability?.user
        ? await database('directus_users').where('id', req.accountability.user).first('first_name', 'last_name', 'email')
        : null
      const actorName = userRow ? [userRow.first_name, userRow.last_name].filter(Boolean).join(' ') || null : null
      const actorEmail = userRow?.email ?? null

      const now = new Date()
      await database.transaction(async (trx) => {
        await trx('game_roster_officials').where('game', gameId).del()
        if (rows.length) {
          await trx('game_roster_officials').insert(rows.map((r) => ({
            game: Number(gameId),
            member: r.member,
            last_name: r.last_name,
            first_initial: r.first_initial,
            birthdate: r.birthdate,
            role: r.role,
            source: 'team',
            edited_by_name: actorName,
            edited_by_email: actorEmail,
            date_created: now,
            date_updated: now,
          })))
        }
      })

      await writeUserLog(database, log, {
        accountability: req.accountability,
        action: 'update',
        collection: 'game_roster_officials',
        recordId: gameId,
        data: {
          what: 'match_sheet_officials_edit',
          team: game.kscw_team,
          source: 'team',
          officials: rows.map((r) => ({ member: r.member, role: r.role })),
          by_member: member ? Number(member.id) : null,
        },
      })

      res.json({ data: { saved: true, count: rows.length } })
    } catch (err) {
      log.error({
        msg: `POST scorer/game/:id/officials: ${err.message}`,
        endpoint: 'scorer/game/:gameId/officials',
        userId: req.accountability?.user || null,
        method: req.method,
        stack: err.stack,
      })
      res.status(500).json({ error: 'Internal error' })
    }
  })

  // ── GET: club members a coach may add as an official ──────────────────────
  //
  // Names only — no DoB, no contact data. The DoB is attached server-side when the
  // coach saves, and only for the people who actually end up on the sheet.
  // Scoped to officialPoolIds (team staff + roster + guests + active members of the
  // team's sport) — the POST
  // refuses anyone else, so offering them here would only produce a 400.
  router.get('/scorer/game/:gameId/official-candidates', async (req, res) => {
    try {
      const auth = await authorize(req, res)
      if (!auth) return
      if (auth.access !== 'admin' && auth.access !== 'coach') {
        return res.status(403).json({ error: 'Not authorized to edit the sheet', code: 'read_only' })
      }
      const q = String(req.query.q ?? '').trim()
      if (q.length < 2) return res.json({ data: [] })
      const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`
      const pool = [...await officialPoolIds(database, auth.game.kscw_team, auth.gameId)]
      if (!pool.length) return res.json({ data: [] })
      const rows = await database('members')
        .whereIn('id', pool)
        .where('kscw_membership_active', true)
        .where((qb) => qb
          .whereILike('first_name', like)
          .orWhereILike('last_name', like)
          .orWhereRaw(`(first_name || ' ' || last_name) ILIKE ?`, [like]))
        .orderBy(['last_name', 'first_name'])
        .limit(20)
        .select('id', 'first_name', 'last_name')
      res.json({
        data: rows.map((r) => ({
          ref: `m:${r.id}`,
          member: Number(r.id),
          first_name: r.first_name || '',
          last_name: r.last_name || '',
        })),
      })
    } catch (err) {
      log.error({
        msg: `GET scorer/game/:id/official-candidates: ${err.message}`,
        endpoint: 'scorer/game/:gameId/official-candidates',
        userId: req.accountability?.user || null,
        method: req.method,
        stack: err.stack,
      })
      res.status(500).json({ error: 'Internal error' })
    }
  })

  // ── DELETE: revert to the RSVPs ────────────────────────────────────
  router.delete('/scorer/game/:gameId/roster', async (req, res) => {
    try {
      const auth = await authorize(req, res)
      if (!auth) return
      const { access, game, gameId } = auth

      // Same fail-closed allow-list as POST — see its comment.
      if (access !== 'admin' && access !== 'coach') {
        return res.status(403).json({ error: 'Not authorized to edit the sheet', code: 'read_only' })
      }

      // "Reset" reverts the whole sheet — players AND officials. The RSVPs stay as they are.
      const [removed, removedOfficials] = await database.transaction(async (trx) => {
        return [
          await trx('game_rosters').where('game', gameId).del(),
          await trx('game_roster_officials').where('game', gameId).del(),
        ]
      })

      await writeUserLog(database, log, {
        accountability: req.accountability,
        action: 'delete',
        collection: 'game_rosters',
        recordId: gameId,
        data: { what: 'match_sheet_reset', team: game.kscw_team, rows: removed, officials: removedOfficials },
      })

      res.json({ data: { reset: true, rows: removed, officials: removedOfficials } })
    } catch (err) {
      log.error({
        msg: `DELETE scorer/game/:id/roster: ${err.message}`,
        endpoint: 'scorer/game/:gameId/roster',
        userId: req.accountability?.user || null,
        method: req.method,
        stack: err.stack,
      })
      res.status(500).json({ error: 'Internal error' })
    }
  })
}
