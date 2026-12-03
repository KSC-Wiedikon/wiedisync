/**
 * Basketplan tournaments → games (youth tournament teams: DU12, HU12, MU10, MU8…).
 *
 * These teams play no league. They are signed up (by the club, on Basketplan)
 * for tournaments, and the per-team page bp-sync reads (findTeamById.do) shows
 * nothing until the tournament's own game plan exists — days before, if at
 * all. So a parent saw "no games" for a team that was booked for four
 * Sundays. This sync reads the tournament pages instead: every tournament day
 * a KSCW team is registered for becomes an away `games` row for that team.
 *
 * SOURCE OF TRUTH is Basketplan: a team withdrawn there loses the row on the
 * next run (future days only — history stays). Rows carry source
 * `basketplan_tournament`, game_id `bpt_<tournamentId>_<yyyymmdd>`. A run whose
 * parse looks broken deletes nothing, though (planRemovals — the deletion floor).
 *
 * Once Basketplan publishes the tournament's real games, bp-sync imports them
 * as ordinary `basketplan` rows; the placeholder for that team and day is then
 * dropped here so the day is not listed twice.
 *
 * ACCESS: the tournament registrations are only visible logged in, with the
 * club's own account (BASKETPLAN_USERNAME / BASKETPLAN_PASSWORD, container env), plus
 * BASKETPLAN_TOTP_SECRET: the authenticator key (base32) Basketplan's 2FA asks a code from.
 * ⚠ Basketplan withdraws a team with a plain GET link
 * (withdrawTeamFromTournament.do). This module may only request the four
 * read pages in READ_PATHS — bpFetch refuses anything else, so no parsing
 * slip can ever follow that link.
 *
 * PRIVACY: a tournament page lists every club's coach with e-mail and phone.
 * Only the team ids are extracted; nothing else of those rows is kept or logged.
 */

import { createHash, createHmac } from 'node:crypto'
import { sweepGameAutoConfirm } from './game-auto-confirm-sweep.js'
import { logCronRun } from './error-log.js'
import { bbTournamentListStatus } from './scheduling-values.js'
import { ymd } from './bb-tournament-wishes.js'

const BP_BASE = 'https://www.basketplan.ch'
export const SOURCE = 'basketplan_tournament'
/** sync_runs key of this sync's heartbeat (a suspicious run lands as status 'error'). */
export const SYNC_SOURCE = 'bp_tournaments'
/** The deletion floor (planRemovals): a run never drops more than this share of the stored future days… */
export const MAX_DROP_SHARE = 0.5
/** …once that is at least this many (one withdrawal out of two days is ordinary). */
export const MASS_DROP_MIN = 3
/** Second login step once the account has an authenticator app (2FA, since Nov 2026). */
export const TOTP_PATH = '/authenticate2wayEnterGoogleCode.do'
export const READ_PATHS = ['/showLogin.do', '/authenticate.do', TOTP_PATH, '/findAllTournaments.do', '/findTournamentById.do']
/** Never in any allow-list: Basketplan withdraws a team with a plain GET to this. */
export const WITHDRAW_PATH = '/withdrawTeamFromTournament.do'
const DETAIL_DELAY_MS = 300

/** RFC 6238 code (SHA-1, 6 digits, 30 s) — what the authenticator app shows for this base32 key. */
export function totpCode(secret, now = Date.now()) {
  const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
  let bits = ''
  for (const ch of String(secret).replace(/[\s=]/g, '').toUpperCase()) {
    const v = ALPHABET.indexOf(ch)
    if (v < 0) throw new Error('bp-tournaments: BASKETPLAN_TOTP_SECRET is not base32')
    bits += v.toString(2).padStart(5, '0')
  }
  const key = Buffer.from((bits.match(/.{8}/g) || []).map((b) => parseInt(b, 2)))
  const counter = Buffer.alloc(8)
  counter.writeBigUInt64BE(BigInt(Math.floor(now / 30000)))
  const h = createHmac('sha1', key).update(counter).digest()
  const o = h[h.length - 1] & 15
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, '0')
}

/** Last 30 s step a code was sent for: the sync and the worker share one account, and a code may count once. */
let lastTotpStep = -1

