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

// ── Live status of a group send (scheduling_emails.send_status, migration 467) ──

export interface GroupSendSkipped { noEmail: number; optedOut: number; duplicate: number; suppressed: number }

export interface GroupSendStatus {
  /** `interrupted`: the server restarted mid-run; nobody will finish it. */
  state: 'sending' | 'done' | 'failed' | 'interrupted'
  /** Recipients the run set out to mail. */
  total: number
  sent: number
  failed: number
  /** People in the audience, before the filters `skipped` explains. */
  audience_size: number
  skipped: GroupSendSkipped
  cc_sent?: number
  started_at: string
  finished_at: string | null
}

export interface TrackedGroupSend { id: number; status: GroupSendStatus }

/** How long a finished send stays on screen after a reload. The page that
 *  started it may have lost its answer, so the result must outlive that page. */
export const GROUP_SEND_RESULT_MS = 10 * 60 * 1000

/** People in the audience who were not mailed, whatever the reason. */
export function groupSendNotMailed(skipped: GroupSendSkipped | null | undefined): number {
  if (!skipped) return 0
  return (skipped.noEmail || 0) + (skipped.optedOut || 0) + (skipped.duplicate || 0) + (skipped.suppressed || 0)
}

/** The group send the page should show on load: one still running, else the
 *  newest that ended in the last few minutes and was not dismissed. */
export function pickTrackedGroupSend(
  messages: { id: number; send_status?: GroupSendStatus | null }[],
  now: number,
  dismissedId: number | null,
): TrackedGroupSend | null {
  let best: TrackedGroupSend | null = null
  for (const m of messages) {
    const s = m.send_status
    if (!s || m.id === dismissedId) continue
    if (s.state === 'sending') return { id: m.id, status: s }
    const ended = Date.parse(s.finished_at ?? '')
    if (!Number.isFinite(ended) || now - ended > GROUP_SEND_RESULT_MS) continue
    if (!best || ended > Date.parse(best.status.finished_at ?? '')) best = { id: m.id, status: s }
  }
  return best
}
