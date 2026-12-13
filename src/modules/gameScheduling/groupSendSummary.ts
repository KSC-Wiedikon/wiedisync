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

/** The audience as chips: one entry per clause (its keys, season scopes
 *  pulled out), plus the season when every scoped clause shares one. */
export function groupSendAudienceItems(summary: GroupSendSummary): { items: string[][]; season: string | null } {
  const seasons = new Set<string>()
  const seen = new Set<string>()
  const items: string[][] = []
  for (const clause of summary.clauses) {
    const scoped = clause.filter((k) => !k.startsWith('season:'))
    for (const k of clause) if (k.startsWith('season:') && scoped.length > 0) seasons.add(k.slice('season:'.length))
    const keys = scoped.length > 0 ? scoped : clause
    const id = keys.join(' + ')
    if (!seen.has(id)) { seen.add(id); items.push(keys) }
  }
  return { items, season: seasons.size === 1 ? [...seasons][0] : null }
}

/** One-line audience for the message list and forward quotes. */
export function formatGroupSendAudience(summary: GroupSendSummary, label: (key: string) => string): string {
  const { items, season } = groupSendAudienceItems(summary)
  const text = items.map((keys) => keys.map((k) => (k.startsWith('season:') ? k.slice('season:'.length) : label(k))).join(' + ')).join(', ')
  return season ? `${text} · ${season}` : text
}
