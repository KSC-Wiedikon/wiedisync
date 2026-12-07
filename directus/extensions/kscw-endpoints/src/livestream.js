/**
 * Livestream — control the club's Stream Pi (Raspberry Pi + action camera that
 * streams games to YouTube) from inside Wiedisync.
 *
 *   GET  /kscw/livestream         → Pi status + today's games (Europe/Zurich), each with canStart
 *   POST /kscw/livestream/start   { gameId, quality? } → set the game title, then start
 *   POST /kscw/livestream/stop
 *   POST /kscw/livestream/score   → "Connect score": reconnect the LedBox scorebug
 *   POST /kscw/livestream/schedule { gameId, showOnWebsite? } → schedule an unlisted YouTube
 *                                   broadcast for an upcoming game and add its link to the game's
 *                                   "Video & livestream" links (game_recordings, title "Livestream")
 *   GET  /kscw/livestream/rtmp    → RTMP server + stream key, for streaming from your own camera
 *                                   app on the same YouTube key (an audited read of a secret)
 *
 * The Pi keeps its own software and its own page (stream.kscw.ch, the emergency
 * fallback). This module talks to its HTTP API server-to-server with the
 * STREAMPI_TOKEN credential; the token never leaves this process.
 *
 * VOLLEYBALL ONLY (owner 07.12.2026: basketball runs its own streams). Only
 * volleyball games are listed, started or scheduled.
 *
 * WHO. "Volleyball staff": full admins (Directus admin_access, members.role admin /
 * superuser), the volleyball sport admin (vb_admin), and coaches / team responsibles
 * of an ACTIVE volleyball team. bb_admin and basketball-only coaches get 403.
 * Page, status and the RTMP key: any volleyball staff. Start / schedule a game: an
 * admin or vb_admin, or a coach / TR of that game's team. Stop / Connect score: an
 * admin or vb_admin, or a coach / TR whose team plays today. Nobody while acting for
 * a household member.
 */

import { writeUserLog } from './activity-log.js'
import { parseRoles } from './sport-scope.js'
import { gameStartMs } from './scorer-roster.js'
import { normalizeRecordingUrl, MAX_RECORDINGS } from './game-recordings.js'

export const DEFAULT_STREAMPI_URL = 'https://stream.kscw.ch'
const TIMEOUT_MS = 10_000
const QUALITIES = ['1080p', '720p']
const UPCOMING_DAYS = 14
/** A link the Pi scheduled: https://youtube.com/live/<id> (also www. / m.). */
export const isYoutubeLiveUrl = (url) => /^https:\/\/(www\.|m\.)?youtube\.com\/live\//i.test(String(url ?? ''))

const httpError = (status, code, error, detail) => Object.assign(new Error(error), { status, code, detail })

export function streampiConfig(env = process.env) {
  const url = String(env.STREAMPI_URL || DEFAULT_STREAMPI_URL).replace(/\/+$/, '')
  const token = String(env.STREAMPI_TOKEN || '').trim()
  return { url, token }
}

