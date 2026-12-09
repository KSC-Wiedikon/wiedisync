/**
 * Unit tests for the sync-up push CSV builder (clubdesk-update.js) — the two-set
 * split introduced with migration 173: UPDATE rows carry contact fields only,
 * CREATE rows additionally carry Beitragskategorie + Eintritt + Gruppen.
 *
 * Primary invariants (legal-register safety):
 *   • UPDATE rows are [Id]-KEYED and NAME-LESS (2026-07-08, spike-proven:
 *     ClubDesk's import consumes a `[Id]` column as the record identity and
 *     touches only the columns present). Vorname/Nachname must NEVER appear in
 *     the update set — they would overwrite the register's legal names.
 *   • An UPDATE CSV must NEVER contain a category/groups column
 *     (ClubDesk-authoritative on existing contacts). The same spike proved an
 *     empty mapped cell is a no-op on import — the echo-back/blank-risk guards
 *     stay as defense-in-depth regardless.
 *   • CREATE rows carry the real wiedisync name and never an [Id] (an unknown
 *     [Id] hard-aborts ClubDesk's whole import).
 *
 * Hermetic — pure functions, no DB or network.
 */
import { describe, it, expect } from 'vitest'
import { buildPushCsv, registerCell, changedPushFields, CD_PUSH_CREATE_HEADERS, CD_LAND_DEFAULT, kantonsschuleCell, CD_KATEGORIE_MAP, CD_BEITRAG_MAP, feeBreakdown, registrationDutyFree, mapKategorie, deriveGruppen, deriveStatus, deriveMitgliederbeitrag, deriveOffiziellenLizenz, deriveSektion, deriveSchiedsrichter, federationCell, nationalityCell, nationalityPushCell, prependNationalityCode, gastCell, trainerLicenceCell, trainerLicenceDisplay, parseTrainerLicenceCell, parseTrainerLicenceCodes, PROPOSAL_COLUMNS, coerceProposalValue } from '../clubdesk-update.js'

const kacper = {
  first_name: 'Kacper', last_name: 'Krawczyński', email: 'k@example.com',
  phone: '+41 79 000 00 00', address: 'Weg 1', postal_code: '8003', city: 'Zürich',
  birthdate: '1999-03-15', sex: 'm', clubdesk_id: '1001283',
  fee_category: 'vb_employed', joined_on: '2026-06-27T18:22:00.000Z',
  gruppen: 'VB H1 (Spieler*in)', cd_status: 'Aktivmitglied',
}

describe('buildPushCsv (update set)', () => {
  it('is [Id]-keyed and name-less — 15 contact columns, 12 fill-only cells, the register triple, no groups', () => {
    const csv = buildPushCsv([kacper])
    const [header, row] = csv.trim().split('\n')
    // Beitragskategorie/Eintritt/Mitgliederbeitrag joined the UPDATE set
    // 2026-07-27 as FILL-ONLY extras at the END (after Gast) — ClubDesk's own
    // value always wins, so they can only ever fill an empty register cell.
    // Lizenznummer/Lizenzart followed the same day under the same rule.
    // Status/Austritt joined 2026-08-10 (migration 302) as the register triple:
    // unlike everything before them they genuinely overwrite ClubDesk's own
    // cells — but only for a member whose pending change names that field, so
    // this fixture (no clubdesk_push_changes) must still echo, never overwrite.
    // Offiziellen Lizenz joined on 2026-08-14, fill-only and ungated; Telefon
    // Mobil / Land / Mittelschule ZH closed the list on 2026-09-13 under the
    // same rule.
    expect(header).toBe('[Id];E-Mail;Telefon Privat;Adresse;PLZ;Ort;Geburtsdatum;Geschlecht;IBAN;Anrede;Nationalität;Federation of Origin;Trainer Lizenz;AHV Nummer;Wiedisync ID;Gast;Beitragskategorie;Eintritt;Mitgliederbeitrag;Lizenznummer;Lizenzart;Status;Austritt;Offiziellen Lizenz;Telefon Mobil;Land;Mittelschule ZH;Sektion;Lizenz bestellt;E-Mail Alternativ')
    // Names must NEVER ride on an update row: [Id] is the upsert key (spike-proven
    // 2026-07-08) and a name column would overwrite the register's legal name.
    expect(header).not.toContain('Vorname')
    expect(header).not.toContain('Nachname')
    // Gruppen stays CREATE-only — a group assignment cannot be imported at all
    // (proven 2026-07-06), so the column would be pure noise on an update row.
    expect(header).not.toContain('Gruppen')
    const cells = row.split(';')
    expect(cells).toHaveLength(30)
    expect(cells[0]).toBe('1001283')  // ClubDesk's own [Id] = members.clubdesk_id
    expect(row).not.toContain('Kacper')
    expect(row).not.toContain('Krawczyński')
    // The fixture's gruppen must never leak onto an update row, and neither may
    // its cd_status: that is deriveStatus's answer for a NEW contact, and an
    // existing one keeps whatever the register already says.
    expect(row).not.toContain('VB H1')
    expect(row).not.toContain('Aktivmitglied')
  })

  it('emits an empty [Id] cell when clubdesk_id is missing (guarded upstream by /up)', () => {
    const cells = buildPushCsv([{ ...kacper, clubdesk_id: null }]).trim().split('\n')[1].split(';')
    expect(cells[0]).toBe('')
  })

  it('carries the echo-protected fields + the Wiedisync ID (uuid, id fallback) after IBAN', () => {
    const countryNames = new Map([['CH', 'Schweiz'], ['IT', 'Italien']])
    const row = buildPushCsv([{ ...kacper, id: 531, iban: 'CH93', salutation: 'Herr', nationality_codes: 'CH,IT', ahv_number: '756.1.2.3' }], { countryNames })
      .trim().split('\n')[1].split(';')
    expect(row[8]).toBe('CH93')      // IBAN — invalid (mod-97 fail) passes through raw, never blanked
    expect(row[9]).toBe('Herr')      // Anrede
    expect(row[10]).toBe('Schweiz')  // Nationalität — the FIRST code only (single-valued field)
    expect(row[13]).toBe('756.1.2.3') // AHV Nummer — unrewritable passes through raw
    expect(row[14]).toBe('531')      // Wiedisync ID: numeric id fallback (pre-184 rows)
    // members.uuid (migration 184) wins over the numeric id
    const uuid = 'a3e1f0b2-4c5d-4e6f-8a9b-0c1d2e3f4a5b'
    const withUuid = buildPushCsv([{ ...kacper, id: 531, uuid }]).trim().split('\n')[1].split(';')
    expect(withUuid[14]).toBe(uuid)
    const empty = buildPushCsv([kacper]).trim().split('\n')[1].split(';')
    expect([empty[9], empty[10], empty[11], empty[12], empty[13]]).toEqual(['', '', '', '', '']) // /up echo-fills these
    expect(empty[14]).toBe('') // no uuid/id on the fixture → empty
  })

  it('sends Nationalität as the ClubDesk name of the FIRST code, echoes when there is none (migration 418)', () => {
    // Byte-for-byte what the dropped members.nationalitaet column held: the
    // trigger mirrored name_de_clubdesk of the first code.
    const countryNames = new Map([['IT', 'Italien'], ['CH', 'Schweiz'], ['US', 'Vereinigte Staaten']])
    const cell = (m) => buildPushCsv([{ ...kacper, ...m }], { countryNames }).trim().split('\n')[1].split(';')[10]
    expect(cell({ nationality_codes: 'IT,CH' })).toBe('Italien')
    expect(cell({ nationality_codes: 'CH,IT' })).toBe('Schweiz')
    expect(cell({ nationality_codes: 'US' })).toBe('Vereinigte Staaten')
    // No code → /up's stash of ClubDesk's own cell, never an empty cell.
    expect(cell({ nationality_codes: null, nationality_cd: 'Deutschland' })).toBe('Deutschland')
    expect(cell({ nationality_codes: null })).toBe('')
    // An unknown code is not guessed at.
    expect(cell({ nationality_codes: 'ZZ', nationality_cd: 'Italien' })).toBe('Italien')
    // CREATE rows sit 1 column further right ([Id] → Vorname + Nachname).
    const create = buildPushCsv([{ ...kacper, nationality_codes: 'IT,CH' }], { create: true, countryNames })
    const [h, r] = create.trim().split('\n')
    expect(r.split(';')[h.split(';').indexOf('Nationalität')]).toBe('Italien')
  })

  it('maps Federation of Origin to ClubDesk German, echoes when unanswered', () => {
    // wiedisync stores an ISO code; ClubDesk's picklist wants its OWN German
    // spelling (country_codes.name_de_clubdesk — "Großbritannien", not CLDR's
    // "Vereinigtes Königreich"), so the map is passed in, never guessed.
    const countryNames = new Map([['IT', 'Italien'], ['GB', 'Großbritannien']])
    const cell = (m) => buildPushCsv([{ ...kacper, ...m }], { countryNames }).trim().split('\n')[1].split(';')[11]
    expect(cell({ federation_of_origin: 'IT' })).toBe('Italien')
    expect(cell({ federation_of_origin: 'GB' })).toBe('Großbritannien')
    // Not answered → /up's echo of ClubDesk's own cell, never an empty cell
    // that could blank the register (the echo can't ride on the code column).
    expect(cell({ federation_of_origin: null, federation_of_origin_cd: 'Frankreich' })).toBe('Frankreich')
    expect(cell({ federation_of_origin: null })).toBe('')
    // An unknown code is never guessed at — empty, and the echo takes over.
    expect(cell({ federation_of_origin: 'ZZ', federation_of_origin_cd: 'Italien' })).toBe('Italien')
  })

  it('sends Gast as a TOTAL Ja/Nein — a non-guest asserts Nein, never an empty cell', () => {
    // Wiedisync owns guest status outright (it derives from member_teams, which
    // ClubDesk has no source for), so unlike every other contact column there is
    // no echo and no empty state: leaving the cell blank would let the register
    // stay ambiguous between "not a guest" and "nobody ever said".
    const gastOf = (m, opts) => {
      const csv = buildPushCsv([{ ...kacper, ...m }], opts)
      const [header, row] = csv.trim().split('\n')
      return row.split(';')[header.split(';').indexOf('Gast')]
    }
    expect(gastOf({ is_guest: true })).toBe('Ja')
    expect(gastOf({ is_guest: false })).toBe('Nein')
    // Unresolved (a caller that forgot /up's guestMemberIdSet pass) must NOT
    // read as a guest — 'Nein' is the safe assertion, 'Ja' would invent one.
    expect(gastOf({})).toBe('Nein')
    expect(gastOf({ is_guest: null })).toBe('Nein')
    // Truthy-but-not-true values are not a guest flag either (=== true).
    expect(gastOf({ is_guest: 1 })).toBe('Nein')
    // Same column, same rule, on the CREATE set — where it must agree with the
    // guest Mitgliederbeitrag computed off the very same flag.
    expect(gastOf({ is_guest: true }, { create: true })).toBe('Ja')
  })

  it('exposes gastCell as the single Ja/Nein mapper (drift + push must not diverge)', () => {
    expect(gastCell(true)).toBe('Ja')
    expect(gastCell(false)).toBe('Nein')
    expect(gastCell(undefined)).toBe('Nein')
  })

  it('repairs outgoing contact cells to the canonical formats (normalize.js)', () => {
    const row = buildPushCsv([{
      ...kacper,
      email: ' K@Example.COM ',
      phone: '0791234567',
      iban: 'ch93 0076 2011 6238 5295 7',
      ahv_number: '7561234567897',
    }]).trim().split('\n')[1].split(';')
    expect(row[1]).toBe('k@example.com')
    expect(row[2]).toBe('+41 79 123 45 67')
    expect(row[8]).toBe('CH9300762011623852957')
    expect(row[13]).toBe('756.1234.5678.97')
    // unrewritable values pass through raw — the push never blanks what it can't parse
    const raw = buildPushCsv([{ ...kacper, phone: '01 451 60 38' }]).trim().split('\n')[1].split(';')
    expect(raw[2]).toBe('01 451 60 38')
  })

  it('formats birthdate dd.mm.yyyy and maps sex to ClubDesk wording', () => {
    const row = buildPushCsv([kacper]).trim().split('\n')[1]
    expect(row).toContain('15.03.1999')
    expect(row.split(';')[7]).toBe('männlich')
  })

  it('carries the member IBAN (or the /up-resolved ClubDesk echo) at index 8', () => {
    const withIban = buildPushCsv([{ ...kacper, iban: 'CH9300762011623852957' }]).trim().split('\n')[1]
    expect(withIban.split(';')[8]).toBe('CH9300762011623852957')
    const withoutIban = buildPushCsv([kacper]).trim().split('\n')[1]
    expect(withoutIban.split(';')[8]).toBe('')
  })

  it('leaves phone-style leading + unguarded but escapes +formula (2026-07-06 apostrophe bug)', () => {
    const cells = buildPushCsv([{ ...kacper, phone: '+41 79 000 00 00', address: '+HYPERLINK(1)' }])
      .trim().split('\n')[1].split(';')
    expect(cells[2]).toBe('+41 79 000 00 00') // Telefon Privat
    expect(cells[3]).toBe("'+HYPERLINK(1)")   // Adresse
  })
})

