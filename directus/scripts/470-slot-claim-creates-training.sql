-- Migration 470: claiming a hall slot creates the team's training.
--
-- A claim only reserved the hall. The coach had to add the training by hand
-- afterwards and nothing said so, so the first claim ever made (29.12.2026) left
-- a team with a hall and nothing to answer Yes / No / Maybe to.
--
-- Now claim and training live together, on every write path:
--   claim created           → training created in the same transaction, with the
--                             team's own defaults, linked by slot_claims.training
--   claim revoked           → training cancelled (also when the original team
--                             reinstates its training, trg_trainings_revoke_claims)
--   training cancelled      → claim revoked, so the hall is free for others again
--   training reinstated     → claim active again, if nobody took the slot meanwhile
--   training deleted, or moved to another day / hall → claim revoked and unlinked
--
-- No training is created when the team already has one overlapping that time, or a
-- trial that day (trg_trainings_trial_transform would discard the new row): the
-- claim then only adds the hall, as before.
--
-- respond_by and the "training created" notification come from the existing
-- triggers on `trainings`; the absence / auto-confirm RSVPs from the
-- slot_claims.items.create hook in kscw-hooks.
--
-- Schema + backfill, idempotent. slot_claims.read is ['*'].

BEGIN;

ALTER TABLE slot_claims ADD COLUMN IF NOT EXISTS training integer;
COMMENT ON COLUMN slot_claims.training IS 'The training this claim created. Set only by trg_slot_claims_create_training.';
CREATE INDEX IF NOT EXISTS slot_claims_training_index ON slot_claims (training);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'slot_claims_training_foreign' AND conrelid = 'slot_claims'::regclass
  ) THEN
    ALTER TABLE slot_claims ADD CONSTRAINT slot_claims_training_foreign
      FOREIGN KEY (training) REFERENCES trainings(id) ON DELETE SET NULL;
  END IF;
END $$;

INSERT INTO directus_fields (collection, field, special, interface, display, readonly, hidden, note)
SELECT 'slot_claims', 'training', 'm2o', 'select-dropdown-m2o', 'related-values', true, false,
       'Training created by this claim (migration 470, system-set by trigger).'
WHERE NOT EXISTS (
  SELECT 1 FROM directus_fields WHERE collection = 'slot_claims' AND field = 'training'
);

INSERT INTO directus_relations (many_collection, many_field, one_collection, one_deselect_action)
SELECT 'slot_claims', 'training', 'trainings', 'nullify'
WHERE NOT EXISTS (
  SELECT 1 FROM directus_relations WHERE many_collection = 'slot_claims' AND many_field = 'training'
);

-- Same checks as before, but an UPDATE that leaves the date alone may touch a past
-- claim: deleting an old training now nulls slot_claims.training, and refusing that
-- write would have refused the delete.
CREATE OR REPLACE FUNCTION trg_slot_claims_validate() RETURNS trigger
  LANGUAGE plpgsql SET search_path TO 'public' AS $$
BEGIN
  IF NEW.date IS NULL THEN
    RAISE EXCEPTION 'A slot claim requires a date';
  END IF;
  IF NEW.date < CURRENT_DATE AND (TG_OP = 'INSERT' OR NEW.date IS DISTINCT FROM OLD.date) THEN
    RAISE EXCEPTION 'Cannot claim slots in the past';
  END IF;
  IF NEW.status = 'active' AND EXISTS (
    SELECT 1 FROM slot_claims
    WHERE hall_slot = NEW.hall_slot AND date = NEW.date AND status = 'active'
      AND id IS DISTINCT FROM NEW.id
  ) THEN
    RAISE EXCEPTION 'This slot is already claimed for this date';
  END IF;
  RETURN NEW;
END $$;

-- Creates the training for a claim and returns its id, NULL when there is nothing
-- to create.
CREATE OR REPLACE FUNCTION kscw_create_claim_training(c slot_claims) RETURNS integer
  LANGUAGE plpgsql SET search_path TO 'public' AS $$
DECLARE
  v_id integer;
