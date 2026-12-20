-- Migration 466: eScorer seat on volleyball games.
--
-- From January 2027 SVRZ lets clubs score regional games (2. Liga to U20) and
-- Züri Cup games on a tablet with OpenVolley. A member with the scorer licence
-- AND members.escorer_trained (migration 465) may sign up as the game's eScorer.
--
-- The seat is its own column, next to the paper seats: it has NO duty team (any
-- qualified member may take it) and it is optional, so an empty one is never an
-- open gap. Columns mirror the other seats (plain integer + Directus M2O + FK,
-- confirmed-by pair stamped by the games.items.update hook / the claim endpoint).
--
-- escorer_paper_backup: the club rule is that at a team's FIRST e-scored game a
-- second person still keeps the paper scoresheet; after that eScorer + Täfeler
-- are enough. "First" = the earliest not-cancelled game of the same kscw_team
-- that has an eScorer. The trigger below keeps the flag right on every write
-- path, so the app, the endpoints and SQL all read one boolean instead of each
-- re-deriving it. Backend-owned: never in GAME_WRITE_FIELDS.
--
-- Schema-only + idempotent. games.read is ['*'].

BEGIN;

ALTER TABLE games ADD COLUMN IF NOT EXISTS escorer_member integer;
ALTER TABLE games ADD COLUMN IF NOT EXISTS escorer_confirmed_by_name varchar(255);
ALTER TABLE games ADD COLUMN IF NOT EXISTS escorer_confirmed_at timestamptz;
ALTER TABLE games ADD COLUMN IF NOT EXISTS escorer_paper_backup boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN games.escorer_member IS 'eScorer (OpenVolley on a tablet). Needs scorer_vb + escorer_trained. No duty team.';
COMMENT ON COLUMN games.escorer_paper_backup IS 'First e-scored game of this kscw_team: a paper scorer is still required. Set by trg_games_escorer_paper_backup.';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'games_escorer_member_foreign' AND conrelid = 'games'::regclass
  ) THEN
    ALTER TABLE games ADD CONSTRAINT games_escorer_member_foreign
      FOREIGN KEY (escorer_member) REFERENCES members(id) ON DELETE SET NULL;
  END IF;
END $$;

INSERT INTO directus_fields (collection, field, special, interface, display, sort, hidden, note)
SELECT 'games', v.field, v.special, v.interface, v.display, v.sort, false, v.note
FROM (VALUES
  ('escorer_member',            'm2o',          'select-dropdown-m2o', 'related-values', 36,  'eScorer, the person (migration 466).'),
  ('escorer_confirmed_by_name', NULL,           'input',               NULL,             144, 'Per-duty confirmation actor (system-set by hook; shown to admins).'),
  ('escorer_confirmed_at',      NULL,           'datetime',            NULL,             145, 'Per-duty confirmation time (system-set by hook; shown to admins).'),
  ('escorer_paper_backup',      'cast-boolean', 'boolean',             NULL,             146, 'First e-scored game of the team: paper scorer still required (system-set by trigger).')
) AS v(field, special, interface, display, sort, note)
WHERE NOT EXISTS (
  SELECT 1 FROM directus_fields df WHERE df.collection = 'games' AND df.field = v.field
);

INSERT INTO directus_relations (many_collection, many_field, one_collection, one_deselect_action)
SELECT 'games', 'escorer_member', 'members', 'nullify'
WHERE NOT EXISTS (
  SELECT 1 FROM directus_relations dr WHERE dr.many_collection = 'games' AND dr.many_field = 'escorer_member'
);

CREATE OR REPLACE FUNCTION kscw_games_escorer_paper_backup() RETURNS trigger
  LANGUAGE plpgsql SET search_path TO 'public' AS $$
DECLARE
  v_teams integer[] := ARRAY[]::integer[];
BEGIN
  IF TG_OP <> 'INSERT' AND OLD.escorer_member IS NOT NULL THEN v_teams := v_teams || OLD.kscw_team; END IF;
  IF TG_OP <> 'DELETE' AND NEW.escorer_member IS NOT NULL THEN v_teams := v_teams || NEW.kscw_team; END IF;
  IF cardinality(v_teams) > 0 THEN
    -- Sets escorer_paper_backup only, which is not in this trigger's column list.
    UPDATE games g SET escorer_paper_backup = x.first
      FROM (
        SELECT c.id,
               c.escorer_member IS NOT NULL AND c.status IS DISTINCT FROM 'cancelled' AND NOT EXISTS (
                 SELECT 1 FROM games e
                  WHERE e.kscw_team = c.kscw_team AND e.escorer_member IS NOT NULL AND e.id <> c.id
                    AND e.status IS DISTINCT FROM 'cancelled'
                    AND (e.date, COALESCE(e.time, '00:00'), e.id) < (c.date, COALESCE(c.time, '00:00'), c.id)
               ) AS first
          FROM games c WHERE c.kscw_team = ANY (v_teams)
      ) x
     WHERE g.id = x.id AND g.escorer_paper_backup IS DISTINCT FROM x.first;
  END IF;
  RETURN NULL;
END $$;

DROP TRIGGER IF EXISTS trg_games_escorer_paper_backup ON games;
CREATE TRIGGER trg_games_escorer_paper_backup
  AFTER INSERT OR DELETE OR UPDATE OF escorer_member, date, "time", kscw_team, status ON games
  FOR EACH ROW EXECUTE FUNCTION kscw_games_escorer_paper_backup();

COMMIT;
