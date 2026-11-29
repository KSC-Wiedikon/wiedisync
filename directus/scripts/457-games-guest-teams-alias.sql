-- Migration 457: games.guest_teams — the o2m alias for game_guest_teams (2026-11-29)
--
-- Schema-only (directus_fields + directus_relations), no data change.
--
-- Why: a team opened on a game as a guest (migration 271, a shared cup game) has
-- coaches/TRs who now record the game's referee fee too (owner 29.11.2026). The
-- referee_expenses leader permissions must say "a game where I lead a guest team",
-- and a Directus permission filter can only walk a reverse relation through an
-- alias. games.guests (game_guests) already exists from 271; this adds the
-- matching alias for game_guest_teams.

BEGIN;

INSERT INTO directus_fields (collection, field, special, interface, hidden)
SELECT 'games', 'guest_teams', 'o2m', 'list-o2m', false
WHERE NOT EXISTS (
  SELECT 1 FROM directus_fields WHERE collection = 'games' AND field = 'guest_teams'
);

UPDATE directus_relations SET one_field = 'guest_teams'
WHERE many_collection = 'game_guest_teams' AND many_field = 'game';

COMMIT;
