-- Migration 467: live status of a mailbox group send.
--
-- The group send (POST /kscw/admin/mailbox/bulk) now answers as soon as the
-- send has started and mails in the background, so the page needs somewhere to
-- read progress and the end result from, also after a reload. One JSON object
-- on the archived row:
--   { state: sending|done|failed|interrupted, key, total, sent, failed,
--     audience_size, skipped: {noEmail, optedOut, duplicate, suppressed},
--     cc_sent, started_at, finished_at }
-- `key` (account + hash of audience and message) also lets the endpoint refuse
-- the same message to the same audience twice within a few minutes, which the
-- in-memory guard cannot do across a container restart.
-- NULL for ordinary mail and for group sends before 467.
--
-- Schema-only + idempotent.

BEGIN;

ALTER TABLE public.scheduling_emails ADD COLUMN IF NOT EXISTS send_status jsonb;

COMMENT ON COLUMN public.scheduling_emails.send_status IS
  'Group sends: {state, key, total, sent, failed, audience_size, skipped, cc_sent, started_at, finished_at} (migration 467). NULL otherwise.';

COMMIT;
