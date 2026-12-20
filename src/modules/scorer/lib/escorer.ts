// eScorer: scoring a volleyball home game on a tablet with OpenVolley (migration 466).
//
// The eScorer seat sits NEXT to the paper seats and is optional: it has no duty
// team, and an empty one is never an open gap. Rules:
//   • who:   scorer licence AND the eScorer flag (members.escorer_trained);
//   • where: SVRZ regional championship (2. Liga to U20) and the Züri Cup;
//   • paper: at a team's first e-scored game (games.escorer_paper_backup, kept by
//            a DB trigger) a paper scorer is still needed; later eScorer + Täfeler
//            are enough, so the licensed paper scorer seat may stay empty.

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

/** Does the licensed paper scorer seat (3. Liga and up) still have to be filled? */
export function paperScorerNeeded(game: Pick<Game, 'escorer_member' | 'escorer_paper_backup'>): boolean {
  return !game.escorer_member || !!game.escorer_paper_backup
}
