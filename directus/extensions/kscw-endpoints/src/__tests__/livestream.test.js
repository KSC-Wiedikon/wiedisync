/**
 * /kscw/livestream — Stream Pi control. Fetch is mocked: no test ever reaches a real Pi.
 *   • who may see / start / stop (admin, sport admin of the game's sport, coach/TR of the team);
 *   • start sends the game title setting, then start; the token goes only into the header;
 *   • Pi failures map to clear statuses; the token never shows up in a response.
 */
import { describe, it, expect, vi } from 'vitest'
import { registerLivestream, pickStatus, gameSetting, piCall, zurichToday } from '../livestream.js'

const TOKEN = 'test-token-not-real'
const ENV = { STREAMPI_TOKEN: TOKEN, STREAMPI_URL: 'https://pi.example/' }
const TODAY = zurichToday()
const TOMORROW = zurichToday(new Date(Date.now() + 86_400_000))
const YESTERDAY = zurichToday(new Date(Date.now() - 86_400_000))

const MEMBERS = {
  'u-admin': { id: 1, role: '["admin"]' },
  'u-vb': { id: 2, role: '["vb_admin"]' },
  'u-bb': { id: 3, role: '["bb_admin"]' },
  'u-coach': { id: 4, role: '["user"]' },
  'u-tr': { id: 5, role: '["user"]' },
  'u-player': { id: 6, role: '["user"]' },
  'u-bbcoach': { id: 7, role: '["user"]' },
}
// member id → active teams they lead; the fake applies the route's `t.sport = volleyball` filter.
const TEAM_SPORT = { 10: 'volleyball', 20: 'basketball', 30: 'volleyball' }
const LEADS = { teams_coaches: { 4: [10], 7: [20] }, teams_responsibles: { 5: [30] } }
const GAMES = [
  { id: 100, date: TODAY, time: '19:30:00', home_team: 'KSC Wiedikon H1', away_team: 'VBC Gegner', kscw_team: 10, type: 'home', league: '2L', status: null, team_name: 'H1', sport: 'volleyball' },
  { id: 200, date: TODAY, time: '18:00:00', home_team: 'KSC Wiedikon BB', away_team: 'BC Gegner', kscw_team: 20, type: 'home', league: 'BB', status: null, team_name: 'BB1', sport: 'basketball' },
  { id: 500, date: TODAY, time: '20:30:00', home_team: 'KSC Wiedikon D2', away_team: 'VBC Andere', kscw_team: 30, type: 'home', league: '3L', status: null, team_name: 'D2', sport: 'volleyball' },
  { id: 300, date: TODAY, time: '20:00:00', home_team: 'X', away_team: 'Y', kscw_team: 10, status: 'cancelled', sport: 'volleyball' },
  { id: 400, date: TOMORROW, time: '19:00:00', home_team: 'KSC Wiedikon H1', away_team: 'VBC Morgen', kscw_team: 10, type: 'home', status: null, team_name: 'H1', sport: 'volleyball' },
  { id: 401, date: TOMORROW, time: '20:00:00', home_team: 'KSC Wiedikon H1', away_team: 'VBC Linked', kscw_team: 10, type: 'home', status: null, team_name: 'H1', sport: 'volleyball' },
  { id: 402, date: YESTERDAY, time: '19:00:00', home_team: 'KSC Wiedikon H1', away_team: 'VBC Gestern', kscw_team: 10, status: null, sport: 'volleyball' },
]

// "Video & livestream" links (game_recordings): 401 already has a scheduled live link.
const RECORDINGS = [
  { id: 1, game: 401, url: 'https://youtube.com/live/old', sort: 0 },
  { id: 2, game: 400, url: 'https://www.youtube.com/watch?v=highlights', sort: 0 },
]

