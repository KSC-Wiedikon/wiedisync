-- Migration 469: an RSVP reconciles its own participation_visibility rows, not all of them.
--
-- Every insert / update / delete on `participations` that touched a game answer or a
-- coach's / TR's answer rebuilt the whole table from participation_visibility_expected
-- (341, 429). 341 chose that at 429 rows and ~15 ms. On 26.12.2026 prod holds 28,964
-- rows and the view alone reads 82.6k buffers in ~50 ms, inside the transaction of
-- whoever taps "Yes"; the pair index had 146.7M scans, more than all other indexes of
-- the RSVP tables together.
--
-- Still NO DELTA LOGIC (see 341): the rule stays participation_visibility_expected, and
-- the same reconcile runs against it, only filtered to the participations that changed.
-- That is complete, because every row the view yields carries the id of the ONE
-- `participations` row it came from, so changing an answer can only change the
-- visibility of that answer. Changes to rosters, staff, teams, games, trainings, guests
-- and members keep the full refresh, and the 04:20 drift check keeps verifying and
-- healing the whole table.
--
-- An UPDATE that leaves (member, activity_type, activity_id) alone, e.g. Yes → No or a
-- note, cannot change who may read the row, so it reconciles nothing.
--
-- Schema-only + idempotent. Changes no visibility rule and no permission.

BEGIN;

CREATE OR REPLACE FUNCTION refresh_participation_visibility(p_participations integer[])
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  WITH e AS MATERIALIZED (
    SELECT participation, viewer_user FROM participation_visibility_expected
     WHERE participation = ANY (p_participations)
  ), gone AS (
    DELETE FROM participation_visibility a
     WHERE a.participation = ANY (p_participations)
       AND NOT EXISTS (SELECT 1 FROM e
                        WHERE e.participation = a.participation AND e.viewer_user = a.viewer_user)
  )
  INSERT INTO participation_visibility (participation, viewer_user)
  SELECT e.participation, e.viewer_user FROM e
   WHERE NOT EXISTS (SELECT 1 FROM participation_visibility a
                      WHERE a.participation = e.participation AND a.viewer_user = e.viewer_user)
  ON CONFLICT DO NOTHING;
END $$;

CREATE OR REPLACE FUNCTION kscw_pv_refresh_participations()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE ids integer[];
BEGIN
  -- Same relevance test as 429: a game answer, or any answer of a coach / TR.
  IF TG_OP = 'INSERT' THEN
    SELECT array_agg(r.id) INTO ids FROM new_rows r
     WHERE r.activity_type = 'game'
        OR EXISTS (SELECT 1 FROM teams_coaches tc WHERE tc.members_id = r.member)
        OR EXISTS (SELECT 1 FROM teams_responsibles tr WHERE tr.members_id = r.member);
  ELSIF TG_OP = 'DELETE' THEN
    SELECT array_agg(r.id) INTO ids FROM old_rows r
     WHERE r.activity_type = 'game'
        OR EXISTS (SELECT 1 FROM teams_coaches tc WHERE tc.members_id = r.member)
        OR EXISTS (SELECT 1 FROM teams_responsibles tr WHERE tr.members_id = r.member);
  ELSE
    -- Both sides of every row whose identity moved; EXCEPT compares NULL-safely.
    SELECT array_agg(DISTINCT r.id) INTO ids
      FROM ((SELECT id, member, activity_type, activity_id FROM new_rows
             EXCEPT
             SELECT id, member, activity_type, activity_id FROM old_rows)
            UNION ALL
            (SELECT id, member, activity_type, activity_id FROM old_rows
             EXCEPT
             SELECT id, member, activity_type, activity_id FROM new_rows)) r
     WHERE r.activity_type = 'game'
        OR EXISTS (SELECT 1 FROM teams_coaches tc WHERE tc.members_id = r.member)
        OR EXISTS (SELECT 1 FROM teams_responsibles tr WHERE tr.members_id = r.member);
  END IF;

  IF ids IS NOT NULL THEN
    PERFORM refresh_participation_visibility(ids);
  END IF;
  RETURN NULL;
END $$;

COMMIT;
