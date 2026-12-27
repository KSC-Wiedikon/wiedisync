/**
 * Unit tests for the sv-sync update-path guards (sv-sync.js) — the pure logic
 * deciding whether a feed row rewrites an existing `games` row.
 *
 *  • applyLocalGuards — app-owned fields the feed must never clobber: a local
 *    cancel stays cancelled until the game is actually completed (the feed
 *    keeps serving 'scheduled' and used to silently resurrect the game), and
 *    kscw_team is never downgraded to NULL when the active-only team lookup
 *    misses (an archived-without-successor team lost its whole season history
 *    that way — DU23-2's 2025/26, NULLed by the 2026-06-30 cron run).
 *  • cmpVal — change-detection normalization: pg returns date columns as JS
 *    Date objects, time as HH:MM:SS and json columns parsed, while the feed
 *    side holds strings — naive String() coercion flagged every game as
 *    changed on every run.
 *
 * Hermetic — pure functions, no DB or network. sv-sync.js requires SV_API_KEY
 * at import time, so it is pinned before the dynamic import.
 */
import { describe, it, expect } from 'vitest'

process.env.SV_API_KEY ||= 'test-key'
const { applyLocalGuards, cmpVal, deriveLeagueLabel, resolveHomeHall, regionalTeamName, loadVmTeamNames } = await import('../sv-sync.js')

describe('applyLocalGuards — local cancel preservation', () => {
  it('keeps a locally-cancelled game cancelled when the feed still says scheduled', () => {
    const data = { status: 'scheduled', kscw_team: 5 }
    applyLocalGuards(data, { status: 'cancelled', kscw_team: 5 })
    expect(data.status).toBe('cancelled')
  })

  it('lets an actual result through — completed overrides the local cancel', () => {
    const data = { status: 'completed', kscw_team: 5 }
    applyLocalGuards(data, { status: 'cancelled', kscw_team: 5 })
    expect(data.status).toBe('completed')
  })

  it('keeps a locally-postponed game postponed when the feed still says scheduled', () => {
    const data = { status: 'scheduled', kscw_team: 5 }
    applyLocalGuards(data, { status: 'postponed', kscw_team: 5 })
    expect(data.status).toBe('postponed')
  })

  it('completed overrides a local postponed too', () => {
    const data = { status: 'completed', kscw_team: 5 }
    applyLocalGuards(data, { status: 'postponed', kscw_team: 5 })
    expect(data.status).toBe('completed')
  })

  it('leaves non-cancelled rows alone (scheduled → completed syncs normally)', () => {
    const data = { status: 'completed', kscw_team: 5 }
    applyLocalGuards(data, { status: 'scheduled', kscw_team: 5 })
    expect(data.status).toBe('completed')
  })

  it('a preserved cancel does not register as a diff — the row is not rewritten nightly', () => {
    // pg-shaped existing row vs feed-shaped data for an otherwise unchanged game.
    const existing = {
      status: 'cancelled', kscw_team: 5,
      date: new Date(2026, 2, 28), time: '15:00:00',
      sets_json: [], referees_json: [],
    }
    const data = {
      status: 'scheduled', kscw_team: 5,
      date: '2026-03-28', time: '15:00',
      sets_json: '[]', referees_json: '[]',
    }
    applyLocalGuards(data, existing)
    const fields = ['date', 'time', 'status', 'kscw_team', 'sets_json', 'referees_json']
    const changed = fields.some(f => cmpVal(f, data[f]) !== cmpVal(f, existing[f]))
    expect(changed).toBe(false)
  })
})

describe('applyLocalGuards — kscw_team never downgrades to NULL', () => {
  it('keeps the existing team pointer when the active-only lookup resolved nothing', () => {
    const data = { status: 'scheduled', kscw_team: null }
    applyLocalGuards(data, { status: 'completed', kscw_team: 10 })
    expect(data.kscw_team).toBe(10)
  })

  it('still re-points to the resolved team on a season rollover', () => {
    const data = { status: 'scheduled', kscw_team: 67 }
    applyLocalGuards(data, { status: 'scheduled', kscw_team: 10 })
    expect(data.kscw_team).toBe(67)
  })

  it('leaves both-NULL untouched', () => {
    const data = { status: 'scheduled', kscw_team: null }
    applyLocalGuards(data, { status: 'scheduled', kscw_team: null })
    expect(data.kscw_team).toBe(null)
  })
})

