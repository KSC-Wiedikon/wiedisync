import { useCallback, useEffect, useRef, useState } from 'react'
import { pickTrackedGroupSend, type GroupSendStatus, type TrackedGroupSend } from '../groupSendSummary'
import { kscwApi, API_URL } from '../../../lib/api'
import type { GameSchedulingOpponent } from '../../../types'

/**
 * Embedded mailbox for the Terminplanung dashboard — a synced copy of the
 * spielplanung@volleyball.kscw.ch Migadu mailbox (see kscw-endpoints
 * scheduling-mailbox.js). Opponent matching happens here, client-side, by
 * address intersection with game_scheduling_opponents.contact_email — no FK,
 * nothing to go stale when contacts change.
 */

export interface MailboxMessage {
  id: number
  message_id: string
  in_reply_to: string | null
  direction: 'in' | 'out'
  from_address: string | null
  from_name: string | null
  to_addresses: string | null
  cc_addresses: string | null
  subject: string | null
  snippet: string | null
  date_sent: string | null
  read_at: string | null
  has_attachments: boolean
  /** Manual opponent override (game_scheduling_opponents.id) set from the
   *  dashboard; wins over auto-classification. null = auto-classify. */
  assigned_opponent?: number | null
  /** Group sends since migration 467: progress while running, then the result. */
  send_status?: GroupSendStatus | null
}

export interface MailboxAttachment {
  filename: string
  contentType: string
  size: number
}

export interface MailboxMessageFull extends MailboxMessage {
  body_text: string | null
  body_html: string | null
  attachments: MailboxAttachment[] | string | null
  /** Group sends (migration 463): who it went to; `ok` false = the send to them failed. */
  recipients?: { name: string; email: string; ok: boolean }[] | null
}

export interface MailboxReplyPayload {
  to: string
  cc?: string
  subject: string
  /** Rich-text HTML body from the TipTap editor. */
  html: string
  reply_to_id?: number
  /** Forward: source message id whose attachments to re-attach (server fetches
   *  them live from IMAP). Starts a new thread (no In-Reply-To). */
  forward_from_id?: number
  /** Which of the forward source's attachments to include (omit = all). */
  forward_attach_indices?: number[]
  /** Files to attach; posted as multipart/form-data. */
  attachments?: File[]
}

/** One selectable audience in the club mailbox's group send. Fixed groups carry
 *  a stable `key` the UI translates; team groups (`team:<id>`) carry the team's
 *  own name, which is data and never translated. */
export interface MailboxGroup {
  key: string
  /** Which chip row it belongs to: everyone | sektion | players | roles | teams |
   *  former | season. */
  section: string
  /** null for season chips — a season filters other audiences rather than being
   *  an audience with a size of its own. */
  count: number | null
  /** Teams only — the roster name to display verbatim. */
  name?: string
  sport?: string | null
  /** Teams only — 'f' | 'm' | 'mixed'. Display only: the picker buckets the
   *  team chips by sport then gender. */
  gender?: string | null
}

/** Live chip counts for a given draft. `counts` omits former members — they are
 *  register contacts with no member id, so they take no part in the set maths
 *  and keep their static catalogue count. */
export interface MailboxGroupCounts {
  counts: Record<string, number>
  season: string | null
}

export interface MailboxGroupsResponse {
  groups: MailboxGroup[]
  teams: MailboxGroup[]
  /** Present only when the club has more than one season on file. */
  seasons?: MailboxGroup[]
  /** The signature the server appends to every send. Rendered read-only in the
   *  composer so the operator can see what is already there and doesn't type a
   *  second sign-off under one they were never shown. */
  signature_html?: string
}

/** One individually-picked recipient, from expanding an audience into chips.
 *  `member` rows are addressed by id; `clubdesk` rows (former members, who have
 *  no member row) by address, re-validated against the register on send. */
export interface MailboxRecipient {
  id: number | string
  kind: 'member' | 'clubdesk'
  name: string
  email: string
  /** Sent alongside the joined `name` so the composer can sort by surname —
   *  splitting `name` back apart gets compound surnames wrong. Empty for a
   *  contact we hold nothing but an address for. */
  first_name?: string
  last_name?: string
}

export interface MailboxExpandResponse {
  groups: string[]
  audience_size: number
  skipped: { noEmail: number; optedOut: number; duplicate: number; suppressed: number }
  /** Exactly the people who would be mailed — anyone filtered out for a missing
   *  address, an opt-out or a suppression is already gone. */
  recipients: MailboxRecipient[]
}

/** Result of resolving a pasted address list to recipient chips.
 *  `recipients` are exactly the people the send would reach; the gap between
 *  `requested` and them is explained by `skipped` + `not_found` rather than
 *  left for the operator to notice. */
export interface MailboxLookupResponse {
  requested: number
  recipients: MailboxRecipient[]
  skipped: { noEmail: number; optedOut: number; duplicate: number; suppressed: number }
  /** Addresses belonging to neither a member nor a register contact. */
  not_found: string[]
}

