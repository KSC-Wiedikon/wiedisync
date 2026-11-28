/**
 * Show IDs links a member to a game through the SAVED match sheet (game_rosters /
 * game_roster_officials, the list the coach keeps), not the Volleymanager Einsatzliste
 * (game_vm_sheets) it read until 2026-11. SQL-shape test: there is no Postgres here.
 */
import { describe, it, expect } from 'vitest'
import knex from 'knex'
import { savedSheetGames } from '../identity-document.js'

const k = knex({ client: 'pg' })

function capturingDb(seen, result = []) {
  const db = (table) => {
    const qb = k(table)
    qb.then = (res, rej) => { seen.push(qb.toSQL()); return Promise.resolve(result).then(res, rej) }
    return qb
  }
  db.raw = (...a) => k.raw(...a)
  return db
}

describe('savedSheetGames', () => {
  it('reads the saved sheet: players not struck off, and officials', async () => {
    const seen = []
    const rows = [{ id: 7, kscw_team: 3 }]
    expect(await savedSheetGames(capturingDb(seen, rows), 42)).toEqual(rows)
    const { sql, bindings } = seen[0]
    expect(sql).toContain('"game_rosters" as "r"')
    expect(sql).toContain('"r"."dropped" = ?')
    expect(sql).toContain('"game_roster_officials" as "o"')
    expect(sql).toContain('"g"."status" = ?')
    expect(sql).not.toContain('game_vm_sheets')
    expect(bindings).toEqual(['scheduled', 42, false, 42])
  })

  it('narrows to no link when the query fails', async () => {
    const db = () => { throw new Error('boom') }
    expect(await savedSheetGames(db, 42)).toEqual([])
  })
})
