import { useCallback, useEffect, useRef, useState } from 'react'
import { kscwApi, API_URL } from '../../../lib/api'
import { mailboxUrl, type MailboxAccount, type MailboxRecipient } from './useMailbox'

/**
 * Mailbox drafts: saved to this browser first (so typing offline is never
 * lost), then pushed to the server (migration 462) so they open on any device
 * and for everyone on the same mailbox. Attachment FILES are not saved — only
 * their names, so the composer can ask for them again.
 */

export interface MailboxDraftData {
  mode: 'new' | 'reply' | 'replyAll' | 'forward' | 'group'
  to: string
  cc: string
  bcc?: string
  subject: string
  html: string
  replyToId?: number
  forwardFromId?: number
  forwardAttachCount?: number
  clauses?: string[][]
  draft?: string[]
  picked?: MailboxRecipient[]
  attachmentNames?: string[]
}

export interface MailboxDraft {
  id: string
  data: MailboxDraftData
  updated_at: string
  updated_by_name?: string | null
  /** Only on this device so far (offline, or the upload has not run yet). */
  local?: boolean
}

interface LocalDraft {
  id: string
  data: MailboxDraftData | null
  updated_at: string
  synced: boolean
  /** Deleted here while offline; the server copy goes on the next sync. */
  deleted?: boolean
}
type LocalStore = Record<string, LocalDraft>

const storageKey = (account: MailboxAccount) => `kscw-mailbox-drafts:${account}`

function readLocal(account: MailboxAccount): LocalStore {
  try {
    const raw = localStorage.getItem(storageKey(account))
    const parsed = raw ? JSON.parse(raw) : {}
    return parsed && typeof parsed === 'object' ? parsed as LocalStore : {}
  } catch { return {} }
}

function writeLocal(account: MailboxAccount, store: LocalStore) {
  try { localStorage.setItem(storageKey(account), JSON.stringify(store)) } catch { /* quota / private mode */ }
}

/**
 * One list out of the server rows and this device's copies. A local copy wins
 * when it is newer or not uploaded yet; a local delete hides the server row.
 * A synced local copy the server no longer has was sent or deleted elsewhere,
 * so it is dropped (returned in `stale` for the caller to forget).
 */
export function mergeDrafts(server: MailboxDraft[] | null, local: LocalStore): { drafts: MailboxDraft[]; stale: string[] } {
  const byId = new Map<string, MailboxDraft>()
  for (const d of server ?? []) byId.set(d.id, d)
  const stale: string[] = []
  for (const l of Object.values(local)) {
    const s = byId.get(l.id)
    if (l.deleted) { byId.delete(l.id); continue }
    if (server && !s && l.synced) { stale.push(l.id); continue }
    if (!l.data) continue
    if (!s || Date.parse(l.updated_at) > Date.parse(s.updated_at)) {
      byId.set(l.id, { id: l.id, data: l.data, updated_at: l.updated_at, updated_by_name: s?.updated_by_name, local: !l.synced })
    }
  }
  const drafts = [...byId.values()].sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at))
  return { drafts, stale }
}

const SAVE_DELAY_MS = 1000

export function useMailboxDrafts(enabled: boolean, account: MailboxAccount) {
  const [local, setLocal] = useState<LocalStore>(() => readLocal(account))
  const [server, setServer] = useState<MailboxDraft[] | null>(null)
  const localRef = useRef(local)
  const pending = useRef<Map<string, MailboxDraftData>>(new Map())
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const syncing = useRef(false)
  const again = useRef(false)

  const commit = useCallback((next: LocalStore) => {
    localRef.current = next
    writeLocal(account, next)
    setLocal(next)
  }, [account])

  /** One pass: upload what the server has not seen, then reload the list. */
  const syncOnce = useCallback(async () => {
    try {
      for (const l of Object.values(localRef.current)) {
        if (l.synced) continue
        try {
          if (l.deleted) {
            await kscwApi(mailboxUrl(account, `/drafts/${l.id}`), { method: 'DELETE' })
            const rest = { ...localRef.current }
            delete rest[l.id]
            commit(rest)
          } else {
            // Raw fetch, not kscwApi: a failed autosave must not ship the
            // draft text into an error report.
            const res = await fetch(`${API_URL}/kscw${mailboxUrl(account, `/drafts/${l.id}`)}`, {
              method: 'PATCH', // not PUT: Directus's CORS preflight allows GET, POST, PATCH, DELETE only
              credentials: 'include',
              cache: 'no-store',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ data: l.data, updated_at: l.updated_at }),
            })
            if (!res.ok) continue
            const cur = localRef.current[l.id]
            // Only mark synced if nobody typed again while the upload ran.
            if (cur && cur.updated_at === l.updated_at) commit({ ...localRef.current, [l.id]: { ...cur, synced: true } })
          }
        } catch { /* offline: stays unsynced, retried on 'online' */ }
      }
      const resp = await kscwApi<{ drafts: MailboxDraft[] }>(mailboxUrl(account, '/drafts'))
      const rows = Array.isArray(resp.drafts) ? resp.drafts : []
      setServer(rows)
      const { stale } = mergeDrafts(rows, localRef.current)
      if (stale.length) {
        const next = { ...localRef.current }
        for (const id of stale) delete next[id]
        commit(next)
      }
    } catch { /* offline: list shows this device's copies */ }
  }, [account, commit])

  /** Upload every local change the server has not seen. */
  const sync = useCallback(async () => {
    if (!enabled) return
    // A change during a run (e.g. sent while its last edit was uploading) runs again after it.
    if (syncing.current) { again.current = true; return }
    syncing.current = true
    try {
      do {
        again.current = false
        await syncOnce()
      } while (again.current)
    } finally {
      syncing.current = false
    }
  }, [enabled, syncOnce])

  /** Write queued edits to this browser now; upload them after. */
  const flushLocal = useCallback(() => {
    if (timer.current) { clearTimeout(timer.current); timer.current = null }
    if (pending.current.size === 0) return false
    const next = { ...localRef.current }
    const now = new Date().toISOString()
    for (const [id, data] of pending.current) next[id] = { id, data, updated_at: now, synced: false }
    pending.current.clear()
    commit(next)
    return true
  }, [commit])

  /** Autosave: call on every composer change; writes are batched. */
  const save = useCallback((id: string, data: MailboxDraftData) => {
    pending.current.set(id, data)
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => { if (flushLocal()) void sync() }, SAVE_DELAY_MS)
  }, [flushLocal, sync])

  /** Sent or discarded: gone here at once, on the server now or once online. */
  const remove = useCallback((id: string) => {
    pending.current.delete(id)
    commit({ ...localRef.current, [id]: { id, data: null, updated_at: new Date().toISOString(), synced: false, deleted: true } })
    void sync()
  }, [commit, sync])

  useEffect(() => {
    if (!enabled) return
    void sync()
    const onOnline = () => { void sync() }
    // A closing tab or a phone putting the page away: keep the last keystrokes.
    const onHide = () => { flushLocal() }
    window.addEventListener('online', onOnline)
    window.addEventListener('pagehide', onHide)
    return () => {
      window.removeEventListener('online', onOnline)
      window.removeEventListener('pagehide', onHide)
      if (flushLocal()) void sync()
    }
  }, [enabled, sync, flushLocal])

  const { drafts } = mergeDrafts(server, local)
  return { drafts, save, remove, flush: flushLocal }
}