function makeDb({ games = GAMES, recordings = RECORDINGS } = {}) {
  const state = { logs: [], updates: [], recordings: recordings.map((r) => ({ ...r })) }
  const db = (table) => {
    const wheres = {}
    const chain = {
      join: () => chain,
      leftJoin: () => chain,
      where: (k, v) => { if (typeof k === 'string') wheres[k] = v; else Object.assign(wheres, k); return chain },
      andWhere: (k, v) => { if (typeof k === 'string') wheres[k] = v; return chain },
      whereNull: () => chain,
      whereIn: (k, v) => { wheres[`${k}:in`] = v; return chain },
      orderBy: () => chain,
      first: async () => {
        if (table === 'members') return MEMBERS[wheres.user]
        if (table === 'games as g') { const g = games.find((x) => x.id === wheres['g.id']); return g ? { ...g } : undefined }
        return undefined
      },
      update: async (patch) => { state.updates.push({ table, id: wheres.id, patch }); return 1 },
      select: async () => {
        if (table === 'games as g') return games.map((g) => ({ ...g }))
        if (table === 'game_recordings') {
          return state.recordings.filter((r) => (wheres.game != null ? r.game === wheres.game : (wheres['game:in'] ?? []).includes(r.game)))
        }
        const j = table.split(' ')[0]
        return (LEADS[j]?.[wheres['j.members_id']] ?? [])
          .filter((id) => wheres['t.sport'] == null || TEAM_SPORT[id] === wheres['t.sport'])
          .map((teams_id) => ({ teams_id }))
      },
      insert: async (row) => {
        if (table === 'user_logs') state.logs.push(row)
        if (table === 'game_recordings') state.recordings.push({ id: state.recordings.length + 100, ...row })
      },
    }
    return chain
  }
  db.transaction = async (fn) => fn(db)
  db.state = state
  return db
}

const STATUS = {
  state: 'stopped', detail: '', camera: 'ok', sound: 'ok', overlay: 'off', fps: 0, bitrate: 0, speed: 0, since: null,
  title: 'Test', output: 'rtmp://a.rtmp.youtube.com/live2/****', pinSet: true, ytFlow: null,
  settings: { game: '', autoTitle: true, ytConnected: true, quality: '1080p', platform: 'youtube', source: 'usb' },
}

function makeFetch(answers = {}) {
  const calls = []
  const fn = vi.fn(async (url, init) => {
    calls.push({ url, init })
    const path = url.replace('https://pi.example/api', '')
    const a = answers[path] ?? { ok: true }
    if (a instanceof Error) throw a
    const status = a.__status ?? 200
    return { ok: status < 400, status, json: async () => a }
  })
  fn.calls = calls
  return fn
}

const noop = () => {}
const logger = { child: () => logger, info: noop, warn: noop, error: noop, debug: noop }

async function call(method, path, { user = 'u-admin', admin = false, body = {}, guardian = null, fetchImpl = makeFetch({ '/status': STATUS }), db = makeDb(), env = ENV } = {}) {
  const routes = {}
  const router = { get: (p, fn) => { routes[`GET ${p}`] = fn }, post: (p, fn) => { routes[`POST ${p}`] = fn } }
  registerLivestream(router, { database: db, logger }, { env, fetchImpl })
  const res = { statusCode: 200 }
  res.status = (c) => { res.statusCode = c; return res }
  res.json = (b) => { res.body = b; return res }
  const accountability = user ? { user, admin, ...(guardian ? { kscwGuardian: guardian } : {}) } : null
  await routes[`${method} ${path}`]({ body, accountability }, res)
  return { res, fetchImpl, db }
}

