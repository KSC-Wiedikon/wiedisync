-- Migration 467: e-scoring is a mark on the scorer spot, not a seat of its own.
--
-- Owner, 20.12.2026 (the day 466 went live): no extra seat. A member signs up as
-- scorer as before and switches "eScorer" on; the game is then marked as e-scored
-- so everybody sees it. The paper sheet at a team's first e-scored game is the
-- scorer's and the club's own business, never an open spot.
--
--   games.escoring              the game is scored on a tablet (OpenVolley) by
--                               whoever holds its scorer (or scorer/Täfeler) spot.
--   games.escorer_paper_backup  kept from 466, now derived from `escoring`: the
--                               team's first e-scored game (a reminder line only).
--
-- A new holder of the spot starts without the mark (they may not be an eScorer).
-- The seat columns of 466 (escorer_member, escorer_confirmed_*) are emptied and
-- LEFT IN PLACE: app versions still cached on phones name them in field lists, and
-- a dropped column would break their game dialog. Drop them in a later migration.
-- Schema-only + idempotent.

BEGIN;

ALTER TABLE games ADD COLUMN IF NOT EXISTS escoring boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN games.escoring IS 'Scored on a tablet with OpenVolley by the holder of the scorer spot (needs scorer_vb + escorer_trained).';
COMMENT ON COLUMN games.escorer_paper_backup IS 'First e-scored game of this kscw_team. Set by trg_games_escorer_paper_backup.';
COMMENT ON COLUMN games.escorer_member IS 'DEPRECATED (migration 467): unused, always NULL. Drop once no cached app asks for it.';

INSERT INTO directus_fields (collection, field, special, interface, display, sort, hidden, note)
SELECT 'games', 'escoring', 'cast-boolean', 'boolean', NULL, 36, false, 'E-scored with OpenVolley by the scorer (migration 467).'
WHERE NOT EXISTS (SELECT 1 FROM directus_fields df WHERE df.collection = 'games' AND df.field = 'escoring');

-- The paper-backup trigger of 466 keyed on escorer_member; off while the data moves.
DROP TRIGGER IF EXISTS trg_games_escorer_paper_backup ON games;

-- Anyone on the 466 seat becomes the scorer with the mark (a game with a
-- scorer/Täfeler or a scorer already keeps that person; the mark is set either way).
UPDATE games SET
       escoring = true,
       scorer_member = CASE WHEN scorer_member IS NULL AND scorer_scoreboard_member IS NULL AND scorer_scoreboard_duty_team IS NULL
                            THEN escorer_member ELSE scorer_member END,
       scorer_confirmed_by_name = CASE WHEN scorer_member IS NULL AND scorer_scoreboard_member IS NULL AND scorer_scoreboard_duty_team IS NULL
                            THEN escorer_confirmed_by_name ELSE scorer_confirmed_by_name END,
       scorer_confirmed_at = CASE WHEN scorer_member IS NULL AND scorer_scoreboard_member IS NULL AND scorer_scoreboard_duty_team IS NULL
                            THEN escorer_confirmed_at ELSE scorer_confirmed_at END,
       escorer_member = NULL, escorer_confirmed_by_name = NULL, escorer_confirmed_at = NULL
 WHERE escorer_member IS NOT NULL;

CREATE OR REPLACE FUNCTION kscw_games_escorer_paper_backup() RETURNS trigger
  LANGUAGE plpgsql SET search_path TO 'public' AS $$
DECLARE
  v_teams integer[] := ARRAY[]::integer[];
BEGIN
  IF TG_OP <> 'INSERT' AND OLD.escoring THEN v_teams := v_teams || OLD.kscw_team; END IF;
  IF TG_OP <> 'DELETE' AND NEW.escoring THEN v_teams := v_teams || NEW.kscw_team; END IF;
  IF cardinality(v_teams) > 0 THEN
    -- Sets escorer_paper_backup only, which is not in this trigger's column list.
    UPDATE games g SET escorer_paper_backup = x.first
      FROM (
        SELECT c.id,
               c.escoring AND c.status IS DISTINCT FROM 'cancelled' AND NOT EXISTS (
                 SELECT 1 FROM games e
                  WHERE e.kscw_team = c.kscw_team AND e.escoring AND e.id <> c.id
                    AND e.status IS DISTINCT FROM 'cancelled'
                    AND (e.date, COALESCE(e.time, '00:00'), e.id) < (c.date, COALESCE(c.time, '00:00'), c.id)
               ) AS first
          FROM games c WHERE c.kscw_team = ANY (v_teams)
      ) x
     WHERE g.id = x.id AND g.escorer_paper_backup IS DISTINCT FROM x.first;
  END IF;
  RETURN NULL;
END $$;

-- scorer_member / scorer_scoreboard_member are listed because the reset trigger
-- below changes `escoring` without naming it in the statement.
CREATE TRIGGER trg_games_escorer_paper_backup
  AFTER INSERT OR DELETE OR UPDATE OF escoring, scorer_member, scorer_scoreboard_member, date, "time", kscw_team, status ON games
  FOR EACH ROW EXECUTE FUNCTION kscw_games_escorer_paper_backup();

-- A different (or no) person on the scorer spot: the mark goes, unless the same
-- write sets it (a sign-up "as eScorer" does).
CREATE OR REPLACE FUNCTION kscw_games_escoring_reset() RETURNS trigger
  LANGUAGE plpgsql SET search_path TO 'public' AS $$
BEGIN
  IF COALESCE(NEW.scorer_member, NEW.scorer_scoreboard_member) IS DISTINCT FROM COALESCE(OLD.scorer_member, OLD.scorer_scoreboard_member)
     AND NEW.escoring AND OLD.escoring THEN
    NEW.escoring := false;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_games_escoring_reset ON games;
CREATE TRIGGER trg_games_escoring_reset
  BEFORE UPDATE OF scorer_member, scorer_scoreboard_member ON games
  FOR EACH ROW EXECUTE FUNCTION kscw_games_escoring_reset();

-- First-game flags for the rows moved above.
UPDATE games SET escoring = escoring WHERE escoring;

COMMIT;
