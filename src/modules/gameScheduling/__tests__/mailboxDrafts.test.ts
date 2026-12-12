import { describe, expect, it } from 'vitest'
import { mergeDrafts, type MailboxDraftData } from '../hooks/useMailboxDrafts'

const data = (subject: string): MailboxDraftData => ({ mode: 'new', to: '', cc: '', subject, html: '' })
const srv = (id: string, subject: string, at: string) => ({ id, data: data(subject), updated_at: at, updated_by_name: 'A' })

describe('mergeDrafts', () => {
  it('shows an offline draft the server has not seen', () => {
    const { drafts } = mergeDrafts(null, { a: { id: 'a', data: data('offline'), updated_at: '2026-12-12T10:00:00Z', synced: false } })
    expect(drafts.map((d) => [d.data.subject, d.local])).toEqual([['offline', true]])
  })

  it('newer local edit wins over the server copy, older does not', () => {
    const server = [srv('a', 'server', '2026-12-12T10:00:00Z'), srv('b', 'server b', '2026-12-12T10:00:00Z')]
    const { drafts } = mergeDrafts(server, {
      a: { id: 'a', data: data('local newer'), updated_at: '2026-12-12T11:00:00Z', synced: false },
      b: { id: 'b', data: data('local older'), updated_at: '2026-12-12T09:00:00Z', synced: true },
    })
    expect(drafts.map((d) => d.data.subject)).toEqual(['local newer', 'server b'])
  })

  it('a local delete hides the server row; a synced copy gone from the server is stale', () => {
    const server = [srv('a', 'server', '2026-12-12T10:00:00Z')]
    const { drafts, stale } = mergeDrafts(server, {
      a: { id: 'a', data: null, updated_at: '2026-12-12T11:00:00Z', synced: false, deleted: true },
      b: { id: 'b', data: data('sent elsewhere'), updated_at: '2026-12-12T09:00:00Z', synced: true },
    })
    expect(drafts).toEqual([])
    expect(stale).toEqual(['b'])
  })
})
