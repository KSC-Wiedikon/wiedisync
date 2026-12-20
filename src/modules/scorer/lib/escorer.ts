// E-scoring: the scorer of a volleyball home game scores it on a tablet with
// OpenVolley (migrations 466/467). It is a MARK on the scorer spot, not a seat:
// whoever holds the scorer (or scorer/Täfeler) spot switches `games.escoring` on.
//   • who:   scorer licence AND the eScorer flag (members.escorer_trained);
//   • where: SVRZ regional championship (2. Liga to U20) and the Züri Cup;
//   • paper: games.escorer_paper_backup (DB trigger) marks a team's first
//            e-scored game, a reminder to keep the paper sheet too. No extra spot.

import type { Game } from '../../../types'

/**
 * May this league be e-scored? Twin of escorerLeague() in
 * directus/extensions/kscw-endpoints/src/duty-seats.js (same cases in both tests).
 */
export function escorerLeague(league: string | null | undefined): boolean {
  const l = league ?? ''
  if (/z[üu]ri\s*-?\s*cup/i.test(l)) return true
  if (/cup|pokal|coupe|coppa|sm quali|nl[ab]\b|nationalliga/i.test(l)) return false
  if (/\bU\s?\d\d\b/i.test(l)) return true // regional youth, "Frauen U23 1. Liga" included
  if (/\b1\. ?liga\b/i.test(l)) return false
  return /\b[2-5]\. ?liga\b/i.test(l)
}

/** A volleyball home game that may be e-scored (the caller knows the sport). */
export function canBeEscored(game: Pick<Game, 'type' | 'league'>): boolean {
  return game.type === 'home' && escorerLeague(game.league)
}

/** Licence + eScorer flag. */
export function mayEscore(m: { scorer_vb?: boolean; escorer_trained?: boolean } | null | undefined): boolean {
  return !!m?.scorer_vb && !!m?.escorer_trained
}
