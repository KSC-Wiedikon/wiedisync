/**
 * Game result entry (migration 395) — game-result.js's pure decisions, the shared
 * participant window with a NEGATIVE "before" (opens after kickoff), and the POST
 * refusals that must come before anything is written. Fakes only.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  validateSets, liveOf, resultWindow, registerGameResult,
  OPENS_AFTER_MS, CLOSES_AFTER_MS,
} from '../game-result.js'
import { authorizeGameParticipant } from '../game-participant.js'

const S = (...pairs) => pairs.map(([home, away]) => ({ home, away }))

describe('validateSets', () => {
  it('accepts a 3:2 in best of five with a 15-point fifth set', () => {
    const r = validateSets(S([25, 27], [25, 21], [25, 18], [20, 25], [15, 12]), 3)
    expect(r).toMatchObject({ ok: true, home: 3, away: 2, needed: 3 })
  })
  it('accepts deuce sets', () => {
    expect(validateSets(S([31, 29], [25, 23], [26, 24]), 3).ok).toBe(true)
  })
  it('accepts a 2:1 in best of three with a 15-point third set', () => {
    expect(validateSets(S([25, 20], [18, 25], [15, 13]), 2)).toMatchObject({ ok: true, home: 2, away: 1 })
  })
  it('infers the format when needed sets are unknown', () => {
    expect(validateSets(S([25, 20], [25, 20], [25, 20]), null)).toMatchObject({ ok: true, needed: 3 })
    expect(validateSets(S([25, 20], [25, 20]), null)).toMatchObject({ ok: true, needed: 2 })
    expect(validateSets(S([25, 20], [18, 25], [15, 13]), null)).toMatchObject({ ok: true, needed: 2 })
  })
  it('refuses a set not won by two', () => {
    expect(validateSets(S([25, 24], [25, 20], [25, 20]), 3)).toMatchObject({ ok: false })
  })
  it('refuses a winner below 25, or below 15 in the deciding set', () => {
    expect(validateSets(S([24, 20], [25, 20], [25, 20]), 3).ok).toBe(false)
    expect(validateSets(S([25, 20], [20, 25], [25, 20], [20, 25], [14, 12]), 3).ok).toBe(false)
  })
  it('only lets the deciding set end at 15', () => {
    expect(validateSets(S([15, 10], [25, 20], [25, 20]), 3).ok).toBe(false)
  })
  it('refuses a set after the match was decided', () => {
    expect(validateSets(S([25, 20], [25, 20], [25, 20], [25, 20]), 3).ok).toBe(false)
    expect(validateSets(S([25, 20], [25, 20], [25, 20]), 2).ok).toBe(false)
  })
  it('refuses an undecided match', () => {
    expect(validateSets(S([25, 20], [25, 20]), 3).ok).toBe(false)
  })
  it('refuses junk', () => {
    expect(validateSets([], 3).ok).toBe(false)
    expect(validateSets('3:0', 3).ok).toBe(false)
    expect(validateSets(Array(6).fill({ home: 25, away: 0 }), null).ok).toBe(false)
    expect(validateSets(S([25.5, 20], [25, 20], [25, 20]), 3).ok).toBe(false)
    expect(validateSets(S([100, 98], [25, 20], [25, 20]), 3).ok).toBe(false)
    expect(validateSets(S(['25', 20], [25, 20], [25, 20]), 3).ok).toBe(false)
  })
  it('explains the refusal', () => {
    expect(validateSets(S([25, 24], [25, 20], [25, 20]), 3).detail).toMatch(/Set 1/)
  })
})

it('maps the live row (team a = home) and flags a finished match', () => {
  expect(liveOf({ set_results: [{ a: 25, b: 20 }], sets_won_a: 1, sets_won_b: 0, status: 'live', over: false }))
    .toEqual({ sets: [{ home: 25, away: 20 }], home: 1, away: 0, final: false })
  expect(liveOf({ set_results: '[{"a":25,"b":20}]', sets_won_a: 1, sets_won_b: 0, status: 'final' }).final).toBe(true)
  expect(liveOf(null)).toBeNull()
  expect(liveOf({ set_results: [] })).toBeNull()
})

it('opens three hours after kickoff and closes after two weeks', () => {
  const start = Date.UTC(2026, 8, 28, 18, 45)
  expect(resultWindow(start)).toEqual({ opens_at: '2026-09-28T21:45:00.000Z', closes_at: '2026-10-12T18:45:00.000Z' })
  expect(resultWindow(null)).toEqual({ opens_at: null, closes_at: null })
})

// ── Fakes ─────────────────────────────────────────────────────────────────

/**
 * A knex-shaped fake: `database(table)` → a builder whose terminal calls (`first`,
 * `update`, `insert`, `select`, `pluck`) ask `handler(op, table, wheres, arg)`.
 * `wheres` collects the where/whereNot/whereRaw/whereNull/join args.
 */
