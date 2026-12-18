/**
 * OpenVolley coin toss → "Starting soon" row (ov-starting-soon.js), with a tiny fake knex:
 * games + live_scores in memory, the OpenVolley court injected.
 */
import { describe, it, expect } from 'vitest'
import { isCoinTossDone, ovGameNumber, syncOvStartingSoon, OV_SOURCE } from '../ov-starting-soon.js'
import { zurichToUtcMs } from '../wieplay-score-log.js'

const KICKOFF = zurichToUtcMs('2026-12-18', '20:00:00')
const tossed = { status: 'live', ended: false, points: { home: 0, away: 0 }, setsWon: { home: 0, away: 0 }, sets: [] }

function fakeDb(games, live) {
  const db = (table) => {
    const rows = table === 'games' ? games : live
    let list = [...rows]
    const q = {
      where(k, op, v) {
        if (typeof k === 'object') { list = list.filter((r) => Object.entries(k).every(([a, b]) => r[a] === b)); return q }
        if (v === undefined) { v = op; op = '=' }
        if (op === 'like') list = list.filter((r) => String(r[k]).startsWith('vb_'))
        else list = list.filter((r) => String(r[k]) === String(v))
        return q
      },
      whereNot(k, v) { list = list.filter((r) => String(r[k]) !== String(v)); return q },
      whereNotIn(k, vs) { list = list.filter((r) => !vs.includes(r[k])); return q },
      select() { return Promise.resolve(list) },
      first() { return Promise.resolve(list[0]) },
      del() { const n = list.length; for (const r of list) rows.splice(rows.indexOf(r), 1); return Promise.resolve(n) },
    }
    return q
  }
  db.raw = (sql, values) => {
    const keys = /\(([^)]*)\)\s*VALUES/.exec(sql)[1].split(',').map((k) => k.trim().replace(/"/g, ''))
    const row = Object.fromEntries(keys.map((k, i) => [k, values[i]]))
    if (live.some((r) => r.channel === row.channel)) return Promise.resolve({ rowCount: 0 })
    live.push(row)
    return Promise.resolve({ rowCount: 1 })
  }
  return db
}

const game = (over = {}) => ({ id: 425, type: 'home', game_id: 'vb_406242', date: '2026-12-18', time: '20:00:00',
  status: 'scheduled', home_team: 'KSC Wiedikon H3', away_team: 'RTG Volley Talents Rapperswil-Jona', ...over })

describe('isCoinTossDone / ovGameNumber', () => {
  it('live at 0:0 with nothing played is coin toss done; a point, a set, ended or setup is not', () => {
    expect(isCoinTossDone(tossed)).toBe(true)
    expect(isCoinTossDone({ ...tossed, points: { home: 1, away: 0 } })).toBe(false)
    expect(isCoinTossDone({ ...tossed, sets: [{ home: 25, away: 20 }] })).toBe(false)
    expect(isCoinTossDone({ ...tossed, ended: true })).toBe(false)
    expect(isCoinTossDone({ ...tossed, status: 'setup' })).toBe(false)
    expect(isCoinTossDone(null)).toBe(false)
  })
  it('only volleyball numbers', () => {
    expect(ovGameNumber('vb_406242')).toBe('406242')
    expect(ovGameNumber('bb_1234')).toBeNull()
    expect(ovGameNumber(null)).toBeNull()
  })
})

describe('syncOvStartingSoon', () => {
  it('writes an idle 0:0 row, home = team A, once the coin toss is done', async () => {
    const live = []
    const r = await syncOvStartingSoon({ database: fakeDb([game()], live), fetchCourt: async () => tossed, now: KICKOFF - 10 * 60_000 })
    expect(r.written).toEqual(['game-425'])
    expect(live[0]).toMatchObject({ channel: 'game-425', status: 'idle', source: OV_SOURCE, team_a_name: 'KSC Wiedikon H3', game_id: 425 })
  })

  it('leaves a board or phone row alone', async () => {
    const live = [{ channel: 'game-425', source: 'board:kscw', status: 'idle' }]
    const r = await syncOvStartingSoon({ database: fakeDb([game()], live), fetchCourt: async () => tossed, now: KICKOFF })
    expect(r).toEqual({ written: [], removed: 0 })
    expect(live[0].source).toBe('board:kscw')
  })

  it('removes its row at the first point, and asks nothing outside the window', async () => {
    const live = [{ channel: 'game-425', source: OV_SOURCE, status: 'idle' }]
    const r = await syncOvStartingSoon({ database: fakeDb([game()], live), fetchCourt: async () => ({ ...tossed, points: { home: 1, away: 0 } }), now: KICKOFF + 60_000 })
    expect(r.removed).toBe(1)
    expect(live).toHaveLength(0)
    let asked = false
    await syncOvStartingSoon({ database: fakeDb([game()], []), fetchCourt: async () => { asked = true; return tossed }, now: KICKOFF - 3 * 60 * 60_000 })
    expect(asked).toBe(false)
  })

  it('a derby asks once and writes the home copy', async () => {
    let calls = 0
    const live = []
    await syncOvStartingSoon({ database: fakeDb([game({ id: 500, type: 'away' }), game()], live), fetchCourt: async () => { calls++; return tossed }, now: KICKOFF })
    expect(calls).toBe(1)
    expect(live.map((r) => r.channel)).toEqual(['game-425'])
  })
})
