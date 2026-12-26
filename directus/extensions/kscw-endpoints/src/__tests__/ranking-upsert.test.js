import { describe, it, expect } from 'vitest'
import { upsertRankings } from '../ranking-upsert.js'

const row = (over = {}) => ({ team_id: 'vb_1', team_name: 'Team 1', league: '3L', rank: 1, points: 0, season: '2026/27', ...over })

/** Just enough knex for the helper; records the writes. */
function fakeDb(stored, { failUpdate = false } = {}) {
  const writes = []
  const db = () => ({
    whereIn: () => ({ select: async () => stored }),
    insert: (r) => ({ returning: async () => { writes.push(['insert', r]); return [{ id: 99, team: null, ...r }] } }),
    where: (_c, id) => ({ update: async (r) => { if (failUpdate) throw new Error('boom'); writes.push(['update', id, r]) } }),
  })
  return { db, writes }
}

describe('upsertRankings', () => {
  it('writes nothing for a row that already says the same', async () => {
    const { db, writes } = fakeDb([{ id: 7, team: 3, ...row(), updated_at: new Date(0) }])
    expect(await upsertRankings(db, [row()])).toEqual({ created: 0, updated: 0, unchanged: 1, errors: 0 })
    expect(writes).toEqual([])
  })

  it('writes when any column differs, NULL included', async () => {
    for (const stored of [row({ points: 3 }), row({ points: null }), row({ team_name: null }), row({ rank: 2 })]) {
      const { db, writes } = fakeDb([{ id: 7, ...stored }])
      expect((await upsertRankings(db, [row()])).updated).toBe(1)
      expect(writes[0]).toEqual(['update', 7, expect.objectContaining({ ...row(), updated_at: expect.any(Date), date_updated: expect.any(Date) })])
    }
  })

  it('a team link that appears is a change, one the feed does not carry is not', async () => {
    const { db } = fakeDb([{ id: 7, team: null, ...row() }])
    expect((await upsertRankings(db, [row({ team: 5 })])).updated).toBe(1)
    const linked = fakeDb([{ id: 7, team: 5, ...row() }])
    expect((await upsertRankings(linked.db, [row()])).unchanged).toBe(1)
  })

  it('keeps leagues and seasons apart, and creates a repeated row once', async () => {
    const { db, writes } = fakeDb([{ id: 7, ...row({ season: '2025/26' }) }])
    expect(await upsertRankings(db, [row(), row()])).toEqual({ created: 1, updated: 0, unchanged: 1, errors: 0 })
    expect(writes[0][1]).toMatchObject({ season: '2026/27', date_created: expect.any(Date) })
  })

  it('one failing row is reported and does not stop the rest', async () => {
    const { db } = fakeDb([{ id: 7, ...row({ points: 9 }) }], { failUpdate: true })
    const seen = []
    const r = await upsertRankings(db, [row(), row({ team_id: 'vb_2' })], (e) => seen.push(e.message))
    expect(r).toEqual({ created: 1, updated: 0, unchanged: 0, errors: 1 })
    expect(seen).toEqual(['boom'])
  })
})
