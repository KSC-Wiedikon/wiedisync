-- Migration 471: every club mailbox in the app.
--
-- Adds the board, finance, contact, scorer and waitlist mailboxes to the account
-- CHECKs of scheduling_emails and mailbox_drafts (ACCOUNTS in scheduling-mailbox.js),
-- and lists the ones the Emails Garage did not have yet. Their passwords are entered
-- in the Emails Garage, never here.
--
-- Item permissions: none — the endpoint is the gate (mailboxAccountAllowed).
-- Idempotent.

BEGIN;

ALTER TABLE public.scheduling_emails DROP CONSTRAINT IF EXISTS scheduling_emails_account_check;
ALTER TABLE public.scheduling_emails ADD CONSTRAINT scheduling_emails_account_check
  CHECK (account IN ('volleyball', 'basketball', 'admin', 'vis_transfers', 'board', 'finance', 'contact_volleyball', 'scorer', 'contact_basketball', 'waitlist', 'finance_basketball'));

ALTER TABLE public.mailbox_drafts DROP CONSTRAINT IF EXISTS mailbox_drafts_account_check;
ALTER TABLE public.mailbox_drafts ADD CONSTRAINT mailbox_drafts_account_check
  CHECK (account IN ('volleyball', 'basketball', 'admin', 'vis_transfers', 'board', 'finance', 'contact_volleyball', 'scorer', 'contact_basketball', 'waitlist', 'finance_basketball'));

COMMENT ON COLUMN public.scheduling_emails.account IS
  'Mailbox partition key (migrations 144/222/267/471), one per entry of ACCOUNTS in scheduling-mailbox.js. Deduped per account by UNIQUE (account, message_id). NB this is an account key, not a sport.';

INSERT INTO public.email_accounts (address, label, sport, provider, notes, migadu_managed, is_active, sort, sends_via, broad_audience, reach_note)
VALUES
  ('board@mail.kscw.ch', 'Board', 'club', 'migadu',
   'Shared board mailbox. Read in-app under Admin → Mailbox.', true, true, 45, 'ses', true,
   'The board can send group mail from it to the whole club.'),
  ('contact@volleyball.kscw.ch', 'Volleyball contact', 'volleyball', 'migadu',
   'Contact form for volleyball. Read in-app under Admin → Mailbox.', true, true, 12, 'ses', false,
   'Volleyball admins can send group mail from it to the volleyball section.'),
  ('contact@basketball.kscw.ch', 'Basketball contact', 'basketball', 'migadu',
   'Contact form for basketball. Read in-app under Admin → Mailbox.', true, true, 22, 'ses', false,
   'Basketball admins can send group mail from it to the basketball section.'),
  ('finance@basketball.kscw.ch', 'Basketball finance', 'basketball', 'migadu',
   'Basketball finance. Read in-app under Admin → Mailbox (treasurer and club admins).', true, true, 55, 'ses', true,
   'The treasurer can send group mail from it to the whole club.')
ON CONFLICT (lower(address)) DO NOTHING;

COMMIT;
