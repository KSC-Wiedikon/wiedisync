import { describe, it, expect } from 'vitest'
import { parsePerson, sameName, diffLicences } from '../bp-officials.js'

// Shape of basketplan.ch findPersonById.do (09.12.2026), values replaced.
const PAGE = `
<input type="text" name="familyName" value="Ruebsam" class="input">
<input type="text" name="firstName" value="Roger Paul" class="input">
<td>OTN 2 seit:</td><td><input type="hidden" name="nationalTableReferee2" value=""/><input type="text" name="nationalTableReferee2" disabled="true" value=""></td>
<td>OTN 1 seit:</td><td><input type="hidden" name="nationalTableReferee1" value=""/></td>
<td>OTR 2 seit:</td><td><input type="hidden" name="regionalTableReferee2" value="24.03.2013"/></td>
<td>OTR 1 seit:</td><td><input type="hidden" name="regionalTableReferee1" value=""/></td>
<td class="txt8">Last Game Written</td>
<td class="txt8">17.05.2025</td>`

describe('parsePerson', () => {
  it('reads the four since-dates and the last game written', () => {
    expect(parsePerson(PAGE)).toEqual({
      since: { otr1_bb: null, otr2_bb: '2013-03-24', otn1_bb: null, otn2_bb: null },
      lastScored: '2025-05-17',
      familyName: 'Ruebsam',
      firstName: 'Roger Paul',
    })
  })
  it('refuses a form without the licence fields instead of reading "no licence"', () => {
    expect(() => parsePerson('<input name="familyName" value="X">')).toThrow(/regionalTableReferee1/)
  })
  it('returns null for the short read-only view (no form at all)', () => {
    expect(parsePerson('<html>Cognome Raskaj Nome Bruno … Logout</html>')).toBeNull()
  })
})

describe('sameName', () => {
  it.each([
    [{ first_name: 'Roger', last_name: 'Rübsam' }, { firstName: 'Roger', familyName: 'Ruebsam' }],
    [{ first_name: 'Carola', last_name: 'Haueter' }, { firstName: 'Carola', familyName: 'Haueter-Kühnlein' }],
    [{ first_name: 'Magali', last_name: 'Lønow' }, { firstName: 'Magali', familyName: 'Lonow' }],
    [{ first_name: 'Anja', last_name: 'Jiménez' }, { firstName: 'Anja', familyName: 'Jimenez' }],
    [{ first_name: 'Julien', last_name: 'Brugger' }, { firstName: 'Julien Shea', familyName: 'Brugger' }],
  ])('matches %o', (m, p) => expect(sameName(m, p)).toBe(true))
  it('rejects another person behind the same licence number', () => {
    expect(sameName({ first_name: 'Anna', last_name: 'Meier' }, { firstName: 'Bruno', familyName: 'Keller' })).toBe(false)
    expect(sameName({ first_name: 'Anna', last_name: 'Meier' }, { firstName: 'Bruno', familyName: 'Meier' })).toBe(false)
  })
})

describe('diffLicences', () => {
  it('proposes gains with their date and removals without one', () => {
    const member = { otr1_bb: true, otr2_bb: false, otn1_bb: false, otn2_bb: true }
    const since = { otr1_bb: '2026-11-05', otr2_bb: '2026-11-20', otn1_bb: null, otn2_bb: null }
    expect(diffLicences(member, since)).toEqual([
      { field: 'otr2_bb', proposed_value: true, since: '2026-11-20' },
      { field: 'otn2_bb', proposed_value: false, since: null },
    ])
  })
  it('treats a null flag as no licence', () => {
    expect(diffLicences({ otr1_bb: null }, { otr1_bb: null, otr2_bb: null, otn1_bb: null, otn2_bb: null })).toEqual([])
  })
})
