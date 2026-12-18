import { describe, expect, it } from 'vitest'
import { isLeftoverRow, isStartingSoon, LIVE_STALE_MS, liveGameScores, liveHref, NEVER_STARTED_MS, pickLiveNow, type GameNowRow, type NowRow } from './liveNow'
import { historyFilter } from './scoreboard'

const NOW = Date.UTC(2026, 9, 23, 19, 0)
const ago = (ms: number) => new Date(NOW - ms).toISOString()
const row = (over: Partial<NowRow>): NowRow => ({
  channel: 'kscw', status: 'live', sport: 'volleyball', team_a_short: 'KSCW', team_b_short: 'VBCE',
  points_a: 10, points_b: 8, date_updated: ago(30_000), source: null, ...over,
})

describe('pickLiveNow', () => {
  it('nothing live → null; final and idle are not live', () => {
    expect(pickLiveNow([], NOW)).toBeNull()
    expect(pickLiveNow(null, NOW)).toBeNull()
    expect(pickLiveNow([row({ status: 'final' }), row({ channel: 'game-1', status: 'idle' })], NOW)).toBeNull()
  })

  it('a phone-scored game counts, not only the hall board', () => {
    expect(pickLiveNow([row({ channel: 'game-455', source: 'phone' })], NOW)?.channel).toBe('game-455')
  })

  it('drops a row nobody wrote for 20 minutes, keeps one without a timestamp', () => {
    expect(pickLiveNow([row({ date_updated: ago(LIVE_STALE_MS + 1) })], NOW)).toBeNull()
    expect(pickLiveNow([row({ date_updated: null })], NOW)?.channel).toBe('kscw')
  })

  it('nothing to watch yet is not advertised: a warm-up, or a board tapped after a game', () => {
    expect(pickLiveNow([row({ points_a: 0, points_b: 0 })], NOW)).toBeNull()
    expect(pickLiveNow([row({ points_a: 0, points_b: 0, set_results: [{ a: 25, b: 20 }] })], NOW)?.channel).toBe('kscw')
  })

  it('a row created once and never updated goes stale by its ts', () => {
    expect(pickLiveNow([row({ date_updated: null, ts: NOW - LIVE_STALE_MS - 1 })], NOW)).toBeNull()
    expect(pickLiveNow([row({ date_updated: null, ts: String(NOW - 1000) })], NOW)?.channel).toBe('kscw')
  })

  it("a game row stuck on a stray point does not hide the board's real match", () => {
    const picked = pickLiveNow([
      row({ channel: 'game-437', source: 'board:kscw', date_updated: null, ts: NOW - LIVE_STALE_MS - 1 }),
      row({ channel: 'kscw', date_updated: ago(1000) }),
    ], NOW)
    expect(picked?.channel).toBe('kscw')
  })

  it('the board mirrored into a game row: the game row wins, the board row is dropped', () => {
    const picked = pickLiveNow([
      row({ channel: 'kscw', date_updated: ago(1000) }),
      row({ channel: 'game-455', source: 'board:kscw', date_updated: ago(2000) }),
    ], NOW)
    expect(picked?.channel).toBe('game-455')
  })

  it('a stale mirror does not hide the live board row', () => {
    const picked = pickLiveNow([
      row({ channel: 'kscw', date_updated: ago(1000) }),
      row({ channel: 'game-400', source: 'board:kscw', date_updated: ago(LIVE_STALE_MS + 1) }),
    ], NOW)
    expect(picked?.channel).toBe('kscw')
  })

  it('of two unrelated live rows, the most recently written', () => {
    const picked = pickLiveNow([
      row({ channel: 'game-1', source: 'phone', date_updated: ago(5000) }),
      row({ channel: 'game-2', source: 'phone', date_updated: ago(1000) }),
    ], NOW)
    expect(picked?.channel).toBe('game-2')
  })
})