/** Result of a `dry_run` group send — what WOULD be mailed, mailing nothing.
 *  `audience_size` is the resolved audience; `recipient_count` is what survives
 *  the no-email / opted-out / duplicate-address filters, so the gap between the
 *  two is exactly what `skipped` explains. */
export interface MailboxBulkPreview {
  dry_run: true
  /** Joined key list, for display/logging. */
  group: string
  groups: string[]
  audience_size: number
  recipient_count: number
  skipped: { noEmail: number; optedOut: number; duplicate: number; suppressed: number }
  /** First names + last initial only — never addresses. */
  sample: string[]
  cc_count?: number
  bcc_count?: number
  /** Merge-field keys the subject/body actually reference. */
  merge_fields?: string[]
  /** Per field, how many recipients would receive a BLANK for it. */
  merge_gaps?: Record<string, number>
  /** The message as three named recipients would really receive it, rendered
   *  through the same builder as the send. */
  merge_samples?: { name: string; subject: string; html: string }[]
}

/** The server answers as soon as the send has STARTED (202) and mails in the
 *  background; progress and the result come from `groupSend`. */
export interface MailboxBulkResult {
  started: true
  id: number
  group: string
  audience_size: number
  recipient_count: number
  skipped: { noEmail: number; optedOut: number; duplicate: number; suppressed: number }
}

/** Recipient selection: collapsed audiences plus individually-picked people.
 *  Both are unioned and deduped server-side, so a person who is in a selected
 *  group AND picked individually is still mailed exactly once. */
export interface MailboxRecipientSelection {
  /** AND-clauses that OR together — the drill-down's shape. Within a clause the
   *  audiences intersect ("Volleyball" ▸ "All coaches" = volleyball coaches);
   *  across clauses they union. Falls back to `groups` when absent. */
  clauses?: string[][]
  groups: string[]
  /** Member ids picked individually (from an expanded audience). */
  members?: number[]
  /** Register addresses picked individually (former members have no member id). */
  emails?: string[]
}

export interface MailboxBulkPayload extends MailboxRecipientSelection {
  subject: string
  html: string
  attachments?: File[]
  /** ONE copy goes to these, sent once after the personalised run — not a
   *  header on each message. See the endpoint comment: a Cc carried on every
   *  message would deliver N copies to whoever was cc'd. */
  cc?: string
  bcc?: string
}

/** A mailbox account a hook/call targets — a key of ACCOUNTS in scheduling-mailbox.js. */
export type MailboxAccount =
  | 'volleyball' | 'basketball' | 'admin' | 'vis_transfers' | 'board' | 'finance'
  | 'contact_volleyball' | 'scorer' | 'contact_basketball' | 'waitlist' | 'finance_basketball' | 'finance_volleyball'

export type MailboxListAction = 'read' | 'unread' | 'delete'

/** One row of the mailbox selector (GET /admin/mailbox/accounts). */
export interface MailboxAccountInfo {
  key: MailboxAccount
  address: string
  configured: boolean
  can_group: boolean
  /** Unread mail of the last 14 days. */
  unread: number
}

export type MailboxSport = 'volleyball' | 'basketball'

const GROUP_ROUTE = /^\/(groups|group-counts|expand|lookup|bulk)/

/**
 * Build a mailbox route. The account is in the query, which the server reads BEFORE
 * parsing any multipart body so auth runs first. The two scheduling boxes keep the
 * Spielplanung path (it also carries /assign); group mail exists on /admin/mailbox only.
 */
export function mailboxUrl(account: MailboxAccount, suffix = '', extra = ''): string {
  const scheduling = (account === 'volleyball' || account === 'basketball') && !GROUP_ROUTE.test(suffix)
  const base = scheduling ? '/admin/terminplanung/mailbox' : '/admin/mailbox'
  const qs = [`${scheduling ? 'sport' : 'box'}=${account}`, extra].filter(Boolean).join('&')
  return `${base}${suffix}?${qs}`
}

/** Lower-cased bare addresses from a comma/semicolon-joined contact_email. */
export function contactAddressSet(opp: Pick<GameSchedulingOpponent, 'contact_email'>): Set<string> {
  return new Set(
    String(opp.contact_email || '')
      .split(/[,;]+/)
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
  )
}

/** Every address a message touches — sender + To + Cc — lower-cased. Matching
 *  on the union (not just the sender) means an opponent who is only Cc'd still
 *  routes to their thread, and our own Sent replies match by recipient/Cc. */
function messageAddressSet(
  msg: Pick<MailboxMessage, 'from_address' | 'to_addresses' | 'cc_addresses'>,
): Set<string> {
  const out = new Set<string>()
  const add = (v: string | null | undefined) => {
    for (const a of String(v || '').split(',')) {
      const t = a.trim().toLowerCase()
      if (t) out.add(t)
    }
  }
  add(msg.from_address)
  add(msg.to_addresses)
  add(msg.cc_addresses)
  return out
}

