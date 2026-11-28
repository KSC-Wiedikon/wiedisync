// Who may be put on a match sheet as an official: the team's own people, the game's
// guests, and (since 28.11.2026) any active club member of the team's sport.
import { describe, expect, it } from 'vitest'
import { officialPoolIds } from '../scorer-roster.js'

const TABLES = {
  teams: [{ id: 1, sport: 'volleyball' }, { id: 2, sport: 'basketball' }],
  member_teams: [{ team: 1, member: 10 }],
  game_guests: [{ game: 7, member: 11 }],
  teams_coaches: [{ teams_id: 1, members_id: 12 }],
  teams_responsibles: [],
  members: [
    { id: 20, kscw_membership_active: true, sport_section: 'volleyball' },
    { id: 21, kscw_membership_active: true, sport_section: 'basketball' },
    { id: 22, kscw_membership_active: true, sport_section: 'both' },
    { id: 23, kscw_membership_active: false, sport_section: 'volleyball' },
  ],
}

/** Just enough knex: where(col, val), where({..}), whereIn, first(col), pluck(col). */
function fakeDb(table) {
  let rows = TABLES[table]
  const q = {
    where(col, val) {
      const f = typeof col === 'object' ? col : { [col]: val }
      rows = rows.filter((r) => Object.entries(f).every(([k, v]) => r[k] === v))
      return q
    },
    whereIn(col, vals) { rows = rows.filter((r) => vals.includes(r[col])); return q },
    first: async () => rows[0],
    pluck: async (col) => rows.map((r) => r[col]),
  }
  return q
}

describe('officialPoolIds', () => {
  it('adds active members of the same sport, and dual or unknown ones', async () => {
    const pool = await officialPoolIds(fakeDb, 1, 7)
    expect([...pool].sort()).toEqual([10, 11, 12, 20, 22])
  })

  it('never offers the other sport or inactive members', async () => {
    const pool = await officialPoolIds(fakeDb, 2, 7)
    expect(pool.has(20)).toBe(false)
    expect(pool.has(23)).toBe(false)
    expect(pool.has(21)).toBe(true)
  })
})
