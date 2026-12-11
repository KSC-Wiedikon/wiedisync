/**
 * Server lock for a member's own RSVP after the respond-by deadline.
 *
 * The app already locks the answer buttons (RsvpAnswerButtons `locked`); this is
 * the same rule for writes that skip the app. Only a member's OWN answer is
 * locked: coaches / admins editing someone else's row (roster), system writes
 * (crons, triggers) and admins pass. Mirrors src/utils/lateDecline.ts.
 */

/** Effective deadline per activity type (same rule as effectiveDeadlineSql). */
export function deadlineQuery(effectiveDeadlineSql, activityType) {
  if (activityType === 'training') {
    return `SELECT ${effectiveDeadlineSql('respond_by', 'start_time')} AS d FROM trainings WHERE id = ?`
  }
  if (activityType === 'game') {
    return `SELECT ${effectiveDeadlineSql('respond_by', '"time"')} AS d FROM games WHERE id = ?`
  }
  if (activityType === 'event') {
    return `SELECT ${effectiveDeadlineSql('respond_by', `(start_date AT TIME ZONE 'Europe/Zurich')::time`)} AS d FROM events WHERE id = ?`
  }
  return null
}

/**
 * True when the write must be refused.
 * @param {{status?: string|null, promoted_at?: string|Date|null}|null} row stored row (null on create)
 * @param {string|undefined} newStatus status in the payload (undefined = status untouched)
 * @param {Date|null} deadline effective deadline, null = none
 * @param {Date} now
 */
export function lateRsvpRefused(row, newStatus, deadline, now = new Date()) {
  if (!deadline || Number.isNaN(deadline.getTime()) || deadline >= now) return false
  if (!row) return true                                   // first answer after the deadline
  if (newStatus === undefined || newStatus === row.status) return false  // note / +1 only
  // Migration 438: the waiting list may still hand back its seat with a No.
  if (newStatus !== 'declined') return true
  if (row.status === 'waitlisted') return false
  if ((row.status === 'confirmed' || row.status === 'tentative') && row.promoted_at) {
    const promoted = new Date(row.promoted_at)
    if (!Number.isNaN(promoted.getTime()) && promoted >= deadline) return false
  }
  return true
}
