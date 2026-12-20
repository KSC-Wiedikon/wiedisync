import { describe, it, expect } from 'vitest'
import type { Game } from '../../../types'
import { escorerLeague, canBeEscored, mayEscore, paperScorerNeeded } from './escorer'
import { isFullyAssigned } from '../components/assignmentStatus'
import { buildDutySpots } from './dutySpots'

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

  it('an eScorer covers the paper scorer, except at the first e-scored game', () => {
    const base = { scorer_duty_team: '7', scoreboard_duty_team: '7', scoreboard_member: '20' }
    expect(isFullyAssigned(g(base), 'volleyball')).toBe(false)
    expect(isFullyAssigned(g({ ...base, escorer_member: '30' }), 'volleyball')).toBe(true)
    expect(isFullyAssigned(g({ ...base, escorer_member: '30', escorer_paper_backup: true }), 'volleyball')).toBe(false)
    expect(isFullyAssigned(g({ ...base, escorer_member: '30', escorer_paper_backup: true, scorer_member: '10' }), 'volleyball')).toBe(true)
    expect(paperScorerNeeded(g({ escorer_member: '30' }))).toBe(false)
  })

  it('combined games still need their scorer/Täfeler next to the eScorer', () => {
    expect(isFullyAssigned(g({ scorer_scoreboard_duty_team: '7', escorer_member: '30' }), 'volleyball')).toBe(false)
  })

  it('lists the eScorer once taken and drops the covered paper scorer spot', () => {
    const names = new Map([['7', 'H2']])
    const people = new Map([['20', 'B'], ['30', 'C']])
    const spots = (over: Partial<Game>) => buildDutySpots(
      [g({ scorer_duty_team: '7', scoreboard_duty_team: '7', scoreboard_member: '20', ...over })], 'volleyball', names, people,
    ).map((s) => s.role)
    expect(spots({})).toEqual(['scorer', 'scoreboard'])
    expect(spots({ escorer_member: '30' })).toEqual(['escorer', 'scoreboard'])
    expect(spots({ escorer_member: '30', escorer_paper_backup: true })).toEqual(['escorer', 'scorer', 'scoreboard'])
  })
})