describe('pure helpers', () => {
  it('pickStatus drops the output URL and parses the game setting', () => {
    const s = pickStatus({ ...STATUS, settings: { ...STATUS.settings, game: '{"date":"2026-12-07","home":"A","away":"B"}' } })
    expect(s).not.toHaveProperty('output')
    expect(s.game).toEqual({ date: '2026-12-07', home: 'A', away: 'B' })
    expect(s.quality).toBe('1080p')
    expect(pickStatus({ settings: { game: 'not json' } }).game).toBeNull()
    expect(pickStatus({ camera: '/dev/video0', bitrate: '4512.3kbits/s', fps: '29.97' })).toMatchObject({ camera: 'connected', mbit: 4.5, fps: 29.97 })
    expect(pickStatus({ camera: 'udp://0.0.0.0:8554' }).camera).toBe('gopro')
  })

  it('gameSetting is a JSON string of date/home/away', () => {
    expect(JSON.parse(gameSetting({ date: '2026-12-07', home_team: 'A', away_team: 'B' }))).toEqual({ date: '2026-12-07', home: 'A', away: 'B' })
  })

  it('piCall: no token → 503, network error → 502, 401 → 502, 429 → 503', async () => {
    await expect(piCall('/status', {}, { env: {}, fetchImpl: makeFetch() })).rejects.toMatchObject({ status: 503, code: 'not_configured' })
    await expect(piCall('/status', {}, { env: ENV, fetchImpl: makeFetch({ '/status': new TypeError('fetch failed') }) })).rejects.toMatchObject({ status: 502, code: 'pi_unreachable' })
    await expect(piCall('/status', {}, { env: ENV, fetchImpl: makeFetch({ '/status': { __status: 401 } }) })).rejects.toMatchObject({ status: 502, code: 'pi_auth' })
    await expect(piCall('/status', {}, { env: ENV, fetchImpl: makeFetch({ '/status': { __status: 429 } }) })).rejects.toMatchObject({ status: 503, code: 'pi_locked' })
    await expect(piCall('/status', {}, { env: ENV, fetchImpl: makeFetch({ '/status': { __status: 530 } }) })).rejects.toMatchObject({ status: 502, code: 'pi_unreachable' })
  })

  it('piCall sends the token only as the x-api-token header, with a timeout', async () => {
    const f = makeFetch({ '/status': STATUS })
    await piCall('/status', {}, { env: ENV, fetchImpl: f })
    expect(f.calls[0].url).toBe('https://pi.example/api/status')
    expect(f.calls[0].init.headers['x-api-token']).toBe(TOKEN)
    expect(f.calls[0].init.signal).toBeDefined()
  })
})

