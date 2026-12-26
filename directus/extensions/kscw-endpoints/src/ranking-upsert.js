/**
 * Write a sync's standings rows, keyed on (team_id, league, season), and leave a
 * row that already says the same alone. The syncs run many times a day while a
 * table moves about once a week, so nearly every write used to be a no-op.
 *
 * `updated_at` / `date_updated` therefore mean "last changed", not "last seen";
 * the last run is sync_runs' business (logCronRun).
 */

const keyOf = (r) => JSON.stringify([r.team_id, r.league, r.season])
// null and undefined are the same "no value"; '' and 0 are not.
const same = (a, b) => (a == null || b == null ? a == null && b == null : String(a) === String(b))

export async function upsertRankings(db, rows, onError) {
  const counts = { created: 0, updated: 0, unchanged: 0, errors: 0 }
  if (!rows.length) return counts
  const known = await db('rankings').whereIn('team_id', [...new Set(rows.map((r) => r.team_id))]).select('*')
  const byKey = new Map(known.map((r) => [keyOf(r), r]))

  for (const row of rows) {
    try {
      const now = new Date()
      const existing = byKey.get(keyOf(row))
      if (!existing) {
        const [created] = await db('rankings')
          .insert({ ...row, updated_at: now, date_created: now, date_updated: now }).returning('*')
        byKey.set(keyOf(row), created)
        counts.created++
      } else if (Object.keys(row).every((f) => same(row[f], existing[f]))) {
        counts.unchanged++
      } else {
        await db('rankings').where('id', existing.id).update({ ...row, updated_at: now, date_updated: now })
        byKey.set(keyOf(row), { ...existing, ...row })
        counts.updated++
      }
    } catch (e) {
      counts.errors++
      onError(e)
    }
  }
  return counts
}