describe('buildPushCsv (update set — fill-only billing cells, 2026-07-27)', () => {
  // Cells [16..18] = Beitragskategorie / Eintritt / Mitgliederbeitrag. ClubDesk's
  // own value (the /up-stashed *_cd mirror) ALWAYS wins — sending it back is a
  // no-op on import — and wiedisync's value goes out only when the register's
  // cell is empty (the contact-created-ClubDesk-side-then-linked case, member
  // 525 / contact 1001301). Per-person Mitgliederbeitrag overrides
  // ("Speziallizenz, einmalig so tief") are sacred.
  const cellsOf = (m) => buildPushCsv([{ ...kacper, ...m }]).trim().split('\n')[1].split(';')

  it("echoes ClubDesk's own value VERBATIM when the register has one (no-op)", () => {
    const cells = cellsOf({
      beitragskategorie_cd: 'VB Studenten/Lehrlinge',
      eintritt_cd: '09.03.2025', // ClubDesk export string, dd.mm.yyyy — never reparsed
      mitgliederbeitrag_cd: '250', // manual per-person override — sacred
    })
    expect(cells[16]).toBe('VB Studenten/Lehrlinge') // NOT wiedisync's 'VB Erwerbstätige'
    expect(cells[17]).toBe('09.03.2025')             // NOT the registration date
    expect(cells[18]).toBe('250')                    // NOT the derived 540
  })

  it('fills from wiedisync when ClubDesk is empty — mapped Kategorie, dd.mm.yyyy Eintritt, derived Beitrag with the +100 no-licence surcharge', () => {
    // kacper: VB Erwerbstätige, no scorer_vb → adult surcharge applies (440+100).
    const cells = cellsOf({})
    expect(cells[16]).toBe('VB Erwerbstätige')
    expect(cells[17]).toBe('27.06.2026') // m.eintritt (registration submitted_at) → dd.mm.yyyy
    expect(cells[18]).toBe('540')
    // A licensed scorer pays the base fee.
    expect(cellsOf({ scorer_vb: true })[18]).toBe('440')
    // The legacy form Kategorie is MAPPED to ClubDesk's wording exactly like
    // the create path; the fee still derives from the RAW category, under BB
    // rules (a VB scorer licence does not lift the BB officials surcharge).
    const mapped = cellsOf({ fee_category: 'bb_youth_league', scorer_vb: true })
    expect(mapped[16]).toBe('BB Jugend Meisterschaft')
    expect(mapped[18]).toBe('420') // youth 320 + 100 (U16+ by birthdate, no BB officials licence)
    // A pure guest is billed the guest rate on the fill, same flag as the Gast cell.
    expect(cellsOf({ is_guest: true })[18]).toBe('330') // 440 − 110, never the surcharge
  })

  // Mitgliederbeitrag stopped being unconditionally fill-only on 2026-08-10: a
  // push that NAMES the field may correct the register. That gate is the whole
  // safety story — measured on prod, an ungated "wiedisync wins" would have
  // rewritten 113 per-person amounts the club decided by hand (waived zeroes,
  // un-surcharged bases, 1.-Liga prices) to fix 11 stale basketball rows.
  it('a pending push that NAMES mitgliederbeitrag overwrites the register (migration 305)', () => {
    const cells = cellsOf({
      fee_category: 'bb_youth_league',
      birthdate: '2008-05-01', // U16+ → the officials surcharge applies
      scorer_vb: false, otr1_bb: false, otr2_bb: false,
      mitgliederbeitrag_cd: '410', // the register, stale by the +10 increase
      clubdesk_push_changes: [{ field: 'mitgliederbeitrag', old_value: '410', new_value: '420' }],
    })
    expect(cells[18]).toBe('420')
  })

  it('a push flagged for something ELSE leaves the register amount alone', () => {
    // The exact failure this gate prevents: an IBAN-triggered push must not
    // re-price 113 people as a side effect.
    const cells = cellsOf({
      mitgliederbeitrag_cd: '270', // a hand-set per-person amount
      clubdesk_push_changes: [{ field: 'iban', old_value: null, new_value: 'CH…' }],
    })
    expect(cells[18]).toBe('270') // NOT the derived 540
  })

  it('naming the field cannot BLANK the register — an underivable fee still echoes', () => {
    const cells = cellsOf({
      fee_category: 'Sponsor', // outside the map → derives nothing
      mitgliederbeitrag_cd: '250',
      clubdesk_push_changes: [{ field: 'mitgliederbeitrag', old_value: '250', new_value: '' }],
    })
    expect(cells[18]).toBe('250')
  })

  // ── Beitragskategorie became a gated register cell on 2026-08-14 ──────────
  // Before that it was unconditionally fill-only, which had TWO consequences:
  // a category corrected in wiedisync could never reach the register, and — far
  // worse — the sync-down is ClubDesk-authoritative on the column, so the edit
  // was REVERTED at the next run. Surfaced by Livia Schlegel (#98), moved off
  // 'Kein Beitrag' (the terminal non-member bucket) onto 'Gratis'.
  it('a pending push that NAMES beitragskategorie overwrites the register category', () => {
    const cells = cellsOf({
      fee_category: 'free',
      beitragskategorie_cd: 'Kein Beitrag',
      mitgliederbeitrag_cd: '0',
      clubdesk_push_changes: [{ field: 'fee_category', old_value: 'Kein Beitrag', new_value: 'Gratis' }],
    })
    expect(cells[16]).toBe('Gratis')
  })

  it('sends the MAPPED ClubDesk name, not the signup-form spelling', () => {
    const cells = cellsOf({
      fee_category: 'bb_youth_league',   // signup-form name
      beitragskategorie_cd: 'BB Minis Turnier',
      clubdesk_push_changes: [{ field: 'fee_category', old_value: 'BB Minis Turnier', new_value: 'BB Jugend Meisterschaft' }],
    })
    expect(cells[16]).toBe(mapKategorie('BB Junior:innen'))
    expect(cells[16]).toBe('BB Jugend Meisterschaft')
  })

  it('⚠ a category change DRAGS the amount with it — the register can never read Gratis next to CHF 440', () => {
    // The two are one decision. Sending only the category would leave the legal
    // register self-contradictory, the same trap Status/Austritt are paired for.
    const cells = cellsOf({
      fee_category: 'free',
      beitragskategorie_cd: 'VB Erwerbstätige',
      mitgliederbeitrag_cd: '440',            // what the register still says
      clubdesk_push_changes: [{ field: 'fee_category', old_value: 'VB Erwerbstätige', new_value: 'Gratis' }],
    })
    expect(cells[16]).toBe('Gratis')
    expect(cells[18]).toBe('0')               // NOT the echoed 440
  })

  it('a treasurer PIN still wins over the new category — a category edit is not licence to discard it', () => {
    // fee_base_override is migration 308's "the register wins" mechanism; a
    // category change must not silently undo 113 hand-set amounts.
    const cells = cellsOf({
      fee_category: 'free',
      beitragskategorie_cd: 'VB Erwerbstätige',
      mitgliederbeitrag_cd: '440',
      fee_base_override: 330, fee_surcharge_override: false,
      clubdesk_push_changes: [{ field: 'fee_category', old_value: 'VB Erwerbstätige', new_value: 'Gratis' }],
    })
    expect(cells[16]).toBe('Gratis')
    expect(cells[18]).toBe('330')             // the pin, not the category's 0
  })

  it('a push flagged for something ELSE leaves the register category alone', () => {
    const cells = cellsOf({
      fee_category: 'free',
      beitragskategorie_cd: 'VB Erwerbstätige',
      clubdesk_push_changes: [{ field: 'iban', old_value: null, new_value: 'CH…' }],
    })
    expect(cells[16]).toBe('VB Erwerbstätige')
  })

  it('naming beitragskategorie cannot BLANK the register — an empty wiedisync category echoes', () => {
    const cells = cellsOf({
      fee_category: '',
      beitragskategorie_cd: 'VB Erwerbstätige',
      clubdesk_push_changes: [{ field: 'fee_category', old_value: 'VB Erwerbstätige', new_value: '' }],
    })
    expect(cells[16]).toBe('VB Erwerbstätige')
  })

  it('each cell echoes independently — a register-set Kategorie never blocks an Eintritt fill', () => {
    const cells = cellsOf({ beitragskategorie_cd: 'VB Erwerbstätige', eintritt_cd: '', mitgliederbeitrag_cd: '440' })
    expect(cells[16]).toBe('VB Erwerbstätige') // echo
    expect(cells[17]).toBe('27.06.2026')       // fill
    expect(cells[18]).toBe('440')              // echo
  })

  it('ClubDesk empty + no wiedisync value → empty cells (a harmless no-op on import)', () => {
    const cells = cellsOf({ fee_category: null, joined_on: null })
    expect(cells[16]).toBe('')
    expect(cells[17]).toBe('')
    expect(cells[18]).toBe('') // unknown/empty category is never guessed at
  })

  // Cells [18..19] = Lizenznummer / Lizenzart (2026-07-27) — same precedence:
  // the register's own cell (the /up-stashed *_cd mirror) always wins, and the
  // authority-sourced members.license_nr / licence_category (Volleymanager /
  // Basketplan) only ever fill an EMPTY register cell. A divergent register
  // value is a manual decision, never an automated overwrite.
  it('licence cells echo ClubDesk verbatim when set, fill from members when empty', () => {
    const echoed = cellsOf({
      license_nr: '846309', licence_category: 'U 10',
      lizenznummer_cd: '812847', lizenzart_cd: 'RLL',
    })
    expect(echoed[19]).toBe('812847') // NOT wiedisync's 846309
    expect(echoed[20]).toBe('RLL')    // NOT wiedisync's U 10
    const filled = cellsOf({ license_nr: '846309', licence_category: 'U 10' })
    expect(filled[19]).toBe('846309')
    expect(filled[20]).toBe('U 10')
    // Each cell independent — a register-set number never blocks an art fill.
    const mixed = cellsOf({ license_nr: '846309', licence_category: 'U 10', lizenznummer_cd: '812847' })
    expect(mixed[19]).toBe('812847')
    expect(mixed[20]).toBe('U 10')
    // Nothing anywhere → empty cells, never a guess.
    const empty = cellsOf({})
    expect(empty[19]).toBe('')
    expect(empty[20]).toBe('')
  })

  it("suppresses 'Offizielle/r' from Lizenzart — an officials licence is not a playing licence", () => {
    // Basketplan files pure officials under the category 'Offizielle/r', but
    // ClubDesk models that in its own Offiziellen Lizenz field (OTR/OTN
    // levels) — pushing it as Lizenzart would misfile the qualification.
    const cells = cellsOf({ license_nr: '759984', licence_category: 'Offizielle/r' })
    expect(cells[19]).toBe('759984') // the number still fills
    expect(cells[20]).toBe('')       // the art cell stays empty
    // A register-set Lizenzart still echoes through unchanged.
    expect(cellsOf({ licence_category: 'Offizielle/r', lizenzart_cd: 'RLL' })[20]).toBe('RLL')
    // Same rule on the CREATE set.
    const createRow = buildPushCsv([{ ...kacper, license_nr: '759984', licence_category: 'Offizielle/r' }], { create: true })
      .trim().split('\n')[1].split(';')
    expect(createRow[26]).toBe('759984')
    expect(createRow[27]).toBe('')
  })
})

