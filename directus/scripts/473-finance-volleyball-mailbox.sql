-- Migration 473: finance@volleyball.kscw.ch as a mailbox in the app (see 471).
--
-- Item permissions: none — the endpoint is the gate (mailboxAccountAllowed).
-- The password is entered in the Emails Garage, never here. Idempotent.

BEGIN;

ALTER TABLE public.scheduling_emails DROP CONSTRAINT IF EXISTS scheduling_emails_account_check;
ALTER TABLE public.scheduling_emails ADD CONSTRAINT scheduling_emails_account_check
  CHECK (account IN ('volleyball', 'basketball', 'admin', 'vis_transfers', 'board', 'finance', 'contact_volleyball', 'scorer', 'contact_basketball', 'waitlist', 'finance_basketball', 'finance_volleyball'));

ALTER TABLE public.mailbox_drafts DROP CONSTRAINT IF EXISTS mailbox_drafts_account_check;
ALTER TABLE public.mailbox_drafts ADD CONSTRAINT mailbox_drafts_account_check
  CHECK (account IN ('volleyball', 'basketball', 'admin', 'vis_transfers', 'board', 'finance', 'contact_volleyball', 'scorer', 'contact_basketball', 'waitlist', 'finance_basketball', 'finance_volleyball'));

INSERT INTO public.email_accounts (address, label, sport, provider, notes, migadu_managed, is_active, sort, sends_via, broad_audience, reach_note)
VALUES
  ('finance@volleyball.kscw.ch', 'Volleyball finance', 'volleyball', 'migadu',
   'Volleyball finance. Read in-app under Admin → Mailbox (treasurer and club admins).', true, true, 54, 'ses', true,
   'The treasurer can send group mail from it to the whole club.')
ON CONFLICT (lower(address)) DO NOTHING;

COMMIT;
