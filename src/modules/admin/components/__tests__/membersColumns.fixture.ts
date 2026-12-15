// src/modules/admin/components/__tests__/membersColumns.fixture.ts
//
// The exact column list of `members` on PROD, in ordinal order, read from
// information_schema on 2026-08-06 (100 columns), + the five fee-override
// columns from migrations 299/300 (105), + the four licence-status columns
// from migration 301 (109), + later single-column migrations, + the two
// hand-linked VIS columns from migration 312, which shipped unclassified and
// were only given a schema entry on 2026-08-14, + migration 335's
// `deactivated_at`, minus the seven messaging columns dropped with the feature
// on 2026-09-15 (111), minus `nationalitaet` dropped by migration 418 (110),
// + the three email-reminder columns of migration 442 (113), + the weekly
// overview switch of migration 443 (114):
//
//   ssh kscw-server "sudo docker exec kscw-postgres psql -U supabase_admin -d postgres \
//     -At -c \"select column_name from information_schema.columns \
//     where table_name='members' order by ordinal_position\""
//
// memberFieldSchema.test.ts asserts MEMBER_FIELDS covers exactly this list, so
// a migration that adds a column fails the unit suite until the column is given
// a group, a label and (if it is machine-written) a provenance string. That is
// the whole point: a column nobody classified is a column the Data Explorer
// would render as an anonymous text box.
//
// Re-run the query above and update this file in the SAME commit as the
// migration that changes the table.

export const MEMBERS_COLUMNS: string[] = [
  'id',
  'email',
  'first_name',
  'last_name',
  'phone',
  'license_nr',
  'number',
  'position',
  'photo',
  'role',
  'kscw_membership_active',
  'birthdate',
  'coach_approved_team',
  'language',
  'hide_phone',
  'birthdate_visibility',
  'website_visible',
  'wiedisync_active',
  'shell',
  'shell_expires',
  'shell_reminder_sent',
  'requested_team',
  'user',
  'date_created',
  'date_updated',
  'is_scheduler',
  'address',
  'postal_code',
  'city',
  'salutation',
  'ahv_number',
  'fee_category',
  'register_status',
  'joined_on',
  'left_on',
  'licence_category',
  'licence_activated',
  'licence_validated',
  'vm_email',
  'sex',
  'last_online_at',
  'hide_email',
  'scorer_vb',
  'referee_vb',
  'otr1_bb',
  'otr2_bb',
  'referee_bb',
  'auto_confirm_trainings',
  'auto_confirm_games',
  'auto_confirm_events',
  'website_name_private',
  'iban',
  'ical_token',
  'billing_different',
  'billing_name',
  'billing_email',
  'billing_address',
  'billing_postal_code',
  'billing_city',
  'billing_phone',
  'cantonal_school',
  'club_section',
  'dues_paid',
  'dues_paid_season',
  'dues_paid_at',
  'billing_iban',
  'iban_confirmed',
  'never_dun',
  'email_notify_registrations',
  'email_notify_join_requests',
  'email_notify_form_submissions',
  'email_notify_announcements',
  'email_notify_events',
  'clubdesk_id',
  'clubdesk_push_pending',
  'clubdesk_push_changes',
  'clubdesk_pushed_at',
  'uuid',
  'clubdesk_sync_exclude',
  'js_id',
  'e2ee_public_key',
  'e2ee_private_key',
  'e2ee_kdf_salt',
  'e2ee_key_created',
  'nickname',
  'nationality_codes',
  'federation_of_origin',
  'otn1_bb',
  'otn2_bb',
  'transfer_status',
  'transfer_done_at',
  'transfer_done_by_name',
  'transfer_note',
  'in_vis',
  'in_vis_checked_at',
  'vis_player_no',
  'profile_verified_at',
  'trainer_licences',
  // Migrations 299/300 — per-member fee overrides. `fee_surcharge_override` is
  // a nullable BOOLEAN (300 reshaped it from numeric); the two discount columns
  // are mutually exclusive (CHF or percent).
  'fee_base_override',
  'fee_surcharge_override',
  'fee_discount',
  'fee_discount_reason',
  'fee_discount_pct',
  // Migration 301 — licence-ordering workflow. Staff-written, own-readable.
  'licence_status',
  'licence_status_season',
  'licence_status_updated_at',
  'licence_status_by_name',
  'escorer_trained',
  'escorer_trained_at',
  // Migration 312 — hand-linking a member to a FIVB VIS player number, for the
  // people name matching cannot reach. These two shipped without a
  // memberFieldSchema entry, so the explorer rendered them under its "Unmapped
  // column" warning until 2026-08-14.
  'vis_player_no_manual',
  'vis_manual_vis_name',
  // Migration 335 — when the club membership was last switched off, so a
  // retention period for an ex-member has a start date. Trigger-owned.
  'deactivated_at',
  // Migration 442 — email reminders: two default-on switches and the lead time
  // of the activity reminder. Member-edited in Profile → Email notifications.
  'email_notify_rsvp_reminders',
  'email_notify_activity_reminders',
  'activity_reminder_lead_minutes',
  // Migration 443 — the Sunday overview email switch (default on).
  'email_notify_weekly_digest',
]
