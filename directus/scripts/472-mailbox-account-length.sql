-- Migration 472: room for the longer mailbox keys of migration 471.
--
-- scheduling_emails.account was varchar(16); 'contact_volleyball',
-- 'contact_basketball' and 'finance_basketball' have 18 characters, so every
-- mail of those boxes failed to import ("value too long"), on each sync run.
-- mailbox_drafts.account is text already.
--
-- Schema-only, idempotent (widening a varchar rewrites nothing).

BEGIN;
ALTER TABLE public.scheduling_emails ALTER COLUMN account TYPE varchar(40);
COMMIT;