/** Does this message involve any of the given contact addresses? Checks From,
 *  To AND Cc in both directions, so inbound mail that merely Cc's an opponent —
 *  and Sent mail addressed/Cc'd to them — both count as theirs. */
export function messageMatchesContacts(msg: MailboxMessage, contacts: Set<string>): boolean {
  if (contacts.size === 0) return false
  for (const a of messageAddressSet(msg)) if (contacts.has(a)) return true
  return false
}

export function messagesForOpponent(messages: MailboxMessage[], opp: GameSchedulingOpponent): MailboxMessage[] {
  const contacts = contactAddressSet(opp)
  return messages.filter((m) => messageMatchesContacts(m, contacts))
}

export interface OpponentContacts {
  opp: GameSchedulingOpponent
  contacts: Set<string>
  /**
   * The KSCW pairing's team designation(s) — e.g. ["DU23-1"], ["Legends"] —
   * carried by every invite subject we generate ("… – KSC Wiedikon DU23-1 /
   * Spielplanung 2026/27"). This is the *dominant* classification signal: it
   * cleanly separates HU23 from DU23 where the opponent's shared club/team name
   * cannot.
   */
  aliases?: string[]
}

// --- Classification ------------------------------------------------------
//
// One club contact often serves several opponent rows (one per KSCW team ×
// opponent team — e.g. the same VBC Limmattal contact for our HU23 AND DU23),
// so a bare address match is ambiguous. We score every address-matching
// opponent against the subject + snippet and keep the clear winner.

/** Normalise to a space-padded, lower-cased, alphanumeric-token string so a
 *  ` phrase ` lookup becomes a whole-word match — no "Limmattal" inside
 *  "Limmattaler", no "H2" inside "H23", no "DU23" inside "DU234". */
function norm(s: string | null | undefined): string {
  const inner = String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
  return ` ${inner} `
}