describe('coerceProposalValue (the sync-down accept whitelist, 2026-08-14)', () => {
  it('rejects any field that is not on the whitelist — this is the injection boundary', () => {
    // `field` becomes a column name in an UPDATE. Anything not named in
    // PROPOSAL_COLUMNS must never get that far.
    expect(coerceProposalValue('role', 'admin').ok).toBe(false)
    expect(coerceProposalValue('password', 'x').ok).toBe(false)
    expect(coerceProposalValue('id', '1').ok).toBe(false)
    expect(coerceProposalValue('address; DROP TABLE members', 'x').ok).toBe(false)
    expect(coerceProposalValue('', 'x').ok).toBe(false)
  })

  it('accepts the columns the register is allowed to influence', () => {
    expect(coerceProposalValue('address', 'Sängglenstrasse 6')).toEqual({ ok: true, value: 'Sängglenstrasse 6' })
    // The conflict rule stages ClubDesk's wording; the accept stores the slug (416).
    expect(coerceProposalValue('register_status', 'Aktivmitglied')).toEqual({ ok: true, value: 'active' })
    expect(coerceProposalValue('register_status', 'former')).toEqual({ ok: true, value: 'former' })
    expect(coerceProposalValue('club_section', 'KSCW')).toEqual({ ok: true, value: 'club' })
  })

  it('takes dates in BOTH vocabularies and emits ISO — the conflict rule stages the Swiss cell', () => {
    // ⚠ This assertion was inverted on 2026-08-29. The SQL rules stage ISO, but
    // the `conflict` rule (migration 338) stages ClubDesk's own dd.mm.yyyy cell
    // because that is what the admin reads on the row — so ISO-only meant every
    // date conflict was silently skipped and could never be decided at all.
    // Accepting both is not a guess: a dotted date is Swiss day-first by
    // definition and mm.dd never occurs here.
    expect(coerceProposalValue('birthdate', '2009-09-01')).toEqual({ ok: true, value: '2009-09-01' })
    expect(coerceProposalValue('birthdate', '01.09.2009')).toEqual({ ok: true, value: '2009-09-01' })
    expect(coerceProposalValue('joined_on', '1.9.2009')).toEqual({ ok: true, value: '2009-09-01' })
    // Right shape, not a date — the round-trip check is what catches it, and a
    // mis-parsed birthdate flips minor-protection.
    expect(coerceProposalValue('birthdate', '31.02.2026').ok).toBe(false)
    expect(coerceProposalValue('left_on', 'yesterday').ok).toBe(false)
    expect(coerceProposalValue('left_on', '09/01/2009').ok).toBe(false)
  })

  it('inverts the DISPLAY value back to the stored one — the conflict rule stages what the admin reads (2026-08-29)', () => {
    // ⚠⚠ The bug this covers: `conflict` proposals carry ClubDesk's own cell,
    // not the storage shape, so accepting one wrote 'Schweiz' into a column
    // whose CHECK is ^[A-Z]{2}$ → 500 on /clubdesk-sync/proposals/decide, with
    // three real conflicts sitting undecidable on prod.
    const countryCodes = new Map([['schweiz', 'CH'], ['italien', 'IT'], ['deutschland', 'DE']])
    expect(coerceProposalValue('federation_of_origin', 'Schweiz', { countryCodes }))
      .toEqual({ ok: true, value: 'CH' })
    // The SQL `fill` rule stages the code itself — both shapes, one output.
    expect(coerceProposalValue('federation_of_origin', 'IT', { countryCodes }))
      .toEqual({ ok: true, value: 'IT' })
    // Retired sentinel (migration 342): mapped, never 500'd under a human's finger.
    expect(coerceProposalValue('federation_of_origin', 'NONE', { countryCodes }))
      .toEqual({ ok: true, value: 'CH' })
    // Unresolvable → refused, NOT guessed. The proposal stays pending and the UI
    // reports it as skipped, which is a question a human can still answer.
    expect(coerceProposalValue('federation_of_origin', 'Keiner', { countryCodes }).ok).toBe(false)
    expect(coerceProposalValue('federation_of_origin', 'Schweiz').ok).toBe(false)

    // nationality_codes (migration 418): the SQL rules stage a code, the
    // conflict rule ClubDesk's German name — ONE code out either way (the accept
    // path prepends it to the member's list).
    expect(coerceProposalValue('nationality_codes', 'Schweiz', { countryCodes })).toEqual({ ok: true, value: 'CH' })
    expect(coerceProposalValue('nationality_codes', 'de', { countryCodes })).toEqual({ ok: true, value: 'DE' })
    expect(coerceProposalValue('nationality_codes', 'Atlantis', { countryCodes }).ok).toBe(false)
    expect(coerceProposalValue('nationalitaet', 'Schweiz', { countryCodes }).ok).toBe(false) // pre-418 name: not a column any more

    // sex: members.sex has NO CHECK constraint, so 'männlich' would not fail —
    // it would quietly corrupt the column the gender pipeline reads.
    expect(coerceProposalValue('sex', 'männlich')).toEqual({ ok: true, value: 'm' })
    expect(coerceProposalValue('sex', 'Weiblich')).toEqual({ ok: true, value: 'f' })
    expect(coerceProposalValue('sex', 'f')).toEqual({ ok: true, value: 'f' })
    expect(coerceProposalValue('sex', 'divers').ok).toBe(false)

    // trainer_licences: a code SET behind members_trainer_licences_fmt, staged as
    // ClubDesk's hand-edited cell.
    expect(coerceProposalValue('trainer_licences', 'J+S, B')).toEqual({ ok: true, value: 'JS,B' })
    expect(coerceProposalValue('trainer_licences', 'JS,B')).toEqual({ ok: true, value: 'JS,B' })
    expect(coerceProposalValue('trainer_licences', 'Trainer 2')).toEqual({ ok: true, value: 'T2' })
    expect(coerceProposalValue('trainer_licences', 'Basketball').ok).toBe(false)
  })

  it('booleans are set-true only — a "false" proposal is not applied', () => {
    expect(coerceProposalValue('scorer_vb', 'true')).toEqual({ ok: true, value: true })
    // ClubDesk holds ONE value per contact while a member can hold several
    // licences, so absence is absence of evidence: nothing here may clear a flag.
    expect(coerceProposalValue('scorer_vb', 'false').ok).toBe(false)
    expect(coerceProposalValue('otr2_bb', '').ok).toBe(false)
  })

  it('email is coerced, not trusted — it is the login address (migration 338)', () => {
    // A `conflict` proposal on email is now decidable, so this value can reach
    // members.email — the column that decides where somebody signs in. ClubDesk
    // register cells are free text and hold plenty of non-addresses.
    expect(coerceProposalValue('email', 'Anna.Muster@bluewin.ch'))
      .toEqual({ ok: true, value: 'anna.muster@bluewin.ch' })
    expect(coerceProposalValue('email', '-').ok).toBe(false)
    expect(coerceProposalValue('email', 'keine').ok).toBe(false)
    expect(coerceProposalValue('email', 'anna muster').ok).toBe(false)
    expect(coerceProposalValue('email', 'anna@bluewin').ok).toBe(false)
  })

  it('iban normalises to the stored form, so accepting cannot re-open the conflict', () => {
    // Prod stores them space-stripped and upper-case, which is also what the
    // drift comparison normalises to: accepting ClubDesk's prettier spelling
    // must land in the same shape or the row comes straight back.
    expect(coerceProposalValue('iban', 'CH34 0070 0114 8023 5495 7'))
      .toEqual({ ok: true, value: 'CH3400700114802354957' })
    expect(coerceProposalValue('iban', 'ch3400700114802354957'))
      .toEqual({ ok: true, value: 'CH3400700114802354957' })
    expect(coerceProposalValue('iban', 'Postkonto 80-470-3').ok).toBe(false)
    expect(coerceProposalValue('iban', 'CH34').ok).toBe(false)
  })

  it('gast and the names stay OFF the whitelist — neither is decidable', () => {
    // gast: wiedisync owns rosters and ClubDesk's cell is derived from our own
    // push, so accepting it would let a round-trip overwrite its own source.
    expect(coerceProposalValue('gast', 'Ja').ok).toBe(false)
    // names: the push CSV is name-less, so no decision here can be carried out
    // in either direction — they stay a `name_drift` status.
    expect(coerceProposalValue('first_name', 'Milo').ok).toBe(false)
    expect(coerceProposalValue('last_name', 'Frey').ok).toBe(false)
  })

  it('an empty or missing value is never applied', () => {
    expect(coerceProposalValue('address', '').ok).toBe(false)
    expect(coerceProposalValue('address', '   ').ok).toBe(false)
    expect(coerceProposalValue('address', null).ok).toBe(false)
    expect(coerceProposalValue('address', undefined).ok).toBe(false)
  })

  it('every whitelisted column has a known type', () => {
    // ⚠ This list must match the branches in coerceProposalValue. A type with no
    // branch falls through to the permissive `return { ok: true, value: v }` at
    // the bottom, which for `email` would mean any register free-text landing in
    // the login column — the exact thing the email branch exists to stop.
    for (const [field, type] of Object.entries(PROPOSAL_COLUMNS)) {
      expect(['text', 'date', 'bool', 'email', 'iban', 'sex', 'federation', 'trainer_licences', 'salutation', 'club_section', 'register_status', 'fee_category', 'nationality'],
        `${field} has type ${type}`).toContain(type)
    }
  })
})

describe('buildPushCsv (update set — Offiziellen Lizenz, fill-only, 2026-08-14)', () => {
  // Cell [23]. The WEAKEST regime of the three on the update set: ClubDesk's own
  // value always wins and there is no registerCell gate, because the picklist is
  // single-valued while wiedisync models the rungs as independent booleans.
  const cellsOf = (m) => buildPushCsv([{ ...kacper, ...m }]).trim().split('\n')[1].split(';')

  it('fills an empty register cell from the officials flags', () => {
    expect(cellsOf({ scorer_vb: true })[23]).toBe('VB SC')
    expect(cellsOf({ referee_vb: true })[23]).toBe('VB SC') // a referee is also a scorer
    expect(cellsOf({ otr2_bb: true })[23]).toBe('OTR2')
    expect(cellsOf({ otn1_bb: true })[23]).toBe('OTN1')
  })

  it('echoes a non-empty register cell VERBATIM — this is what protects the dual-rung members', () => {
    // The 43 members holding otr1_bb AND otr2_bb are exactly the case a
    // "wiedisync wins" rule would have to pick a rung for. It never gets asked.
    expect(cellsOf({ otr1_bb: true, otr2_bb: true, offiziellen_lizenz_cd: 'OTR1' })[23]).toBe('OTR1')
    // Cross-sport: a VB scorer flag cannot rewrite a BB officials cell.
    expect(cellsOf({ scorer_vb: true, offiziellen_lizenz_cd: 'OTR2' })[23]).toBe('OTR2')
  })

  it('a named scorer change cannot rewrite a BB cell, and an unnamed fill still fills', () => {
    const named = [{ field: 'scorer_vb', old_value: null, new_value: 'true' }]
    // Named + register set on another sport → still echoes.
    expect(cellsOf({ scorer_vb: true, offiziellen_lizenz_cd: 'OTR2', clubdesk_push_changes: named })[23]).toBe('OTR2')
    // Unnamed + register empty → still fills. The flag only had to queue a push.
    expect(cellsOf({ scorer_vb: true, clubdesk_push_changes: [{ field: 'iban', old_value: null, new_value: 'CH…' }] })[23])
      .toBe('VB SC')
  })

  it('no flags and an empty register → empty cell, never a guess', () => {
    expect(cellsOf({})[23]).toBe('')
  })

  it('cannot blank the register when wiedisync has nothing', () => {
    expect(cellsOf({ scorer_vb: false, offiziellen_lizenz_cd: 'VB SC' })[23]).toBe('VB SC')
  })

  // 09.12.2026: an accepted Basketplan upgrade (OTR1 → OTR2) could never land,
  // while the dispatcher still cleared its flag. A named, higher rung on the
  // cell's own ladder now replaces the cell; nothing else does.
  it('moves up its own ladder only when the change names the highest rung held', () => {
    const named = (...fields) => ({ clubdesk_push_changes: fields.map((field) => ({ field, old_value: null, new_value: 'true' })) })
    const cell = (m) => cellsOf(m)[23]
    expect(cell({ otr1_bb: true, otr2_bb: true, offiziellen_lizenz_cd: 'OTR1', ...named('otr2_bb') })).toBe('OTR2')
    expect(cell({ otr1_bb: true, otr2_bb: true, offiziellen_lizenz_cd: 'OTR1', ...named('otr1_bb') })).toBe('OTR1')
    expect(cell({ otr1_bb: true, otr2_bb: true, offiziellen_lizenz_cd: 'OTR1', ...named('iban') })).toBe('OTR1')
    // never down
    expect(cell({ otr1_bb: true, offiziellen_lizenz_cd: 'OTR2', ...named('otr1_bb') })).toBe('OTR2')
    // level-less legacy OTN
    expect(cell({ otr2_bb: true, otn2_bb: true, offiziellen_lizenz_cd: 'OTN', ...named('otn2_bb') })).toBe('OTN2')
    expect(cell({ otr2_bb: true, otn2_bb: true, offiziellen_lizenz_cd: 'OTN', ...named('otr2_bb') })).toBe('OTN') // never across ladders
    expect(cell({ otn1_bb: true, otn2_bb: true, offiziellen_lizenz_cd: 'OTN', ...named('otn1_bb') })).toBe('OTN') // a named lower rung never wins
    expect(cell({ otn2_bb: true, offiziellen_lizenz_cd: 'OTN 1', ...named('otn2_bb') })).toBe('OTN2')
    // a VB scorer who is also a BB official: the BB ladder still moves
    expect(cell({ scorer_vb: true, otr2_bb: true, offiziellen_lizenz_cd: 'OTR1', ...named('otr2_bb') })).toBe('OTR2')
    // never across sports, never a non-ladder value
    expect(cell({ otr2_bb: true, offiziellen_lizenz_cd: 'VB SC', ...named('otr2_bb') })).toBe('VB SC')
    expect(cell({ otr1_bb: true, offiziellen_lizenz_cd: 'Keine', ...named('otr1_bb') })).toBe('Keine')
    // named but not held
    expect(cell({ otr1_bb: true, otr2_bb: false, offiziellen_lizenz_cd: 'OTR1', ...named('otr2_bb') })).toBe('OTR1')
  })

  it('sits under the Offiziellen Lizenz header — column order matches the header row', () => {
    const [header] = buildPushCsv([kacper]).trim().split('\n')
    expect(header.split(';')[23]).toBe('Offiziellen Lizenz')
  })
})

