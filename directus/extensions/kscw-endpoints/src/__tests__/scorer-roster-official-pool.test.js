// Who may be put on a match sheet as an official: the team's own people, the game's
// guests, and (since 28.11.2026) anybody with a valid licence for the current season.
import { describe, expect, it } from 'vitest'
import { officialPoolIds } from '../scorer-roster.js'

const SEASON = '2026/27'
const TABLES = {
  member_teams: [{ team: 1, member: 10 }],
  game_guests: [{ game: 7, member: 11 }],
  teams_coaches: [{ teams_id: 1, members_id: 12 }],
  teams_responsibles: [],
  members: [
    { id: 20, licence_status: 'licenced', licence_status_season: SEASON },
    { id: 21, licence_status: 'licenced', licence_status_season: '2025/26' },
    { id: 22, licence_status: 'ordered', licence_status_season: SEASON },
  ],
}

/** Just enough knex; whereRaw stands for "season = the current season". */
function fakeDb(table) {
  let rows = TABLES[table]
  const q = {
    where(col, val) { rows = rows.filter((r) => r[col] === val); return q },
    whereRaw() { rows = rows.filter((r) => r.licence_status_season === SEASON); return q },
    pluck: async (col) => rows.map((r) => r[col]),
  }
  return q
}

describe('officialPoolIds', () => {
  it('adds anybody licensed this season to the team and the guests', async () => {
    const pool = await officialPoolIds(fakeDb, 1, 7)
    expect([...pool].sort()).toEqual([10, 11, 12, 20])
  })

  it('leaves out last season\'s licence and one that is only ordered', async () => {
    const pool = await officialPoolIds(fakeDb, 1, 7)
    expect(pool.has(21)).toBe(false)
    expect(pool.has(22)).toBe(false)
  })
})