/** One call to the Pi → its JSON body. Every failure becomes an httpError with a human message. */
export async function piCall(path, { method = 'GET', body } = {}, { env = process.env, fetchImpl = fetch } = {}) {
  const { url, token } = streampiConfig(env)
  if (!token) throw httpError(503, 'not_configured', 'Livestream not configured')
  let res
  try {
    res = await fetchImpl(`${url}/api${path}`, {
      method,
      headers: { 'x-api-token': token, ...(body ? { 'content-type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
  } catch (err) {
    const timeout = err?.name === 'TimeoutError' || err?.name === 'AbortError'
    throw httpError(502, 'pi_unreachable', timeout
      ? 'The Stream Pi did not answer in time. Check that it is switched on and online'
      : 'The Stream Pi cannot be reached. Check that it is switched on and online')
  }
  if (res.status === 401) throw httpError(502, 'pi_auth', 'The Stream Pi refused the club credential')
  if (res.status === 429) throw httpError(503, 'pi_locked', 'The Stream Pi is locked for a few minutes after failed logins. Try again later')
  // Cloudflare 52x (530 = tunnel down): the Pi is off or offline, not erroring.
  if (res.status >= 520 && res.status <= 530) throw httpError(502, 'pi_unreachable', 'The Stream Pi cannot be reached. Check that it is switched on and online')
  if (!res.ok) {
    // The Pi explains a refusal in `error` (e.g. "YouTube not connected", "YouTube said: …").
    const why = await res.json().then((b) => (typeof b?.error === 'string' ? b.error.slice(0, 300) : null), () => null)
    throw httpError(502, 'pi_error', `The Stream Pi answered with an error (${res.status})`, why)
  }
  try {
    return await res.json()
  } catch {
    throw httpError(502, 'pi_error', 'The Stream Pi sent an unreadable answer')
  }
}

/** What the page needs from /api/status — never the output URL or anything credential-like. */
export function pickStatus(s) {
  const settings = s?.settings || {}
  let game = null
  try { game = settings.game ? JSON.parse(settings.game) : null } catch { game = null }
  return {
    state: s?.state ?? 'stopped',
    detail: s?.detail ?? null,
    // The Pi reports a device path / UDP URL; the page only needs what kind it is.
    camera: s?.camera === 'test' ? 'test' : /^udp:/.test(s?.camera || '') ? 'gopro' : s?.camera ? 'connected' : null,
    sound: s?.sound ? true : false,
    overlay: s?.overlay ?? null,
    overlaySource: s?.overlaySource ?? null,
    fps: Number.isFinite(Number(s?.fps)) && s?.fps != null ? Number(s.fps) : null,
    // ffmpeg's bitrate is "1234.5kbits/s"
    mbit: Number.isFinite(parseFloat(s?.bitrate)) ? Math.round(parseFloat(s.bitrate) / 100) / 10 : null,
    since: s?.since ?? null,
    title: s?.title ?? null,
    quality: settings.quality ?? null,
    autoTitle: settings.autoTitle === true,
    ytConnected: settings.ytConnected === true,
    game: game && typeof game === 'object' ? { date: game.date ?? null, home: game.home ?? null, away: game.away ?? null } : null,
  }
}

/** Today in Zurich as YYYY-MM-DD. */
export function zurichToday(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Zurich', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)
}

const ymd = (v) => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v ?? '').slice(0, 10))

/** The Pi's `game` setting: a JSON string it uses to rename the broadcast on that day. */
export function gameSetting(game) {
  return JSON.stringify({ date: ymd(game.date), home: game.home_team || '', away: game.away_team || '' })
}

/** Admin, superuser, Directus admin or the volleyball sport admin — never bb_admin. Pure. */
export function isVolleyAdmin(roles, directusAdmin) {
  if (directusAdmin) return true
  const list = parseRoles(roles)
  return ['admin', 'superuser', 'vb_admin'].some((r) => list.includes(r))
}

export function registerLivestream(router, { database, logger }, { env = process.env, fetchImpl = fetch } = {}) {
  const log = logger.child ? logger.child({ extension: 'kscw-endpoints', endpoint: 'livestream' }) : logger
  const pi = (path, opts) => piCall(path, opts, { env, fetchImpl })

  /** Caller → { member, roles, directusAdmin, leaderTeams:Set<number> } or throws 401/403. */
  async function caller(req) {
    const a = req.accountability
    if (!a?.user) throw httpError(401, 'auth', 'Authentication required')
    if (a.kscwGuardian) throw httpError(403, 'acting_forbidden', 'Not available while using another account')
    const member = await database('members').where('user', a.user).first('id', 'role')
    const leaderTeams = new Set()
    if (member) {
      // Coach / TR power follows ACTIVE teams only (as isTeamLeader in scorer-roster.js).
      for (const junction of ['teams_coaches', 'teams_responsibles']) {
        const rows = await database(`${junction} as j`)
          .join('teams as t', 't.id', 'j.teams_id')
          .where('j.members_id', member.id).andWhere('t.active', true).andWhere('t.sport', 'volleyball')
          .select('j.teams_id')
        for (const r of rows) leaderTeams.add(Number(r.teams_id))
      }
    }
    return { member, roles: member?.role, directusAdmin: a.admin === true, leaderTeams }
  }

  const isStaff = (c) => isVolleyAdmin(c.roles, c.directusAdmin) || c.leaderTeams.size > 0
  const canStart = (c, game) => game.sport === 'volleyball'
    && (isVolleyAdmin(c.roles, c.directusAdmin) || (game.kscw_team != null && c.leaderTeams.has(Number(game.kscw_team))))

  async function gamesFrom(from, to = from) {
    const rows = await database('games as g')
      .leftJoin('teams as t', 't.id', 'g.kscw_team')
      .where('g.date', '>=', from).andWhere('g.date', '<=', to)
      .select('g.id', 'g.date', 'g.time', 'g.home_team', 'g.away_team', 'g.kscw_team', 'g.type', 'g.league', 'g.status',
        't.name as team_name', 't.sport as sport')
    return rows
      .filter((g) => g.sport === 'volleyball' && g.status !== 'cancelled' && g.status !== 'postponed')
      .sort((x, y) => `${ymd(x.date)} ${x.time ?? ''}`.localeCompare(`${ymd(y.date)} ${y.time ?? ''}`))
  }
  const todaysGames = () => gamesFrom(zurichToday())
  const upcomingGames = () => gamesFrom(zurichToday(), zurichToday(new Date(Date.now() + UPCOMING_DAYS * 86_400_000)))

  /** Kickoff still ahead (a game without a time counts until its day is over). */
  const isAhead = (g, now) => {
    const start = gameStartMs(g)
    return start != null ? start > now : ymd(g.date) >= zurichToday(new Date(now))
  }
  /** gameIds → Map(gameId → first YouTube live link among its "Video & livestream" links). */
  async function liveLinksFor(gameIds) {
    const out = new Map()
    if (!gameIds.length) return out
    const rows = await database('game_recordings').whereIn('game', gameIds)
      .orderBy([{ column: 'sort' }, { column: 'id' }]).select('game', 'url')
    for (const r of rows) if (isYoutubeLiveUrl(r.url) && !out.has(Number(r.game))) out.set(Number(r.game), r.url)
    return out
  }
  const scheduling = new Set() // gameIds with a schedule call in flight — one broadcast per game

  const mayControl = (c, games) => isVolleyAdmin(c.roles, c.directusAdmin) || games.some((g) => canStart(c, g))

  function fail(res, err, route) {
    const status = err?.status || 500
    if (status >= 500 && !err?.code) log.error({ msg: `livestream ${route}: ${err?.message}`, stack: err?.stack })
    else if (status >= 500) log.warn({ msg: `livestream ${route}: ${err.code}`, event: 'livestream_pi_failed' })
    res.status(status).json({ error: status >= 500 && !err?.code ? 'Internal error' : err.message, code: err?.code, detail: err?.detail })
  }

  router.get('/livestream', async (req, res) => {
    try {
      const c = await caller(req)
      if (!isStaff(c)) throw httpError(403, 'forbidden', 'Only admins and volleyball coaches can use the Stream Pi')
      const upcoming = await upcomingGames()
      const today = zurichToday()
      const games = upcoming.filter((g) => ymd(g.date) === today)
      const now = Date.now()
      const liveLinks = await liveLinksFor(upcoming.filter((g) => canStart(c, g)).map((g) => g.id))
      let status = null
      let piError = null
      try {
        status = pickStatus(await pi('/status'))
      } catch (err) {
        if (err.code === 'not_configured') throw err
        piError = { code: err.code, error: err.message }
      }
      res.json({
        status,
        piError,
        canControl: mayControl(c, games),
        games: games.map((g) => ({
          id: g.id,
          date: ymd(g.date),
          time: g.time ? String(g.time).slice(0, 5) : null,
          home_team: g.home_team,
          away_team: g.away_team,
          team_name: g.team_name ?? null,
          sport: g.sport ?? null,
          league: g.league ?? null,
          type: g.type ?? null,
          canStart: canStart(c, g),
        })),
        // Games the caller may schedule a YouTube broadcast for (today + 14 days).
        upcoming: upcoming.filter((g) => canStart(c, g)).map((g) => ({
          id: g.id,
          date: ymd(g.date),
          time: g.time ? String(g.time).slice(0, 5) : null,
          home_team: g.home_team,
          away_team: g.away_team,
          team_name: g.team_name ?? null,
          sport: g.sport ?? null,
          livestream_url: liveLinks.get(Number(g.id)) ?? null,
          canSchedule: !liveLinks.has(Number(g.id)) && isAhead(g, now),
        })),
      })
    } catch (err) { fail(res, err, 'GET') }
  })

  router.post('/livestream/start', async (req, res) => {
    try {
      const c = await caller(req)
      const gameId = Number(req.body?.gameId)
      if (!Number.isInteger(gameId) || gameId <= 0) throw httpError(400, 'invalid_game', 'Choose a game')
      const quality = req.body?.quality
      if (quality != null && !QUALITIES.includes(quality)) throw httpError(400, 'invalid_quality', 'Quality must be 1080p or 720p')
      const game = (await todaysGames()).find((g) => Number(g.id) === gameId)
      if (!game) throw httpError(404, 'not_today', 'This game is not played today')
      if (!canStart(c, game)) throw httpError(403, 'forbidden', 'Only admins and the coaches of this team can start its livestream')

      await pi('/settings', { method: 'POST', body: { game: gameSetting(game), autoTitle: true, ...(quality ? { quality } : {}) } })
      const started = await pi('/start', { method: 'POST' })
      if (started?.ok === false) {
        const already = /already running/i.test(String(started.error ?? ''))
        throw httpError(409, already ? 'already_running' : 'start_failed',
          already ? 'The livestream is already running' : 'The Stream Pi could not start the livestream', started.error ?? null)
      }
      await writeUserLog(database, log, {
        accountability: req.accountability, action: 'livestream_start', collection: 'games', recordId: game.id,
        data: { home: game.home_team, away: game.away_team, quality: quality ?? null },
      })
      res.json({ ok: true })
    } catch (err) { fail(res, err, 'start') }
  })

  router.post('/livestream/schedule', async (req, res) => {
    let claimed = null
    try {
      const c = await caller(req)
      const gameId = Number(req.body?.gameId)
      if (!Number.isInteger(gameId) || gameId <= 0) throw httpError(400, 'invalid_game', 'Choose a game')
      const game = await database('games as g')
        .leftJoin('teams as t', 't.id', 'g.kscw_team')
        .where('g.id', gameId)
        .first('g.id', 'g.date', 'g.time', 'g.home_team', 'g.away_team', 'g.kscw_team', 'g.status', 't.sport as sport')
      if (!game) throw httpError(404, 'not_found', 'Game not found')
      if (game.sport !== 'volleyball') throw httpError(403, 'not_volleyball', 'The Stream Pi is for volleyball games only')
      if (!canStart(c, game)) throw httpError(403, 'forbidden', 'Only admins and the coaches of this team can schedule its livestream')
      const showOnWebsite = req.body?.showOnWebsite === true
      const existing = await database('game_recordings').where('game', gameId).select('url')
      if (existing.some((r) => isYoutubeLiveUrl(r.url))) throw httpError(409, 'already_scheduled', 'This game already has a livestream link')
      if (existing.length >= MAX_RECORDINGS) throw httpError(409, 'too_many_links', `At most ${MAX_RECORDINGS} video links per game`)
      if (game.status === 'cancelled' || game.status === 'postponed') throw httpError(409, 'not_played', 'This game is not being played')
      if (!isAhead(game, Date.now())) throw httpError(409, 'in_past', 'This game has already started')
      if (scheduling.has(gameId)) throw httpError(409, 'already_scheduled', 'This game is being scheduled right now')
      scheduling.add(gameId)
      claimed = gameId

      const out = await pi('/youtube/schedule', {
        method: 'POST',
        body: { date: ymd(game.date), time: game.time ? String(game.time).slice(0, 5) : '', home: game.home_team || '', away: game.away_team || '' },
      })
      const b = out?.broadcast
      if (out?.ok === false || !b?.id || !/^https:\/\//.test(String(b.url ?? ''))) {
        throw httpError(502, 'schedule_failed', 'The Stream Pi could not schedule the broadcast', out?.error ?? null)
      }
      const url = normalizeRecordingUrl(b.url) // same https rule as the "Video & livestream" editor
      if (!url) throw httpError(502, 'schedule_failed', 'The Stream Pi sent an invalid link')
      const actor = await database('members').where('user', req.accountability.user).first('first_name', 'last_name', 'email')
      await database.transaction(async (trx) => {
        const rows = await trx('game_recordings').where('game', gameId).select('url', 'sort')
        // A live link added meanwhile (editor or another tab) wins; this broadcast is then left unlinked.
        if (rows.some((r) => isYoutubeLiveUrl(r.url))) {
          log.warn({ msg: `livestream schedule: game ${gameId} got a live link meanwhile; broadcast ${b.id} not linked`, event: 'livestream_schedule_race' })
          return
        }
        await trx('game_recordings').insert({
          game: gameId,
          url,
          title: 'Livestream',
          show_on_website: showOnWebsite,
          sort: rows.reduce((m, r) => Math.max(m, Number(r.sort) || 0), -1) + 1,
          created_by_name: actor ? `${actor.first_name ?? ''} ${actor.last_name ?? ''}`.trim() || null : null,
          created_by_email: actor?.email ?? null,
          date_created: new Date(),
          date_updated: new Date(),
        })
      })
      await writeUserLog(database, log, {
        accountability: req.accountability, action: 'livestream_schedule', collection: 'game_recordings', recordId: gameId,
        data: { broadcast: b.id, url, start: b.start ?? null, show_on_website: showOnWebsite },
      })
      res.json({ ok: true, livestream_url: url, broadcast: { id: b.id, title: b.title ?? null, start: b.start ?? null } })
    } catch (err) { fail(res, err, 'schedule') } finally { if (claimed != null) scheduling.delete(claimed) }
  })

  // The stream key is a secret: never logged (fail() logs only the error code), never
  // cached, and every successful read lands in user_logs.
  router.get('/livestream/rtmp', async (req, res) => {
    res.set('Cache-Control', 'no-store')
    try {
      const c = await caller(req)
      if (!isStaff(c)) throw httpError(403, 'forbidden', 'Only admins and volleyball coaches can use the Stream Pi')
      const out = await pi('/rtmp')
      if (out?.ok === false || !out?.key) throw httpError(502, 'rtmp_failed', 'The Stream Pi has no stream key set', out?.error ?? null)
      const plain = out.serverPlain || null
      await writeUserLog(database, log, {
        accountability: req.accountability, action: 'livestream_key_view', collection: 'livestream', recordId: null,
        data: { pi_state: out.piState ?? null },
      })
      res.json({
        platform: out.platform ?? null,
        // Phone apps handle plain rtmp:// better; the rtmps:// one is the alternative.
        server: plain || out.server || null,
        serverAlt: plain && out.server && out.server !== plain ? out.server : null,
        key: String(out.key),
        piState: out.piState ?? null,
      })
    } catch (err) { fail(res, err, 'rtmp') }
  })

  for (const [route, piPath, action] of [['stop', '/stop', 'livestream_stop'], ['score', '/overlay/retry', 'livestream_score']]) {
    router.post(`/livestream/${route}`, async (req, res) => {
      try {
        const c = await caller(req)
        if (!mayControl(c, await todaysGames())) {
          throw httpError(403, 'forbidden', 'Only admins and the coaches of a team playing today can control the livestream')
        }
        const out = await pi(piPath, { method: 'POST' })
        if (out?.ok === false) throw httpError(409, `${route}_failed`, 'The Stream Pi could not do this', out.error ?? null)
        await writeUserLog(database, log, { accountability: req.accountability, action, collection: 'livestream', recordId: null, data: null })
        res.json({ ok: true })
      } catch (err) { fail(res, err, route) }
    })
  }
}
