/**
 * Game result entry (migration 395).
 *
 *   GET  /kscw/game-result/:gameId   may I report? + provisional / official / live state
 *   POST /kscw/game-result/:gameId   { sets: [{home, away}] } → store provisional
 *        (POST, not PUT: Directus's CORS preflight does not allow PUT — no-put-routes.test)
 *
 * WHO + WHEN. The live-scoring participants (game-participant.js: the game's sheet,
 * coach/TR of the team or a guest team, HOME duty seats), from kickoff +3 h until
 * kickoff +14 d, and only until the official result lands (games.status 'completed',
 * set by sv-sync). Full admins bypass both.
 *
 * WHAT A SUBMIT DOES. The score is stored as PROVISIONAL on the game — every surface
 * shows it with a "Provisional" badge until sv-sync delivers the official one. Official
 * always wins; the provisional columns stay as history. Nothing is filed anywhere else.
 *
 * ACTOR CAPTURE. Raw knex bypasses Directus's activity trail: every submit writes a
 * `result_entered` user_log, and the entering member's name lands on the row
 * (provisional_by_name).
 */

import { writeUserLog } from './activity-log.js'
import { authorizeGameParticipant } from './game-participant.js'
import { gameStartMs } from './scorer-roster.js'
import { channelFor, liveGameId } from './live-scoring.js'

const HOUR = 60 * 60 * 1000
// Opens three hours AFTER kickoff (a negative "before"), closes two weeks after it.
export const OPENS_AFTER_MS = 3 * HOUR
export const CLOSES_AFTER_MS = 14 * 24 * HOUR

const MESSAGES = {
  sport: 'Result entry is volleyball only',
  no_member: 'Only club members can report a result',
  outside_window: 'Result entry is not open at this time',
  not_participant: 'Only the players, staff and duty of this game can report its result',
}

// ── Pure helpers (unit-tested) ─────────────────────────────────────────────

const isInt = (v, max) => Number.isInteger(v) && v >= 0 && v <= max

function checkSets(clean, needed) {
  if (clean.length > 2 * needed - 1) return `More than ${2 * needed - 1} sets`
  let home = 0
  let away = 0
  for (let i = 0; i < clean.length; i++) {
    if (home === needed || away === needed) return `Set ${i + 1} played after the match was decided`
    const { home: h, away: a } = clean[i]
    const deciding = i + 1 === 2 * needed - 1
    const target = deciding ? 15 : 25
    const win = Math.max(h, a)
    const lose = Math.min(h, a)
    if (win < target) return `Set ${i + 1}: the winner needs at least ${target} points`
    if (win - lose < 2) return `Set ${i + 1}: must be won by two points`
    if (h > a) home++
    else away++
  }
  if (home !== needed && away !== needed) return `Nobody has won ${needed} sets`
  return { home, away }
}

/**
 * Validate an entered result. Same rules as src/utils/gameResult.ts.
 * 1..5 sets, integers 0..99; each set won by ≥2 with the winner at ≥25 (≥15 in the
 * deciding set: set 5 of best-of-5 / set 3 of best-of-3); the match winner reaches
 * `neededSets` and no set follows the deciding one. `neededSets` unknown (null) →
 * whichever of 3 and 2 the entered sets satisfy.
 *
 * → { ok: true, sets, home, away, needed } | { ok: false, detail }
 */
export function validateSets(sets, neededSets) {
  if (!Array.isArray(sets) || sets.length < 1 || sets.length > 5) {
    return { ok: false, detail: 'Enter between 1 and 5 sets' }
  }
  const clean = []
  for (let i = 0; i < sets.length; i++) {
    const home = sets[i]?.home
    const away = sets[i]?.away
    if (!isInt(home, 99) || !isInt(away, 99)) return { ok: false, detail: `Set ${i + 1}: scores must be whole numbers 0–99` }
    clean.push({ home, away })
  }
  const candidates = neededSets === 2 || neededSets === 3 ? [neededSets] : [3, 2]
  let firstError = null
  for (const needed of candidates) {
    const r = checkSets(clean, needed)
    if (typeof r === 'string') {
      firstError ??= r
      continue
    }
    return { ok: true, sets: clean, home: r.home, away: r.away, needed }
  }
  return { ok: false, detail: firstError }
}

export const parseJson = (v) => {
  if (v == null) return null
  if (typeof v === 'object') return v
  try { return JSON.parse(v) } catch { return null }
}

/** { opens_at, closes_at } ISO strings, or nulls when the game has no kickoff. */
export function resultWindow(startMs) {
  if (startMs == null) return { opens_at: null, closes_at: null }
  return {
    opens_at: new Date(startMs + OPENS_AFTER_MS).toISOString(),
    closes_at: new Date(startMs + CLOSES_AFTER_MS).toISOString(),
  }
}

