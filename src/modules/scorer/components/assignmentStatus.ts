/**
 * Duty-assignment status helpers (pure, no React).
 *
 * Live apart from `ScorerRow.tsx` so that file only exports components —
 * react-refresh/only-export-components (Fast Refresh) requires a module to
 * export either components or non-components, not both.
 */

import type { Game } from '../../../types'
import { resolveBbRequirement } from '../lib/bbLeagueRequirements'
import { paperScorerNeeded } from '../lib/escorer'

// ── VB helpers ──

export function isVbSeparateMode(game: Game): boolean {
  return !!(game.scorer_duty_team || game.scorer_member || game.scoreboard_duty_team || game.scoreboard_member)
}

export function isVbCombinedMode(game: Game): boolean {
  return !!(game.scorer_scoreboard_duty_team || game.scorer_scoreboard_member)
}

// HU20 home games: referee + Täfeler (no scorer). Detected from the referee
// columns; the admin-assign page writes referee_duty_team for HU20.
export function isVbRefereeMode(game: Game): boolean {
  return !!(game.referee_duty_team || game.referee_member)
}

export function hasAnyVbAssignment(game: Game): boolean {
  return !!(game.scorer_member || game.scoreboard_member || game.scorer_scoreboard_member || game.referee_member || game.escorer_member)
}

function isVbFullyAssigned(game: Game): boolean {
  if (isVbCombinedMode(game)) return !!game.scorer_scoreboard_member
  // Referee mode (HU20): referee + Täfeler, no scorer. Check before separate. A
  // game staffed before HU20 had a Täfeler has no such spot and owes only its referee.
  if (isVbRefereeMode(game)) {
    const hasBoardSpot = !!(game.scoreboard_duty_team || game.scoreboard_member)
    return !!game.referee_member && (!hasBoardSpot || !!game.scoreboard_member)
  }
  // An eScorer covers the paper scorer, except at the team's first e-scored game.
  if (isVbSeparateMode(game)) return !!((game.scorer_member || !paperScorerNeeded(game)) && game.scoreboard_member)
  return false
}

// ── BB helpers ──

export function hasAnyBbAssignment(game: Game): boolean {
  return !!(game.bb_scorer_member || game.bb_timekeeper_member || game.bb_24s_official)
}

/**
 * Complete when every seat the game's league requires is filled.
 *
 * Seat count is per-league (ProBasket Tabelle I), not a flat two: D1/H1/H2 and
 * the interregional youth leagues need a third official on the 24s clock, and
 * U8/U6 need no table at all. Reading the requirement here is what stops a D1
 * game reporting "fully assigned" with the 24s seat empty.
 */
function isBbFullyAssigned(game: Game): boolean {
  const { seats, refereeOnly } = resolveBbRequirement(game.league)
  if (refereeOnly) return true
  const filled = [game.bb_scorer_member, game.bb_timekeeper_member, game.bb_24s_official]
  return seats.every((_, i) => !!filled[i])
}

// ── Generic helpers ──

export function hasAnyAssignment(game: Game): boolean {
  return hasAnyVbAssignment(game) || hasAnyBbAssignment(game)
}

export function isFullyAssigned(game: Game, sport: 'volleyball' | 'basketball'): boolean {
  return sport === 'basketball' ? isBbFullyAssigned(game) : isVbFullyAssigned(game)
}
