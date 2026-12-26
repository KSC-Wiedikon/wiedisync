/**
 * Fills each home-slot-pick booking with the date/time/hall of its chosen slot and
 * the up-to-3 proposed slots of a pending proposal, using ONE read of
 * `game_scheduling_slots` for the whole booking list (it used to be one read per
 * booking, plus one more per pending proposal).
 */
export async function attachSlotInfo(database, bookings, hallNameById, ymd) {
  const picks = bookings.filter((b) => b.type === 'home_slot_pick')
  const wanted = new Set()
  for (const b of picks) {
    if (b.slot) wanted.add(b.slot)
    if (b.status === 'pending') {
      for (const id of [b.proposed_slot_1, b.proposed_slot_2, b.proposed_slot_3]) if (id != null) wanted.add(id)
    }
  }
  if (!wanted.size) return
  const rows = await database('game_scheduling_slots').whereIn('id', [...wanted]).select('*')
  const byId = new Map(rows.map((r) => [r.id, r]))

  for (const b of picks) {
    const sl = b.slot ? byId.get(b.slot) : null
    if (sl) {
      b.slot_date = ymd(sl.date)
      b.slot_start = String(sl.start_time).slice(0, 5)
      b.slot_end = String(sl.end_time).slice(0, 5)
      b.slot_hall_name = hallNameById[sl.hall] || ''
    }
    // Pending home proposal: the opponent sees what they proposed + whether each
    // proposed slot is still available.
    if (b.status === 'pending') {
      const ids = [b.proposed_slot_1, b.proposed_slot_2, b.proposed_slot_3].filter((x) => x != null)
      b.proposed_slots = ids.map((id) => {
        const p = byId.get(id)
        if (!p) return { slot_id: id, available: false }
        return {
          slot_id: id,
          date: ymd(p.date),
          start: String(p.start_time).slice(0, 5),
          end: String(p.end_time).slice(0, 5),
          hall_name: hallNameById[p.hall] || '',
          available: p.status === 'available',
        }
      })
    }
  }
}
