-- Migration 459: drop games.livestream_url / livestream_id again (2026-12-07)
--
-- Schema-only. 458 added the two columns for the Livestream page's "Schedule on
-- YouTube"; the owner chose the existing per-game "Video & livestream" links
-- (game_recordings, migration 375) instead, which kscw.ch already reads. The
-- scheduled link is now a game_recordings row titled "Livestream", so the columns
-- go. Nothing wrote them outside dev.

BEGIN;

DELETE FROM directus_fields WHERE collection = 'games' AND field IN ('livestream_url', 'livestream_id');

ALTER TABLE games DROP COLUMN IF EXISTS livestream_url;
ALTER TABLE games DROP COLUMN IF EXISTS livestream_id;

COMMIT;
