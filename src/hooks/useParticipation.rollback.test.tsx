// @vitest-environment happy-dom
//
// An RSVP is shown at once (optimistic). When the server refuses it, the old answer
// must come back AND the member must be told why, never a silent flip back.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, useEffect, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { QueryClientProvider } from '@tanstack/react-query'

const h = vi.hoisted(() => ({
  fetchItems: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  remove: vi.fn(),
  toastError: vi.fn(),
  auth: { user: { id: 'viewer' } },
  i18n: { t: (key: string) => key },
}))

vi.mock('../lib/api', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  fetchItems: h.fetchItems,
}))
vi.mock('react-i18next', () => ({
  initReactI18next: { type: '3rdParty', init: () => {} },
  useTranslation: () => h.i18n,
}))
vi.mock('../i18n', () => ({ default: h.i18n }))
vi.mock('sonner', () => ({ toast: { error: h.toastError, info: vi.fn(), success: vi.fn() } }))
vi.mock('./useAuth', () => ({ useAuth: () => h.auth }))
vi.mock('./useRealtime', () => ({ useRealtime: () => {} }))
vi.mock('./useMyCoveringAbsence', () => ({ useMyCoveringAbsence: () => ({ hasAbsence: false }) }))
vi.mock('./useMutation', () => ({
  useMutation: () => ({ create: h.create, update: h.update, remove: h.remove }),
}))

import { queryClient } from '../lib/query'
import { useParticipation } from './useParticipation'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const mine = { id: 'p1', member: 'viewer', activity_type: 'training', activity_id: 't1', status: 'confirmed', is_staff: false, guest_count: 0 }

describe('useParticipation: refused write rolls back and explains', () => {
  let root: Root
  let api: ReturnType<typeof useParticipation>
  const Probe = () => {
    const r = useParticipation('training', 't1', undefined, undefined, false, [mine as never])
    useEffect(() => { api = r })
    return null
  }
  const settle = async (step?: () => void) => {
    await act(async () => { step?.() })
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)) })
  }
  const mount = (ui: ReactNode) => settle(() => {
    root.render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>)
  })

  beforeEach(() => {
    queryClient.clear()
    for (const m of [h.fetchItems, h.create, h.update, h.remove, h.toastError]) m.mockReset()
    root = createRoot(document.createElement('div'))
  })
  afterEach(async () => { await act(async () => { root.unmount() }) })

  it('shows the new answer while the write is in flight, then restores the old one on a deadline refusal', async () => {
    let reject!: (e: unknown) => void
    h.update.mockReturnValue(new Promise((_, rej) => { reject = rej }))
    await mount(<Probe />)
    expect(api.effectiveStatus).toBe('confirmed')

    await settle(() => { void api.setStatus('declined') })
    expect(api.effectiveStatus).toBe('declined') // optimistic, server has not answered
    expect(h.toastError).not.toHaveBeenCalled()

    await settle(() => reject(new Error('The deadline to answer has passed')))
    expect(api.effectiveStatus).toBe('confirmed') // rolled back
    expect(h.toastError).toHaveBeenCalledWith('participation:rsvpRefusedDeadline')
  })

  it('uses the generic message for any other refusal', async () => {
    h.update.mockRejectedValue(new Error('Request failed with status 500'))
    await mount(<Probe />)
    await settle(() => { void api.setStatus('tentative') })
    expect(api.effectiveStatus).toBe('confirmed')
    expect(h.toastError).toHaveBeenCalledWith('common:rsvpNotSaved')
  })
})