const clean = (s) => String(s ?? '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim()
const cellsOf = (rowHtml) => [...rowHtml.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((m) => clean(m[1]))

/** 'dd.mm.yyyy' or 'dd.mm.yy' → 'yyyy-mm-dd', else null. */
export function bpDate(s) {
  const m = /^(\d{2})\.(\d{2})\.(\d{2}|\d{4})$/.exec(String(s ?? '').trim())
  if (!m) return null
  const y = m[3].length === 2 ? `20${m[3]}` : m[3]
  return `${y}-${m[2]}-${m[1]}`
}

const hhmm = (s) => (/^\d{2}:\d{2}$/.test(String(s ?? '').trim()) ? String(s).trim() : null)

/** findAllTournaments.do → [{ id, date, club, hall, from, to, status }] (one row per tournament). */
export function parseTournamentList(html) {
  const out = []
  const seen = new Set()
  for (const m of String(html).matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)) {
    const row = m[1]
    const id = /findTournamentById\.do\?tournamentId=(\d+)/.exec(row)?.[1]
    if (!id || seen.has(id)) continue
    const c = cellsOf(row)
    const date = bpDate(c[0])
    if (!date) continue
    seen.add(id)
    out.push({ id: Number(id), date, club: c[1] || null, hall: c[3] || null, from: hhmm(c[4]), to: hhmm(c[5]), status: c[8] || c[7] || null })
  }
  return out
}

const fold = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '')

/**
 * Id for a tournament Basketplan lists before it has a page (status
 * "Provisorisch", no tournamentId yet): negative, so it never meets a real one,
 * and stable per date + host club, so every sync finds the same row.
 */
export function provisionalId(date, club) {
  const n = createHash('sha1').update(`${date}|${fold(club)}`).digest().readUInt32BE(0) & 0x7fffffff
  return -(n || 1)
}

/** The list's rows WITHOUT a tournament page yet → same shape as parseTournamentList, provisional: true. */
export function parseProvisionalTournaments(html) {
  const out = []
  const seen = new Set()
  for (const m of String(html).matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)) {
    const row = m[1]
    if (/tournamentId=\d+/.test(row)) continue
    const c = cellsOf(row)
    const date = bpDate(c[0])
    if (!date || !c[1]) continue
    const id = provisionalId(date, c[1])
    if (seen.has(id)) continue
    seen.add(id)
    out.push({ id, provisional: true, date, club: c[1], hall: c[3] || null, from: hhmm(c[4]), to: hhmm(c[5]), status: c[8] || c[7] || null })
  }
  return out
}

/**
 * A provisional tournament got its Basketplan page: move its picks (and the
 * worker's journal) to the real row, matched by date + host club, and drop the
 * provisional row. Returns how many provisional rows were adopted.
 */
export async function adoptProvisional(db, realRows) {
  const real = realRows.filter((r) => Number(r.id) > 0 && r.host_club)
  if (!real.length) return 0
  const provisional = await db('bb_tournaments').where('id', '<', 0).select('id', 'date', 'host_club')
  let adopted = 0
  for (const p of provisional) {
    const match = real.find((r) => ymd(r.date) === ymd(p.date) && fold(r.host_club) === fold(p.host_club))
    if (!match) continue
    await db.transaction(async (trx) => {
      const taken = await trx('bb_tournament_picks').where('tournament', match.id).pluck('team')
      if (taken.length) await trx('bb_tournament_picks').where('tournament', p.id).whereIn('team', taken).del()
      await trx('bb_tournament_picks').where('tournament', p.id).update({ tournament: match.id })
      await trx('bb_tournament_registrations').where('tournament', p.id).update({ tournament: match.id })
      await trx('bb_tournaments').where('id', p.id).del()
    })
    adopted++
  }
  return adopted
}

/**
 * findTournamentById.do → { club, deadline, leagues, open, days: [{date, from, to, hall}], teamIds: [bp team id] }.
 * leagues = the "Ligen" table's codes (DU12Tu, MixU10M…); open = the page offers
 * "Anmelden". teamIds come only from the team links of the registrations table.
 */
