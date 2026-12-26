import { describe, it, expect } from 'vitest'
import { attachSlotInfo } from '../scheduling-slot-attach.js'

function fakeDb(rows) {
  const calls = []
  const database = (table) => ({
    whereIn(col, ids) {
      calls.push({ table, col, ids })
      return { select: async () => rows.filter((r) => ids.includes(r.id)) }
    },
  })
  return { database, calls }
}
const ymd = (v) => String(v).slice(0, 10)
const slot = (id, extra = {}) => ({ id, date: '2026-10-03', start_time: '14:00:00', end_time: '16:00:00', hall: 1, status: 'available', ...extra })

describe('attachSlotInfo', () => {
  it('reads the slots once for any number of bookings (no N+1)', async () => {
    const { database, calls } = fakeDb([slot(1), slot(2), slot(3), slot(4, { status: 'taken' })])
    const bookings = [
      { type: 'home_slot_pick', slot: 1, status: 'confirmed' },
      { type: 'home_slot_pick', slot: 2, status: 'confirmed' },
      { type: 'home_slot_pick', slot: null, status: 'pending', proposed_slot_1: 3, proposed_slot_2: 4, proposed_slot_3: 99 },
      { type: 'away_pick', slot: 1 },
    ]
    await attachSlotInfo(database, bookings, { 1: 'Döltschi' }, ymd)
    expect(calls).toHaveLength(1)
    expect(new Set(calls[0].ids)).toEqual(new Set([1, 2, 3, 4, 99]))
    expect(bookings[0]).toMatchObject({ slot_date: '2026-10-03', slot_start: '14:00', slot_end: '16:00', slot_hall_name: 'Döltschi' })
    expect(bookings[3].slot_date).toBeUndefined()
    expect(bookings[2].proposed_slots).toEqual([
      { slot_id: 3, date: '2026-10-03', start: '14:00', end: '16:00', hall_name: 'Döltschi', available: true },
      { slot_id: 4, date: '2026-10-03', start: '14:00', end: '16:00', hall_name: 'Döltschi', available: false },
      { slot_id: 99, available: false },
    ])
  })

  it('does no query when no booking names a slot', async () => {
    const { database, calls } = fakeDb([])
    await attachSlotInfo(database, [{ type: 'home_slot_pick', slot: null, status: 'confirmed' }], {}, ymd)
    expect(calls).toHaveLength(0)
  })
})