function fakeDb(handler) {
  const db = (table) => {
    const wheres = []
    const b = {}
    for (const m of ['where', 'whereNot', 'whereRaw', 'whereNull', 'join', 'orderBy', 'limit']) {
      b[m] = (...a) => { wheres.push([m, ...a]); return b }
    }
    for (const op of ['first', 'update', 'insert', 'select', 'pluck']) {
      b[op] = async (...a) => handler(op, table, wheres, op === 'update' || op === 'insert' ? a[0] : a)
    }
    return b
  }
  db.fn = { now: () => 'NOW()' }
  return db
}

const noop = () => {}
const logger = { child: () => logger, info: noop, warn: noop, error: noop, debug: noop }

// Kickoff Mon 28.09.2026 20:45 Zurich = 18:45Z.
const KICKOFF = Date.UTC(2026, 8, 28, 18, 45)
const GAME = {
  id: 541, game_id: 'vb_406208', kscw_team: 7, type: 'home', status: 'scheduled',
  date: '2026-09-28', time: '20:45:00', scorer_member: 12,
}

describe('authorizeGameParticipant with a negative "before"', () => {
  afterEach(() => vi.useRealTimers())

  const db = fakeDb((op, table) => {
    if (table === 'games') return GAME
    if (table === 'teams') return { sport: 'volleyball' }
    if (table === 'members') return { id: 12, first_name: 'Anna', last_name: 'Muster' }
    throw new Error(`unexpected ${op} ${table}`)
  })
  const req = { accountability: { user: 'u-12' }, params: { gameId: '541' } }
  const opts = { beforeMs: -OPENS_AFTER_MS, afterMs: CLOSES_AFTER_MS }
  const at = async (ms) => {
    vi.useFakeTimers()
    vi.setSystemTime(ms)
    return authorizeGameParticipant(db, logger, req, opts)
  }

  it('is closed during and just after the match', async () => {
    expect((await at(KICKOFF + 30 * 60 * 1000)).code).toBe('outside_window')
    expect((await at(KICKOFF + OPENS_AFTER_MS - 1)).code).toBe('outside_window')
  })
  it('opens at +3 h (a home duty member is a participant)', async () => {
    const r = await at(KICKOFF + OPENS_AFTER_MS)
    expect(r.status).toBeUndefined()
    expect(r.game.id).toBe(541)
  })
  it('closes after 14 days', async () => {
    expect((await at(KICKOFF + CLOSES_AFTER_MS)).status).toBeUndefined()
    expect((await at(KICKOFF + CLOSES_AFTER_MS + 1)).code).toBe('outside_window')
  })
  it('lets a full admin through at any time', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(KICKOFF - 24 * 60 * 60 * 1000)
    const r = await authorizeGameParticipant(db, logger, { ...req, accountability: { user: 'u-12', admin: true } }, opts)
    expect(r.isAdmin).toBe(true)
  })
  it('caches a positive answer', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(KICKOFF + OPENS_AFTER_MS)
    const cache = new Map()
    await authorizeGameParticipant(db, logger, req, { ...opts, cache })
    expect(cache.get('541:12')).toBeGreaterThan(Date.now())
  })
})

// ── POST refusals ─────────────────────────────────────────────────────────