export function parseTournamentDetail(html) {
  const s = String(html)
  const club = clean(/>\s*Verein\s*<\/td>\s*<td[^>]*>([\s\S]*?)<\/td>/.exec(s)?.[1]) || null
  const deadline = bpDate(/name="deadline"[^>]*value="([^"]*)"/.exec(s)?.[1])
  const open = /selectTeamForClubRegistration\.do/.test(s)

  const aStart = s.indexOf('Austragungen')
  const rStart = s.indexOf('<!-- registrations')
  const lStart = s.search(/>\s*Ligen\s*</)
  const leagues = []
  if (lStart !== -1 && aStart > lStart) {
    for (const m of s.slice(lStart, aStart).matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)) {
      const code = cellsOf(m[1])[0]
      if (code && code !== 'Name' && code !== 'Ligen' && !leagues.includes(code)) leagues.push(code)
    }
  }
  const days = []
  if (aStart !== -1) {
    const seg = s.slice(aStart, rStart > aStart ? rStart : undefined)
    for (const m of seg.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)) {
      const c = cellsOf(m[1])
      const date = bpDate(c[0])
      if (date) days.push({ date, from: hhmm(c[1]), to: hhmm(c[2]), hall: c[3] || null })
    }
  }

  const teamIds = []
  if (rStart !== -1) {
    for (const m of s.slice(rStart).matchAll(/findTeamById\.do\?teamId=(\d+)/g)) {
      const id = String(m[1])
      if (!teamIds.includes(id)) teamIds.push(id)
    }
  }
  // `registrations` false = the page carried no registrations table at all, so
  // an empty teamIds says nothing (holdRegistrations keeps the stored list).
  return { club, deadline, leagues, open, days, teamIds, registrations: rStart !== -1 }
}

const ymdKey = (d) => String(d).replace(/-/g, '')

/**
 * Desired game rows from the parsed tournaments. Pure — unit-tested.
 *   tournaments: [{ id, club, hall, from, to, days, teamIds }]
 *   teamsByBpId: { [bpTeamId]: { id, name, league, season } }
 */
export function planTournamentGames(tournaments, teamsByBpId) {
  const rows = []
  for (const t of tournaments) {
    const ours = t.teamIds.map((bp) => teamsByBpId[bp]).filter(Boolean)
    if (!ours.length) continue
    const days = t.days.length ? t.days : [{ date: t.date, from: t.from, to: t.to, hall: t.hall }]
    for (const d of days) {
      if (!d.date) continue
      for (const team of ours) {
        rows.push({
          game_id: `bpt_${t.id}_${ymdKey(d.date)}`,
          source: SOURCE,
          kscw_team: team.id,
          type: 'away',
          home_team: `Turnier · ${t.club || 'Basketplan'}`,
          away_team: team.name,
          date: d.date,
          time: d.from || t.from || '08:00',
          league: team.league || null,
          season: team.season || null,
          status: 'scheduled',
          // The list names the hall in full ("Kreisschule Mutschellen 1"), the
          // day row often short ("Kreisschule 1"): one-day tournaments take the
          // list's; a multi-day one keeps each day's own hall.
          away_hall_json: JSON.stringify({ name: (days.length === 1 ? t.hall || d.hall : d.hall || t.hall) || '' }),
        })
      }
    }
  }
  return rows
}

/**
 * bb_tournaments rows (migration 398) from the parsed tournaments. Pure.
 * `open` comes from the list's action column ("Anmelden") or, failing that,
 * the detail page's own Anmelden link. `list_status` stores that column as a
 * slug (migration 420): 'open' | 'closed' | NULL (bbTournamentListStatus).
 */
export function planTournamentRows(tournaments, kscwBpIds) {
  const ours = new Set([...kscwBpIds].map(String))
  return tournaments.map((t) => {
    const days = (t.days || []).map((d) => d.date).filter(Boolean).sort()
    return {
      id: t.id,
      date: days[0] || t.date,
      end_date: days.length > 1 ? days[days.length - 1] : null,
      host_club: t.club || null,
      hall: t.hall || t.days?.[0]?.hall || null,
      time_from: t.from || t.days?.[0]?.from || null,
      time_to: t.to || t.days?.[0]?.to || null,
      leagues: t.leagues || [],
      deadline: t.deadline || null,
      registration_open: t.status ? /^Anmelden$/i.test(t.status) : !!t.open,
      list_status: bbTournamentListStatus(t.status),
      registered_count: (t.teamIds || []).length,
      kscw_bp_team_ids: (t.teamIds || []).filter((id) => ours.has(String(id))),
    }
  })
}

