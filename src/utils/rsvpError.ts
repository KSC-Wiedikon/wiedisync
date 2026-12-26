import { toast } from 'sonner'
import i18n from '../i18n'

/** The server refused an answer because respond_by has passed (kscw-hooks rsvp-deadline.js, 403). */
export function isDeadlineRefusal(err: unknown): boolean {
  const e = err as { message?: unknown; cause?: unknown } | null
  const text = `${typeof e?.message === 'string' ? e.message : ''} ${JSON.stringify(e?.cause ?? '')}`
  return /RSVP_DEADLINE_PASSED|deadline to answer has passed/i.test(text)
}

/**
 * Call after an optimistic RSVP was rolled back. The screen already shows the old
 * answer again; this tells the member why, so a refused tap never fails silently.
 */
export function notifyRsvpFailed(err: unknown): void {
  try {
    toast.error(i18n.t(isDeadlineRefusal(err) ? 'participation:rsvpRefusedDeadline' : 'common:rsvpNotSaved'))
  } catch { /* toast/i18n not ready: the rollback already happened */ }
}
