-- Migration 462: mailbox drafts.
--
-- The composer in every mailbox (club, Spielplanung VB/BB, VIS) kept its text
-- only in page memory: closing the dialog, a reload or going offline lost it.
-- The frontend now autosaves each draft to the browser first (works offline)
-- and pushes it here when it can, so a draft also opens on another device.
--
-- One row per draft, shared by everyone who can open that account's mailbox
-- (same desk, same drafts). `id` is a client-made UUID so a draft written
-- offline upserts idempotently once the device is back online. `data` is the
-- composer state (to/cc/bcc/subject/html, group filters, attachment NAMES —
-- file bytes never leave the browser). `updated_at` is the edit time on the
-- author's device: the endpoint keeps the newest edit, so an old offline copy
-- cannot overwrite a later edit from another device.
--
-- Schema-only + idempotent. Item permissions: none — like scheduling_emails
-- the endpoint IS the gate (authForAccount in scheduling-mailbox.js).

BEGIN;

CREATE TABLE IF NOT EXISTS public.mailbox_drafts (
  id               uuid PRIMARY KEY,
  account          text NOT NULL CHECK (account IN ('volleyball', 'basketball', 'admin', 'vis_transfers')),
  data             jsonb NOT NULL,
  updated_at       timestamptz NOT NULL DEFAULT now(),
  updated_by       integer REFERENCES public.members(id) ON DELETE SET NULL,
  updated_by_name  text
);

CREATE INDEX IF NOT EXISTS mailbox_drafts_account_idx
  ON public.mailbox_drafts (account, updated_at DESC);

COMMENT ON TABLE public.mailbox_drafts IS
  'Unsent mailbox drafts (migration 462), shared per mailbox account. Written only by the /mailbox/drafts endpoints; deleted when the draft is sent or discarded.';

COMMIT;
