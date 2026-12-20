// Pure helpers for the status of a mailbox group send (scheduling_emails.send_status,
// migration 467). Kept apart from scheduling-mailbox.js so node:test can load them.

// The same message to the same audience inside this window is refused: after a
// send whose confirmation never reached the page, the natural next move is a
// second click on Send.
export const DUPLICATE_WINDOW_MS = 15 * 60 * 1000

export function sendStatus(state, base, counts = {}, now = new Date()) {
  return {
    ...base,
    ...counts,
    state,
    finished_at: state === 'sending' ? null : now.toISOString(),
  }
}

/** A send that still reads "sending" when the process starts belongs to a
 *  process that is gone (Directus runs as one container): nobody will finish it. */
export function interruptedStatus(status, now = new Date()) {
  if (!status || status.state !== 'sending') return status
  return sendStatus('interrupted', status, {}, now)
}

/** The earlier send that makes this one a duplicate, or null. `rows` are
 *  { id, send_status } of this account's recent group sends. */
export function findDuplicateSend(rows, key, now = Date.now()) {
  for (const row of rows || []) {
    const s = row?.send_status
    if (!s || s.key !== key) continue
    const started = Date.parse(s.started_at)
    if (Number.isFinite(started) && now - started < DUPLICATE_WINDOW_MS) return row
  }
  return null
}
