import { describe, it, expect } from 'vitest'
import { parseGroupSendSummary, formatGroupSendAudience, groupSendAudienceItems } from '../groupSendSummary'

const label = (k: string) => ({ 'team:80': 'H1', 'team:94': 'D2', 'role:board': 'Vorstand', 'cdgroup:referee_vb': 'Schiris VB' } as Record<string, string>)[k] ?? k

describe('group send summary', () => {
  it('parses a finished send', () => {
    const s = parseGroupSendSummary('Group send: team:80 + season:2026/27, season:2026/27 + team:94, role:board, cdgroup:referee_vb (258 recipients)')
    expect(s).toEqual({
      clauses: [['team:80', 'season:2026/27'], ['season:2026/27', 'team:94'], ['role:board'], ['cdgroup:referee_vb']],
      count: 258,
      pending: false,
    })
    expect(formatGroupSendAudience(s!, label)).toBe('H1, D2, Vorstand, Schiris VB · 2026/27')
  })

  it('parses a send still running', () => {
    expect(parseGroupSendSummary('Group send: role:board (sending to 9 recipients…)')).toMatchObject({ count: 9, pending: true })
  })

  it('leaves ordinary addresses alone', () => {
    expect(parseGroupSendSummary('anna@example.com, ben@example.com')).toBeNull()
  })

  it('keeps an AND filter together and does not invent a season', () => {
    const s = parseGroupSendSummary('Group send: sektion:volleyball + fn:coach (12 recipients)')!
    expect(formatGroupSendAudience(s, (k) => k.toUpperCase())).toBe('SEKTION:VOLLEYBALL + FN:COACH')
  })

  it('gives one chip per clause, season pulled out, duplicates dropped', () => {
    const s = parseGroupSendSummary('Group send: team:80 + season:2026/27, season:2026/27 + team:80, role:board (5 recipients)')!
    expect(groupSendAudienceItems(s)).toEqual({ items: [['team:80'], ['role:board']], season: '2026/27' })
  })
})