describe('deriveLeagueLabel — cup fixtures keep the competition in the label', () => {
  // Payload shapes taken verbatim from the live feed (2026-08-01).
  it('names the competition on a cup fixture', () => {
    expect(deriveLeagueLabel({
      league: { caption: 'Züri Cup' },
      phase: { caption: 'Runde 2' },
      group: { caption: 'Runde 3, Spiel 2' },
    })).toBe('Züri Cup — Runde 3, Spiel 2')
  })

  it('does the same for the national cup', () => {
    expect(deriveLeagueLabel({
      league: { caption: 'Mobiliar Volley Cup' },
      phase: { caption: 'Runde 1' },
      group: { caption: 'Spiel 37' },
    })).toBe('Mobiliar Volley Cup — Spiel 37')
  })

  it('leaves a league fixture on its group caption (league holds only "2L")', () => {
    expect(deriveLeagueLabel({
      league: { caption: '2L' },
      phase: { caption: 'Vor- & Rückrunde' },
      group: { caption: 'Frauen 2. Liga' },
    })).toBe('Frauen 2. Liga')
  })

  it('never double-prefixes a group caption that already names the cup', () => {
    expect(deriveLeagueLabel({
      league: { caption: 'Züri Cup' },
      group: { caption: 'Züri Cup 1/8-Final' },
    })).toBe('Züri Cup 1/8-Final')
  })

  it('falls back through phase then league, and tolerates a bare payload', () => {
    expect(deriveLeagueLabel({ league: { caption: '2L' }, phase: { caption: 'Playoff' } })).toBe('Playoff')
    expect(deriveLeagueLabel({ league: { caption: 'Züri Cup' } })).toBe('Züri Cup')
    expect(deriveLeagueLabel({})).toBe('')
  })

  it('names the league from the 1. Liga up, where the group is only a letter or a phase', () => {
    const label = (gender, league, group) => deriveLeagueLabel({ gender, league: { caption: league }, group: { caption: group } })
    expect(label('f', '1L', 'D')).toBe('Frauen 1. Liga Gruppe D')
    expect(label('m', 'NLB', 'Qualifikation')).toBe('Männer NLB Qualifikation')
    expect(label('f', '3L', 'Frauen 3. Liga Gruppe A')).toBe('Frauen 3. Liga Gruppe A')
    expect(label('m', 'U23', 'Männer U23 1. Stärkeklasse')).toBe('Männer U23 1. Stärkeklasse')
  })
})

describe('cmpVal — change-detection normalization', () => {
  it('normalizes a pg Date against the feed date string', () => {
    // pg (node-postgres) hands DATE columns back as a Date at LOCAL midnight —
    // mirror that shape (never new Date('YYYY-MM-DD'), which parses as UTC).
    expect(cmpVal('date', new Date(2026, 2, 28))).toBe('2026-03-28')
    expect(cmpVal('date', '2026-03-28')).toBe('2026-03-28')
  })

  it('normalizes pg HH:MM:SS against the feed HH:MM', () => {
    expect(cmpVal('time', '19:30:00')).toBe('19:30')
    expect(cmpVal('time', '19:30')).toBe('19:30')
  })

  it('normalizes parsed json columns against the strings we write', () => {
    expect(cmpVal('sets_json', [])).toBe('[]')
    expect(cmpVal('sets_json', '[]')).toBe('[]')
    expect(cmpVal('referees_json', [{ name: 'A B', id: 1 }]))
      .toBe(JSON.stringify([{ name: 'A B', id: 1 }]))
    expect(cmpVal('away_hall_json', { name: 'X' })).toBe('{"name":"X"}')
  })

  it('maps nullish to the empty string and coerces scalars', () => {
    expect(cmpVal('hall', null)).toBe('')
    expect(cmpVal('away_hall_json', undefined)).toBe('')
    expect(cmpVal('home_score', 3)).toBe('3')
    expect(cmpVal('home_score', '3')).toBe('3')
  })
})

