/**
 * A Wiedikon volleyball game scored in OpenVolley with no hall board, mirrored to its
 * `live_scores` row: "Starting soon" at the coin toss, the running score while it is played,
 * and the final result — which becomes the game's provisional result (source 'live') and a
 * `live_history` row, as a board-scored match does.
 *
 * OpenVolley sets a match live when the scorer confirms the coin toss, and its public
 * `GET /api/global/live/game/<game number>` answers the court (home/away already mapped).
 * OpenVolley stays club-agnostic, so it pushes nothing to us: a once-a-minute job (kscw-hooks)
 * asks it about today's volleyball games from 90 min before kickoff to 4 h after, and writes
 * the row with `source: 'openvolley'`. The lists (kscw.ch live-now.js, wiedisync liveNow.ts)
 * read it like a board row.
 *
 * Only ever its own rows: a row the board or a phone wrote is left alone (the upsert is
 * conditional on our source). A row of ours that is not final is deleted once OpenVolley no
 * longer has the match (reset, gone, out of the window); a final one stays, like the board's.
 */
import { liveGameId, shortName, teamColors, syncLiveProvisional } from './live-scoring.js'
import { zurichToUtcMs } from './wieplay-score-log.js'
import { zurichToday } from './livestream.js'

export const OV_SOURCE = 'openvolley'
export const OV_GAME_URL = 'https://backend.openvolley.app/api/global/live/game/'
// From 90 min before kickoff (coin toss is ~15–30 min before) to 4 h after (a five-setter, a late start).
const BEFORE_MS = 90 * 60 * 1000
const AFTER_MS = 4 * 60 * 60 * 1000

const n = (v) => Number(v) || 0

/** The OpenVolley court (gameSummary) has had its coin toss and nothing played yet. */
export function isCoinTossDone(court) {
  if (!court || typeof court !== 'object' || court.ended) return false
  if (court.status !== 'live') return false
  return !n(court.points?.home) && !n(court.points?.away) && !n(court.setsWon?.home) && !n(court.setsWon?.away)
    && !(Array.isArray(court.sets) && court.sets.length)
}

/** live_scores status for a court: idle at the coin toss, live while played, final when ended; null before the toss. */
export function ovStatus(court) {
  if (!court || typeof court !== 'object') return null
  if (court.ended) return 'final'
  if (court.status !== 'live') return null
  return isCoinTossDone(court) ? 'idle' : 'live'
}

/** The federation game number OpenVolley knows ('vb_406242' → '406242'), or null. */
export function ovGameNumber(gameId) {
  const m = /^vb_([0-9]{1,7})$/.exec(String(gameId ?? ''))
  return m ? m[1] : null
}

/** The live_scores row for a game's OpenVolley court (team A = home, like phone scoring). */
export function ovRow(game, liveId, court, now = Date.now()) {
  const [colorA, colorB] = teamColors(game)
  const status = ovStatus(court)
  const sets = (Array.isArray(court?.sets) ? court.sets : []).slice(0, 5).map((s) => ({ a: n(s?.home), b: n(s?.away) }))
  return {
    channel: `game-${liveId}`, sport: 'volleyball', status, over: status === 'final', side_a: 'left', ts: now,
    game_id: liveId, source: OV_SOURCE,
    team_a_name: game.home_team ?? '', team_a_short: shortName(game.home_team), team_a_color: colorA,
    team_b_name: game.away_team ?? '', team_b_short: shortName(game.away_team), team_b_color: colorB,
    points_a: n(court?.points?.home), points_b: n(court?.points?.away),
    sets_won_a: n(court?.setsWon?.home), sets_won_b: n(court?.setsWon?.away),
    serving_team: court?.serving === 'home' ? 'left' : court?.serving === 'away' ? 'right' : null,
    period: Math.max(1, Math.min(sets.length + (status === 'final' ? 0 : 1), 5)),
    set_results: JSON.stringify(sets), date_updated: new Date(now),
  }
}