/** Upsert the mirror. Tournaments that left the list are kept (picks hang off them). */
async function writeTournamentRows(db, rows) {
  const now = new Date()
  for (const r of rows) {
    await db('bb_tournaments').insert({ ...r, first_seen_at: now, last_seen_at: now })
      .onConflict('id').merge({ ...r, last_seen_at: now })
  }
}

/**
 * Which tournaments' registration lists this run may overwrite. Pure — unit-tested.
 *
 * The planRemovals floor below protects the GAME rows, but the mirror is written
 * first, and `kscw_bp_team_ids` is all the picks page and the registration worker
 * know about who is registered. A registrations table that stopped parsing reads
 * as "nobody registered": the page showed registered teams as open again, and the
 * worker would try to register a team someone entered by hand on Basketplan (its
 * journal only knows its own registrations). So the stored list and count stay
 *   - for a tournament whose page had no registrations table at all ('unread'), and
 *   - for every tournament when the run read no KSCW registration anywhere while
 *     the mirror still holds some for an upcoming one ('empty_registrations').
 * A real withdrawal of every KSCW team at once is held like the floor's
 * mass drop: the run warns and journals itself as suspicious until a person acts.
 *
 *   rows:   planTournamentRows output
 *   unread: Set of tournament ids whose detail page had no registrations table
 *   stored: Map id → { kscw_bp_team_ids, registered_count } from bb_tournaments
 * Returns the rows to write, the ids whose stored list was kept, and the reason.
 */
export function holdRegistrations(rows, { unread, stored, today }) {
  const storedIds = (r) => stored.get(Number(r.id))?.kscw_bp_team_ids || []
  const upcoming = (r) => !r.date || norm('date', r.date) >= today
  const storedAny = rows.some((r) => upcoming(r) && storedIds(r).length)
  const readAny = rows.some((r) => !unread.has(Number(r.id)) && r.kscw_bp_team_ids.length)
  const suspicious = storedAny && !readAny ? 'empty_registrations' : null
  const kept = []
  const out = rows.map((r) => {
    const s = stored.get(Number(r.id))
    if (!s || !(suspicious || unread.has(Number(r.id)))) return r
    kept.push(Number(r.id))
    return { ...r, kscw_bp_team_ids: s.kscw_bp_team_ids || [], registered_count: s.registered_count ?? null }
  })
  return { rows: out, kept, held: kept.filter((id) => (stored.get(id)?.kscw_bp_team_ids || []).length).length, suspicious }
}

const COMPARE = ['home_team', 'away_team', 'date', 'time', 'league', 'season', 'away_hall_json', 'type']
const norm = (f, v) => {
  if (v == null) return ''
  if (f === 'date') return v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10)
  if (f === 'time') return String(v).slice(0, 5)
  if (f === 'away_hall_json') return typeof v === 'string' ? v : JSON.stringify(v)
  return String(v)
}
const rowKey = (r) => `${r.game_id}:${r.kscw_team}`

/**
 * Which stored tournament rows this run removes. Pure — unit-tested.
 *
 * THE DELETION FLOOR. Basketplan is the source of truth, but a page that
 * stopped parsing — a layout change, an error page that still says "Logout" —
 * reads exactly like "every team withdrawn", and the run would wipe the
 * season's tournament days off the calendar. The parse cannot tell the two
 * apart (an empty list or registrations table carries no "this failed"
 * marker), so the rows only the parse wants gone ('dropped') are kept when
 *   - the parse found no KSCW tournament day at all ('empty_parse'), or
 *   - they are more than MAX_DROP_SHARE of the stored future days of synced
 *     teams, and at least MASS_DROP_MIN rows ('mass_drop').
 * Rows whose removal does not hang on the parse still go: the day has real
 * games now (bp-sync), or the team is no longer synced (inactive, no
 * bb_source_id). A real withdrawal is applied by the next run that is not
 * suspicious — after an 'empty_parse', any run that finds a KSCW day again; a
 * mass withdrawal the floor keeps holding is for a person (the run warns and
 * journals itself as suspicious every time).
 *
 *   existing:      every `basketplan_tournament` games row (id, game_id, kscw_team, date)
 *   wantedKeys:    rowKey of every row the parse wants (minus days with real games)
 *   desiredCount:  KSCW tournament days the parse found, before that subtraction
 *   realKeys:      `${kscw_team}:${yyyy-mm-dd}` of future real Basketplan games
 *   syncedTeamIds: Set of the teams this sync covers
 */