describe('buildPushCsv (update set — Telefon Mobil / Land / Mittelschule ZH, fill-only, 2026-09-13)', () => {
  // Header indices 24..26; /up stashes the register's own cells in *_cd.
  const cellsOf = (m) => buildPushCsv([{ ...kacper, ...m }]).trim().split('\n')[1].split(';')
  const header = buildPushCsv([kacper]).trim().split('\n')[0].split(';')

  it('sits under the right headers — column order matches the header row', () => {
    expect(header[24]).toBe('Telefon Mobil')
    expect(header[25]).toBe('Land')
    expect(header[26]).toBe('Mittelschule ZH')
  })

  it('Telefon Mobil fills an empty register cell with the SAME canonical number Privat gets', () => {
    const cells = cellsOf({ phone: '079 000 00 00', telefon_mobil_cd: '' })
    expect(cells[2]).toBe('+41 79 000 00 00')
    expect(cells[24]).toBe('+41 79 000 00 00')
  })

  it("Telefon Mobil echoes the register's own distinct Mobil VERBATIM", () => {
    const cells = cellsOf({ telefon_mobil_cd: '+41 76 111 22 33' })
    expect(cells[2]).toBe('+41 79 000 00 00')   // Privat: wiedisync's number
    expect(cells[24]).toBe('+41 76 111 22 33')  // Mobil: untouched
  })

  it('Telefon Mobil never copies the Privat ECHO across — no wiedisync number → empty cell', () => {
    // The H2-trio shape: register Privat set by hand, wiedisync phone empty,
    // Mobil empty. Privat echoes one hop (phone_cd); Mobil must stay a no-op.
    const cells = cellsOf({ phone: '', phone_cd: '+41 44 555 66 77', telefon_mobil_cd: '' })
    expect(cells[2]).toBe('+41 44 555 66 77')
    expect(cells[24]).toBe('')
  })

  it("Land fills an empty register cell with 'Schweiz' and echoes a set one verbatim", () => {
    expect(cellsOf({ land_cd: '' })[25]).toBe(CD_LAND_DEFAULT)
    expect(cellsOf({})[25]).toBe('Schweiz')
    expect(cellsOf({ land_cd: 'Deutschland' })[25]).toBe('Deutschland')
  })

  it("Mittelschule ZH fills from members.kantonsschule when the register is empty", () => {
    expect(cellsOf({ cantonal_school: 'KS Wiedikon', mittelschule_zh_cd: '' })[26]).toBe('KS Wiedikon')
  })

  it("Mittelschule ZH echoes the register's own value VERBATIM — wiedisync never overwrites a school", () => {
    expect(cellsOf({ cantonal_school: 'KS Wiedikon', mittelschule_zh_cd: 'KS Enge' })[26]).toBe('KS Enge')
    // Legacy register spellings survive too — this is exactly what fill-only protects.
    expect(cellsOf({ cantonal_school: 'KS Rämibühl (MN-Gymnasium)', mittelschule_zh_cd: 'MNG Rämibühl' })[26]).toBe('MNG Rämibühl')
  })

  it("Mittelschule ZH: 'Nein' and never-asked both leave an empty register cell empty", () => {
    expect(cellsOf({ cantonal_school: 'Nein', mittelschule_zh_cd: '' })[26]).toBe('')
    expect(cellsOf({ cantonal_school: null, mittelschule_zh_cd: '' })[26]).toBe('')
  })

  it('all three are NOT gated on clubdesk_push_changes — naming a field changes nothing', () => {
    const named = cellsOf({ cantonal_school: 'KS Wiedikon', mittelschule_zh_cd: 'KS Enge', land_cd: 'Schweiz', telefon_mobil_cd: '+41 76 111 22 33',
      clubdesk_push_changes: [{ field: 'cantonal_school', old_value: null, new_value: 'KS Wiedikon' }] })
    expect(named[24]).toBe('+41 76 111 22 33')
    expect(named[25]).toBe('Schweiz')
    expect(named[26]).toBe('KS Enge')
  })
})

describe('buildPushCsv (create set)', () => {
  it('appends the create-set columns (Telefon Mobil … Schiedsrichter) in order', () => {
    const csv = buildPushCsv([{ ...kacper, scorer_vb: true, referee_vb: true, iban: 'CH9300762011623852957', cd_sektion: 'Volleyball', license_nr: '183931', licence_category: 'RLL' }], { create: true })
    const [header, row] = csv.trim().split('\n')
    // FULL literal pin — `toBe(CD_PUSH_CREATE_HEADERS.join(';'))` alone is
    // self-referential (a header deleted from the array would still pass while
    // the cells shift against ClubDesk's mapper). CREATE rows carry the real
    // wiedisync name (a new contact needs one) and never an [Id] (an unknown
    // [Id] hard-aborts ClubDesk's whole import).
    expect(header).toBe('Vorname;Nachname;E-Mail;Telefon Privat;Adresse;PLZ;Ort;Geburtsdatum;Geschlecht;IBAN;Anrede;Nationalität;Federation of Origin;Trainer Lizenz;AHV Nummer;Wiedisync ID;Gast;Telefon Mobil;Beitragskategorie;Eintritt;Gruppen;Status;Offiziellen Lizenz;Mitgliederbeitrag;Sektion;Schiedsrichter;Lizenznummer;Lizenzart;Austritt;Land;Mittelschule ZH;Lizenz bestellt;E-Mail Alternativ')
    expect(header).toBe(CD_PUSH_CREATE_HEADERS.join(';'))
    expect(header).not.toContain('[Id]')
    // header/cell count equality — catches a header/cells drift in either direction
    expect(row.split(';')).toHaveLength(header.split(';').length)
    const cells = row.split(';')
    expect(cells).toHaveLength(33)
    expect(cells[9]).toBe('CH9300762011623852957') // IBAN
    // [10..14] = Anrede/Nationalität/Federation of Origin/Trainer Lizenz/AHV Nummer (empty on this fixture); [15] = Wiedisync ID; [16] = Gast; create extras start at [17]
    expect(cells[17]).toBe('+41 79 000 00 00')      // Telefon Mobil = Privat
    expect(cells[18]).toBe('VB Erwerbstätige')       // Beitragskategorie
    expect(cells[19]).toBe('27.06.2026')             // Eintritt
    expect(cells[20]).toBe('VB H1 (Spieler*in)')     // Gruppen
    expect(cells[21]).toBe('Aktivmitglied')          // Status
    expect(cells[22]).toBe('VB SC')                  // Offiziellen Lizenz (scorer, not VB SR)
    expect(cells[23]).toBe('440')                    // Mitgliederbeitrag
    expect(cells[24]).toBe('Volleyball')             // Sektion
    expect(cells[25]).toBe('Ja')                     // Schiedsrichter (referee)
    expect(cells[26]).toBe('183931')                 // Lizenznummer (issuing authority)
    expect(cells[27]).toBe('RLL')                    // Lizenzart
    expect(cells[28]).toBe('')                       // Austritt — a new contact is joining
    expect(cells[29]).toBe('Schweiz')                // Land — the club's default (CD_LAND_DEFAULT)
    expect(cells[30]).toBe('')                       // Mittelschule ZH — fixture never asked
  })

  it('carries the Kantonsschule into Mittelschule ZH in the REGISTER\'S picklist spelling, and maps "Nein" to an empty cell', () => {
    const cell = (cantonal_school) => buildPushCsv([{ ...kacper, cantonal_school }], { create: true }).trim().split('\n')[1].split(';')[30]
    expect(cell('KS Wiedikon')).toBe('KS Wiedikon')
    // ⚠ Picklist, not free text (live 2026-09-13): an unmatched value is
    // silently dropped by the import. The three Rämibühl gymnasia collapse to
    // the register's single entry; the Liceo takes the register's casing.
    expect(cell('KS Rämibühl (Realgymnasium)')).toBe('KS Rämibühl')
    expect(cell('KS Rämibühl (Literargymnasium)')).toBe('KS Rämibühl')
    expect(cell('KS Rämibühl (MN-Gymnasium)')).toBe('KS Rämibühl')
    expect(cell('Liceo Artistico')).toBe('Liceo artistico')
    // A category, not a school — the picklist has no entry for it.
    expect(cell('Andere Kantonsschule')).toBe('')
    // A school the register does not list yet travels verbatim: it lands the
    // day the picklist carries it and is a no-op until then.
    expect(cell('KS Hohe Promenade')).toBe('KS Hohe Promenade')
    // 'Nein' = asked and not at a Kantonsschule — a real stored answer on the
    // member, but not a school, so it must never land in ClubDesk's column.
    expect(cell('Nein')).toBe('')
    expect(cell(null)).toBe('')
    expect(kantonsschuleCell(' nein ')).toBe('')
  })

  it('Telefon Mobil mirrors Telefon Privat (one number → both)', () => {
    const cells = buildPushCsv([kacper], { create: true }).trim().split('\n')[1].split(';')
    expect(cells[3]).toBe(cells[17]) // Privat === Mobil
  })

  it('empty create-set optional cells stay empty (safe on a new contact)', () => {
    const row = buildPushCsv([{ ...kacper, phone: '', fee_category: null, joined_on: null, gruppen: '', cd_status: '' }], { create: true })
      .trim().split('\n')[1]
    const cells = row.split(';')
    // IBAN, Anrede, Nationalität, Federation of Origin, AHV, Wiedisync ID (no id),
    // Telefon Mobil, Beitragskategorie, Eintritt, Gruppen, Status, Lizenznummer,
    // Lizenzart. 15 (Gast) is deliberately NOT in this list — it is the one
    // contact column that is never empty (gastCell asserts 'Nein'), asserted
    // separately below.
    for (const i of [9, 10, 11, 12, 13, 14, 15, 17, 18, 19, 20, 21, 26, 27]) expect(cells[i]).toBe('')
  })

  it('neutralises formula injection in the category cell', () => {
    const row = buildPushCsv([{ ...kacper, fee_category: '=SUM(A1)' }], { create: true })
      .trim().split('\n')[1]
    expect(row.split(';')[18]).toBe("'=SUM(A1)")
  })

  it('multi-team Gruppen stays one cell (comma is safe in semicolon CSV)', () => {
    const row = buildPushCsv([{ ...kacper, gruppen: 'VB H1 (Spieler*in), VB H2 (Spieler*in)' }], { create: true })
      .trim().split('\n')[1]
    const cells = row.split(';')
    expect(cells).toHaveLength(33)
    expect(cells[20]).toBe('VB H1 (Spieler*in), VB H2 (Spieler*in)')
  })
})

describe('deriveOffiziellenLizenz', () => {
  it('VB scorer OR referee → VB SC (VB referee is auto a scorer), BB by level, none → empty', () => {
    expect(deriveOffiziellenLizenz({ referee_vb: true, scorer_vb: true })).toBe('VB SC')
    expect(deriveOffiziellenLizenz({ referee_vb: true })).toBe('VB SC') // VB referee ⇒ auto scorer
    expect(deriveOffiziellenLizenz({ referee_bb: true })).toBe('') // BB referee is NOT auto a scorer
    expect(deriveOffiziellenLizenz({ scorer_vb: true })).toBe('VB SC')
    expect(deriveOffiziellenLizenz({ otr1_bb: true })).toBe('OTR1')
    expect(deriveOffiziellenLizenz({ otr2_bb: true })).toBe('OTR2')
    expect(deriveOffiziellenLizenz({})).toBe('')
    expect(deriveOffiziellenLizenz(null)).toBe('')
  })

  it('picks the HIGHEST rung when a member holds several — the single-value cell must not downgrade them', () => {
    // 43 members hold both OTR rungs on prod (an upgraded official keeps the
    // lower flag; Basketplan records both `*_since` dates). ClubDesk's picklist
    // holds one value, so choosing the lower one would report a qualified OTR2
    // as an OTR1 — which is what this order exists to prevent.
    expect(deriveOffiziellenLizenz({ otr1_bb: true, otr2_bb: true })).toBe('OTR2')
    expect(deriveOffiziellenLizenz({ otn1_bb: true, otn2_bb: true })).toBe('OTN2')
    // The coarse legacy flag never wins over a resolved level.
    expect(deriveOffiziellenLizenz({ otn_bb: true, otn2_bb: true })).toBe('OTN2')
    // A referee who is also a table official still reports the OTR rung, highest first.
    expect(deriveOffiziellenLizenz({ otr1_bb: true, otr2_bb: true, otn2_bb: true, otn_bb: true })).toBe('OTR2')
  })
})