/** Whole-token test: is `phrase` present in the (already normalised) haystack? */
function phraseIn(normHay: string, phrase: string): boolean {
  const p = String(phrase || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
  return p.length > 0 && normHay.includes(` ${p} `)
}

/** Matchable forms of a KSCW team designation: the full name plus — when a
 *  "-N" squad suffix is present — the bare gender+age code. "DU23-1" →
 *  ["du23 1", "du23"]; "D1" / "H3" / "Legends" have no squad suffix so they
 *  yield a single form. The bare code lets a forwarded "… Limmattal Du23 …"
 *  (no squad number) still match the DU23-1 pairing. */
function teamCodeForms(name: string): string[] {
  const full = String(name || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
  if (!full) return []
  const base = full.replace(/ \d+$/, '')
  return base !== full ? [full, base] : [full]
}

/**
 * The KSCW team designation OUR side of the subject — the token(s) right after
 * the "KSCW" / "KSC Wiedikon" marker — normalised and space-padded, or null
 * when no marker is present. This is what makes classification sound across
 * teams: opponents constantly reuse our own codes ("VBC Embrach D1", "Volley
 * S9 D2", "Wädivolley H2"), and every subject we generate puts OUR team right
 * after the marker — "… (KSCW H2)", "KSCW D2 / VBC Embrach D1", "… – KSC
 * Wiedikon D4". So the opponent's "D1" sits *before* the marker and must never
 * outrank our "D2" that sits *after* it. Extracted from the raw subject (not
 * the normalised haystack) so we can stop at the matchup delimiter — "/", a
 * bracket, a spaced dash, or the "Spielplan…" season tail.
 */
function ourTeamSegment(subject: string | null | undefined): string | null {
  const m = String(subject || '').match(/\b(?:kscw|ksc\s+wiedikon)\b[\s:]*([^/()|\n]*)/i)
  if (!m) return null
  const captured = m[1].split(/\s[–-]\s/)[0].split(/spielplan/i)[0]
  const normed = captured.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
  return normed ? ` ${normed} ` : null
}

/** Confidence that a message belongs to one opponent row, by name/code only
 *  (the address match is the prerequisite gate, scored elsewhere).
 *
 *  Tiers, highest first:
 *   - 200/160: our team code in the authoritative "KSCW <code>" slot (`seg`) —
 *     full squad name (DU23-1) beats bare code (DU23).
 *   -  60/40 : our code merely appears *somewhere* — could be the OPPONENT's
 *     same-letter team, so it only decides when nothing more specific does
 *     (e.g. forwarded juniors "… Limmattal Du23 …" with no KSCW marker).
 *   -  20/10 : the opponent team / club name appears (team beats club). */
function nameScore(seg: string | null, normHay: string, oc: OpponentContacts): number {
  let codeScore = 0
  for (const alias of oc.aliases || []) {
    const [full, base] = teamCodeForms(alias)
    if (seg && full && phraseIn(seg, full)) { codeScore = Math.max(codeScore, 200); continue }
    if (seg && base && phraseIn(seg, base)) { codeScore = Math.max(codeScore, 160); continue }
    if (full && phraseIn(normHay, full)) codeScore = Math.max(codeScore, 60)
    else if (base && phraseIn(normHay, base)) codeScore = Math.max(codeScore, 40)
  }
  let entityScore = 0
  const team = String(oc.opp.team_name || '').trim()
  const club = String(oc.opp.club_name || '').trim()
  if (team && phraseIn(normHay, team)) entityScore = 20
  else if (club && phraseIn(normHay, club)) entityScore = 10
  return codeScore + entityScore
}

interface ScoredMessage {
  /** Every opponent row whose contacts the message touches. */
  candidates: OpponentContacts[]
  /** Candidates tied at the highest name/code score (all of them when 0). */
  topMatches: OpponentContacts[]
  maxScore: number
}

function scoreMessage(msg: MailboxMessage, opponentContacts: OpponentContacts[]): ScoredMessage {
  const candidates = opponentContacts.filter((oc) => messageMatchesContacts(msg, oc.contacts))
  if (candidates.length <= 1) {
    return { candidates, topMatches: candidates, maxScore: candidates.length ? 0 : -1 }
  }
  const seg = ourTeamSegment(msg.subject)
  const normHay = norm(`${msg.subject || ''} ${msg.snippet || ''}`)
  let maxScore = 0
  const scores = candidates.map((oc) => {
    const s = nameScore(seg, normHay, oc)
    if (s > maxScore) maxScore = s
    return s
  })
  const topMatches = candidates.filter((_, i) => scores[i] === maxScore)
  return { candidates, topMatches, maxScore }
}

/** A single confident owner for a message, or null when genuinely ambiguous
 *  (multiple address candidates, none named or a tie at the top). */
function confidentOwner(s: ScoredMessage): GameSchedulingOpponent | null {
  if (s.candidates.length === 1) return s.candidates[0].opp
  if (s.maxScore > 0 && s.topMatches.length === 1) return s.topMatches[0].opp
  return null
}

/**
 * Best single opponent row for a message — used for the row chip. One club
 * contact often serves several teams, so a bare address match is ambiguous;
 * we disambiguate by the KSCW team code (then opponent name) in the subject /
 * snippet, and fall back to the first address match when nothing is named.
 */
export function bestOpponentForMessage(
  msg: MailboxMessage,
  opponentContacts: OpponentContacts[],
): GameSchedulingOpponent | null {
  const s = scoreMessage(msg, opponentContacts)
  if (s.candidates.length === 0) return null
  return (s.topMatches[0] || s.candidates[0]).opp
}

/** Strip leading reply/forward markers (multilingual) so replies and forwards
 *  group with their originating subject for thread inheritance. */
function threadKey(subject: string | null | undefined): string {
  let s = String(subject || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
  let prev: string
  do {
    prev = s
    s = s.replace(/^(?:re|fwd?|aw|wg|tr|sv|antw|antwort|weitergeleitet)\s+/, '')
  } while (s !== prev)
  return s
}

/** Union-find grouping of messages into conversation threads, linked by
 *  In-Reply-To → Message-ID and by normalised base subject. */
function threadRoots(messages: MailboxMessage[]): Map<number, number> {
  const parent = messages.map((_, i) => i)
  const find = (x: number): number => {
    while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x] }
    return x
  }
  const union = (a: number, b: number) => { const ra = find(a), rb = find(b); if (ra !== rb) parent[ra] = rb }
  const byMessageId = new Map<string, number>()
  messages.forEach((m, i) => { if (m.message_id) byMessageId.set(m.message_id, i) })
  messages.forEach((m, i) => {
    if (m.in_reply_to) { const p = byMessageId.get(m.in_reply_to); if (p != null) union(i, p) }
  })
  const bySubject = new Map<string, number>()
  messages.forEach((m, i) => {
    const k = threadKey(m.subject)
    if (!k) return
    const p = bySubject.get(k)
    if (p != null) union(i, p); else bySubject.set(k, i)
  })
  const roots = new Map<number, number>()
  messages.forEach((m, i) => roots.set(m.id, find(i)))
  return roots
}

export interface MessageClassification {
  /** Confident single owner row id, or null when ambiguous. */
  ownerId: string | null
  /** All opponent rows whose contacts the message touches. */
  candidateIds: string[]
}

/**
 * Classify every message to an opponent row in one pass. Two stages:
 *  1. Score each message by contact match + KSCW team code / opponent name.
 *  2. Thread inheritance — a message with no naming hint of its own inherits
 *     the owner of its conversation thread (In-Reply-To / base subject), but
 *     ONLY when that owner is one of the message's own contact candidates, so
 *     we never invent a link the addresses don't support. This rescues "Re:
 *     Fw:" replies that dropped the team code from the visible subject/snippet.
 */
export function classifyMessages(
  messages: MailboxMessage[],
  opponentContacts: OpponentContacts[],
): Map<number, MessageClassification> {
  const byOppId = new Map(opponentContacts.map((oc) => [String(oc.opp.id), oc.opp]))
  const scored = messages.map((msg) => {
    // Manual override wins outright — but only when it still resolves to a
    // current opponent row (opponents are recreated on resync; a stale id falls
    // back to auto). The assigned opponent is forced into the candidate set so
    // the chain shows on its thread even if no address matches (forwards).
    const manual = msg.assigned_opponent != null ? byOppId.get(String(msg.assigned_opponent)) : undefined
    if (manual) {
      const auto = scoreMessage(msg, opponentContacts).candidates.map((c) => String(c.opp.id))
      return { id: msg.id, owner: manual, candidateIds: [...new Set([String(manual.id), ...auto])] }
    }
    const s = scoreMessage(msg, opponentContacts)
    return {
      id: msg.id,
      owner: confidentOwner(s),
      candidateIds: s.candidates.map((c) => String(c.opp.id)),
    }
  })

  // One confident owner per thread (none when the thread mixes owners).
  const roots = threadRoots(messages)
  const ownersByRoot = new Map<number, Set<string>>()
  for (const m of scored) {
    if (!m.owner) continue
    const root = roots.get(m.id)!
    if (!ownersByRoot.has(root)) ownersByRoot.set(root, new Set())
    ownersByRoot.get(root)!.add(String(m.owner.id))
  }

  const result = new Map<number, MessageClassification>()
  for (const m of scored) {
    let ownerId = m.owner ? String(m.owner.id) : null
    if (!ownerId) {
      const owners = ownersByRoot.get(roots.get(m.id)!)
      if (owners && owners.size === 1) {
        const inherited = [...owners][0]
        if (m.candidateIds.includes(inherited)) ownerId = inherited
      }
    }
    result.set(m.id, { ownerId, candidateIds: m.candidateIds })
  }
  return result
}

/** Does a classified message belong on `oppId`'s thread? Owned-by-another →
 *  no; owned-by-this → yes; genuinely ambiguous → shown on every contact
 *  candidate's thread (better seen on a sibling than silently hidden). */
export function messageBelongsToOpponent(
  c: MessageClassification | undefined,
  oppId: string | number,
): boolean {
  if (!c) return false
  if (c.ownerId != null) return c.ownerId === String(oppId)
  return c.candidateIds.includes(String(oppId))
}

/** The opponent to badge a message with, from a precomputed classification:
 *  the confident owner, or the sole contact candidate, else none (no guessing
 *  a chip when several teams share the contact and nothing is named). */
export function chipOpponentForMessage(
  c: MessageClassification | undefined,
  opponentContacts: OpponentContacts[],
): GameSchedulingOpponent | null {
  if (!c) return null
  const find = (id: string) => opponentContacts.find((o) => String(o.opp.id) === id)?.opp ?? null
  if (c.ownerId != null) return find(c.ownerId)
  if (c.candidateIds.length === 1) return find(c.candidateIds[0])
  return null
}

/**
 * Messages on one opponent's thread, given a precomputed classification (built
 * once per render with classifyMessages). Preferred over the per-call variant
 * below when rendering many opponent rows.
 */
export function messagesForOwner(
  messages: MailboxMessage[],
  oppId: string | number,
  classification: Map<number, MessageClassification>,
): MailboxMessage[] {
  return messages.filter((m) => messageBelongsToOpponent(classification.get(m.id), oppId))
}

/** Every message id in the same conversation thread as `msgId` (In-Reply-To /
 *  base subject) — what a manual assignment is applied to, so pinning a chain
 *  pins the whole chain. Always includes msgId itself. */
export function threadIdsForMessage(messages: MailboxMessage[], msgId: number): number[] {
  const roots = threadRoots(messages)
  const root = roots.get(msgId)
  if (root == null) return [msgId]
  return messages.filter((m) => roots.get(m.id) === root).map((m) => m.id)
}

/**
 * Messages belonging to one opponent's *thread* (the "N emails" button on an
 * opponent card / the per-opponent dialog). Convenience wrapper that classifies
 * the whole list and filters to this opponent — see classifyMessages for the
 * routing rules.
 *
 * PERF: this runs a full classifyMessages() pass (union-find over ALL messages)
 * on every call. Calling it once per opponent row is O(rows × messages) — an
 * O(n²) trap. When rendering many rows, call classifyMessages() ONCE and reuse
 * messagesForOwner(messages, id, classification) instead of this wrapper.
 */
export function messagesForOpponentThread(
  messages: MailboxMessage[],
  opp: GameSchedulingOpponent,
  opponentContacts: OpponentContacts[],
): MailboxMessage[] {
  const classification = classifyMessages(messages, opponentContacts)
  return messagesForOwner(messages, opp.id, classification)
}

/**
 * Authed URL for one attachment (streamed live from IMAP server-side). Handed to
 * <FilePreview>, which fetches it credentialed — a plain <a href> carries no
 * auth — and previews it in place, download included.
 */
export function mailboxAttachmentUrl(messageId: number, index: number, account: MailboxAccount = 'volleyball'): string {
  return `${API_URL}/kscw${mailboxUrl(account, `/attachment/${messageId}/${index}`)}`
}

interface MailboxListResponse {
  configured: boolean
  unread: number
  messages: MailboxMessage[]
  last_sync: string | null
  signature_html?: string
}

export interface UseMailboxReturn {
  /** null until the first fetch resolves */
  configured: boolean | null
  messages: MailboxMessage[]
  unread: number
  lastSync: string | null
  /** The signature this account appends to every outgoing message. Shown
   *  read-only in the composer so an operator doesn't add a second sign-off
   *  underneath one they were never shown. Null until the first list resolves. */
  signatureHtml: string | null
  isLoading: boolean
  syncing: boolean
  sending: boolean
  refetch: () => Promise<void>
  /** Trigger an IMAP pull now, then refetch the list. */
  sync: () => Promise<void>
  /** Load full body; the backend stamps read_at, mirrored locally. */
  loadMessage: (id: number) => Promise<MailboxMessageFull>
  updateMessages: (action: MailboxListAction, ids: number[] | 'all') => Promise<void>
  sendReply: (payload: MailboxReplyPayload) => Promise<void>
  /** Full-text search across stored mail (subject, sender/recipient AND body),
   *  server-side — returns matches without touching the cached list state. */
  searchMessages: (q: string) => Promise<MailboxMessage[]>
  /** Pin an email chain to an opponent row (null clears it), overriding
   *  auto-classification. `ids` is the whole thread (see threadIdsForMessage). */
  assignThread: (ids: number[], opponentId: number | null) => Promise<void>
  /** Club mailbox only — the group-send catalogue with live audience counts. */
  fetchGroups: () => Promise<MailboxGroupsResponse>
  /** Club mailbox only — for every chip, how big the audience would BECOME if
   *  that chip were added to `draft`. Not an intersection count: a chip from a
   *  section already in the draft unions, so its number goes UP. */
  fetchGroupCounts: (draft: string[]) => Promise<MailboxGroupCounts>
  /** Club mailbox only — resolve the selection WITHOUT sending, so the
   *  composer can show who it would reach. Always call this before sendBulk. */
  previewBulk: (sel: MailboxRecipientSelection) => Promise<MailboxBulkPreview>
  /** Club mailbox only — the same dry run WITH the body, for merge-field samples. */
  previewMerge: (sel: MailboxRecipientSelection, subject: string, html: string) => Promise<MailboxBulkPreview>
  /** Club mailbox only — resolve ONE clause into its individual recipients. */
  expandGroups: (clause: string[]) => Promise<MailboxExpandResponse>
  /** Club mailbox only — resolve pasted addresses to recipient chips. */
  lookupAddresses: (emails: string[]) => Promise<MailboxLookupResponse>
  /** Club mailbox only — send one personalised message per recipient. */
  sendBulk: (payload: MailboxBulkPayload) => Promise<MailboxBulkResult>
  /** The group send to show: running, or ended in the last few minutes. Survives a reload. */
  groupSend: TrackedGroupSend | null
  dismissGroupSend: () => void
}

const DISMISSED_SEND_KEY = 'kscw-mailbox-send-dismissed'
function dismissedGroupSend(): number | null {
  try { return Number(sessionStorage.getItem(DISMISSED_SEND_KEY)) || null } catch { return null }
}

export function useMailbox(enabled: boolean = true, sport: MailboxAccount = 'volleyball'): UseMailboxReturn {
  const [configured, setConfigured] = useState<boolean | null>(null)
  const [messages, setMessages] = useState<MailboxMessage[]>([])
  const [unread, setUnread] = useState(0)
  const [lastSync, setLastSync] = useState<string | null>(null)
  const [signatureHtml, setSignatureHtml] = useState<string | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const [syncing, setSyncing] = useState(false)
  const [sending, setSending] = useState(false)
  // Latest-wins guard (same pattern as useTeamAbsences): a slow stale response
  // must not clobber the result of a newer refetch.
  const fetchSeq = useRef(0)
  const [groupSend, setGroupSend] = useState<TrackedGroupSend | null>(null)

  const refetch = useCallback(async () => {
    const seq = ++fetchSeq.current
    try {
      const resp = await kscwApi<MailboxListResponse>(mailboxUrl(sport))
      if (seq !== fetchSeq.current) return
      setConfigured(resp.configured)
      const list = Array.isArray(resp.messages) ? resp.messages : []
      setMessages(list)
      // After a reload the list is the only thing that knows a send is running
      // or has just ended; the page that started it is gone.
      setGroupSend((cur) => cur ?? pickTrackedGroupSend(list, Date.now(), dismissedGroupSend()))
      setUnread(Number(resp.unread) || 0)
      setLastSync(resp.last_sync)
      setSignatureHtml(resp.signature_html ?? null)
    } finally {
      if (seq === fetchSeq.current) setIsLoading(false)
    }
  }, [sport])

  useEffect(() => {
    if (!enabled) return
    void refetch().catch(() => { /* panel shows its empty state */ })
  }, [enabled, refetch])

  // Poll a running send. The request that started it has long been answered,
  // so this is the only way the page learns how it ended.
  const runningId = groupSend?.status.state === 'sending' ? groupSend.id : null
  useEffect(() => {
    if (runningId == null) return
    const timer = setInterval(async () => {
      try {
        const resp = await kscwApi<TrackedGroupSend>(mailboxUrl(sport, `/bulk/status/${runningId}`))
        setGroupSend((cur) => (cur?.id === resp.id ? resp : cur))
        if (resp.status.state !== 'sending') void refetch().catch(() => {})
      } catch { /* a missed poll is retried by the next one */ }
    }, 2000)
    return () => clearInterval(timer)
  }, [runningId, sport, refetch])

  const dismissGroupSend = useCallback(() => {
    setGroupSend((cur) => {
      if (cur) try { sessionStorage.setItem(DISMISSED_SEND_KEY, String(cur.id)) } catch { /* private mode */ }
      return null
    })
  }, [])

  const sync = useCallback(async () => {
    setSyncing(true)
    try {
      await kscwApi(mailboxUrl(sport, '/sync'), { method: 'POST' })
      await refetch()
    } finally {
      setSyncing(false)
    }
  }, [refetch, sport])

  const loadMessage = useCallback(async (id: number) => {
    const resp = await kscwApi<{ message: MailboxMessageFull }>(mailboxUrl(sport, `/message/${id}`))
    const msg = resp.message
    if (msg.read_at) {
      setMessages((prev) => {
        let cleared = false
        const next = prev.map((m) => {
          if (m.id === msg.id && !m.read_at) { cleared = true; return { ...m, read_at: msg.read_at } }
          return m
        })
        if (cleared) setUnread((u) => Math.max(0, u - 1))
        return next
      })
    }
    return msg
  }, [sport])

  /** The list toolbar. `ids: 'all'` marks the whole inbox as read. */
  const updateMessages = useCallback(async (action: MailboxListAction, ids: number[] | 'all') => {
    await kscwApi(mailboxUrl(sport, '/messages'), { method: 'POST', body: ids === 'all' ? { action, all: true } : { action, ids } })
    await refetch()
  }, [refetch, sport])

  // Posts multipart/form-data (HTML body + attachment files) via a raw fetch —
  // kscwApi only speaks JSON, and attachments would exceed Directus's 1 MB JSON
  // body limit. Credentialed like every other mailbox file route.
  const sendReply = useCallback(async (payload: MailboxReplyPayload) => {
    setSending(true)
    try {
      const fd = new FormData()
      fd.append('to', payload.to)
      if (payload.cc) fd.append('cc', payload.cc)
      fd.append('subject', payload.subject)
      fd.append('html', payload.html)
      if (payload.reply_to_id != null) fd.append('reply_to_id', String(payload.reply_to_id))
      if (payload.forward_from_id != null) fd.append('forward_from_id', String(payload.forward_from_id))
      if (payload.forward_attach_indices != null) fd.append('forward_attach_indices', JSON.stringify(payload.forward_attach_indices))
      for (const f of payload.attachments || []) fd.append('attachments', f, f.name)
      // sport goes in the query string so the server authorizes the account
      // before parsing the multipart body.
      const res = await fetch(`${API_URL}/kscw${mailboxUrl(sport, '/reply')}`, {
        method: 'POST',
        credentials: 'include',
        body: fd,
      })
      if (!res.ok) {
        let message = `Send failed (${res.status})`
        try {
          const j = (await res.json()) as { error?: string }
          if (j?.error) message = j.error
        } catch { /* non-JSON error body */ }
        const err = new Error(message) as Error & { body?: { error?: string } }
        err.body = { error: message }
        throw err
      }
      await refetch()
    } finally {
      setSending(false)
    }
  }, [refetch, sport])

  // Server-side full-text search (subject + sender/recipient + body_text). Does
  // NOT mutate the cached `messages` list — the panel keeps its own results
  // state so the opponent thread/chip features still read the full list.
  const searchMessages = useCallback(async (q: string) => {
    const resp = await kscwApi<MailboxListResponse>(
      mailboxUrl(sport, '', `search=${encodeURIComponent(q)}`))
    return Array.isArray(resp.messages) ? resp.messages : []
  }, [sport])

  // Pin / unpin an email chain to an opponent. Optimistically patches the cached
  // list so the chip + thread update instantly, then refetches for consistency.
  // Volleyball-only (basketball has no opponents) — the server enforces this.
  const assignThread = useCallback(async (ids: number[], opponentId: number | null) => {
    const idSet = new Set(ids)
    setMessages((prev) => prev.map((m) => (idSet.has(m.id) ? { ...m, assigned_opponent: opponentId } : m)))
    await kscwApi(mailboxUrl(sport, '/assign'), {
      method: 'POST',
      body: { ids, opponent_id: opponentId },
    })
    await refetch()
  }, [refetch, sport])

  // ── Group send ────────────────────────────────────────────────────────

  const fetchGroups = useCallback(async () => {
    return await kscwApi<MailboxGroupsResponse>(mailboxUrl(sport, '/groups'))
  }, [sport])

  const fetchGroupCounts = useCallback(async (draft: string[]) => {
    return await kscwApi<MailboxGroupCounts>(mailboxUrl(sport, '/group-counts'), {
      method: 'POST',
      body: { draft },
    })
  }, [sport])

  const previewBulk = useCallback(async (sel: MailboxRecipientSelection) => {
    return await kscwApi<MailboxBulkPreview>(mailboxUrl(sport, '/bulk'), {
      method: 'POST',
      body: {
        clauses: sel.clauses ?? sel.groups.map((g) => [g]),
        members: sel.members ?? [],
        emails: sel.emails ?? [],
        dry_run: true,
      },
    })
  }, [sport])

  /**
   * Same dry run, but WITH the subject and body, so the server can render the
   * message as real recipients would receive it and report which merge fields
   * would come out blank.
   *
   * Deliberately a separate call rather than folding subject/html into
   * `previewBulk`: that one re-runs whenever the audience changes, and carrying
   * the body would re-resolve the whole audience on every keystroke.
   */
  const previewMerge = useCallback(async (sel: MailboxRecipientSelection, subject: string, html: string) => {
    return await kscwApi<MailboxBulkPreview>(mailboxUrl(sport, '/bulk'), {
      method: 'POST',
      body: {
        clauses: sel.clauses ?? sel.groups.map((g) => [g]),
        members: sel.members ?? [],
        emails: sel.emails ?? [],
        subject,
        html,
        dry_run: true,
      },
    })
  }, [sport])

  /** Resolve audiences to the individual people in them, for the To-field chips. */
  const expandGroups = useCallback(async (clause: string[]) => {
    return await kscwApi<MailboxExpandResponse>(mailboxUrl(sport, '/expand'), {
      method: 'POST',
      // A single clause: expanding "Volleyball ▸ coaches" must yield the 20
      // people in the intersection, not everyone in either audience.
      body: { clauses: [clause] },
    })
  }, [sport])

  /** Resolve a pasted address list to the people behind it, for the To-field
   *  chips. Members win over register contacts, and anyone the send would not
   *  reach never becomes a chip. */
  const lookupAddresses = useCallback(async (emails: string[]) => {
    return await kscwApi<MailboxLookupResponse>(mailboxUrl(sport, '/lookup'), {
      method: 'POST',
      body: { emails },
    })
  }, [sport])

  const sendBulk = useCallback(async (payload: MailboxBulkPayload) => {
    setSending(true)
    try {
      // Multipart for the same reason sendReply uses it: attachments would blow
      // past Directus's 1 MB JSON body cap.
      const fd = new FormData()
      // JSON-encoded: multipart fields are strings, and a team name could
      // never contain a comma but a future group key might.
      fd.append('clauses', JSON.stringify(payload.clauses ?? payload.groups.map((g) => [g])))
      fd.append('members', JSON.stringify(payload.members ?? []))
      fd.append('emails', JSON.stringify(payload.emails ?? []))
      if (payload.cc) fd.append('cc', payload.cc)
      if (payload.bcc) fd.append('bcc', payload.bcc)
      fd.append('subject', payload.subject)
      fd.append('html', payload.html)
      for (const f of payload.attachments || []) fd.append('attachments', f, f.name)
      const res = await fetch(`${API_URL}/kscw${mailboxUrl(sport, '/bulk')}`, {
        method: 'POST',
        credentials: 'include',
        body: fd,
      })
      if (!res.ok) {
        let message = `Send failed (${res.status})`
        try {
          const j = (await res.json()) as { error?: string }
          if (j?.error) message = j.error
        } catch { /* non-JSON error body */ }
        const err = new Error(message) as Error & { body?: { error?: string } }
        err.body = { error: message }
        throw err
      }
      const result = (await res.json()) as MailboxBulkResult
      // Shown at once from the answer; the poll takes over from here.
      setGroupSend({
        id: result.id,
        status: {
          state: 'sending', total: result.recipient_count, sent: 0, failed: 0,
          audience_size: result.audience_size, skipped: result.skipped,
          started_at: new Date().toISOString(), finished_at: null,
        },
      })
      await refetch()
      return result
    } finally {
      setSending(false)
    }
  }, [refetch, sport])

  return { configured, messages, unread, lastSync, signatureHtml, isLoading, syncing, sending, refetch, sync, loadMessage, updateMessages, sendReply, searchMessages, assignThread, fetchGroups, fetchGroupCounts, previewBulk, previewMerge, expandGroups, lookupAddresses, sendBulk, groupSend, dismissGroupSend }
}
