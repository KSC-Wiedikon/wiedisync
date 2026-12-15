-- Migration 465: members.escorer_trained (+ escorer_trained_at) — who has been
-- trained on the OpenVolley eScoresheet. Together with scorer_vb ("has the
-- licence") it says who may use OpenVolley. Admin-written; members only read
-- their own. The date is stamped by the trigger below, so every write path
-- (Explorer grid, items API, SQL) keeps it right. Idempotent.
BEGIN;
ALTER TABLE members ADD COLUMN IF NOT EXISTS escorer_trained boolean NOT NULL DEFAULT false;
ALTER TABLE members ADD COLUMN IF NOT EXISTS escorer_trained_at date;
COMMENT ON COLUMN members.escorer_trained IS 'Trained on the OpenVolley eScoresheet. With scorer_vb = may use OpenVolley.';
CREATE OR REPLACE FUNCTION members_escorer_trained_at() RETURNS trigger AS $$
BEGIN
  IF NEW.escorer_trained AND (TG_OP = 'INSERT' OR NOT OLD.escorer_trained) THEN
    NEW.escorer_trained_at := COALESCE(NEW.escorer_trained_at, (now() AT TIME ZONE 'Europe/Zurich')::date);
  ELSIF NOT NEW.escorer_trained THEN
    NEW.escorer_trained_at := NULL;
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS trg_members_escorer_trained_at ON members;
CREATE TRIGGER trg_members_escorer_trained_at BEFORE INSERT OR UPDATE OF escorer_trained ON members
  FOR EACH ROW EXECUTE FUNCTION members_escorer_trained_at();
COMMIT;
