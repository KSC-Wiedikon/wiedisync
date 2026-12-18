import type { Participation } from '../types'
import { getDeadlineDate } from './dateHelpers'
import { mayDeclineAfterDeadline } from './lateDecline'

/** The three answers the bulk bar offers (the same ones the cards offer). */
export type BulkAnswer = 'confirmed' | 'tentative' | 'declined'
export type BulkActivityType = 'game' | 'training' | 'event'

/**
 * What one rendered card knows about its activity and the viewer. Each card
 * registers its own item (useBulkRegister), so the bar never re-derives the
 * team / guest / event-mode rules the card already applies.
 */
export interface BulkRsvpItem {
  key: string
  activityType: BulkActivityType
  activityId: string
  /** Respond-by deadline ('' = none) and the start time used for a midnight deadline. */
  respondBy: string
  activityTime: string
  /** Scheduled / not cancelled. */
  open: boolean
  /** Team permission and not guest-excluded (the card's own RSVP gate). */
  canAnswer: boolean
  /** Event answered per day or session: a whole-event row would be the wrong answer. */
  perSession: boolean
  /** Event answered through its signup form only. */
  formSignupOnly: boolean
  /** False for events with `allow_maybe: false`. */
  allowMaybe: boolean
  /** Event with `require_note_if_absent`: a Maybe or No needs a note. */
  requireNote: boolean
  isStaff: boolean
  /** The viewer's existing whole-activity row, if any. */
  existing: Pick<Participation, 'id' | 'status' | 'note' | 'promoted_at'> | null
}

export type BulkSkip =
  | 'closed'
  | 'notAllowed'
  | 'perSession'
  | 'formSignup'
  | 'unchanged'
  | 'maybeOff'
  | 'noteRequired'
  | 'deadline'

export function bulkKey(activityType: BulkActivityType, activityId: string | number): string {
  return `${activityType}:${activityId}`
}

/**
 * Why this item cannot take `answer` now, or null when it can be written.
 * `unchanged` is not a failure: the answer is already what was asked for.
 * The deadline mirrors the card (getDeadlineDate) and the server rule in
 * directus/extensions/kscw-hooks/src/rsvp-deadline.js.
 */
export function bulkSkipReason(
  item: BulkRsvpItem,
  answer: BulkAnswer,
  note: string,
  now: Date = new Date(),
): BulkSkip | null {
  if (!item.open) return 'closed'
  if (!item.canAnswer) return 'notAllowed'
  if (item.perSession) return 'perSession'
  if (item.formSignupOnly) return 'formSignup'
  const typed = note.trim()
  if (item.existing && item.existing.status === answer && (!typed || typed === item.existing.note.trim())) {
    return 'unchanged'
  }
  if (answer === 'tentative' && !item.allowMaybe) return 'maybeOff'
  // The note the row would keep: the typed one, else the one already saved.
  const effectiveNote = typed || item.existing?.note.trim() || ''
  if (item.requireNote && answer !== 'confirmed' && !effectiveNote) return 'noteRequired'
  if (item.respondBy) {
    const deadline = getDeadlineDate(item.respondBy, item.activityTime)
    if (deadline < now && !(answer === 'declined' && mayDeclineAfterDeadline(item.existing, deadline))) {
      return 'deadline'
    }
  }
  return null
}

export interface BulkPlan {
  /** Items to write: update the existing row, or create one when `existing` is null. */
  writes: BulkRsvpItem[]
  /** Items left out, with the reason; `unchanged` is counted but not reported as a skip. */
  skipped: Array<{ item: BulkRsvpItem; reason: BulkSkip }>
}

export function planBulkRsvp(
  items: BulkRsvpItem[],
  answer: BulkAnswer,
  note: string,
  now: Date = new Date(),
): BulkPlan {
  const writes: BulkRsvpItem[] = []
  const skipped: BulkPlan['skipped'] = []
  for (const item of items) {
    const reason = bulkSkipReason(item, answer, note, now)
    if (reason === null) writes.push(item)
    else skipped.push({ item, reason })
  }
  return { writes, skipped }
}

/** The viewer's whole-activity row as the bulk plan reads it. */
export function existingRowOf(p: Participation | null | undefined): BulkRsvpItem['existing'] {
  return p ? { id: p.id, status: p.status, note: p.note ?? '', promoted_at: p.promoted_at ?? null } : null
}
