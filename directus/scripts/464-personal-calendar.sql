-- Migration 464: personal calendar → automatic RSVP (owner 14.12.2026).
--
-- A member can link their own calendar (a private iCal link from Google,
-- iCloud or Outlook) in Profile. Every couple of hours the server reads it and
-- compares it with the member's upcoming trainings, games and events:
--   - an all-day entry on the day → Maybe (or No, per member),
--   - a timed entry overlapping the activity → No (or Maybe),
--   - a timed entry within N minutes before/after it → Maybe.
-- It only ever fills in an activity the member has not answered, and never
-- after the answer deadline. A clash on an activity that already has an
-- answer, or whose deadline has passed, becomes an alert instead (bell + push +
-- a flashing row on Home) that the member can dismiss.
--
--   member_calendars       one per member; the link is AES-GCM encrypted
--                          (EMAIL_VAULT_KEY) and never leaves the server.
--   member_busy_blocks     what the link said: start, end, all-day. NO titles,
--                          locations or descriptions are stored — entries that
--                          look like the club's own activities are dropped at
--                          read time (UID @kscw.ch, or a club keyword in the title).
--   calendar_conflicts     the alerts; dismissed_at keeps a dismissed one quiet.
--   participations.auto_by_calendar
--                          marks a row the calendar wrote. The clear-marker
--                          trigger drops it on any later status change, so the
--                          calendar never touches an answer a person gave.
--
-- Schema-only + idempotent. Item permissions: none for the three tables — the
-- /kscw/me/calendar endpoints are the gate. participations.auto_by_calendar is
-- added to the member read fields in setup-permissions.mjs.

BEGIN;

CREATE TABLE IF NOT EXISTS public.member_calendars (
  member           integer PRIMARY KEY REFERENCES public.members(id) ON DELETE CASCADE,
  url_enc          text NOT NULL,
  provider         text NOT NULL DEFAULT 'other',
  enabled          boolean NOT NULL DEFAULT true,
  all_day_status   text NOT NULL DEFAULT 'tentative' CHECK (all_day_status IN ('tentative', 'declined')),
  overlap_status   text NOT NULL DEFAULT 'declined' CHECK (overlap_status IN ('tentative', 'declined')),
  buffer_minutes   integer NOT NULL DEFAULT 60 CHECK (buffer_minutes BETWEEN 0 AND 240),
  affects          jsonb NOT NULL DEFAULT '["trainings","games","events"]'::jsonb,
  apply_requested  boolean NOT NULL DEFAULT true,
  last_sync_at     timestamptz,
  last_error       text,
  block_count      integer NOT NULL DEFAULT 0,
  date_created     timestamptz NOT NULL DEFAULT now(),
  date_updated     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.member_busy_blocks (
  id         bigserial PRIMARY KEY,
  member     integer NOT NULL REFERENCES public.members(id) ON DELETE CASCADE,
  starts_at  timestamptz NOT NULL,
  ends_at    timestamptz NOT NULL,
  all_day    boolean NOT NULL DEFAULT false
);

CREATE INDEX IF NOT EXISTS member_busy_blocks_member_idx
  ON public.member_busy_blocks (member, starts_at);

CREATE TABLE IF NOT EXISTS public.calendar_conflicts (
  id             bigserial PRIMARY KEY,
  member         integer NOT NULL REFERENCES public.members(id) ON DELETE CASCADE,
  activity_type  text NOT NULL CHECK (activity_type IN ('training', 'game', 'event')),
  activity_id    text NOT NULL,
  wanted_status  text NOT NULL CHECK (wanted_status IN ('tentative', 'declined')),
  reason         text NOT NULL CHECK (reason IN ('answered', 'deadline', 'capacity')),
  created_at     timestamptz NOT NULL DEFAULT now(),
  dismissed_at   timestamptz,
  UNIQUE (member, activity_type, activity_id)
);

ALTER TABLE public.participations ADD COLUMN IF NOT EXISTS auto_by_calendar boolean NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS idx_participations_auto_by_calendar
  ON public.participations (member)
  WHERE auto_by_calendar;

-- Same function as migration 352, plus the calendar marker.
CREATE OR REPLACE FUNCTION trg_participations_clear_auto_marker()
RETURNS trigger AS $$
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status
     AND NEW.auto_declined_by IS NOT DISTINCT FROM OLD.auto_declined_by THEN
    NEW.auto_declined_by := NULL;
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status
     AND NEW.auto_declined_by_game IS NOT DISTINCT FROM OLD.auto_declined_by_game THEN
    NEW.auto_declined_by_game := NULL;
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status
     AND NEW.auto_declined_deadline IS NOT DISTINCT FROM OLD.auto_declined_deadline THEN
    NEW.auto_declined_deadline := false;
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    NEW.auto_by_calendar := false;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = public;

INSERT INTO directus_fields (collection, field, special, interface, readonly, hidden, width, note)
SELECT 'participations', 'auto_by_calendar', 'cast-boolean', 'boolean', true, false, 'half',
       'System-set: the member''s personal calendar answered this (migration 464). Cleared when anyone changes the status.'
WHERE NOT EXISTS (
  SELECT 1 FROM directus_fields WHERE collection = 'participations' AND field = 'auto_by_calendar'
);

COMMENT ON TABLE public.member_calendars IS 'Personal calendar links (migration 464). Written only by /kscw/me/calendar; url_enc is AES-GCM under EMAIL_VAULT_KEY.';
COMMENT ON TABLE public.member_busy_blocks IS 'Busy times read from a member''s personal calendar (migration 464). No titles or places.';
COMMENT ON TABLE public.calendar_conflicts IS 'Personal-calendar clashes the calendar could not answer itself (answered / past deadline / capped activity) — alerts on Home (migration 464).';

COMMIT;