function makeRouter() {
  const routes = {}
  return new Proxy({ routes }, {
    get(target, prop) {
      if (prop in target) return target[prop]
      return (path, ...handlers) => { routes[`${String(prop).toUpperCase()} ${path}`] = handlers.at(-1) }
    },
  })
}
function makeRes() {
  const o = { statusCode: 200 }
  o.status = (c) => { o.statusCode = c; return o }
  o.json = (b) => { o.body = b; return o }
  return o
}

describe('POST /game-result/:gameId', () => {
  const env = { ...process.env }
  let updates
  let game

  const db = fakeDb((op, table, wheres, arg) => {
    if (op === 'update') {
      updates.push({ table, wheres, data: arg })
      return 1
    }
    if (op === 'insert') return [1]
    if (table === 'games') return game
    if (table === 'teams') return { sport: 'volleyball' }
    if (table === 'members') return { id: 12, first_name: 'Anna', last_name: 'Muster' }
    throw new Error(`unexpected ${op} ${table}`)
  })

  const R = makeRouter()
  registerGameResult(R, { database: db, logger })
  const post = async (body) => {
    const res = makeRes()
    await R.routes['POST /game-result/:gameId']({ accountability: { user: 'u-12', admin: true }, params: { gameId: '541' }, body }, res)
    return res
  }
  const three = S([25, 20], [25, 20], [25, 20])

  beforeEach(() => {
    updates = []
    game = { ...GAME }
    // Date only — the handlers' promises must keep running.
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.UTC(2026, 8, 29, 12, 0))
  })
  afterEach(() => {
    vi.useRealTimers()
    process.env = { ...env }
  })

  it('is registered as GET + POST only', () => {
    expect(Object.keys(R.routes).sort()).toEqual(['GET /game-result/:gameId', 'POST /game-result/:gameId'])
  })
  it('refuses a game that has not been played yet, even for an admin', async () => {
    // Kickoff 28.09 20:45 Zurich; 23:00 Zurich is only 2 h 15 min later.
    vi.setSystemTime(Date.UTC(2026, 8, 28, 21, 0))
    const res = await post({ sets: three })
    expect([res.statusCode, res.body.code]).toEqual([403, 'outside_window'])
    expect(updates).toEqual([])
  })
  it('refuses while a guardian acts as a linked member (audit 2026-10-11, M2)', async () => {
    const res = makeRes()
    await R.routes['POST /game-result/:gameId']({ accountability: { user: 'u-12', kscwGuardian: 'u-1' }, params: { gameId: '541' }, body: { sets: three } }, res)
    expect([res.statusCode, res.body.code]).toEqual([403, 'acting_forbidden'])
    expect(updates).toEqual([])
  })
  it('refuses once the official result is in', async () => {
    game.status = 'completed'
    const res = await post({ sets: three })
    expect([res.statusCode, res.body.code]).toEqual([409, 'already_official'])
    expect(updates).toEqual([])
  })
  it('refuses invalid sets with a detail', async () => {
    const res = await post({ sets: S([25, 24]) })
    expect([res.statusCode, res.body.code]).toEqual([400, 'invalid_sets'])
    expect(res.body.detail).toBeTruthy()
  })
  it('stores the score as provisional and answers with it', async () => {
    const res = await post({ sets: three })
    expect(res.statusCode).toBe(200)
    expect(res.body).toMatchObject({ ok: true, provisional: { home: 3, away: 0, source: 'own', by_name: 'Anna Muster' } })
    expect(res.body.vm).toBeUndefined()
    expect(updates).toHaveLength(1)
    expect(updates[0].data).toMatchObject({ provisional_source: 'own', provisional_home_score: 3, provisional_away_score: 0 })
    expect(Object.keys(updates[0].data).some((k) => k.startsWith('vm_'))).toBe(false)
  })
})

// ── GET ─────────────────────────────────────────────────────────────────────