/** One tick. `fetchCourt(number)` → the court or null (injected for the tests). */
export async function syncOvLive({ database, fetchCourt, now = Date.now() }) {
  const games = await database('games')
    .where('date', zurichToday(new Date(now)))
    .where('game_id', 'like', 'vb\\_%')
    .whereNotIn('status', ['completed', 'postponed', 'cancelled'])
    .select('id', 'type', 'game_id', 'date', 'time', 'home_team', 'away_team')
  const keep = new Set()
  const written = []
  const finished = []
  const seen = new Set()
  for (const g of games) {
    const num = ovGameNumber(g.game_id)
    if (!num || seen.has(num) || !g.time) continue
    seen.add(num) // a derby is two rows for one match
    const date = g.date instanceof Date ? g.date.toISOString().slice(0, 10) : String(g.date).slice(0, 10)
    const kickoff = zurichToUtcMs(date, g.time)
    if (now < kickoff - BEFORE_MS || now > kickoff + AFTER_MS) continue
    const court = await fetchCourt(num).catch(() => null)
    if (!ovStatus(court)) continue
    const liveId = await liveGameId(database, g)
    const channel = `game-${liveId}`
    keep.add(channel)
    const prev = await database('live_scores').where({ channel }).first('channel', 'source', 'status')
    if (prev && prev.source !== OV_SOURCE) continue // the board's / a phone's: theirs wins
    const cols = ovRow(g, liveId, court, now)
    // Written every tick while played (so a long rally pause never reads stale); a final once.
    if (prev?.status === 'final' && cols.status === 'final') continue
    const keys = Object.keys(cols)
    // A board or phone creating the row meanwhile wins: the update is ours only.
    const r = await database.raw(`INSERT INTO live_scores (${keys.map((k) => `"${k}"`).join(', ')})
      VALUES (${keys.map(() => '?').join(', ')})
      ON CONFLICT (channel) DO UPDATE SET ${keys.filter((k) => k !== 'channel').map((k) => `"${k}" = EXCLUDED."${k}"`).join(', ')}
      WHERE live_scores.source = ?`, [...Object.values(cols), OV_SOURCE])
    if (!r?.rowCount) continue
    written.push(channel)
    // Final (or reopened): the provisional result follows; a newly finished match is archived once.
    if (cols.status === 'final' || prev?.status === 'final') {
      const state = { status: cols.status, set_results: JSON.parse(cols.set_results) }
      await syncLiveProvisional(database, g, state, null)
    }
    if (cols.status === 'final' && prev?.status !== 'final') {
      const hist = { channel, sport: 'volleyball', game_id: liveId, ts: now, set_results: cols.set_results, period: cols.period }
      for (const k of ['team_a_name', 'team_a_short', 'team_a_color', 'team_b_name', 'team_b_short', 'team_b_color', 'points_a', 'points_b', 'sets_won_a', 'sets_won_b']) hist[k] = cols[k]
      const hk = Object.keys(hist)
      await database.raw(`INSERT INTO live_history (${hk.map((k) => `"${k}"`).join(', ')}) VALUES (${hk.map(() => '?').join(', ')})`, Object.values(hist))
      finished.push(channel)
    }
  }
  // Ours, not final, and OpenVolley no longer has it: gone, so the lists stop showing it.
  const removed = await database('live_scores').where('source', OV_SOURCE).whereNot('status', 'final')
    .whereNotIn('channel', [...keep, '']).del()
  return { written, finished, removed: Number(removed) || 0 }
}

/** The court OpenVolley publishes for a game number, or null. */
export async function fetchOvCourt(number) {
  const res = await fetch(OV_GAME_URL + number, { signal: AbortSignal.timeout(5000) })
  if (!res.ok) return null
  const j = await res.json()
  return j?.data?.courts?.[0] ?? null
}