function provisionalOf(game) {
  if (game.provisional_home_score == null) return null
  return {
    sets: parseJson(game.provisional_sets_json) ?? [],
    home: Number(game.provisional_home_score),
    away: game.provisional_away_score == null ? null : Number(game.provisional_away_score),
    source: game.provisional_source ?? null,
    by_name: game.provisional_by_name ?? null,
    at: game.provisional_at ?? null,
  }
}

/** live_scores row (team_a = home, see live-scoring.js) → the prefill block. */
export function liveOf(row) {
  const results = parseJson(row?.set_results)
  if (!row || !Array.isArray(results) || !results.length) return null
  return {
    sets: results.map((r) => ({ home: Number(r.a), away: Number(r.b) })),
    home: Number(row.sets_won_a),
    away: Number(row.sets_won_b),
    final: row.status === 'final' || row.over === true,
  }
}

const memberName = (m) => (m ? `${m.first_name ?? ''} ${m.last_name ?? ''}`.trim() || null : null)

// ── Route ──────────────────────────────────────────────────────────────────

export function registerGameResult(router, { database, logger }) {
  const log = logger.child({ endpoint: 'game-result' })
  // Eligibility answers (game-participant.js): a yes for 10 min, a no for 2.
  const eligible = new Map()

  const fail = (res, status, error, code, extra = {}) => res.status(status).json({ error, code, ...extra })

  function authorize(req) {
    return authorizeGameParticipant(database, log, req, {
      beforeMs: -OPENS_AFTER_MS, afterMs: CLOSES_AFTER_MS, cache: eligible, messages: MESSAGES,
    })
  }

  router.get('/game-result/:gameId', async (req, res) => {
    try {
      const auth = await authorize(req)
      if (auth.status === 401 || auth.status === 404) return fail(res, auth.status, auth.error, auth.code)
      const game = auth.game ?? await database('games').where('id', req.params.gameId).first('*')
      if (!game) return fail(res, 404, 'Game not found', 'not_found')

      const startMs = gameStartMs(game)
      const official = game.status === 'completed'

      // The game's live row — phone scoring or the hall board; a derby's away copy reads the
      // home copy's row (live-scoring.js liveGameId). Team A is home on both.
      const live = await database('live_scores').where('channel', channelFor(await liveGameId(database, game)))
        .first('set_results', 'sets_won_a', 'sets_won_b', 'status', 'over')

      res.json({
        can_report: !auth.status,
        code: auth.code ?? null,
        window: resultWindow(startMs),
        game: {
          id: game.id, home_team: game.home_team, away_team: game.away_team,
          date: game.date, time: game.time, type: game.type, league: game.league,
          status: game.status, home_score: game.home_score, away_score: game.away_score,
          sets_json: parseJson(game.sets_json),
        },
        official,
        provisional: provisionalOf(game),
        live: liveOf(live),
      })
    } catch (err) {
      log.error(`[game-result] GET ${req.params.gameId}: ${err.message}`)
      fail(res, 500, 'Internal error', 'internal')
    }
  })

  router.post('/game-result/:gameId', async (req, res) => {
    try {
      // Attesting a result is personal, like a poll vote or a scorer duty: a main
      // account acting as a linked member must not file one in their name.
      if (req.accountability?.kscwGuardian) {
        return fail(res, 403, 'Not available while using another account', 'acting_forbidden')
      }
      const auth = await authorize(req)
      if (auth.status) return fail(res, auth.status, auth.error, auth.code)
      const { game } = auth
      if (game.status === 'completed') {
        return fail(res, 409, 'The official result is already in', 'already_official')
      }
      // Admins bypass WHO may report and the upper bound, never the opening: a game that
      // has not been played has no result.
      const startMs = gameStartMs(game)
      if (startMs == null || Date.now() < startMs + OPENS_AFTER_MS) {
        return fail(res, 403, 'The result can be entered 3 hours after kickoff', 'outside_window')
      }

      const v = validateSets(req.body?.sets, null)
      if (!v.ok) return fail(res, 400, 'Invalid set scores', 'invalid_sets', { detail: v.detail })

      const byName = memberName(auth.member)
      const now = new Date()
      const cols = {
        provisional_sets_json: JSON.stringify(v.sets),
        provisional_home_score: v.home,
        provisional_away_score: v.away,
        provisional_source: 'own',
        provisional_by_name: byName,
        provisional_at: now,
      }
      const provisional = { sets: v.sets, home: v.home, away: v.away, source: 'own', by_name: byName, at: now.toISOString() }

      await database('games').where('id', game.id).update(cols)
      await writeUserLog(database, log, {
        accountability: req.accountability,
        action: 'result_entered',
        collection: 'games',
        recordId: game.id,
        data: { sets: v.sets, source: 'own' },
      })
      return res.json({ ok: true, provisional })
    } catch (err) {
      log.error(`[game-result] POST ${req.params.gameId}: ${err.message}`)
      fail(res, 500, 'Internal error', 'internal')
    }
  })
}
