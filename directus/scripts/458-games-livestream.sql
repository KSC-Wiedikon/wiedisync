-- Migration 458: games.livestream_url / livestream_id — the scheduled YouTube broadcast (2026-12-07)
--
-- Schema-only. The Livestream page (kscw-endpoints/src/livestream.js) asks the
-- club's Stream Pi to schedule an unlisted YouTube broadcast for a game
-- (POST /kscw/livestream/schedule) and stores the watch link + broadcast id here.
-- The endpoint is the only writer; members read both through the existing
-- unfiltered Member read of `games` (setup-permissions.mjs, MEMBER_READ_ALL).
-- Not public: the broadcast is unlisted on purpose.

BEGIN;

ALTER TABLE games ADD COLUMN IF NOT EXISTS livestream_url character varying(255);
ALTER TABLE games ADD COLUMN IF NOT EXISTS livestream_id character varying(64);

-- ⚠ NULL in a VALUES list types as text and `options` is json — use NULL::json.
INSERT INTO directus_fields (collection, field, special, interface, options, display, readonly, hidden, sort, width, note)
SELECT 'games', 'livestream_url', NULL, 'input', NULL::json, NULL, true, false, NULL::integer, 'half',
       'YouTube link of the scheduled livestream. Set from the Livestream page.'
WHERE NOT EXISTS (SELECT 1 FROM directus_fields WHERE collection = 'games' AND field = 'livestream_url');

INSERT INTO directus_fields (collection, field, special, interface, options, display, readonly, hidden, sort, width, note)
SELECT 'games', 'livestream_id', NULL, 'input', NULL::json, NULL, true, false, NULL::integer, 'half',
       'YouTube broadcast id of the scheduled livestream.'
WHERE NOT EXISTS (SELECT 1 FROM directus_fields WHERE collection = 'games' AND field = 'livestream_id');

COMMIT;