describe('deriveSchiedsrichter', () => {
  it('Ja for a VB or BB referee, Nein otherwise', () => {
    expect(deriveSchiedsrichter({ referee_vb: true })).toBe('Ja')
    expect(deriveSchiedsrichter({ referee_bb: true })).toBe('Ja')
    expect(deriveSchiedsrichter({ scorer_vb: true })).toBe('Nein')
    expect(deriveSchiedsrichter({})).toBe('Nein')
    expect(deriveSchiedsrichter(null)).toBe('Nein')
  })
})

describe('deriveGruppen officials', () => {
  it('VB scorer → VB Schreiber*innen group; referees are NOT grouped', () => {
    expect(deriveGruppen({ membership_type: 'volleyball', officials_requested: 'Schreiber' })).toBe('VB Schreiber*innen')
    expect(deriveGruppen({ membership_type: 'volleyball', team: 'H1', role: 'Spieler*in', officials_requested: 'Schreiber' }))
      .toBe('VB H1 (Spieler*in), VB Schreiber*innen')
    expect(deriveGruppen({ membership_type: 'volleyball', officials_requested: 'Schiedsrichter' })).toBe('')
    expect(deriveGruppen({ membership_type: 'basketball', officials_requested: 'Schiedsrichter' })).toBe('')
  })
})

describe('deriveSektion', () => {
  it('section from sport, passive uses approver choice (default club) — slugs, migration 416', () => {
    expect(deriveSektion({ membership_type: 'volleyball' })).toBe('volleyball')
    expect(deriveSektion({ membership_type: 'basketball' })).toBe('basketball')
    expect(deriveSektion({ membership_type: 'passive', club_section_choice: 'volleyball' })).toBe('volleyball')
    expect(deriveSektion({ membership_type: 'passive', club_section_choice: 'Volleyball' })).toBe('volleyball')
    expect(deriveSektion({ membership_type: 'passive' })).toBe('club')
    expect(deriveSektion(null)).toBe('')
  })
  // The Passivmitglied Ja/Nein checkbox was deleted in ClubDesk on 2026-07-30 —
  // passive membership rides on Status alone (see deriveStatus below).
  it('passive registrations are marked via Status, not a checkbox', () => {
    expect(CD_PUSH_CREATE_HEADERS).not.toContain('Passivmitglied')
    expect(deriveStatus({ membership_type: 'passive' }, { wiedisync_active: true })).toBe('passive')
  })
})

describe('deriveMitgliederbeitrag', () => {
  it('maps the confirmed fees for both name families', () => {
    expect(deriveMitgliederbeitrag('VB Erwerbstätige')).toBe('440')
    expect(deriveMitgliederbeitrag('VB Student*in Meisterschaft')).toBe('380')
    expect(deriveMitgliederbeitrag('VB Studenten/Lehrlinge')).toBe('380')
    expect(deriveMitgliederbeitrag('BB Erwerbstätige')).toBe('520')
    expect(deriveMitgliederbeitrag('BB Erwerbstätig 1. Liga')).toBe('570')
    expect(deriveMitgliederbeitrag('BB Jugend Meisterschaft')).toBe('320')
    expect(deriveMitgliederbeitrag('BB Minis Turnier')).toBe('220')
    expect(deriveMitgliederbeitrag('Gratis')).toBe('0')
    expect(deriveMitgliederbeitrag('Passivmitglied')).toBe('40')
  })

  it('unknown or empty category yields an empty cell, never a guess', () => {
    expect(deriveMitgliederbeitrag('Sponsor')).toBe('')
    expect(deriveMitgliederbeitrag('')).toBe('')
    expect(deriveMitgliederbeitrag(null)).toBe('')
  })

  it('a guest pays base − 110 (floored at 0), never the no-Schreiber surcharge', () => {
    expect(deriveMitgliederbeitrag('VB Erwerbstätige', null, { isGuest: true })).toBe('330')
    expect(deriveMitgliederbeitrag('VB Schüler*in Meisterschaft', null, { isGuest: true })).toBe('200')
    expect(deriveMitgliederbeitrag('VB Turnier KWI', null, { isGuest: true })).toBe('0') // 110 − 110
    // The guest flag short-circuits the surcharge: an adult non-scorer (normally
    // 540) is billed 330, not 540 − 110.
    const adultNoLic = { scorer_vb: false, otr1_bb: false, otr2_bb: false, otn_bb: false, birthdate: '1990-01-01' }
    expect(deriveMitgliederbeitrag('VB Erwerbstätige', adultNoLic, { isGuest: true })).toBe('330')
    // An unknown category is still empty even for a guest.
    expect(deriveMitgliederbeitrag('Sponsor', null, { isGuest: true })).toBe('')
  })

  it('surcharges adult categories (inherently U16+) on a missing licence, regardless of birthdate', () => {
    const adultNoLic = { scorer_vb: false, otr1_bb: false, otr2_bb: false, otn_bb: false }
    expect(deriveMitgliederbeitrag('VB Erwerbstätige', adultNoLic)).toBe('540')
    expect(deriveMitgliederbeitrag('VB Erwerbstätige', { scorer_vb: true })).toBe('440')
    expect(deriveMitgliederbeitrag('VB Student*in Meisterschaft', adultNoLic)).toBe('480')
    expect(deriveMitgliederbeitrag('BB Erwerbstätige', adultNoLic)).toBe('620')
    expect(deriveMitgliederbeitrag('BB Erwerbstätige', { otr1_bb: true })).toBe('520')
    expect(deriveMitgliederbeitrag('BB Erwerbstätige 1. Liga', adultNoLic)).toBe('670')
    expect(deriveMitgliederbeitrag('BB Lernende/Studierende', adultNoLic)).toBe('520')
  })

  it('surcharges youth categories ONLY when the member is U16+ (born <= year-15)', () => {
    const youngVb = { scorer_vb: false, birthdate: '2013-05-01' } // ~13 → below U16
    const olderVb = { scorer_vb: false, birthdate: '2009-05-01' } // ~17 → U16+
    expect(deriveMitgliederbeitrag('VB Schüler*in Meisterschaft', youngVb)).toBe('310')
    expect(deriveMitgliederbeitrag('VB Schüler*in Meisterschaft', olderVb)).toBe('410')
    const youngBb = { otr1_bb: false, otr2_bb: false, otn_bb: false, birthdate: '2014-05-01' }
    const olderBb = { otr1_bb: false, otr2_bb: false, otn_bb: false, birthdate: '2008-05-01' }
    expect(deriveMitgliederbeitrag('BB Jugend Meisterschaft', youngBb)).toBe('320')
    expect(deriveMitgliederbeitrag('BB Jugend Meisterschaft', olderBb)).toBe('420')
    expect(deriveMitgliederbeitrag('BB Minis Turnier', youngBb)).toBe('220')
  })

  it('unknown birthdate on a youth category → base (never over-charge without the age)', () => {
    expect(deriveMitgliederbeitrag('BB Jugend Meisterschaft', { otr1_bb: false })).toBe('320')
    expect(deriveMitgliederbeitrag('VB Schüler*in Meisterschaft', { scorer_vb: false })).toBe('310')
  })

  it('does NOT surcharge VB intro tiers, passive or gratis (even for adults)', () => {
    const bare = { scorer_vb: false, otr1_bb: false, birthdate: '1990-01-01' }
    expect(deriveMitgliederbeitrag('VB Turnier KWI', bare)).toBe('110')
    expect(deriveMitgliederbeitrag('VB Schüler*in 1. Jahr', bare)).toBe('110')
    expect(deriveMitgliederbeitrag('Passivmitglied', bare)).toBe('40')
    expect(deriveMitgliederbeitrag('Gratis', bare)).toBe('0')
  })

  it('no member arg → base amount (safe default)', () => {
    expect(deriveMitgliederbeitrag('VB Erwerbstätige')).toBe('440')
    expect(deriveMitgliederbeitrag('BB Erwerbstätige')).toBe('520')
  })
})

describe('deriveStatus', () => {
  it('registration → active, passive registration → passive (slugs, migration 416)', () => {
    expect(deriveStatus({ membership_type: 'volleyball' }, { wiedisync_active: false })).toBe('active')
    expect(deriveStatus({ membership_type: 'basketball' }, null)).toBe('active')
    expect(deriveStatus({ membership_type: 'passive' }, { wiedisync_active: true })).toBe('passive')
  })

  it('no registration → active only when wiedisync_active, else empty', () => {
    expect(deriveStatus(null, { wiedisync_active: true })).toBe('active')
    expect(deriveStatus(null, { wiedisync_active: false })).toBe('')
    expect(deriveStatus(null, null)).toBe('')
    expect(deriveStatus(undefined, { wiedisync_active: 1 })).toBe('')
  })
})

describe('deriveGruppen', () => {
  it('derives sport-prefixed player groups from an approved registration', () => {
    expect(deriveGruppen({ membership_type: 'volleyball', team: 'H1', role: 'Spieler*in' }))
      .toBe('VB H1 (Spieler*in)')
    expect(deriveGruppen({ membership_type: 'basketball', team: 'HU14', role: 'Trainer*in' }))
      .toBe('BB HU14 (Trainer*in)')
  })

  it('derives a (Guest) group for a guest registration (VB and BB)', () => {
    expect(deriveGruppen({ membership_type: 'volleyball', team: 'H2', role: 'Guest' }))
      .toBe('VB H2 (Guest)')
    expect(deriveGruppen({ membership_type: 'basketball', team: 'HU16', role: 'Guest' }))
      .toBe('BB HU16 (Guest)')
  })

  it('joins multiple teams into one comma-separated cell', () => {
    expect(deriveGruppen({ membership_type: 'volleyball', team: 'H1, H2', role: 'Spieler*in' }))
      .toBe('VB H1 (Spieler*in), VB H2 (Spieler*in)')
  })

  it('returns empty for passive, unknown funktion or missing team', () => {
    expect(deriveGruppen({ membership_type: 'passive', team: '', role: 'VB Schiedsrichter' })).toBe('')
    expect(deriveGruppen({ membership_type: 'volleyball', team: 'H1', role: 'Andere' })).toBe('')
    expect(deriveGruppen({ membership_type: 'volleyball', team: '', role: 'Spieler*in' })).toBe('')
    expect(deriveGruppen(null)).toBe('')
  })
})

describe('mapKategorie', () => {
  it('passes unmapped values through verbatim (trimmed)', () => {
    expect(mapKategorie('  VB Erwerbstätige ')).toBe('VB Erwerbstätige')
    expect(mapKategorie(null)).toBe('')
    expect(mapKategorie(undefined)).toBe('')
  })

  it('maps slugs and legacy spellings to the register label (migration 417)', () => {
    expect(mapKategorie('vb_employed')).toBe('VB Erwerbstätige')
    expect(mapKategorie('bb_youth_league')).toBe('BB Jugend Meisterschaft')
    expect(mapKategorie('BB Junior:innen')).toBe('BB Jugend Meisterschaft')
    expect(mapKategorie('BB Minis')).toBe('BB Minis Turnier')
  })

  it('translates the legacy BB youth form values (2026-07-06 rename)', () => {
    expect(mapKategorie('BB Junior:innen')).toBe('BB Jugend Meisterschaft')
    expect(mapKategorie('BB Minis')).toBe('BB Minis Turnier')
    // the new form values pass through untouched
    expect(mapKategorie('BB Jugend Meisterschaft')).toBe('BB Jugend Meisterschaft')
    expect(mapKategorie('BB Minis Turnier')).toBe('BB Minis Turnier')
  })
})