describe('resolveHomeHall — the app owns the hall before the season, VM after', () => {
  // Real prod mapping: KWI A/B/C are separate gyms, Döltschi 1 and 2 share one.
  const vmGymByHall = new Map([
    ['1', '9427f854'], ['2', '600f0efa'], ['3', 'a3265f9d'],
    ['4', '5a80a35c'], ['12', '5a80a35c'],
  ])
  const run = (existing, feedHall, seasonStarted = true) =>
    resolveHomeHall({ existing, feedHall, seasonStarted, vmGymByHall })

  it('takes the feed hall once the season has started (#406697: KWI A → KWI C)', () => {
    expect(run({ hall: 1, additional_halls: null }, 3)).toBe(3)
  })

  it('keeps our hall before the season starts', () => {
    expect(run({ hall: 1, additional_halls: null }, 3, false)).toBe(1)
  })

  it('never NULLs a set hall when the feed hall is missing or unmapped', () => {
    expect(run({ hall: 1 }, null)).toBe(1)
    expect(run({ hall: 1 }, undefined)).toBe(1)
  })

  it('fills an empty hall from the feed', () => {
    expect(run({ hall: null }, 2)).toBe(2)
  })

  it('keeps an A+B combo — the sync never writes additional_halls', () => {
    expect(run({ hall: 1, additional_halls: [2] }, 3)).toBe(1)
    expect(run({ hall: 1, additional_halls: '[2]' }, 3)).toBe(1)
  })

  it('treats an empty additional_halls as no combo', () => {
    expect(run({ hall: 1, additional_halls: [] }, 3)).toBe(3)
    expect(run({ hall: 1, additional_halls: '[]' }, 3)).toBe(3)
  })

  it('keeps Döltschi 1 when the feed says Döltschi 2 (one VM gym)', () => {
    expect(run({ hall: 4 }, 12)).toBe(4)
  })

  it('leaves an unchanged hall alone, whatever the id type', () => {
    expect(run({ hall: '3' }, 3)).toBe('3')
  })
})

// Romandie / Ticino teams in their own language (owner 2026-11-22): the
// feed's caption is replaced by svrz_games' region-language name only for
// clubs of a French, Italian or bilingual association.
describe('regionalTeamName', () => {
  it('takes the VM name of a Ticino or Romandie team', () => {
    expect(regionalTeamName('Pallavolo Esempio DE', { clubId: '915001', name: 'Pallavolo Esempio' })).toBe('Pallavolo Esempio')
    expect(regionalTeamName('VBC Exemple DE', { clubId: '902001', name: 'VBC Exemple' })).toBe('VBC Exemple')
    expect(regionalTeamName('Volley Muster', { clubId: '906100', name: 'Volley Muster' })).toBe('Volley Muster')
  })
  it('keeps the feed caption for German-region teams, so no existing row is renamed', () => {
    expect(regionalTeamName('VBC Musterdorf HU23-1', { clubId: '912001', name: 'VBC Musterdorf 1' })).toBe('VBC Musterdorf HU23-1')
    expect(regionalTeamName('VBC Musterdorf H1', { clubId: '907001', name: 'other' })).toBe('VBC Musterdorf H1')
  })
  it('keeps the feed caption without a VM row, club number or name', () => {
    expect(regionalTeamName('Feed', undefined)).toBe('Feed')
    expect(regionalTeamName('Feed', { clubId: '', name: 'VM' })).toBe('Feed')
    expect(regionalTeamName('Feed', { clubId: '915001', name: '  ' })).toBe('Feed')
    expect(regionalTeamName('Feed', { clubId: '915001', name: null })).toBe('Feed')
  })
})

describe('loadVmTeamNames', () => {
  const fakeDb = (rows, { fail = false } = {}) => (table) => ({
    whereIn(col, vals) {
      expect(table).toBe('svrz_games')
      expect(col).toBe('svrz_number')
      return { select: async () => { if (fail) throw new Error('boom'); return rows.filter(r => vals.includes(r.svrz_number)) } }
    },
  })
  it('maps game number to both sides', async () => {
    const db = fakeDb([{ svrz_number: 406001, home_club_id: '912001', home_team_name: 'A', away_club_id: '915001', away_team_name: 'B' }])
    const m = await loadVmTeamNames(db, ['406001', 406002])
    expect(m.get('406001')).toEqual({ home: { clubId: '912001', name: 'A' }, away: { clubId: '915001', name: 'B' } })
    expect(m.has('406002')).toBe(false)
  })
  it('no game numbers: no query', async () => {
    const m = await loadVmTeamNames(() => { throw new Error('must not query') }, [])
    expect(m.size).toBe(0)
  })
  it('a failing query only warns; the sync keeps the captions', async () => {
    const warnings = []
    const m = await loadVmTeamNames(fakeDb([], { fail: true }), [1], { warn: (s) => warnings.push(s) })
    expect(m.size).toBe(0)
    expect(warnings[0]).toMatch(/keeping the feed's/)
  })
})
