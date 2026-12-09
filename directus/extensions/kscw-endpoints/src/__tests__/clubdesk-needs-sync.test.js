/**
 * The needs-sync board's push count and officials diff (09.12.2026).
 *
 * `pending_push` gates step 3 of the sync path and its Done card, so it must
 * count exactly what /up carries: these pin the shared guards it reuses.
 * Hermetic — pure functions plus a tiny knex stand-in.
 */
import { describe, it, expect, vi } from 'vitest'
import { updateCarried, wouldDuplicateIds, officialsPushDiff, likelyNonMember, needsManualFix } from '../clubdesk-update.js'

describe('updateCarried (/up stale-link + blank-risk guards)', () => {
  const present = new Set(['1001'])
  it('false when the linked contact is gone from the export', () => {
    expect(updateCarried({ clubdesk_id: '9999' }, present, null)).toBe(false)
  })
  it('trims a padded clubdesk_id like /up does', () => {
    expect(updateCarried({ clubdesk_id: ' 1001 ' }, present, null)).toBe(true)
  })
  it('a blank risk holds the member back only beside a conflict or a fill', () => {
    expect(updateCarried({ clubdesk_id: '1001' }, present, { blank_risk: ['birthdate'], conflicts: [{ field: 'email' }], fills: [] })).toBe(false)
    expect(updateCarried({ clubdesk_id: '1001' }, present, { blank_risk: ['birthdate'], conflicts: [], fills: [{ field: 'iban' }] })).toBe(false)
    // /up's drift call drops a member with nothing to report, so it pushes this one
    expect(updateCarried({ clubdesk_id: '1001' }, present, { blank_risk: ['birthdate'], conflicts: [], fills: [] })).toBe(true)
    expect(updateCarried({ clubdesk_id: '1001' }, present, { blank_risk: [], conflicts: [{ field: 'email' }], fills: [] })).toBe(true)
  })
})

describe('wouldDuplicateIds (the would-duplicate CREATE guard, one copy)', () => {
  function db(names) {
    const calls = []
    const d = vi.fn(() => {
      const q = {
        whereRaw: (_sql, params) => { calls.push(params); return q },
        distinct: async () => names.map((nm) => ({ nm })),
      }
      return q
    })
    d.raw = (x) => x
    return { d, calls }
  }
  it('returns only the members whose name a contact carries, case- and space-insensitively', async () => {
    const { d } = db(['anna weber'])
    const ids = await wouldDuplicateIds(d, [
      { id: 1, first_name: ' Anna ', last_name: 'WEBER' },
      { id: 2, first_name: 'Ben', last_name: 'Weber' },
    ])
    expect([...ids]).toEqual([1])
  })
  it('no names → empty set and no query', async () => {
    const { d } = db(['anna weber'])
    expect((await wouldDuplicateIds(d, [])).size).toBe(0)
    expect((await wouldDuplicateIds(d, [{ id: 3, first_name: ' ', last_name: '' }])).size).toBe(0)
    expect(d).not.toHaveBeenCalled()
  })
})

describe('likelyNonMember', () => {
  it('flags the technical addresses the preview leaves unticked', () => {
    expect(likelyNonMember('system@x.ch')).toBe(true)
    expect(likelyNonMember('a@kscw.ch')).toBe(true)
    expect(likelyNonMember('x@kscw.clubdesk.com')).toBe(true)
    expect(likelyNonMember('a@example.com')).toBe(false)
    expect(likelyNonMember(null)).toBe(false)
  })
})

describe('needsManualFix (board rows no sync step clears)', () => {
  it('awaiting link: only a create that may match a contact', () => {
    expect(needsManualFix('awaiting_link', { lost: { lost: false } })).toBe(true)
    expect(needsManualFix('awaiting_link', { lost: { lost: true } })).toBe(false) // step 2 "Push again"
    expect(needsManualFix('awaiting_link', {})).toBe(false) // no down since the push: the next down settles it
  })
  it('pending: only what /up holds back', () => {
    expect(needsManualFix('pending', { held: true })).toBe(true)
    expect(needsManualFix('pending', { held: false })).toBe(false)
  })
  it('not linked: would-duplicate or likely non-member', () => {
    expect(needsManualFix('not_linked', { dup: true })).toBe(true)
    expect(needsManualFix('not_linked', { nonMember: true })).toBe(true)
    expect(needsManualFix('not_linked', {})).toBe(false)
  })
  it('departed is new from ClubDesk, not a manual fix', () => {
    expect(needsManualFix('departed', { held: true, dup: true })).toBe(false)
  })
})

describe('officialsPushDiff (what an officials push change does to the single cell)', () => {
  const named = (...f) => new Set(f)
  it('already in ClubDesk → landed', () => {
    expect(officialsPushDiff('otr1_bb', { otr1_bb: true, cell: 'OTR1' }, named('otr1_bb')))
      .toEqual({ field: 'otr1_bb', wiedisync: 'OTR1', clubdesk: 'OTR1', landed: true })
    // a lower rung under a higher cell on the same ladder is covered too
    expect(officialsPushDiff('otr1_bb', { otr1_bb: true, otr2_bb: true, cell: 'OTR2' }, named('otr1_bb', 'otr2_bb')).landed).toBe(true)
    expect(officialsPushDiff('scorer_vb', { scorer_vb: true, cell: 'VB SC' }, named('scorer_vb')).landed).toBe(true)
  })
  it('an empty cell is a fill, no marker', () => {
    expect(officialsPushDiff('otr1_bb', { otr1_bb: true, cell: '' }, named('otr1_bb')))
      .toEqual({ field: 'otr1_bb', wiedisync: 'OTR1', clubdesk: '' })
  })
  it('a named upgrade shows the real old cell, no marker', () => {
    expect(officialsPushDiff('otr2_bb', { otr1_bb: true, otr2_bb: true, cell: 'OTR1' }, named('otr2_bb')))
      .toEqual({ field: 'otr2_bb', wiedisync: 'OTR2', clubdesk: 'OTR1' })
  })
  it('a change the cell can never take → unpushable', () => {
    expect(officialsPushDiff('otr2_bb', { otr2_bb: true, otn2_bb: true, cell: 'OTN' }, named('otr2_bb')))
      .toEqual({ field: 'otr2_bb', wiedisync: 'OTR2', clubdesk: 'OTN', unpushable: true })
    // a VB scorer + BB OTR2 whose cell is VB SC: the BB change cannot land
    expect(officialsPushDiff('otr2_bb', { scorer_vb: true, otr2_bb: true, cell: 'VB SC' }, named('otr2_bb')).unpushable).toBe(true)
    // …and with cell OTR2 it has landed, whatever the VB flag says
    expect(officialsPushDiff('otr2_bb', { scorer_vb: true, otr2_bb: true, cell: 'OTR2' }, named('otr2_bb')).landed).toBe(true)
  })
  it('tolerates a member the drift join missed', () => {
    expect(officialsPushDiff('otr1_bb', undefined, named('otr1_bb'))).toMatchObject({ unpushable: true })
  })
})