describe('isLeftoverRow', () => {
  const live = { status: 'live' as const, points_a: 0, points_b: 0, sets_won_a: 0, sets_won_b: 0, date_updated: ago(60_000) }
  it('a set count with nothing behind it (07.11: 0:0, sets 0:1) is not a match', () => {
    expect(isLeftoverRow({ ...live, sets_won_b: 1 }, NOW)).toBe(true)
    expect(isLeftoverRow({ ...live, sets_won_b: 1, set_results: [{ a: 20, b: 25 }] }, NOW)).toBe(false)
  })
  it('set up and never started: an hour of warm-up is fine, past 3 hours it is not coming', () => {
    expect(isLeftoverRow({ ...live, date_updated: ago(60 * 60 * 1000) }, NOW)).toBe(false)
    expect(isLeftoverRow({ ...live, date_updated: ago(NEVER_STARTED_MS + 1) }, NOW)).toBe(true)
  })
  it('anything played keeps it a match, however old; final and idle are not its business', () => {
    expect(isLeftoverRow({ ...live, points_a: 1, date_updated: ago(NEVER_STARTED_MS + 1) }, NOW)).toBe(false)
    expect(isLeftoverRow({ ...live, timeouts_a: 1, date_updated: ago(NEVER_STARTED_MS + 1) }, NOW)).toBe(false)
    expect(isLeftoverRow({ ...live, status: 'final', sets_won_b: 1 }, NOW)).toBe(false)
  })
})

describe('liveGameScores', () => {
  it('maps watchable game rows to games.id, home/away; skips the board row, stale, final and 0:0', () => {
    const at = new Date(NOW - 30_000).toISOString()
    const scores = liveGameScores([
      { ...row({ channel: 'game-806', points_a: 18, points_b: 15, date_updated: at }), sets_won_a: 1, sets_won_b: 0, set_results: [{ a: 25, b: 23, dur: 1500 }] },
      row({ channel: 'kscw', points_a: 18, points_b: 15, date_updated: at }),
      row({ channel: 'game-497', points_a: 3, points_b: 1, date_updated: new Date(NOW - LIVE_STALE_MS - 1).toISOString() }),
      row({ channel: 'game-412', status: 'final', points_a: 25, points_b: 16, date_updated: at }),
      row({ channel: 'game-500', points_a: 0, points_b: 0, date_updated: at }),
    ], NOW)
    expect(scores).toEqual({
      '806': { channel: 'game-806', homeSets: 1, awaySets: 0, homePoints: 18, awayPoints: 15, sets: [{ home: 25, away: 23 }] },
    })
  })
})

describe('liveHref', () => {
  it('/live for the hall board, the channel for anything else', () => {
    expect(liveHref('kscw')).toBe('/live')
    expect(liveHref('')).toBe('/live')
    expect(liveHref('game-455')).toBe('/live?channel=game-455')
  })
})

describe('historyFilter', () => {
  it("a game's channel lists that game's matches, a board channel its own log", () => {
    expect(historyFilter('game-455')).toEqual({ game_id: { _eq: 455 } })
    expect(historyFilter('kscw')).toEqual({ channel: { _eq: 'kscw' } })
    expect(historyFilter('game-abc')).toEqual({ channel: { _eq: 'game-abc' } })
  })
})

describe('starting soon (a game loaded on the board, not started)', () => {
  const T = Date.UTC(2026, 11, 18, 18, 54)
  const loaded = (over: Partial<GameNowRow> = {}): GameNowRow => ({
    channel: 'game-425', status: 'idle', team_a_name: 'KSC WIEDIKON H3', team_b_name: 'RTG JONA',
    points_a: 0, points_b: 0, set_results: [], date_updated: new Date(T - 18 * 60_000).toISOString(), ...over,
  } as GameNowRow)

  it('idle or live at 0:0 with both names → soon, in the games list only', () => {
    expect(isStartingSoon(loaded(), T)).toBe(true)
    expect(isStartingSoon(loaded({ status: 'live' }), T)).toBe(true)
    expect(liveGameScores([loaded()], T)['425']?.soon).toBe(true)
    expect(pickLiveNow([loaded({ status: 'live' })], T)).toBeNull()
  })

  it('a point played, a name missing, final, or older than 3 h → not soon', () => {
    expect(isStartingSoon(loaded({ status: 'live', points_a: 1 }), T)).toBe(false)
    expect(isStartingSoon(loaded({ team_b_name: null }), T)).toBe(false)
    expect(isStartingSoon(loaded({ status: 'final' }), T)).toBe(false)
    expect(isStartingSoon(loaded({ date_updated: new Date(T - NEVER_STARTED_MS - 1).toISOString() }), T)).toBe(false)
    const started = liveGameScores([loaded({ status: 'live', points_a: 1 })], T)['425']
    expect(started && started.soon).toBeFalsy()
  })
})
