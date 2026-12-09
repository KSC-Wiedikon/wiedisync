-- Migration 460: basketball officials' licences checked against Basketplan (2026-12-09)
--
-- Schema-only. kscw-endpoints/src/bp-officials.js reads each basketball member's
-- Basketplan person page every week (OTR 1/2, OTN 1/2 "since" dates) and stages
-- every difference with members.otr1_bb/otr2_bb/otn1_bb/otn2_bb here. Nothing
-- reaches `members` until an admin accepts it on Data health.
--
--   members.basketplan_person_id — Basketplan's person id, cached once the name on
--     the Basketplan page matched ours, so later runs read the page directly.
--   basketplan_official_proposals — one row per (member, licence) difference.
--     pending → accepted (written into members) or refused (never asked again for
--     the same value). Endpoint-only table: no Directus collection, no permissions.

BEGIN;

ALTER TABLE members ADD COLUMN IF NOT EXISTS basketplan_person_id integer;

CREATE TABLE IF NOT EXISTS basketplan_official_proposals (
  id               bigserial PRIMARY KEY,
  member_id        integer NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  field            varchar(16) NOT NULL CHECK (field IN ('otr1_bb', 'otr2_bb', 'otn1_bb', 'otn2_bb')),
  proposed_value   boolean NOT NULL,
  since            date,
  last_scored_at   date,
  status           varchar(16) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'refused')),
  detected_at      timestamptz NOT NULL DEFAULT now(),
  decided_at       timestamptz,
  decided_by_name  varchar(255),
  decided_by_email varchar(255)
);

CREATE UNIQUE INDEX IF NOT EXISTS basketplan_official_proposals_pending_uq
  ON basketplan_official_proposals (member_id, field) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS basketplan_official_proposals_status_idx
  ON basketplan_official_proposals (status, member_id);

COMMIT;
