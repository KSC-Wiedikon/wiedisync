// Group sends archive their audience as raw filter keys in `to_addresses`:
//   "Group send: team:80 + season:2026/27, role:board (258 recipients)"
// (scheduling-mailbox.js, /admin/mailbox/bulk). This turns that into what a
// person reads: "H1, Vorstand · 2026/27 · 258 recipients".

export interface GroupSendSummary {
  /** AND within a clause, OR across clauses — as the picker built them. */
  clauses: string[][]
  count: number
  /** The run was still going when the row was read ("sending to N…"). */
  pending: boolean
}

const GROUP_SEND_RE = /^Group send: (.*) \((sending to )?(\d+) recipients(?:…)?\)$/s

export function parseGroupSendSummary(to: string | null | undefined): GroupSendSummary | null {
  const m = GROUP_SEND_RE.exec(String(to ?? '').trim())
  if (!m) return null
  const clauses = m[1].split(', ').map((c) => c.split(' + ').map((k) => k.trim()).filter(Boolean)).filter((c) => c.length > 0)
  return { clauses, count: Number(m[3]), pending: !!m[2] }
}

/** Readable audience: season keys that only scope another key are pulled out
 *  and shown once at the end when every clause shares the same season. */
export function formatGroupSendAudience(summary: GroupSendSummary, label: (key: string) => string): string {
  const seasons = new Set<string>()
  const parts = summary.clauses.map((clause) => {
    const scoped = clause.filter((k) => !k.startsWith('season:'))
    for (const k of clause) if (k.startsWith('season:') && scoped.length > 0) seasons.add(k.slice('season:'.length))
    const keys = scoped.length > 0 ? scoped : clause
    return keys.map((k) => (k.startsWith('season:') ? k.slice('season:'.length) : label(k))).join(' + ')
  })
  const unique = [...new Set(parts)]
  return seasons.size === 1 ? `${unique.join(', ')} · ${[...seasons][0]}` : unique.join(', ')
}