describe('GET /game-result/:gameId', () => {
  const db = fakeDb((op, table) => {
    if (table === 'games') return { ...GAME, provisional_home_score: 3, provisional_away_score: 1, provisional_source: 'live' }
    if (table === 'teams') return { sport: 'volleyball' }
    if (table === 'members') return { id: 12, first_name: 'Anna', last_name: 'Muster' }
    if (table === 'live_scores') return undefined
    throw new Error(`unexpected ${op} ${table}`)
  })
  const R = makeRouter()
  registerGameResult(R, { database: db, logger })
  afterEach(() => vi.useRealTimers())

  it('answers the stored state, with no VM block', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(KICKOFF + OPENS_AFTER_MS + 15 * 60 * 1000)
    const res = makeRes()
    await R.routes['GET /game-result/:gameId']({ accountability: { user: 'u-12' }, params: { gameId: '541' } }, res)
    expect(res.body.can_report).toBe(true)
    expect(res.body.provisional).toMatchObject({ home: 3, away: 1, source: 'live' })
    expect(res.body.vm).toBeUndefined()
  })
})

// ── Eligibility: the sheet decides, a bare RSVP does not ─────────────────────

describe('authorizeGameParticipant — who is on the sheet', () => {
  afterEach(() => vi.useRealTimers())
  const AWAY = { ...GAME, type: 'away', scorer_member: null }
  const makeDb = ({ squad = false, guest = false, sheet = [], rsvps = [] } = {}) => {
    const seen = []
    const db = fakeDb((op, table) => {
      seen.push(table)
      if (table === 'games') return AWAY
      if (table === 'teams') return op === 'first' ? { sport: 'volleyball', id: 7 } : []
      if (table === 'members') return { id: 12, first_name: 'Anna', last_name: 'Muster' }
      if (table === 'teams_coaches' || table === 'teams_responsibles') return undefined
      if (table === 'game_guest_teams') return []
      // squadRows' member lists
      if (table === 'member_teams') return squad ? [{ id: 12 }] : []
      if (table === 'game_guests') return guest ? [{ id: 12 }] : []
      if (table === 'game_rosters') return sheet
      if (table === 'participations') return rsvps
      throw new Error(`unexpected ${op} ${table}`)
    })
    return { db, seen }
  }
  const req = { accountability: { user: 'u-12' }, params: { gameId: '541' } }
  const opts = { beforeMs: -OPENS_AFTER_MS, afterMs: CLOSES_AFTER_MS }
  const at = () => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(KICKOFF + OPENS_AFTER_MS + 60 * 1000) }

  it('a confirmed RSVP alone does not make them a participant (audit 2026-10-11, H1)', async () => {
    at()
    const { db } = makeDb({ rsvps: [12] })
    expect((await authorizeGameParticipant(db, logger, req, opts)).code).toBe('not_participant')
  })
  it('a confirmed RSVP counts for a squad member or a called-up guest when no sheet is saved', async () => {
    at()
    for (const link of [{ squad: true }, { guest: true }]) {
      const { db } = makeDb({ ...link, rsvps: [12] })
      expect((await authorizeGameParticipant(db, logger, req, opts)).status).toBeUndefined()
    }
  })
  it('a saved sheet decides: on it counts, struck off does not', async () => {
    at()
    const row = { member: 12, last_name: 'Muster', first_initial: 'A', dropped: false }
    expect((await authorizeGameParticipant(makeDb({ sheet: [row] }).db, logger, req, opts)).status).toBeUndefined()
    const off = makeDb({ sheet: [{ ...row, dropped: true }], squad: true, rsvps: [12] })
    expect((await authorizeGameParticipant(off.db, logger, req, opts)).code).toBe('not_participant')
  })
  it('caches a refusal for 2 minutes', async () => {
    at()
    const cache = new Map()
    const first = makeDb()
    await authorizeGameParticipant(first.db, logger, req, { ...opts, cache })
    const second = makeDb({ squad: true, rsvps: [12] })
    expect((await authorizeGameParticipant(second.db, logger, req, { ...opts, cache })).code).toBe('not_participant')
    expect(second.seen).not.toContain('participations')
    vi.setSystemTime(Date.now() + 2 * 60 * 1000 + 1)
    expect((await authorizeGameParticipant(second.db, logger, req, { ...opts, cache })).status).toBeUndefined()
  })
})
