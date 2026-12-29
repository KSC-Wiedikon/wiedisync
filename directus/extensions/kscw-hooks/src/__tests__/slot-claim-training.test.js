/**
 * Claim ↔ training (migration 470). The rule is SQL, so this runs the migration
 * file itself and needs a Postgres; set SLOT_CLAIM_TEST_PG to a running container:
 *   docker run -d --rm --name slot-claim-pg -e POSTGRES_PASSWORD=x postgres:17
 *   SLOT_CLAIM_TEST_PG=slot-claim-pg npx vitest run directus/extensions/kscw-hooks/src/__tests__/slot-claim-training.test.js
 */
import { describe, it, expect, beforeEach } from 'vitest'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

const PG = process.env.SLOT_CLAIM_TEST_PG
const MIGRATION = PG && readFileSync(new URL('../../../../scripts/470-slot-claim-creates-training.sql', import.meta.url), 'utf8')

const psql = (sql, ...flags) => execFileSync(
  'docker', ['exec', '-i', PG, 'psql', '-U', 'postgres', '-X', '-q', '-v', 'ON_ERROR_STOP=1', ...flags],
  { input: sql, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] },
)
const rows = (sql) => JSON.parse(psql(`SELECT COALESCE(json_agg(r), '[]') FROM (${sql}) r`, '-At'))

const OWNER = 1
const CLAIMER = 2
const DAY = 'CURRENT_DATE + 7'
const claim = (team = CLAIMER, extra = '') => psql(`
  INSERT INTO slot_claims (date, start_time, end_time, hall_slot, hall, claimed_by_team, status, freed_reason ${extra && ', training'})
  VALUES (${DAY}, '18:00', '19:30', 72, 3, ${team}, 'active', 'cancelled_training' ${extra && `, ${extra}`})`)
const claims = () => rows('SELECT status, training FROM slot_claims ORDER BY id')
const claimerTrainings = () => rows(`SELECT id, cancelled FROM trainings WHERE team = ${CLAIMER} ORDER BY id`)