export function planRemovals(existing, { wantedKeys, desiredCount, realKeys, syncedTeamIds, today }) {
  const future = existing.filter((r) => norm('date', r.date) >= today)
  const synced = (r) => syncedTeamIds.has(Number(r.kscw_team))
  const stale = future.filter((r) => !wantedKeys.has(rowKey(r)))
  const sure = stale.filter((r) => !synced(r) || realKeys.has(`${r.kscw_team}:${norm('date', r.date)}`))
  const dropped = stale.filter((r) => !sure.includes(r))
  let suspicious = null
  if (dropped.length && !desiredCount) suspicious = 'empty_parse'
  else if (dropped.length >= MASS_DROP_MIN && dropped.length > future.filter(synced).length * MAX_DROP_SHARE) suspicious = 'mass_drop'
  return { remove: suspicious ? sure : stale, held: suspicious ? dropped : [], suspicious }
}

/**
 * A tiny cookie-carrying client restricted to an allow-list of paths — the
 * four read pages unless a caller (the registration worker) adds its two.
 * The withdraw path can never be allowed.
 */
export function bpClient(fetchImpl = fetch, { allow = READ_PATHS, allowWithdraw = false } = {}) {
  // Withdrawing is a plain GET on Basketplan: only the worker's explicit withdraw() asks for it.
  const allowed = new Set(allow.filter((p) => p !== WITHDRAW_PATH))
  if (allowWithdraw) allowed.add(WITHDRAW_PATH)
  let cookie = ''
  const take = (res) => {
    const set = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [res.headers.get('set-cookie')].filter(Boolean)
    for (const c of set) {
      const m = /^(JSESSIONID=[^;]+)/.exec(c)
      if (m) cookie = m[1]
    }
  }
  async function bpFetch(pathAndQuery, init = {}) {
    const url = new URL(pathAndQuery, BP_BASE)
    if (url.origin !== new URL(BP_BASE).origin || !allowed.has(url.pathname.replace(/;jsessionid=.*$/i, ''))) {
      throw new Error(`bp-tournaments: refusing ${url.pathname}`)
    }
    const res = await fetchImpl(url.toString(), {
      ...init,
      redirect: 'manual',
      headers: { 'User-Agent': 'KSCW-Sync/1.0', ...(cookie ? { Cookie: cookie } : {}), ...(init.headers || {}) },
    })
    take(res)
    return res
  }
  async function login(username, password, totpSecret = process.env.BASKETPLAN_TOTP_SECRET) {
    await bpFetch('/showLogin.do')
    const body = new URLSearchParams({
      j_username: username,
      j_password: createHash('md5').update(password).digest('hex'), // Basketplan hashes client-side
      p_password: '',
      deviceFingerprint: '',
    })
    const res = await bpFetch('/authenticate.do', { method: 'POST', body, headers: { 'Content-Type': 'application/x-www-form-urlencoded' } })
    let html = await res.text()
    // Success redirects to the club page; a failed login re-renders the form.
    if (res.status >= 400 || /name="j_username"/.test(html)) throw new Error('bp-tournaments: Basketplan login failed')
    if (/authenticate2wayEnterGoogleCode\.do/.test(html)) {
      if (!totpSecret) throw new Error('bp-tournaments: Basketplan asks a 2FA code — BASKETPLAN_TOTP_SECRET not set')
      let step = Math.floor(Date.now() / 30000)
      if (step <= lastTotpStep) {
        await new Promise((r) => setTimeout(r, (lastTotpStep + 1) * 30000 - Date.now() + 500))
        step = lastTotpStep + 1
      }
      lastTotpStep = step
      const code = new URLSearchParams({ deviceFingerprint: '', dummyText: '', googleCode: totpCode(totpSecret, step * 30000) })
      const res2 = await bpFetch(TOTP_PATH, { method: 'POST', body: code, headers: { 'Content-Type': 'application/x-www-form-urlencoded' } })
      html = await res2.text()
      if (res2.status >= 400 || /authenticate2way/.test(html)) throw new Error('bp-tournaments: Basketplan 2FA code rejected')
    } else if (/authenticate2way\w+\.do/.test(html)) {
      // E-mail or other second step: nothing a server can answer.
      throw new Error('bp-tournaments: Basketplan asks an e-mail 2FA code — switch the account to an authenticator app')
    }
  }
  async function getHtml(path) {
    const res = await bpFetch(path)
    if (!res.ok) throw new Error(`bp-tournaments: ${path} → ${res.status}`)
    const html = await res.text()
    if (!/Logout/.test(html)) throw new Error('bp-tournaments: not logged in (session lost)')
    return html
  }
  /** Raw request for the worker's form post: status + body, no login check. */
  async function request(path, init) {
    const res = await bpFetch(path, init)
    return { status: res.status, location: res.headers.get('location'), html: await res.text() }
  }
  return { login, getHtml, request }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

export async function syncBpTournaments(db, log, {
  fetchImpl = fetch,
  username = process.env.BASKETPLAN_USERNAME,
  password = process.env.BASKETPLAN_PASSWORD,
  today = new Date().toISOString().slice(0, 10),
  delayMs = DETAIL_DELAY_MS,
} = {}) {
  if (!username || !password) {
    log.warn('[BP Tournaments] BASKETPLAN_USERNAME/PASSWORD not set — skipped')
    return { skipped: 'no_credentials' }
  }

  const teams = await db('teams')
    .where('sport', 'basketball').where('active', true).whereNot('bb_source_id', '')
    .select('id', 'name', 'league', 'season', 'bb_source_id', 'features_enabled')
  const teamsByBpId = Object.fromEntries(teams.map((t) => [String(t.bb_source_id), { ...t, name: `KSC Wiedikon ${t.name}` }]))

  const client = bpClient(fetchImpl)
  await client.login(username, password)
  const list = parseTournamentList(await client.getHtml('/findAllTournaments.do'))

  const tournaments = []
  for (const t of list) {
    try {
      const d = parseTournamentDetail(await client.getHtml(`/findTournamentById.do?tournamentId=${t.id}`))
      // Host club from the list: the detail page's "Verein" label now also heads its registrations table.
      tournaments.push({ ...t, club: t.club || d.club, days: d.days, teamIds: d.teamIds, deadline: d.deadline, leagues: d.leagues, open: d.open, registrations: d.registrations })
    } catch (e) {
      // One unreadable tournament must not wipe the others' rows: abort before any write.
      throw new Error(`tournament ${t.id}: ${e.message}`)
    }
    if (delayMs) await sleep(delayMs)
  }

  // The picking page's copy (migration 398). Written first: it is harmless on
  // its own, and a failure here must not leave half-updated game rows. A
  // registrations table that did not parse keeps the stored lists (holdRegistrations).
  // Listed without a page yet (next phase, "Provisorisch"): pickable already,
  // no detail to read, no registrations, no calendar days. Logged in, Basketplan
  // hides them; the public list shows them, but without links for any row — so
  // a public row that is already a real tournament (same date + host club) is not provisional.
  let provisional = []
  try {
    // Node's default "Accept-Language: *" makes Basketplan leave the provisional rows out.
    const res = await fetchImpl(`${BP_BASE}/findAllTournaments.do`, { headers: { 'User-Agent': 'KSCW-Sync/1.0', 'Accept-Language': 'de-CH' } })
    if (!res.ok) throw new Error(`public list → ${res.status}`)
    const real = new Set(list.map((t) => `${t.date}|${fold(t.club)}`))
    provisional = parseProvisionalTournaments(await res.text()).filter((t) => !real.has(`${t.date}|${fold(t.club)}`))
  } catch (e) {
    log.warn(`[BP Tournaments] provisional tournaments not read: ${e.message}`)
  }
  const planned = planTournamentRows([...tournaments, ...provisional], Object.keys(teamsByBpId))
  const storedRegs = planned.length
    ? await db('bb_tournaments').whereIn('id', planned.map((r) => r.id)).select('id', 'kscw_bp_team_ids', 'registered_count')
    : []
  const regs = holdRegistrations(planned, {
    unread: new Set(tournaments.filter((t) => t.registrations === false).map((t) => Number(t.id))),
    stored: new Map(storedRegs.map((r) => [Number(r.id), r])),
    today,
  })
  await writeTournamentRows(db, regs.rows)
  const adopted = await adoptProvisional(db, regs.rows)

  // A kept list stands for the tournament's teams here too, or the unread page
  // would read as a withdrawal below.
  const keptIds = new Map(regs.rows.filter((r) => regs.kept.includes(Number(r.id))).map((r) => [Number(r.id), r.kscw_bp_team_ids]))
  const desired = planTournamentGames(
    tournaments.map((t) => (keptIds.has(Number(t.id)) ? { ...t, teamIds: keptIds.get(Number(t.id)) } : t)),
    teamsByBpId,
  )

  // A day Basketplan already publishes real games for (bp-sync, source
  // 'basketplan') needs no placeholder.
  const real = await db('games').where('source', 'basketplan').whereIn('kscw_team', teams.map((t) => t.id))
    .where('date', '>=', today).select('kscw_team', 'date')
  const realKeys = new Set(real.map((r) => `${r.kscw_team}:${norm('date', r.date)}`))
  const wanted = desired.filter((r) => !realKeys.has(`${r.kscw_team}:${r.date}`))

  const existing = await db('games').where('source', SOURCE)
    .select('id', 'game_id', 'kscw_team', ...COMPARE)
  const existingByKey = new Map(existing.map((r) => [rowKey(r), r]))
  const wantedKeys = new Set(wanted.map(rowKey))

  let created = 0, updated = 0, unchanged = 0, removed = 0
  for (const row of wanted) {
    const cur = existingByKey.get(rowKey(row))
    if (cur) {
      if (COMPARE.every((f) => norm(f, cur[f]) === norm(f, row[f]))) { unchanged++; continue }
      await db('games').where('id', cur.id).update({ ...row, date_updated: new Date() })
      updated++
    } else {
      const team = teams.find((t) => t.id === row.kscw_team)
      const fe = typeof team?.features_enabled === 'string' ? JSON.parse(team.features_enabled || '{}') : (team?.features_enabled || {})
      const extra = {}
      if (fe?.game_respond_by_days > 0) {
        extra.respond_by = new Date(Date.parse(`${row.date}T12:00:00Z`) - fe.game_respond_by_days * 86400000).toISOString().slice(0, 10)
      }
      await db('games').insert({ ...row, ...extra, referees_json: '[]', date_created: new Date(), date_updated: new Date() })
      created++
    }
  }
  // Withdrawn on Basketplan, or superseded by the real games: drop future rows
  // only — and nothing on the word of a parse that looks broken (planRemovals).
  const { remove, held, suspicious } = planRemovals(existing, {
    wantedKeys, desiredCount: desired.length, realKeys, syncedTeamIds: new Set(teams.map((t) => Number(t.id))), today,
  })
  if (remove.length) {
    removed = await db('games').whereIn('id', remove.map((r) => r.id)).del()
  }

  const summary = `${list.length} tournaments (+${provisional.length} provisional, ${adopted} adopted), ${desired.length} KSCW days → ${created} created, ${updated} updated, ${unchanged} unchanged, ${removed} removed`
  // 'registrations_unread': only some pages lacked the table, and stored lists hung on them.
  const regReason = regs.suspicious || (regs.held ? 'registrations_unread' : null)
  const problems = []
  if (suspicious) {
    log.warn(`[BP Tournaments] suspicious parse (${suspicious}): kept ${held.length} future tournament day(s) Basketplan no longer seems to list — ${summary}`)
    problems.push(`${suspicious}: ${held.length} future tournament day(s) kept, not deleted`)
  }
  if (regReason) {
    log.warn(`[BP Tournaments] suspicious parse (${regReason}): kept the stored KSCW registrations of ${regs.held} tournament(s) — ${summary}`)
    problems.push(`${regReason}: stored KSCW registrations of ${regs.held} tournament(s) kept`)
  }
  if (!problems.length) log.info(`[BP Tournaments] ${summary}`)
  await logCronRun(db, SYNC_SOURCE, {
    status: problems.length ? 'error' : 'ok',
    rowsChanged: created + updated + removed,
    errorMessage: problems.length ? `Suspicious Basketplan parse (${problems.join('; ')})` : null,
  })
  if (created > 0) await sweepGameAutoConfirm(db, log)
  return {
    tournaments: list.length, provisional: provisional.length, adopted, kscwDays: desired.length, created, updated, unchanged, removed, suspicious, held: held.length,
    registrations: regReason, registrationsKept: regs.held,
  }
}
