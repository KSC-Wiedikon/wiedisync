-- Migration 468: plain (activity_type, activity_id) index on participations.
--
-- The two unique indexes that start with (activity_type, activity_id, member) are
-- PARTIAL (session_id IS NULL / IS NOT NULL). Postgres only uses a partial index
-- when the query repeats its predicate, so every read of "all answers to this
-- activity / these activities" that does not mention session_id fell back to a
-- sequential scan of the whole table: the games / trainings / events lists, the
-- roster and counts reads, and the hook SQL that joins `p.activity_type = ... AND
-- p.activity_id = ...::text` without a member. Measured on prod 26.12.2026
-- (stats since 22.12.): 260,876 sequential scans of 18.6k rows (4.3 billion rows
-- read), `Seq Scan ... cost=778` for an `activity_id IN (...)` read.
--
-- A plain index on the same two columns is not a duplicate of those prefixes (they
-- cannot serve these queries). On a table of the same shape and size the plan goes
-- from cost 476 to 91 for 5 activity ids and from 407 to 28 for one.
--
-- Schema-only + idempotent. 18.6k rows: the build holds the write lock for
-- milliseconds, so no CONCURRENTLY (the runner applies a file in one transaction).

BEGIN;

CREATE INDEX IF NOT EXISTS participations_activity_idx
  ON public.participations (activity_type, activity_id);

COMMIT;
