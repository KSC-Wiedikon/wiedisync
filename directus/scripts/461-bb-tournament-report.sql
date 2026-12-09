-- Migration 461: e-mail report of the tournament registrations (2026-12-09)
--
-- Schema-only. The registration worker (bb-tournament-worker.js) mails a summary of
-- every pick (registered / full / not offered / check by hand / not tried) to
-- `report_to` once, at `report_at`. `report_sent_at` stops a second mail; setting a
-- new `report_at` arms it again. Set from the Tournaments page (worker panel).

BEGIN;

ALTER TABLE bb_tournament_worker ADD COLUMN IF NOT EXISTS report_to text;
ALTER TABLE bb_tournament_worker ADD COLUMN IF NOT EXISTS report_at timestamptz;
ALTER TABLE bb_tournament_worker ADD COLUMN IF NOT EXISTS report_sent_at timestamptz;

COMMIT;