describe('federationCell / nationalityCell (the PUSH shape of the coded fields)', () => {
  // ClubDesk's picklists, NOT the display names — "Großbritannien" is the value
  // its Nationalität field accepts; "Vereinigtes Königreich" lands the row in the
  // "nicht erkannte" bucket. The reader-facing counterparts live in
  // federations.js and must never be substituted here.
  const CD_NAMES = new Map([
    ['CH', 'Schweiz'], ['DE', 'Deutschland'], ['GB', 'Großbritannien'],
  ])

  it('maps a federation code to ClubDesk German — a first licence here is Schweiz', () => {
    expect(federationCell('CH', CD_NAMES)).toBe('Schweiz')
    expect(federationCell('', CD_NAMES)).toBe('')
    // An unknown code yields '' so the echo-back fills ClubDesk's own value
    // rather than a guessed spelling the import would reject.
    expect(federationCell('ZZ', CD_NAMES)).toBe('')
  })

  it('nationalityPushCell: the single-valued ClubDesk cell is the FIRST code', () => {
    expect(nationalityPushCell('DE,CH', CD_NAMES)).toBe('Deutschland')
    expect(nationalityPushCell('CH,DE', CD_NAMES)).toBe('Schweiz')
    expect(nationalityPushCell('', CD_NAMES)).toBe('')
    expect(nationalityPushCell(null, CD_NAMES)).toBe('')
    expect(nationalityPushCell('ZZ', CD_NAMES)).toBe('')
  })

  it('prependNationalityCode: an accepted ClubDesk nationality goes first, the list stays', () => {
    // The pre-418 trigger REPLACED 'IT,CH' with the one code — the data-loss bug.
    expect(prependNationalityCode('IT,CH', 'DE')).toBe('DE,IT,CH')
    expect(prependNationalityCode('IT,CH', 'CH')).toBe('CH,IT')
    expect(prependNationalityCode('IT,CH', 'IT')).toBe('IT,CH')
    expect(prependNationalityCode(null, 'DE')).toBe('DE')
    expect(prependNationalityCode('', 'de')).toBe('DE')
  })

  it('maps the nationality code list to ClubDesk German', () => {
    expect(nationalityCell('DE,CH', CD_NAMES)).toBe('Deutschland, Schweiz')
    expect(nationalityCell('GB', CD_NAMES)).toBe('Großbritannien')
    expect(nationalityCell('', CD_NAMES)).toBe('')
    // Legacy free text (or an older frontend's label) passes through rather than
    // vanishing from the change preview.
    expect(nationalityCell('Deutschland', CD_NAMES)).toBe('Deutschland')
  })
})

describe('trainerLicenceCell (members.trainer_licences → the ClubDesk cell)', () => {
  it('renders the club wording, not the stored codes', () => {
    expect(trainerLicenceCell('JS')).toBe('J+S')
    expect(trainerLicenceCell('JS,B')).toBe('J+S, B')
    expect(trainerLicenceCell('A')).toBe('A')
  })

  it('imposes canonical order so the cell is stable regardless of stored order', () => {
    expect(trainerLicenceCell('B,JS')).toBe('J+S, B')
    expect(trainerLicenceCell('A,B,C,JS')).toBe('J+S, C, B, A')
    expect(trainerLicenceCell('T2,JS')).toBe('J+S, Trainer 2')
  })

  it('spells the basketball rungs the way ClubDesk already holds them (migration 281)', () => {
    expect(trainerLicenceCell('T1')).toBe('Trainer 1')
    expect(trainerLicenceCell('T2')).toBe('Trainer 2')
    expect(trainerLicenceCell('T3')).toBe('Trainer 3')
    // The two ladders coexist in one cell and neither is rewritten as the other.
    expect(trainerLicenceCell('B,T2')).toBe('B, Trainer 2')
  })

  it('yields an empty cell for the empty states — the caller echo then protects the register', () => {
    expect(trainerLicenceCell(null)).toBe('')
    expect(trainerLicenceCell(undefined)).toBe('')
    expect(trainerLicenceCell('')).toBe('')
  })

  it('drops unknown codes rather than guessing a spelling ClubDesk never had', () => {
    expect(trainerLicenceCell('D')).toBe('')
    expect(trainerLicenceCell('JS,D')).toBe('J+S')
  })
})

describe('parseTrainerLicenceCell (the ClubDesk cell → codes, for down-sync + drift)', () => {
  it('round-trips everything trainerLicenceCell can emit', () => {
    for (const codes of ['JS', 'JS,C', 'JS,C,B,A', 'B', 'A', 'JS,B',
                         'T1', 'T2', 'T3', 'JS,T2', 'C,T2', 'JS,C,B,A,T1,T2,T3']) {
      expect(parseTrainerLicenceCell(trainerLicenceCell(codes))).toBe(codes)
    }
  })

  it('survives the hand-edited spellings a free-text column invites', () => {
    expect(parseTrainerLicenceCell('J+S, B')).toBe('JS,B')
    expect(parseTrainerLicenceCell('b, j+s')).toBe('JS,B')      // order normalized
    expect(parseTrainerLicenceCell('J+S / B')).toBe('JS,B')
    expect(parseTrainerLicenceCell('J + S')).toBe('JS')
    expect(parseTrainerLicenceCell('Jugend+Sport, Trainer A')).toBe('JS,A')
    expect(parseTrainerLicenceCell('Trainer B')).toBe('B')
    expect(parseTrainerLicenceCell('Stufe C')).toBe('C')
    expect(parseTrainerLicenceCell('JS;C')).toBe('JS,C')
  })

  it('reads the basketball rungs the register actually holds today (migration 281)', () => {
    // The three live values in ClubDesk on 2026-08-05.
    expect(parseTrainerLicenceCell('Trainer 1')).toBe('T1')
    expect(parseTrainerLicenceCell('Trainer 2+')).toBe('T2')   // '+' is shorthand, not a rung
    expect(parseTrainerLicenceCell('trainer 3')).toBe('T3')
    expect(parseTrainerLicenceCell('J+S/Trainer 2')).toBe('JS,T2')
    // Both ladders in one cell, each kept as itself.
    expect(parseTrainerLicenceCell('Trainer 1, B')).toBe('B,T1')
  })

  it('keeps the word "Trainer" ambiguous between the ladders — only a digit makes it a BB rung', () => {
    // The trap: 'Trainer' is on the skip list so 'Trainer B' yields B. Lifting
    // 'Trainer <digit>' must not break that, and a bare digit is not a rung.
    expect(parseTrainerLicenceCell('Trainer B')).toBe('B')
    expect(parseTrainerLicenceCell('Trainer C')).toBe('C')
    expect(parseTrainerLicenceCell('Trainer')).toBe('')
    expect(parseTrainerLicenceCell('2')).toBe('')
    expect(parseTrainerLicenceCell('Stufe 2')).toBe('')
    expect(parseTrainerLicenceCell('Trainer 4')).toBe('')
  })

  it('does not find rungs inside ordinary words — the false-positive that would forge a qualification', () => {
    expect(parseTrainerLicenceCell('Basketball Trainer')).toBe('')
    expect(parseTrainerLicenceCell('Ausbildung')).toBe('')
    expect(parseTrainerLicenceCell('keine')).toBe('')
  })

  it('returns empty for the empty states', () => {
    expect(parseTrainerLicenceCell(null)).toBe('')
    expect(parseTrainerLicenceCell('   ')).toBe('')
  })

  it('only ever emits values migration 281 CHECK accepts', () => {
    const dbCheck = /^(JS|C|B|A|T1|T2|T3)(,(JS|C|B|A|T1|T2|T3))*$/
    for (const cell of ['J+S, B', 'Trainer A', 'j+s/c/b/a', 'Stufe C', 'JS',
                        'Trainer 1', 'Trainer 2+', 'J+S, Trainer 3', 'Trainer 1, B']) {
      expect(parseTrainerLicenceCell(cell)).toMatch(dbCheck)
    }
  })
})

describe('trainerLicenceDisplay (admin email, reader language)', () => {
  it('never translates J+S — it is a federal programme name, not a description', () => {
    for (const loc of ['de', 'gsw', 'en', 'fr', 'it']) {
      expect(trainerLicenceDisplay('JS', loc)).toBe('J+S')
    }
  })

  it('translates the ladder rungs', () => {
    expect(trainerLicenceDisplay('JS,B', 'de')).toBe('J+S, Trainer B')
    expect(trainerLicenceDisplay('JS,B', 'fr')).toBe('J+S, Entraîneur B')
    expect(trainerLicenceDisplay('JS,B', 'it')).toBe('J+S, Allenatore B')
  })

  it('translates the basketball rungs too — the number stays, the noun localizes', () => {
    expect(trainerLicenceDisplay('T2', 'de')).toBe('Trainer 2')
    expect(trainerLicenceDisplay('T2', 'fr')).toBe('Entraîneur 2')
    expect(trainerLicenceDisplay('T2', 'it')).toBe('Allenatore 2')
    expect(trainerLicenceDisplay('JS,T1', 'en')).toBe('J+S, Trainer 1')
  })

  it('falls back to English for an unknown locale rather than printing raw codes', () => {
    expect(trainerLicenceDisplay('B', 'xx')).toBe('Trainer B')
  })
})

describe('parseTrainerLicenceCodes', () => {
  it('matches the frontend helper: canonical order, de-duplicated, unknowns dropped', () => {
    expect(parseTrainerLicenceCodes('a,b,c,js')).toEqual(['JS', 'C', 'B', 'A'])
    expect(parseTrainerLicenceCodes('C,C')).toEqual(['C'])
    expect(parseTrainerLicenceCodes('D')).toEqual([])
  })
})

describe('buildPushCsv — Trainer Lizenz column', () => {
  it('sends the rendered cell, and echoes ClubDesk own value when the member has not answered', () => {
    const csv = buildPushCsv([
      { id: 1, clubdesk_id: '100', trainer_licences: 'JS,B' },
      { id: 2, clubdesk_id: '101', trainer_licences: null, trainer_licences_cd: 'J+S, C' },
      { id: 3, clubdesk_id: '102', trainer_licences: null },
    ])
    const lines = csv.split('\n')
    const header = lines[0].split(';')
    const col = header.indexOf('Trainer Lizenz')
    expect(col).toBeGreaterThan(-1)
    expect(lines[1].split(';')[col]).toBe('J+S, B')
    // Echo: an unanswered member must never blank the register.
    expect(lines[2].split(';')[col]).toBe('J+S, C')
    // Nothing on either side → empty cell, which ClubDesk treats as a no-op.
    expect(lines[3].split(';')[col]).toBe('')
  })
})

describe('buildPushCsv — Telefon Privat echo', () => {
  it('sends the member number, and ClubDesk own number VERBATIM when wiedisync has none', () => {
    const csv = buildPushCsv([
      { id: 1, clubdesk_id: '100', phone: '079 794 50 99' },
      // /up stashes ClubDesk's own `Telefon Privat` here when wiedisync is empty.
      // It must go back UNCHANGED: normalizePhone is an outgoing repair for OUR
      // value, and reshaping a cell we are only handing back would rewrite the
      // register. `079598279` is a real prod case — 9 digits, one short of a CH
      // mobile, so it does not normalize at all.
      { id: 2, clubdesk_id: '101', phone: null, phone_cd: '079598279' },
      { id: 3, clubdesk_id: '102', phone: null },
    ])
    const lines = csv.split('\n')
    const col = lines[0].split(';').indexOf('Telefon Privat')
    expect(col).toBeGreaterThan(-1)
    expect(lines[1].split(';')[col]).toBe('+41 79 794 50 99')
    expect(lines[2].split(';')[col]).toBe('079598279')
    expect(lines[3].split(';')[col]).toBe('')
  })
})

