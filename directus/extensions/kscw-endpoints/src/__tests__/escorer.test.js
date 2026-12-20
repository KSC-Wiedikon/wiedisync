import { describe, it, expect } from 'vitest'
import { CLAIM_DEFS, escorerLeague, hasSeatLicence, seatDutyTeams, findDutyClash } from '../duty-seats.js'

// Same cases as src/modules/scorer/lib/escorer.test.ts.
const LEAGUE_CASES = [
  ['Männer 2. Liga', true],
  ['Frauen 3. Liga Gruppe A', true],
  ['Frauen 5. Liga Gruppe B', true],
  ['Männer U20', true],
  ['Frauen U23 1. Liga', true],
  ['Männer U23 1. Stärkeklasse', true],
  ['Barragespiele D 2. / 3. Liga', true],
  ['Züri Cup — 1/8-Final, Spiel 8', true],
  ['Männer 1. Liga', false],
  ['NLB Frauen', false],
  ['Mobiliar Volley Cup', false],
  ['SM Quali M U20 B', false],
  ['', false],
]

describe('eScorer seat', () => {
  it.each(LEAGUE_CASES)('league %s → %s', (league, ok) => {
    expect(escorerLeague(league)).toBe(ok)
  })

  it('needs the scorer licence AND the eScorer flag', () => {
    const def = CLAIM_DEFS.escorer
    expect(hasSeatLicence(def, { scorer_vb: true, escorer_trained: true })).toBe(true)
    expect(hasSeatLicence(def, { scorer_vb: true, escorer_trained: false })).toBe(false)
    expect(hasSeatLicence(def, { scorer_vb: false, escorer_trained: true })).toBe(false)
    // the other seats are unchanged
    expect(hasSeatLicence(CLAIM_DEFS.scorer, { scorer_vb: true })).toBe(true)
    expect(hasSeatLicence(CLAIM_DEFS.scoreboard, {})).toBe(true)
  })

  it('is open to every team on duty for the game', () => {
    expect(seatDutyTeams({ scorer_duty_team: 7, scoreboard_duty_team: 8 }, CLAIM_DEFS.escorer)).toEqual([7, 8])
    expect(seatDutyTeams({ scorer_scoreboard_duty_team: 5 }, CLAIM_DEFS.escorer)).toEqual([5])
    expect(seatDutyTeams({}, CLAIM_DEFS.escorer)).toEqual([])
  })

  it('counts as a duty for the clash check', () => {
    const game = { id: 1, date: '2027-01-16', time: '14:00:00' }
    const other = { id: 2, date: '2027-01-16', time: '15:00:00', escorer_member: 30 }
    expect(findDutyClash(game, 30, [other])).toBe(other)
  })
})