describe.skipIf(!PG)('slot claim creates a training', () => {
  beforeEach(() => {
    psql(`
      DROP SCHEMA public CASCADE; CREATE SCHEMA public;
      CREATE TABLE directus_fields (collection text, field text, special text, interface text, display text, readonly boolean, hidden boolean, note text);
      CREATE TABLE directus_relations (many_collection text, many_field text, one_collection text, one_deselect_action text);
      CREATE TABLE teams (id int PRIMARY KEY, features_enabled json);
      CREATE TABLE trainings (id serial PRIMARY KEY, team int, date date, start_time time, end_time time, hall int, hall_slot int,
        cancelled boolean NOT NULL DEFAULT false, is_trial boolean NOT NULL DEFAULT false, date_created timestamptz,
        min_participants int, auto_cancel_on_min boolean NOT NULL DEFAULT false, require_note_if_absent boolean NOT NULL DEFAULT false);
      CREATE TABLE slot_claims (id serial PRIMARY KEY, date date, start_time time, end_time time, freed_reason text, status text,
        hall_slot int, hall int, claimed_by_team int);
      CREATE FUNCTION trg_slot_claims_validate() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN RETURN NEW; END';
      CREATE TRIGGER trg_slot_claims_validate BEFORE INSERT OR UPDATE ON slot_claims FOR EACH ROW EXECUTE FUNCTION trg_slot_claims_validate();
      -- As on prod (SCHEMA.sql): reinstating the original training revokes the claim.
      CREATE FUNCTION trg_trainings_revoke_claims() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF OLD.cancelled = true AND NEW.cancelled = false AND NEW.hall_slot IS NOT NULL THEN
          UPDATE slot_claims SET status = 'revoked'
          WHERE hall_slot = NEW.hall_slot AND date = NEW.date AND freed_reason = 'cancelled_training' AND status = 'active';
        END IF;
        RETURN NEW;
      END $$;
      CREATE TRIGGER trg_trainings_revoke_claims AFTER UPDATE ON trainings FOR EACH ROW EXECUTE FUNCTION trg_trainings_revoke_claims();
      INSERT INTO teams VALUES (${OWNER}, NULL),
        (${CLAIMER}, '{"training_min_participants": 6, "training_auto_cancel_on_min": true, "training_require_note_if_absent": "junk"}');
      INSERT INTO trainings (id, team, date, start_time, end_time, hall, hall_slot, cancelled)
        VALUES (1, ${OWNER}, ${DAY}, '18:00', '19:30', 3, 72, true);
      SELECT setval('trainings_id_seq', 10);
    `)
    psql(MIGRATION)
  })

  it('creates it with the team defaults and links it', () => {
    claim()
    expect(rows(`SELECT left(start_time::text, 5) s, left(end_time::text, 5) e, hall, hall_slot, cancelled,
      min_participants, auto_cancel_on_min, require_note_if_absent, date = ${DAY} AS same_day FROM trainings WHERE team = ${CLAIMER}`))
      .toEqual([{ s: '18:00', e: '19:30', hall: 3, hall_slot: null, cancelled: false,
        min_participants: 6, auto_cancel_on_min: true, require_note_if_absent: false, same_day: true }])
    expect(claims()).toEqual([{ status: 'active', training: claimerTrainings()[0].id }])
  })

  it('creates none when the team already trains then, or has a trial that day', () => {
    for (const [start, end, trial] of [['19:00', '20:30', false], ['08:00', '09:00', true]]) {
      psql(`DELETE FROM slot_claims; DELETE FROM trainings WHERE team = ${CLAIMER};
        INSERT INTO trainings (team, date, start_time, end_time, is_trial) VALUES (${CLAIMER}, ${DAY}, '${start}', '${end}', ${trial})`)
      claim()
      expect(claimerTrainings()).toHaveLength(1)
      expect(claims()).toEqual([{ status: 'active', training: null }])
    }
  })

  it('cancels the training when the claim is released or the original team is back', () => {
    for (const release of ["UPDATE slot_claims SET status = 'revoked'", 'UPDATE trainings SET cancelled = false WHERE id = 1']) {
      psql(`DELETE FROM slot_claims; DELETE FROM trainings WHERE team = ${CLAIMER}; UPDATE trainings SET cancelled = true WHERE id = 1`)
      claim()
      psql(release)
      expect(claims()).toMatchObject([{ status: 'revoked' }])
      expect(claimerTrainings()).toMatchObject([{ cancelled: true }])
    }
  })

  it('frees the hall when the training is cancelled and takes it back when reinstated', () => {
    claim()
    psql(`UPDATE trainings SET cancelled = true WHERE team = ${CLAIMER}`)
    expect(claims()).toMatchObject([{ status: 'revoked' }])
    psql(`UPDATE trainings SET cancelled = false WHERE team = ${CLAIMER}`)
    expect(claims()).toMatchObject([{ status: 'active' }])

    // The original team took the slot back meanwhile: it stays theirs.
    psql('UPDATE trainings SET cancelled = false WHERE id = 1')
    psql(`UPDATE trainings SET cancelled = false WHERE team = ${CLAIMER}`)
    expect(claims()).toMatchObject([{ status: 'revoked' }])
  })

  it('frees the hall when the training is deleted or moved, without cancelling it', () => {
    claim()
    psql(`UPDATE trainings SET hall = 5 WHERE team = ${CLAIMER}`)
    expect(claims()).toEqual([{ status: 'revoked', training: null }])
    expect(claimerTrainings()).toMatchObject([{ cancelled: false }])

    psql(`DELETE FROM trainings WHERE team = ${CLAIMER}`)
    claim()
    psql(`DELETE FROM trainings WHERE team = ${CLAIMER}`)
    expect(claimerTrainings()).toEqual([])
    expect(claims()).toEqual([{ status: 'revoked', training: null }, { status: 'revoked', training: null }])
  })

  it('never lets a claim point at another training', () => {
    claim(CLAIMER, '1')
    const own = claimerTrainings()[0].id
    psql("UPDATE slot_claims SET training = 1, status = 'revoked'")
    expect(claims()).toEqual([{ status: 'revoked', training: own }])
  })

  it('lets a past training be deleted', () => {
    claim()
    psql(`ALTER TABLE slot_claims DISABLE TRIGGER USER; ALTER TABLE trainings DISABLE TRIGGER USER;
      UPDATE slot_claims SET date = CURRENT_DATE - 7; UPDATE trainings SET date = CURRENT_DATE - 7 WHERE team = ${CLAIMER};
      ALTER TABLE slot_claims ENABLE TRIGGER USER; ALTER TABLE trainings ENABLE TRIGGER USER;`)
    psql(`DELETE FROM trainings WHERE team = ${CLAIMER}`)
    expect(claimerTrainings()).toEqual([])
  })

  it('fills in claims made before the migration, once', () => {
    psql(`ALTER TABLE slot_claims DISABLE TRIGGER trg_slot_claims_create_training`)
    claim()
    expect(claims()).toEqual([{ status: 'active', training: null }])
    psql(MIGRATION)
    psql(MIGRATION)
    expect(claimerTrainings()).toHaveLength(1)
    expect(claims()).toEqual([{ status: 'active', training: claimerTrainings()[0].id }])
  })
})
