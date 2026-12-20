import { describe, it, expect } from 'vitest'
import { parseGroupSendSummary, formatGroupSendAudience, groupSendAudienceItems, groupSendNotMailed, pickTrackedGroupSend, GROUP_SEND_RESULT_MS, type GroupSendStatus } from '../groupSendSummary'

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

describe('group send status', () => {
  const now = Date.parse('2026-12-20T12:50:00Z')
  const status = (over: Partial<GroupSendStatus>): GroupSendStatus => ({
    state: 'done', total: 294, sent: 294, failed: 0, audience_size: 302,
    skipped: { noEmail: 1, optedOut: 4, duplicate: 1, suppressed: 2 },
    started_at: '2026-12-20T12:43:16Z', finished_at: '2026-12-20T12:44:19Z', ...over,
  })

  it('counts everyone in the audience who was not mailed', () => {
    expect(groupSendNotMailed(status({}).skipped)).toBe(8)
    expect(groupSendNotMailed(null)).toBe(0)
  })

  it('shows a send that ended minutes ago after a reload', () => {
    expect(pickTrackedGroupSend([{ id: 1 }, { id: 2, send_status: status({}) }], now, null)?.id).toBe(2)
  })

  it('prefers a running send over a finished one', () => {
    const list = [{ id: 2, send_status: status({}) }, { id: 3, send_status: status({ state: 'sending', finished_at: null }) }]
    expect(pickTrackedGroupSend(list, now, null)?.id).toBe(3)
  })

  it('drops old and dismissed results, but never a running send', () => {
    const done = [{ id: 2, send_status: status({}) }]
    expect(pickTrackedGroupSend(done, Date.parse('2026-12-20T12:44:19Z') + GROUP_SEND_RESULT_MS + 1, null)).toBeNull()
    expect(pickTrackedGroupSend(done, now, 2)).toBeNull()
    expect(pickTrackedGroupSend([{ id: 2 }], now, null)).toBeNull()
  })
})