// The native dues run bills from feeBreakdown, so the itemisation is not a
// display detail — `amount` is what a member is actually invoiced. The
// deriveMitgliederbeitrag suite above already pins the arithmetic; these pin
// the two things only the dues run relies on: the split, and baseOverride.
describe('feeBreakdown', () => {
  const adultNoLic = { scorer_vb: false, otr1_bb: false }

  it('itemises base and surcharge rather than just the total', () => {
    expect(feeBreakdown('VB Erwerbstätige', adultNoLic))
      .toEqual({ category: 'vb_employed', base: 440, surcharge: 100, discount: 0, guest_discount: 0, amount: 540 })
    expect(feeBreakdown('VB Erwerbstätige', { scorer_vb: true }))
      .toEqual({ category: 'vb_employed', base: 440, surcharge: 0, discount: 0, guest_discount: 0, amount: 440 })
  })

  it('agrees with deriveMitgliederbeitrag on every mapped category', () => {
    // One engine or two: this is the test that says which.
    for (const k of Object.keys(CD_BEITRAG_MAP)) {
      for (const m of [null, adultNoLic, { scorer_vb: true, birthdate: '2000-01-01' }]) {
        expect(String(feeBreakdown(k, m).amount)).toBe(deriveMitgliederbeitrag(k, m))
        expect(String(feeBreakdown(k, m, { isGuest: true }).amount))
          .toBe(deriveMitgliederbeitrag(k, m, { isGuest: true }))
      }
    }
  })

  it('a guest is discounted and never surcharged', () => {
    expect(feeBreakdown('VB Erwerbstätige', adultNoLic, { isGuest: true }))
      .toEqual({ category: 'vb_employed', base: 440, surcharge: 0, discount: 0, guest_discount: 110, amount: 330 })
  })

  it('caps the guest discount at the base — no negative invoice', () => {
    // 'VB Turnier KWI' is 110: the discount takes it to exactly 0, not below.
    expect(feeBreakdown('VB Turnier KWI', null, { isGuest: true }))
      .toEqual({ category: 'vb_tournament_kwi', base: 110, surcharge: 0, discount: 0, guest_discount: 110, amount: 0 })
    // 'Gratis' is 0: reporting a 110 discount off nothing would be a lie.
    expect(feeBreakdown('Gratis', null, { isGuest: true }))
      .toEqual({ category: 'free', base: 0, surcharge: 0, discount: 0, guest_discount: 0, amount: 0 })
  })

  // DU20 / MiniVB are out of the duty system, so a player core only there owes
  // no scorer duty and the CHF 100 that buys it out never applies (2026-10-19).
  describe('duty-free roster (DU20 / MiniVB)', () => {
    const du20Girl = { scorer_vb: false, birthdate: '2009-04-01' } // U16+ by the age gate

    it('drops the rule surcharge on a U16+ youth category', () => {
      expect(feeBreakdown('vb_pupil_league', du20Girl).surcharge).toBe(100)
      expect(feeBreakdown('vb_pupil_league', du20Girl, { dutyFree: true }))
        .toEqual({ category: 'vb_pupil_league', base: 310, surcharge: 0, discount: 0, guest_discount: 0, amount: 310 })
      expect(deriveMitgliederbeitrag('vb_pupil_tournament', du20Girl, { dutyFree: true })).toBe('210')
    })

    it('a per-member surcharge override still wins', () => {
      expect(feeBreakdown('vb_pupil_league', { ...du20Girl, fee_surcharge_override: true }, { dutyFree: true }).amount)
        .toBe(410)
    })

    it('anything but true keeps the rule', () => {
      for (const v of [undefined, null, false, 'true', 1]) {
        expect(feeBreakdown('vb_pupil_league', du20Girl, { dutyFree: v }).surcharge, `dutyFree=${JSON.stringify(v)}`).toBe(100)
      }
    })

    it('registrationDutyFree: only volleyball registrations naming DU20 / MiniVB alone', () => {
      expect(registrationDutyFree({ membership_type: 'volleyball', team: 'DU20' })).toBe(true)
      expect(registrationDutyFree({ membership_type: 'volleyball', team: ' DU20 , MiniVB ' })).toBe(true)
      // Also on a team that does duty → owes it there.
      expect(registrationDutyFree({ membership_type: 'volleyball', team: 'DU20, D4' })).toBe(false)
      expect(registrationDutyFree({ membership_type: 'volleyball', team: 'HU20' })).toBe(false)
      expect(registrationDutyFree({ membership_type: 'volleyball', team: '' })).toBe(false)
      expect(registrationDutyFree({ membership_type: 'volleyball', team: null })).toBe(false)
      expect(registrationDutyFree({ membership_type: 'basketball', team: 'DU20' })).toBe(false)
    })
  })

  it('baseOverride replaces the base but keeps the surcharge rules', () => {
    // What a season rate change looks like: schedule says 460, duty still owed.
    expect(feeBreakdown('VB Erwerbstätige', adultNoLic, { baseOverride: 460 }))
      .toEqual({ category: 'vb_employed', base: 460, surcharge: 100, discount: 0, guest_discount: 0, amount: 560 })
  })

  // Migration 299. These four columns are the club's answer to "this person
  // pays something else", and they have to hold in BOTH fee consumers — the
  // native dues run and the ClubDesk CREATE push — or the treasurer is back to
  // correcting amounts by hand in ClubDesk.
  describe('per-member overrides', () => {
    it('fee_base_override beats the category map', () => {
      expect(feeBreakdown('VB Erwerbstätige', { scorer_vb: true, fee_base_override: 300 }))
        .toEqual({ category: 'vb_employed', base: 300, surcharge: 0, discount: 0, guest_discount: 0, amount: 300 })
    })

    it('fee_base_override also beats the season rate schedule', () => {
      // The schedule is the whole club's number; the member override is this
      // person's. The more specific one wins, or the exception is unexpressable.
      expect(feeBreakdown('VB Erwerbstätige', { scorer_vb: true, fee_base_override: 300 }, { baseOverride: 460 }).base)
        .toBe(300)
    })

    it('fee_surcharge_override false waives the CHF 100 the rule would add', () => {
      // The exact case the club used to handle as a post-hoc write-off.
      expect(feeBreakdown('VB Erwerbstätige', { scorer_vb: false, fee_surcharge_override: false }))
        .toEqual({ category: 'vb_employed', base: 440, surcharge: 0, discount: 0, guest_discount: 0, amount: 440 })
    })

    it('fee_surcharge_override true also ADDS one the rule would not', () => {
      expect(feeBreakdown('VB Erwerbstätige', { scorer_vb: true, fee_surcharge_override: true }).amount).toBe(540)
    })

    it('only true and false decide — anything else falls through to the rule', () => {
      // Migration 300 made this a boolean. A row that still carried a NUMBER, or
      // an undefined key from a SELECT that forgot the column, must not read as
      // "waive" — that would silently under-bill.
      for (const v of [null, undefined, 0, 100, '', 'true']) {
        expect(feeBreakdown('VB Erwerbstätige', { scorer_vb: false, fee_surcharge_override: v }).amount,
          `fee_surcharge_override=${JSON.stringify(v)}`).toBe(540)
      }
    })

    it('fee_discount applies when the caller passes no per-run discount', () => {
      expect(feeBreakdown('VB Erwerbstätige', { scorer_vb: true, fee_discount: 40 }))
        .toEqual({ category: 'vb_employed', base: 440, surcharge: 0, discount: 40, guest_discount: 0, amount: 400 })
    })

    it('a per-run discount wins over the standing one', () => {
      // The run is a decision being made now; it must be able to differ.
      expect(feeBreakdown('VB Erwerbstätige', { scorer_vb: true, fee_discount: 40 }, { discount: 100 }).amount)
        .toBe(340)
      // …but the default `discount: 0` every caller sends is "none named", not
      // "cancel the member's", or the dues run would silently ignore the column.
      expect(feeBreakdown('VB Erwerbstätige', { scorer_vb: true, fee_discount: 40 }, { discount: 0 }).amount)
        .toBe(400)
    })

    it('fee_discount_pct takes a percentage of what is owed, surcharge included', () => {
      // 440 + 100 = 540 owed; 10% of that is 54, not 44 (a percentage of the
      // base alone would quietly under-discount every surcharged member).
      expect(feeBreakdown('VB Erwerbstätige', { scorer_vb: false, fee_discount_pct: 10 }))
        .toEqual({ category: 'vb_employed', base: 440, surcharge: 100, discount: 54, guest_discount: 0, amount: 486 })
    })

    it('a percentage rounds to rappen and 100% bills exactly zero', () => {
      expect(feeBreakdown('VB Schüler*in Turnier', { fee_discount_pct: 33.33 }).discount).toBe(69.99)
      expect(feeBreakdown('VB Erwerbstätige', { scorer_vb: true, fee_discount_pct: 100 }).amount).toBe(0)
    })

    it('a CHF discount wins over a percentage on the same row', () => {
      // The DB CHECK forbids both, so this only decides what a legacy or
      // hand-written row does — it must resolve, not produce NaN.
      expect(feeBreakdown('VB Erwerbstätige', { scorer_vb: true, fee_discount: 40, fee_discount_pct: 50 }).discount)
        .toBe(40)
    })

    it('caps the standing discount at what is owed — never a negative bill', () => {
      expect(feeBreakdown('Passivmitglied', { fee_discount: 500 }))
        .toEqual({ category: 'passive', base: 40, surcharge: 0, discount: 40, guest_discount: 0, amount: 0 })
    })

    it('reads Postgres numerics, which arrive as strings', () => {
      // A typeof check here would read every override as absent and silently
      // bill the derived amount.
      expect(feeBreakdown('VB Erwerbstätige', { scorer_vb: true, fee_base_override: '300.00' }).base).toBe(300)
      expect(feeBreakdown('VB Erwerbstätige', { scorer_vb: true, fee_discount: '40.00' }).amount).toBe(400)
      expect(feeBreakdown('VB Erwerbstätige', { scorer_vb: true, fee_discount_pct: '10.00' }).discount).toBe(44)
    })

    it('an absent / null override changes nothing', () => {
      const bare = { scorer_vb: false }
      const nulled = {
        scorer_vb: false, fee_base_override: null, fee_surcharge_override: null,
        fee_discount: null, fee_discount_pct: null,
      }
      expect(feeBreakdown('VB Erwerbstätige', nulled)).toEqual(feeBreakdown('VB Erwerbstätige', bare))
    })

    it('a guest keeps the CHF 110 reduction, and an override still reaches the push', () => {
      // Guests are never surcharged by the rule; an explicit override is a human
      // decision about this person and outranks it.
      expect(feeBreakdown('VB Erwerbstätige', { fee_base_override: 300 }, { isGuest: true }))
        .toEqual({ category: 'vb_employed', base: 300, surcharge: 0, discount: 0, guest_discount: 110, amount: 190 })
      expect(deriveMitgliederbeitrag('VB Erwerbstätige', { fee_base_override: 300 }, { isGuest: true })).toBe('190')
    })

    it('the ClubDesk push bills the override, not the category', () => {
      // deriveMitgliederbeitrag is what a brand-new ClubDesk contact is created
      // with. Deriving 540 for somebody the treasurer priced at 300 would need
      // the same hand-correction the override exists to remove.
      expect(deriveMitgliederbeitrag('VB Erwerbstätige', { scorer_vb: false })).toBe('540')
      expect(deriveMitgliederbeitrag('VB Erwerbstätige', { scorer_vb: false, fee_surcharge_override: false })).toBe('440')
      expect(deriveMitgliederbeitrag('VB Erwerbstätige', { scorer_vb: false, fee_base_override: 300 })).toBe('400')
    })
  })

  it('accepts a Postgres numeric override, which arrives as a string', () => {
    // knex/pg hands back `numeric` as '440.00'; a typeof check would drop it
    // and silently fall through to the hardcoded map.
    expect(feeBreakdown('VB Erwerbstätige', null, { baseOverride: '460.00' }).base).toBe(460)
  })

  it('bills an override for a category outside the map, unsurcharged', () => {
    // e.g. 'VB Schüler*in Meisterschaft mit Abzug' (vb_pupil_league_discounted, 417) — a rate
    // and we do not invent a surcharge for a name the rules do not know.
    expect(feeBreakdown('VB Schüler*in Meisterschaft mit Abzug', adultNoLic, { baseOverride: 200 }))
      .toEqual({ category: 'vb_pupil_league_discounted', base: 200, surcharge: 0, discount: 0, guest_discount: 0, amount: 200 })
  })

  it('returns null when there is no base — never a guessed amount', () => {
    expect(feeBreakdown('Sponsor')).toBeNull()
    expect(feeBreakdown(null)).toBeNull()
    expect(feeBreakdown('Sponsor', null, { baseOverride: '' })).toBeNull()
  })
})

// The treasurer's on-demand reduction. It lives in the fee model rather than in
// the endpoint because it is part of "what does this member pay", and because
// the endpoint is not importable on its own — this is the only place the cap can
// be pinned by a test.
describe('feeBreakdown — on-demand discount', () => {
  const adultNoLic = { scorer_vb: false, otr1_bb: false }

  it('reduces the amount and reports what was granted', () => {
    // The club's most common case: waiving the CHF 100 surcharge, which it
    // currently does by writing the amount off after billing.
    const f = feeBreakdown('VB Erwerbstätige', adultNoLic, { discount: 100 })
    expect(f).toMatchObject({ base: 440, surcharge: 100, discount: 100, amount: 440 })
  })

  it('caps at what is owed — a bill never goes negative', () => {
    const f = feeBreakdown('Passivmitglied', null, { discount: 9999 })
    expect(f).toMatchObject({ base: 40, discount: 40, amount: 0 })
  })

  it('caps against the POST-adjustment total, not the base', () => {
    // Guest pays 330; a 400 discount may only take 330 off, not 440.
    const f = feeBreakdown('VB Erwerbstätige', null, { isGuest: true, discount: 400 })
    expect(f).toMatchObject({ base: 440, guest_discount: 110, discount: 330, amount: 0 })
    // …and it stacks correctly on a surcharged bill: 440+100 = 540, less 40.
    expect(feeBreakdown('VB Erwerbstätige', adultNoLic, { discount: 40 }).amount).toBe(500)
  })

  it('treats a typo as no discount rather than as a credit', () => {
    for (const bad of [undefined, null, 0, -50, 'abc', NaN, '']) {
      const f = feeBreakdown('VB Erwerbstätige', null, { discount: bad })
      expect(f.discount).toBe(0)
      expect(f.amount).toBe(440)
    }
  })

  it('rounds to rappen', () => {
    expect(feeBreakdown('VB Erwerbstätige', null, { discount: 10.005 }).amount).toBe(429.99)
  })

  it('leaves deriveMitgliederbeitrag untouched — the push never discounts', () => {
    // deriveMitgliederbeitrag passes only isGuest, so a stray opts.discount on
    // that path can never reach the ClubDesk cell.
    expect(deriveMitgliederbeitrag('VB Erwerbstätige', adultNoLic, { discount: 500 })).toBe('540')
  })
})

