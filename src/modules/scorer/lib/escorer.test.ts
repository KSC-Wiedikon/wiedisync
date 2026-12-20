import { describe, it, expect } from 'vitest'
import type { Game } from '../../../types'
import { escorerLeague, canBeEscored, mayEscore } from './escorer'
import { isFullyAssigned } from '../components/assignmentStatus'

// Same cases as directus/extensions/kscw-endpoints/src/__tests__/escorer.test.js.
const LEAGUE_CASES: [string, boolean][] = [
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

const g = (over: Partial<Game>) => ({ id: '1', date: '2027-01-16', time: '14:00', type: 'home', league: 'Männer 2. Liga', ...over }) as Game

describe('eScorer rules', () => {
  it.each(LEAGUE_CASES)('league %s → %s', (league, ok) => {
    expect(escorerLeague(league)).toBe(ok)
  })

  it('only home games can be e-scored', () => {
    expect(canBeEscored(g({}))).toBe(true)
    expect(canBeEscored(g({ type: 'away' }))).toBe(false)
  })

  it('needs the licence and the flag', () => {
    expect(mayEscore({ scorer_vb: true, escorer_trained: true })).toBe(true)
    expect(mayEscore({ scorer_vb: true })).toBe(false)
    expect(mayEscore({ escorer_trained: true })).toBe(false)
    expect(mayEscore(null)).toBe(false)
  })

  it('e-scoring is a mark: the game needs the same spots as before', () => {
    const base = { scorer_duty_team: '7', scoreboard_duty_team: '7', scoreboard_member: '20' }
    expect(isFullyAssigned(g({ ...base, escoring: true }), 'volleyball')).toBe(false)
    expect(isFullyAssigned(g({ ...base, scorer_member: '10', escoring: true, escorer_paper_backup: true }), 'volleyball')).toBe(true)
  })
})
