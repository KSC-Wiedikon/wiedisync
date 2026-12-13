-- Migration 463: who a mailbox group send went to.
--
-- A group send archived only "Group send: <filter keys> (N recipients)", so the
-- Sent view could say how many but not who. The bulk endpoint now stores one
-- {name, email, ok} entry per recipient on the archived row. Only reachable
-- through the admin-gated mailbox endpoints (scheduling_emails has no item
-- permissions). Older sends keep NULL: their recipient list was never recorded.
--
-- Schema-only + idempotent.

BEGIN;

ALTER TABLE public.scheduling_emails ADD COLUMN IF NOT EXISTS recipients jsonb;

COMMENT ON COLUMN public.scheduling_emails.recipients IS
  'Group sends: [{name, email, ok}] per recipient (migration 463). NULL for ordinary mail and for group sends before 463.';

COMMIT;