// ── The register triple (migration 302) ──────────────────────────────────────
// Status / Eintritt / Austritt are the only cells an UPDATE row may overwrite in
// ClubDesk's own authoritative fields. The rule that keeps that safe is narrow
// and worth pinning precisely: a cell is overwritten ONLY when the member's
// pending push names that exact field. Everything else echoes the register back.
describe('registerCell — what may overwrite the legal register', () => {
  const cdHeld = { clubdesk: 'Aktivmitglied' }

  it('echoes ClubDesk when the pending push does not name the field', () => {
    // The IBAN-changed case: a member is flagged for a push for an unrelated
    // reason, and their (possibly week-stale) status must not ride along.
    expect(registerCell('register_status', {
      changed: new Set(['iban']), wiedi: 'Ehemaliges Mitglied', ...cdHeld,
    })).toBe('Aktivmitglied')
  })

  it('sends wiedisync when the pending push names the field', () => {
    expect(registerCell('register_status', {
      changed: new Set(['register_status']), wiedi: 'Ehemaliges Mitglied', ...cdHeld,
    })).toBe('Ehemaliges Mitglied')
  })

  it('never blanks the register — an empty wiedisync value falls back to ClubDesk', () => {
    // ClubDesk ignores empty cells on import anyway; this is the layer that
    // makes that a guarantee rather than a dependency on the vendor.
    expect(registerCell('left_on', {
      changed: new Set(['left_on']), wiedi: '', clubdesk: '31.05.2025',
    })).toBe('31.05.2025')
    expect(registerCell('left_on', {
      changed: new Set(['left_on']), wiedi: null, clubdesk: null,
    })).toBe('')
  })

  it('fills an empty register cell from wiedisync even without a pending change', () => {
    // The pre-302 fill behaviour, preserved: a contact created in ClubDesk and
    // linked afterwards still gets its entry date.
    expect(registerCell('joined_on', {
      changed: new Set(), wiedi: '27.06.2026', clubdesk: '',
    })).toBe('27.06.2026')
  })

  it('falls back to the derivation only when both sides are empty', () => {
    expect(registerCell('joined_on', {
      changed: new Set(), wiedi: '', clubdesk: '', fallback: '01.09.2026',
    })).toBe('01.09.2026')
    // ClubDesk's own value still beats the derivation.
    expect(registerCell('joined_on', {
      changed: new Set(), wiedi: '', clubdesk: '23.06.1992', fallback: '01.09.2026',
    })).toBe('23.06.1992')
  })

  it('treats a missing/garbage change set as "echo", never as "overwrite"', () => {
    expect(registerCell('register_status', { wiedi: 'Verstorben', ...cdHeld })).toBe('Aktivmitglied')
  })
})

describe('changedPushFields', () => {
  it('reads both shapes knex hands back for a jsonb column', () => {
    const arr = [{ field: 'register_status', old_value: null, new_value: 'Ehrenmitglied' }]
    expect([...changedPushFields(arr)]).toEqual(['register_status'])
    expect([...changedPushFields(JSON.stringify(arr))]).toEqual(['register_status'])
  })

  it('degrades to an EMPTY set on anything unparseable — empty means echo', () => {
    // Fails safe in the direction that protects the register: an unreadable
    // change log must never be read as "overwrite everything".
    for (const bad of [null, undefined, '', 'not json', '{"not":"an array"}', 42]) {
      expect(changedPushFields(bad).size).toBe(0)
    }
    expect([...changedPushFields([{ no_field: 1 }, null, { field: 'iban' }])]).toEqual(['iban'])
  })
})

describe('buildPushCsv — the register triple end to end', () => {
  const linked = { ...kacper, register_status: 'Ehemaliges Mitglied', left_on: '2026-08-10' }

  it('leaves Status and Austritt at ClubDesk values when nothing named them', () => {
    const cells = buildPushCsv([{ ...linked, register_status_cd: 'Aktivmitglied', austritt_cd: '' }])
      .trim().split('\n')[1].split(';')
    expect(cells[21]).toBe('Aktivmitglied')  // Status — the register's own
    expect(cells[22]).toBe('')               // Austritt — nothing to echo, nothing sent
  })

  it('carries the departure once the member is flagged for exactly that change', () => {
    const cells = buildPushCsv([{
      ...linked,
      register_status_cd: 'Aktivmitglied',
      clubdesk_push_changes: [
        { field: 'register_status', old_value: 'Aktivmitglied', new_value: 'Ehemaliges Mitglied' },
        { field: 'left_on', old_value: null, new_value: '2026-08-10' },
      ],
    }]).trim().split('\n')[1].split(';')
    expect(cells[21]).toBe('Ehemaliges Mitglied')
    expect(cells[22]).toBe('10.08.2026')  // dd.mm.yyyy, like every other date cell
  })
})

describe('registration fee preview (GET /registration/:id/fee) — same engine as the CREATE push', () => {
  // Mirrors the syntheticMember built in registration.js's /registration/:id/fee:
  // birthdate + licence flags derived from the registration, fee_discount(_pct)
  // from the registration's own columns (migration 367), isGuest always false
  // (a brand-new registrant cannot already be a roster guest), no baseOverride
  // (the push never consults finance_dues_rates either).
  it('derives the base + surcharge from category and licence flags, no discount', () => {
    const reg = { fee_category: 'vb_employed', birthdate: '1990-01-01', scorer_vb: false }
    const derived = feeBreakdown(reg.fee_category, { ...reg, fee_discount: null, fee_discount_pct: null }, { isGuest: false })
    expect(derived.base).toBe(440)
    expect(derived.surcharge).toBe(100) // adult category, no scorer licence → owed
    expect(derived.amount).toBe(540)
  })

  it('a scorer licence on the registration waives the surcharge', () => {
    const reg = { fee_category: 'vb_employed', birthdate: '1990-01-01', scorer_vb: true }
    const derived = feeBreakdown(reg.fee_category, reg, { isGuest: false })
    expect(derived.surcharge).toBe(0)
    expect(derived.amount).toBe(440)
  })

  it('applies the registration-level CHF discount, capped at what is owed', () => {
    const reg = { fee_category: 'passive', fee_discount: 9999, fee_discount_pct: null }
    const effective = feeBreakdown(reg.fee_category, reg, { isGuest: false })
    expect(effective.base).toBe(40)
    expect(effective.discount).toBe(40) // never below zero
    expect(effective.amount).toBe(0)
  })

  it('applies the registration-level percentage discount', () => {
    const reg = { fee_category: 'vb_tournament_kwi', fee_discount: null, fee_discount_pct: 50 }
    const effective = feeBreakdown(reg.fee_category, reg, { isGuest: false })
    expect(effective.base).toBe(110)
    expect(effective.discount).toBe(55)
    expect(effective.amount).toBe(55)
  })

  it('an unknown category yields null — never a guessed amount', () => {
    expect(feeBreakdown('Some Typo Category', {}, { isGuest: false })).toBeNull()
  })
})

// ── Sektion / Lizenz bestellt (2026-09-24) ──────────────────────────────────
describe('buildPushCsv — Sektion + Lizenz bestellt', () => {
  const base = { id: 729, uuid: 'u', first_name: 'Paula', last_name: 'Farina', clubdesk_id: '1001338', email: 'p@example.com' }
  const updateCells = (m) => {
    const [header, row] = buildPushCsv([{ ...base, ...m }]).trim().split('\n')
    const h = header.split(';'); const c = row.split(';')
    return (name) => c[h.indexOf(name)]
  }
  it('fills an empty register cell from wiedisync on an UPDATE', () => {
    const cell = updateCells({ club_section: 'KSCW', lizenz_bestellt: '12.09.2026', license_nr: '339816', licence_category: 'RLL' })
    expect(cell('Sektion')).toBe('KSCW')
    expect(cell('Lizenz bestellt')).toBe('12.09.2026')
    expect(cell('Lizenznummer')).toBe('339816')
    expect(cell('Lizenzart')).toBe('RLL')
  })
  it("never overwrites the register's own cell on an UPDATE", () => {
    const cell = updateCells({ club_section: 'KSCW', sektion_cd: 'Basketball', lizenz_bestellt: '12.09.2026', lizenz_bestellt_cd: '01.08.2025' })
    expect(cell('Sektion')).toBe('Basketball')
    expect(cell('Lizenz bestellt')).toBe('01.08.2025')
  })
  it('carries Lizenz bestellt on a CREATE, and falls back to members.sektion without a registration', () => {
    const [header, row] = buildPushCsv([{ ...base, clubdesk_id: null, club_section: 'KSCW', lizenz_bestellt: '12.09.2026' }], { create: true }).trim().split('\n')
    const h = header.split(';'); const c = row.split(';')
    expect(c[h.indexOf('Lizenz bestellt')]).toBe('12.09.2026')
    expect(c[h.indexOf('Sektion')]).toBe('KSCW')
  })
})

// ── E-Mail Alternativ (2026-10-20) ──────────────────────────────────────────
describe('buildPushCsv — E-Mail Alternativ from billing_email', () => {
  const base = { id: 120, uuid: 'u', first_name: 'Lena', last_name: 'Bachmann', clubdesk_id: '1000120', email: 'lena@example.com' }
  const updateCells = (m) => {
    const [header, row] = buildPushCsv([{ ...base, ...m }]).trim().split('\n')
    const h = header.split(';'); const c = row.split(';')
    return (name) => c[h.indexOf(name)]
  }
  it('fills an empty register cell with the billing email, lowercased', () => {
    expect(updateCells({ billing_email: ' Parent@Example.CH ' })('E-Mail Alternativ')).toBe('parent@example.ch')
  })
  it("never overwrites the register's own alternative address", () => {
    expect(updateCells({ billing_email: 'parent@example.ch', email_alternativ_cd: 'other@example.ch' })('E-Mail Alternativ')).toBe('other@example.ch')
  })
  it('stays empty when there is no billing email, it is malformed, or it repeats the main E-Mail', () => {
    expect(updateCells({})('E-Mail Alternativ')).toBe('')
    expect(updateCells({ billing_email: 'not-an-address' })('E-Mail Alternativ')).toBe('')
    expect(updateCells({ billing_email: 'LENA@example.com' })('E-Mail Alternativ')).toBe('')
  })
  it('carries the billing email on a CREATE', () => {
    const [header, row] = buildPushCsv([{ ...base, clubdesk_id: null, billing_email: 'parent@example.ch' }], { create: true }).trim().split('\n')
    expect(row.split(';')[header.split(';').indexOf('E-Mail Alternativ')]).toBe('parent@example.ch')
  })
})

describe('member values at the ClubDesk border (migration 415)', () => {
  it('pushes the German salutation, school and licence-category cells', async () => {
    const { kantonsschuleCell, lizenzartCell, coerceProposalValue } = await import('../clubdesk-update.js')
    expect(kantonsschuleCell('none')).toBe('')
    expect(kantonsschuleCell('other')).toBe('')
    expect(kantonsschuleCell('Nein')).toBe('')
    expect(kantonsschuleCell('KS Rämibühl (Realgymnasium)')).toBe('KS Rämibühl')
    expect(lizenzartCell('official')).toBe('')
    expect(lizenzartCell('Offizielle/r')).toBe('')
    expect(lizenzartCell('RLL')).toBe('RLL')
    // The conflict rule stages ClubDesk's cell; the accept stores the slug.
    expect(coerceProposalValue('salutation', 'Herr')).toEqual({ ok: true, value: 'mr' })
    expect(coerceProposalValue('salutation', 'ms')).toEqual({ ok: true, value: 'ms' })
    expect(coerceProposalValue('salutation', 'Dr.')).toEqual({ ok: false })
  })
})

describe('register status + section at the ClubDesk border (migration 416)', () => {
  it('a CREATE row sends ClubDesk wording for slug values', async () => {
    const { buildPushCsv, CD_PUSH_CREATE_HEADERS } = await import('../clubdesk-update.js')
    const m = {
      id: 1, uuid: 'u-1', first_name: 'Mia', last_name: 'Muster', email: 'm@x.ch',
      register_status: null, cd_status: 'passive', cd_sektion: 'club', club_section: 'club',
      salutation: 'ms', cantonal_school: 'none', licence_category: 'official',
    }
    const csv = buildPushCsv([m], { create: true })
    const [header, row] = csv.replace(/^﻿/, '').trim().split(/\r?\n/)
    const cols = header.split(';'); const cells = row.split(';')
    const cell = (h) => cells[cols.indexOf(h)]
    expect(CD_PUSH_CREATE_HEADERS).toContain('Status')
    expect(cell('Status')).toBe('Passivmitglied')
    expect(cell('Sektion')).toBe('KSCW')
    expect(cell('Anrede')).toBe('Frau')
    expect(cell('Mittelschule ZH')).toBe('')
    expect(cell('Lizenzart')).toBe('')
  })
})