BEGIN
  INSERT INTO trainings (team, date, start_time, end_time, hall, date_created,
                         min_participants, auto_cancel_on_min, require_note_if_absent)
  SELECT t.id, c.date, c.start_time, c.end_time, c.hall, now(),
         -- Junk in the JSON means "no minimum", not "no claim" (as in 322).
         CASE WHEN t.features_enabled->>'training_min_participants' ~ '^[0-9]{1,4}$'
              THEN NULLIF((t.features_enabled->>'training_min_participants')::int, 0) END,
         COALESCE(t.features_enabled->>'training_auto_cancel_on_min' = 'true', false),
         COALESCE(t.features_enabled->>'training_require_note_if_absent' = 'true', false)
    FROM teams t
   WHERE t.id = c.claimed_by_team
     AND c.start_time IS NOT NULL AND c.end_time IS NOT NULL
     AND NOT EXISTS (
       SELECT 1 FROM trainings o
        WHERE o.team = t.id AND o.date = c.date AND NOT o.cancelled
          AND (o.is_trial OR (o.start_time < c.end_time AND o.end_time > c.start_time))
     )
  RETURNING id INTO v_id;
  RETURN v_id;
END $$;

-- hall_slot stays NULL on the new training: that row belongs to the original team's
-- slot, whose own (cancelled) training already holds (hall_slot, date).
CREATE OR REPLACE FUNCTION trg_slot_claims_create_training() RETURNS trigger
  LANGUAGE plpgsql SET search_path TO 'public' AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.training := CASE WHEN NEW.status = 'active' THEN kscw_create_claim_training(NEW) END;
  ELSIF NEW.training IS NOT NULL THEN
    -- A client could otherwise link another team's training and cancel it by
    -- revoking its own claim. Clearing the link stays allowed (FK, unlink below).
    NEW.training := OLD.training;
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION trg_slot_claims_cancel_training() RETURNS trigger
  LANGUAGE plpgsql SET search_path TO 'public' AS $$
BEGIN
  UPDATE trainings SET cancelled = true
   WHERE id = NEW.training AND NOT cancelled AND date >= CURRENT_DATE;
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION trg_trainings_sync_claim() RETURNS trigger
  LANGUAGE plpgsql SET search_path TO 'public' AS $$
BEGIN
  IF TG_OP = 'DELETE' OR NEW.date IS DISTINCT FROM OLD.date OR NEW.hall IS DISTINCT FROM OLD.hall THEN
    UPDATE slot_claims SET status = 'revoked', training = NULL WHERE training = OLD.id;
  ELSIF NEW.cancelled AND NOT OLD.cancelled THEN
    UPDATE slot_claims SET status = 'revoked' WHERE training = NEW.id AND status = 'active';
  ELSIF OLD.cancelled AND NOT NEW.cancelled AND NEW.date >= CURRENT_DATE THEN
    UPDATE slot_claims c SET status = 'active'
     WHERE c.training = NEW.id AND c.status = 'revoked'
       AND NOT EXISTS (SELECT 1 FROM slot_claims o
                        WHERE o.hall_slot = c.hall_slot AND o.date = c.date AND o.status = 'active')
       AND NOT EXISTS (SELECT 1 FROM trainings t
                        WHERE t.hall_slot = c.hall_slot AND t.date = c.date AND NOT t.cancelled);
  END IF;
  RETURN OLD;  -- BEFORE DELETE needs a row back; ignored AFTER UPDATE
END $$;

DROP TRIGGER IF EXISTS trg_slot_claims_create_training ON slot_claims;

-- Claims made before this migration (one on prod). Before the trigger exists, which
-- would put the old link back.
UPDATE slot_claims SET training = kscw_create_claim_training(slot_claims)
 WHERE status = 'active' AND training IS NULL AND date >= CURRENT_DATE;

CREATE TRIGGER trg_slot_claims_create_training BEFORE INSERT OR UPDATE ON slot_claims
  FOR EACH ROW EXECUTE FUNCTION trg_slot_claims_create_training();

DROP TRIGGER IF EXISTS trg_slot_claims_cancel_training ON slot_claims;
CREATE TRIGGER trg_slot_claims_cancel_training AFTER UPDATE ON slot_claims
  FOR EACH ROW WHEN (OLD.status = 'active' AND NEW.status IS DISTINCT FROM 'active' AND NEW.training IS NOT NULL)
  EXECUTE FUNCTION trg_slot_claims_cancel_training();

DROP TRIGGER IF EXISTS trg_trainings_sync_claim ON trainings;
CREATE TRIGGER trg_trainings_sync_claim AFTER UPDATE OF cancelled, date, hall ON trainings
  FOR EACH ROW EXECUTE FUNCTION trg_trainings_sync_claim();
DROP TRIGGER IF EXISTS trg_trainings_sync_claim_delete ON trainings;
CREATE TRIGGER trg_trainings_sync_claim_delete BEFORE DELETE ON trainings
  FOR EACH ROW EXECUTE FUNCTION trg_trainings_sync_claim();

COMMIT;