describe('GET /livestream', () => {
  it('needs a login', async () => {
    const { res } = await call('GET', '/livestream', { user: null })
    expect(res.statusCode).toBe(401)
  })

  it('refuses a plain member', async () => {
    const { res, fetchImpl } = await call('GET', '/livestream', { user: 'u-player' })
    expect(res.statusCode).toBe(403)
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('refuses while acting for a household member', async () => {
    const { res } = await call('GET', '/livestream', { user: 'u-admin', guardian: { memberId: 9 } })
    expect(res.statusCode).toBe(403)
  })

  it('admin: status + today\'s games (cancelled dropped, sorted by time), all startable, no token', async () => {
    const { res } = await call('GET', '/livestream')
    expect(res.statusCode).toBe(200)
    expect(res.body.status.state).toBe('stopped')
    // volleyball only: the basketball game 200 is not listed
    expect(res.body.games.map((g) => g.id)).toEqual([100, 500])
    expect(res.body.games.every((g) => g.canStart)).toBe(true)
    expect(res.body.games[0].time).toBe('19:30')
    expect(JSON.stringify(res.body)).not.toContain(TOKEN)
    expect(JSON.stringify(res.body)).not.toContain('rtmp')
  })

  it('coach: only their own team\'s game is startable', async () => {
    const { res } = await call('GET', '/livestream', { user: 'u-coach' })
    expect(Object.fromEntries(res.body.games.map((g) => [g.id, g.canStart]))).toEqual({ 100: true, 500: false })
    expect(res.body.canControl).toBe(true)
  })

  it('vb_admin: every volleyball game', async () => {
    const { res } = await call('GET', '/livestream', { user: 'u-vb' })
    expect(Object.fromEntries(res.body.games.map((g) => [g.id, g.canStart]))).toEqual({ 100: true, 500: true })
  })

  it('basketball: bb_admin and a basketball-only coach get 403, the Pi is never called', async () => {
    for (const user of ['u-bb', 'u-bbcoach']) {
      const { res, fetchImpl } = await call('GET', '/livestream', { user })
      expect(res.statusCode, user).toBe(403)
      expect(fetchImpl).not.toHaveBeenCalled()
      expect((await call('POST', '/livestream/stop', { user })).res.statusCode, user).toBe(403)
    }
  })

  it('Pi offline: still lists the games, with piError', async () => {
    const { res } = await call('GET', '/livestream', { fetchImpl: makeFetch({ '/status': new TypeError('fetch failed') }) })
    expect(res.statusCode).toBe(200)
    expect(res.body.status).toBeNull()
    expect(res.body.piError.code).toBe('pi_unreachable')
  })

  it('no token configured → 503', async () => {
    const { res } = await call('GET', '/livestream', { env: {} })
    expect(res.statusCode).toBe(503)
    expect(res.body.error).toBe('Livestream not configured')
  })
})

describe('POST /livestream/start', () => {
  it('coach of the team: settings (game JSON string, autoTitle, quality) then start, logged', async () => {
    const { res, fetchImpl, db } = await call('POST', '/livestream/start', { user: 'u-coach', body: { gameId: 100, quality: '720p' } })
    expect(res.statusCode).toBe(200)
    expect(fetchImpl.calls.map((c) => c.url)).toEqual(['https://pi.example/api/settings', 'https://pi.example/api/start'])
    const sent = JSON.parse(fetchImpl.calls[0].init.body)
    expect(sent).toEqual({ game: JSON.stringify({ date: TODAY, home: 'KSC Wiedikon H1', away: 'VBC Gegner' }), autoTitle: true, quality: '720p' })
    expect(db.state.logs).toHaveLength(1)
    expect(db.state.logs[0]).toMatchObject({ action: 'livestream_start', record_id: '100', user: 4 })
  })

  it('coach of another team → 403, the Pi is never called', async () => {
    const { res, fetchImpl } = await call('POST', '/livestream/start', { user: 'u-coach', body: { gameId: 500 } })
    expect(res.statusCode).toBe(403)
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('team responsible of the team may start', async () => {
    const { res } = await call('POST', '/livestream/start', { user: 'u-tr', body: { gameId: 500 } })
    expect(res.statusCode).toBe(200)
  })

  it('a basketball game cannot be started, not even by an admin', async () => {
    const { res, fetchImpl } = await call('POST', '/livestream/start', { body: { gameId: 200 } })
    expect(res.statusCode).toBe(404)
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('rejects a bad quality, a game not played today, a cancelled game', async () => {
    expect((await call('POST', '/livestream/start', { body: { gameId: 100, quality: '4k' } })).res.statusCode).toBe(400)
    expect((await call('POST', '/livestream/start', { body: { gameId: 999 } })).res.statusCode).toBe(404)
    expect((await call('POST', '/livestream/start', { body: { gameId: 300 } })).res.statusCode).toBe(404)
  })

  it('already running → 409 already_running, nothing logged', async () => {
    const { res, db } = await call('POST', '/livestream/start', { fetchImpl: makeFetch({ '/start': { ok: false, error: 'already running' } }), body: { gameId: 100 } })
    expect(res.statusCode).toBe(409)
    expect(res.body.code).toBe('already_running')
    expect(db.state.logs).toHaveLength(0)
  })

  it('Pi unreachable → 502 with a human message', async () => {
    const { res } = await call('POST', '/livestream/start', { fetchImpl: makeFetch({ '/settings': new TypeError('fetch failed') }), body: { gameId: 100 } })
    expect(res.statusCode).toBe(502)
    expect(res.body.error).toMatch(/cannot be reached/)
  })
})

describe('POST /livestream/stop and /score', () => {
  it('coach with a game today may stop; logged', async () => {
    const { res, fetchImpl, db } = await call('POST', '/livestream/stop', { user: 'u-coach' })
    expect(res.statusCode).toBe(200)
    expect(fetchImpl.calls[0].url).toBe('https://pi.example/api/stop')
    expect(db.state.logs[0].action).toBe('livestream_stop')
  })

  it('coach without a game today → 403', async () => {
    const { res, fetchImpl } = await call('POST', '/livestream/stop', { user: 'u-coach', db: makeDb({ games: [] }) })
    expect(res.statusCode).toBe(403)
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('admin may stop without a game today', async () => {
    const { res } = await call('POST', '/livestream/stop', { db: makeDb({ games: [] }) })
    expect(res.statusCode).toBe(200)
  })

  it('plain member → 403', async () => {
    expect((await call('POST', '/livestream/score', { user: 'u-player' })).res.statusCode).toBe(403)
  })

  it('score calls overlay/retry; Pi error → 409', async () => {
    const ok = await call('POST', '/livestream/score', { user: 'u-vb' })
    expect(ok.fetchImpl.calls[0].url).toBe('https://pi.example/api/overlay/retry')
    expect(ok.db.state.logs[0].action).toBe('livestream_score')
    const bad = await call('POST', '/livestream/score', { fetchImpl: makeFetch({ '/overlay/retry': { ok: false, error: 'no LedBox' } }) })
    expect(bad.res.statusCode).toBe(409)
    expect(bad.res.body.detail).toBe('no LedBox')
  })
})

describe('upcoming games and POST /livestream/schedule', () => {
  const BROADCAST = { ok: true, broadcast: { id: 'abc123', title: 'KSC Wiedikon H1 – VBC Morgen', start: '2026-12-08T18:00:00Z', url: 'https://youtube.com/live/abc123' } }

  it('GET lists only games the caller may schedule, with canSchedule', async () => {
    const { res } = await call('GET', '/livestream', { user: 'u-coach' })
    const up = Object.fromEntries(res.body.upcoming.map((g) => [g.id, g.canSchedule]))
    expect(up).toMatchObject({ 400: true, 401: false })
    expect(up).not.toHaveProperty('200')
    expect(res.body.upcoming.find((g) => g.id === 401).livestream_url).toBe('https://youtube.com/live/old')
    expect(res.body.games.map((g) => g.id)).not.toContain(400)
  })

  it('coach schedules a future game: Pi gets date/time/home/away, link stored, logged', async () => {
    const fetchImpl = makeFetch({ '/youtube/schedule': BROADCAST })
    const { res, db } = await call('POST', '/livestream/schedule', { user: 'u-coach', body: { gameId: 400 }, fetchImpl })
    expect(res.statusCode).toBe(200)
    expect(res.body.livestream_url).toBe('https://youtube.com/live/abc123')
    expect(fetchImpl.calls[0].url).toBe('https://pi.example/api/youtube/schedule')
    expect(JSON.parse(fetchImpl.calls[0].init.body)).toEqual({ date: TOMORROW, time: '19:00', home: 'KSC Wiedikon H1', away: 'VBC Morgen' })
    const added = db.state.recordings.find((r) => r.url === 'https://youtube.com/live/abc123')
    expect(added).toMatchObject({ game: 400, title: 'Livestream', show_on_website: false, sort: 1 })
    expect(db.state.updates).toHaveLength(0)
    expect(db.state.logs[0]).toMatchObject({ action: 'livestream_schedule', collection_name: 'game_recordings', record_id: '400' })
  })

  it('refuses a game that already has a link, a past game, another team — without calling the Pi', async () => {
    for (const [user, gameId, status] of [['u-coach', 401, 409], ['u-coach', 402, 409], ['u-tr', 400, 403], ['u-player', 400, 403]]) {
      const fetchImpl = makeFetch({ '/youtube/schedule': BROADCAST })
      const { res, db } = await call('POST', '/livestream/schedule', { user, body: { gameId }, fetchImpl })
      expect(res.statusCode, `${user} ${gameId}`).toBe(status)
      expect(fetchImpl).not.toHaveBeenCalled()
      expect(db.state.recordings).toHaveLength(RECORDINGS.length)
    }
  })

  it('already scheduled → code already_scheduled', async () => {
    const { res } = await call('POST', '/livestream/schedule', { body: { gameId: 401 } })
    expect(res.body.code).toBe('already_scheduled')
  })

  it('Pi refuses (YouTube not connected) → 502 with the Pi\'s reason, nothing stored', async () => {
    const fetchImpl = makeFetch({ '/youtube/schedule': { __status: 400, error: 'YouTube not connected' } })
    const { res, db } = await call('POST', '/livestream/schedule', { body: { gameId: 400 }, fetchImpl })
    expect(res.statusCode).toBe(502)
    expect(res.body.detail).toBe('YouTube not connected')
    expect(db.state.recordings).toHaveLength(RECORDINGS.length)
    expect(db.state.logs).toHaveLength(0)
  })

  it('showOnWebsite: true puts the link on kscw.ch', async () => {
    const fetchImpl = makeFetch({ '/youtube/schedule': BROADCAST })
    const { db } = await call('POST', '/livestream/schedule', { body: { gameId: 400, showOnWebsite: true }, fetchImpl })
    expect(db.state.recordings.find((r) => r.url === 'https://youtube.com/live/abc123').show_on_website).toBe(true)
  })

  it('a non-live video link (highlights) does not block scheduling', async () => {
    const { res } = await call('GET', '/livestream', { user: 'u-coach' })
    expect(res.body.upcoming.find((g) => g.id === 400)).toMatchObject({ livestream_url: null, canSchedule: true })
  })
})

describe('basketball schedule', () => {
  it('admin cannot schedule a basketball game on the Stream Pi', async () => {
    const games = [...GAMES, { id: 600, date: TOMORROW, time: '18:00:00', home_team: 'KSC BB', away_team: 'BC X', kscw_team: 20, status: null, sport: 'basketball' }]
    const fetchImpl = makeFetch()
    const { res } = await call('POST', '/livestream/schedule', { body: { gameId: 600 }, fetchImpl, db: makeDb({ games }) })
    expect(res.statusCode).toBe(403)
    expect(res.body.code).toBe('not_volleyball')
    expect(fetchImpl).not.toHaveBeenCalled()
  })
})

describe('GET /livestream/rtmp', () => {
  const RTMP = { ok: true, platform: 'youtube', server: 'rtmps://a.rtmps.youtube.com/live2', serverPlain: 'rtmp://a.rtmp.youtube.com/live2', key: 'abcd-efgh-ijkl', piState: 'stopped' }

  async function rtmp(opts) {
    const headers = {}
    const routes = {}
    const router = { get: (p, fn) => { routes[`GET ${p}`] = fn }, post: noop }
    const db = opts.db ?? makeDb()
    registerLivestream(router, { database: db, logger }, { env: ENV, fetchImpl: opts.fetchImpl })
    const res = { statusCode: 200 }
    res.status = (c) => { res.statusCode = c; return res }
    res.json = (b) => { res.body = b; return res }
    res.set = (k, v) => { headers[k] = v; return res }
    await routes['GET /livestream/rtmp']({ accountability: { user: opts.user, admin: false } }, res)
    return { res, headers, db }
  }

  it('volleyball coach: plain rtmp server first, rtmps as alternative, key, piState; no-store; audited without the key', async () => {
    const fetchImpl = makeFetch({ '/rtmp': RTMP })
    const { res, headers, db } = await rtmp({ user: 'u-coach', fetchImpl })
    expect(res.statusCode).toBe(200)
    expect(res.body).toEqual({ platform: 'youtube', server: 'rtmp://a.rtmp.youtube.com/live2', serverAlt: 'rtmps://a.rtmps.youtube.com/live2', key: 'abcd-efgh-ijkl', piState: 'stopped' })
    expect(headers['Cache-Control']).toBe('no-store')
    expect(fetchImpl.calls[0].url).toBe('https://pi.example/api/rtmp')
    expect(db.state.logs).toHaveLength(1)
    expect(db.state.logs[0].action).toBe('livestream_key_view')
    expect(db.state.logs[0].data).not.toContain('abcd-efgh-ijkl')
  })

  it('basketball-only coach and bb_admin → 403, the Pi is never asked, nothing logged', async () => {
    for (const user of ['u-bbcoach', 'u-bb', 'u-player']) {
      const fetchImpl = makeFetch({ '/rtmp': RTMP })
      const { res, headers, db } = await rtmp({ user, fetchImpl })
      expect(res.statusCode, user).toBe(403)
      expect(headers['Cache-Control']).toBe('no-store')
      expect(fetchImpl).not.toHaveBeenCalled()
      expect(db.state.logs).toHaveLength(0)
    }
  })

  it('Pi has no key → 502 rtmp_failed', async () => {
    const { res } = await rtmp({ user: 'u-admin', fetchImpl: makeFetch({ '/rtmp': { ok: true, key: '' } }) })
    expect(res.statusCode).toBe(502)
    expect(res.body.code).toBe('rtmp_failed')
  })
})
