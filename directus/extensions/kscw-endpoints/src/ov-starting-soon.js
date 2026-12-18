/**
 * "Starting soon" for a Wiedikon volleyball game scored in OpenVolley with no hall board.
 *
 * OpenVolley sets a match live when the scorer confirms the coin toss, and its public
 * `GET /api/global/live/game/<game number>` then answers the court at 0:0. OpenVolley stays
 * club-agnostic, so it pushes nothing to us: a once-a-minute job (kscw-hooks) asks it about
 * today's volleyball games near kickoff, and writes the game's `live_scores` row as the board
 * does for a loaded game: status idle, both names, 0:0, `source: 'openvolley'`. The game lists
 * (kscw.ch live-now.js isSoon, wiedisync liveNow.ts isStartingSoon) then show "Starting soon".
 *
 * Only ever its own rows: a row the board or a phone wrote is left alone, and a row of ours is
 * deleted as soon as the match is no longer "coin toss done, nothing played" (first point,
 * ended, gone from OpenVolley, or out of the window). The running score stays the board's or
 * the phones' job.
 */
import { liveGameId, shortName, teamColors } from './live-scoring.js'
import { zurichToUtcMs } from './wieplay-score-log.js'
import { zurichToday } from './livestream.js'

export const OV_SOURCE = 'openvolley'
export const OV_GAME_URL = 'https://backend.openvolley.app/api/global/live/game/'
// From 90 min before kickoff (coin toss is ~15–30 min before) to 30 min after (late start).
const BEFORE_MS = 90 * 60 * 1000
const AFTER_MS = 30 * 60 * 1000

/** The OpenVolley court (gameSummary) has had its coin toss and nothing played yet. */
export function isCoinTossDone(court) {
  if (!court || typeof court !== 'object' || court.ended) return false
  if (court.status !== 'live') return false
  const n = (v) => Number(v) || 0
  return !n(court.points?.home) && !n(court.points?.away) && !n(court.setsWon?.home) && !n(court.setsWon?.away)
    && !(Array.isArray(court.sets) && court.sets.length)
}

/** The federation game number OpenVolley knows ('vb_406242' → '406242'), or null. */
export function ovGameNumber(gameId) {
  const m = /^vb_([0-9]{1,7})$/.exec(String(gameId ?? ''))
  return m ? m[1] : null
}

/** The live_scores row for a game whose coin toss is done (team A = home, like phone scoring). */
export function soonRow(game, liveId, now = Date.now()) {
  const [colorA, colorB] = teamColors(game)
  return {
    channel: `game-${liveId}`, sport: 'volleyball', status: 'idle', side_a: 'left', ts: now,
    game_id: liveId, source: OV_SOURCE,
    team_a_name: game.home_team ?? '', team_a_short: shortName(game.home_team), team_a_color: colorA,
    team_b_name: game.away_team ?? '', team_b_short: shortName(game.away_team), team_b_color: colorB,
    set_results: '[]', date_updated: new Date(now),
  }
}

/** One tick. `fetchCourt(number)` → the court or null (injected for the tests). */
export async function syncOvStartingSoon({ database, fetchCourt, now = Date.now() }) {
  const games = await database('games')
    .where('date', zurichToday(new Date(now)))
    .where('game_id', 'like', 'vb\\_%')
    .whereNotIn('status', ['completed', 'postponed', 'cancelled'])
    .select('id', 'type', 'game_id', 'date', 'time', 'home_team', 'away_team')
  const keep = new Set()
  const written = []
  const seen = new Set()
  for (const g of games) {
    const n = ovGameNumber(g.game_id)
    if (!n || seen.has(n) || !g.time) continue
    seen.add(n) // a derby is two rows for one match
    const date = g.date instanceof Date ? g.date.toISOString().slice(0, 10) : String(g.date).slice(0, 10)
    const kickoff = zurichToUtcMs(date, g.time)
    if (now < kickoff - BEFORE_MS || now > kickoff + AFTER_MS) continue
    const court = await fetchCourt(n).catch(() => null)
    if (!isCoinTossDone(court)) continue
    const liveId = await liveGameId(database, g)
    const channel = `game-${liveId}`
    keep.add(channel)
    const row = await database('live_scores').where({ channel }).first('channel')
    if (row) continue // ours already, or the board's / a phone's: theirs wins
    const cols = soonRow(g, liveId, now)
    const keys = Object.keys(cols)
    // A board or phone creating the row meanwhile wins on the primary key.
    const r = await database.raw(`INSERT INTO live_scores (${keys.map((k) => `"${k}"`).join(', ')})
      VALUES (${keys.map(() => '?').join(', ')}) ON CONFLICT (channel) DO NOTHING`, Object.values(cols))
    if (r?.rowCount) written.push(channel)
  }
  // Ours and no longer "coin toss done, nothing played": gone, so the lists stop saying soon.
  const removed = await database('live_scores').where('source', OV_SOURCE).whereNotIn('channel', [...keep, '']).del()
  return { written, removed: Number(removed) || 0 }
}

/** The court OpenVolley publishes for a game number, or null. */
export async function fetchOvCourt(number) {
  const res = await fetch(OV_GAME_URL + number, { signal: AbortSignal.timeout(5000) })
  if (!res.ok) return null
  const j = await res.json()
  return j?.data?.courts?.[0] ?? null
}
