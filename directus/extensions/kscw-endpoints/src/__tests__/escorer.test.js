import { describe, it, expect } from 'vitest'
import { CLAIM_DEFS, ESCORER_ROLES, escorerLeague, mayEscore, gameCanBeEscored } from '../duty-seats.js'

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
    expect(mayEscore({ scorer_vb: true, escorer_trained: true })).toBe(true)
    expect(mayEscore({ scorer_vb: true, escorer_trained: false })).toBe(false)
    expect(mayEscore({ scorer_vb: false, escorer_trained: true })).toBe(false)
    expect(mayEscore(undefined)).toBe(false)
  })

  it('is a mark on the scorer spots, not a seat', () => {
    expect(CLAIM_DEFS.escorer).toBeUndefined()
    expect(ESCORER_ROLES).toEqual(['scorer', 'scorer_scoreboard'])
  })

  it('only volleyball home games in an allowed league', async () => {
    const db = (sport) => () => ({ where: () => ({ first: async () => ({ sport }) }) })
    const game = { type: 'home', league: 'Männer 2. Liga', kscw_team: 8 }
    expect(await gameCanBeEscored(db('volleyball'), game)).toBe(true)
    expect(await gameCanBeEscored(db('basketball'), game)).toBe(false)
    expect(await gameCanBeEscored(db('volleyball'), { ...game, type: 'away' })).toBe(false)
    expect(await gameCanBeEscored(db('volleyball'), { ...game, league: 'Männer 1. Liga' })).toBe(false)
  })
})
