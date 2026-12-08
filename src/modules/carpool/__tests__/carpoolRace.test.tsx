// @vitest-environment happy-dom
//
// A board load that started before an action (modal open, tab refocus) must not land
// after the action's fresh board and paint the old one back.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClientProvider } from '@tanstack/react-query'

const h = vi.hoisted(() => ({ kscwApi: vi.fn(), auth: { user: { id: 'viewer' } } }))
vi.mock('../../../lib/api', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  kscwApi: h.kscwApi,
}))
vi.mock('../../../hooks/useAuth', () => ({ useAuth: () => h.auth }))

import { queryClient } from '../../../lib/query'
import { carpoolBoardKey, useCarpoolActions, useCarpoolBoard, type CarpoolBoardResponse } from '../carpoolApi'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const board = (tag: string) => ({ activity: { id: 1 }, data: { tag }, in_scope: true }) as unknown as CarpoolBoardResponse

describe('car pool board vs. an action', () => {
  beforeEach(() => { queryClient.clear(); h.kscwApi.mockReset() })

  it('keeps the action result when an older load finishes later', async () => {
    let actions!: ReturnType<typeof useCarpoolActions>
    function Probe() {
      useCarpoolBoard('game', '1')
      actions = useCarpoolActions('game', '1')
      return null
    }
    let finishLoad!: (v: CarpoolBoardResponse) => void
    h.kscwApi.mockImplementationOnce(async () => board('first'))                            // load on open
    h.kscwApi.mockImplementationOnce(() => new Promise((res) => { finishLoad = res }))   // refetch (tab refocus)
    h.kscwApi.mockImplementationOnce(async () => ({ data: { tag: 'after-join' } }))        // join

    const root = createRoot(document.createElement('div'))
    await act(async () => { root.render(<QueryClientProvider client={queryClient}><Probe /></QueryClientProvider>) })
    await act(async () => { await new Promise((r) => setTimeout(r, 20)) })
    act(() => { void queryClient.invalidateQueries({ queryKey: ['carpool'] }) })
    await act(async () => { await actions.join(5, 1) })
    await act(async () => { finishLoad(board('before-join')) })

    const cached = queryClient.getQueryData<CarpoolBoardResponse>(carpoolBoardKey('game', '1', 'viewer'))
    expect((cached?.data as unknown as { tag: string } | undefined)?.tag).toBe('after-join')
    act(() => root.unmount())
  })
})
