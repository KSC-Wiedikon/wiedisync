import { describe, it, expect } from 'vitest'
import { bucketEmailsByLocale } from '../email-template.js'

// Knex stand-in: `rows[table]` answers the query on that table.
function fakeDb(rows) {
  const db = (table) => {
    const q = {
      leftJoin: () => q,
      whereRaw: () => q,
      select: () => Promise.resolve(rows[table.split(' ')[0]] || []),
    }
    return q
  }
  db.raw = (s) => s
  return db
}

describe('bucketEmailsByLocale', () => {
  it('sends the owner alias (no member row) English, unknown addresses German', async () => {
    const b = await bucketEmailsByLocale(fakeDb({}), ['Admin@wiedisync.kscw.ch', 'nobody@example.com'])
    expect(b.en).toEqual(['admin@wiedisync.kscw.ch'])
    expect(b.de).toEqual(['nobody@example.com'])
  })

  it('keeps a member language for everyone else', async () => {
    const b = await bucketEmailsByLocale(
      fakeDb({ members: [{ email: 'coach@example.com', language: 'german' }] }),
      ['coach@example.com', 'admin@wiedisync.kscw.ch'],
    )
    expect(b.de).toEqual(['coach@example.com'])
    expect(b.en).toEqual(['admin@wiedisync.kscw.ch'])
  })
})
