// @vitest-environment happy-dom
//
// Reference data (halls) is cached for 10 minutes by default, an explicit staleTime
// still wins, and a write through invalidateForCollection refetches it at once.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { QueryClientProvider } from '@tanstack/react-query'

const h = vi.hoisted(() => ({ fetchItems: vi.fn() }))
vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  fetchItems: h.fetchItems,
}))

import { queryClient, useCollection, invalidateForCollection, REFERENCE_STALE_MS } from './query'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

function Halls({ staleTime }: { staleTime?: number }) {
  useCollection('halls', { sort: ['name'], limit: 5, staleTime })
  return null
}
function Games() {
  useCollection('games', { limit: 5 })
  return null
}

describe('reference data stale time', () => {
  let root: Root
  const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 10)) })
  const mount = async (ui: ReactNode) => {
    await act(async () => { root.render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>) })
    await flush()
  }
  const staleTimeOf = (name: string) =>
    queryClient.getQueryCache().getAll().find((q) => q.queryKey[1] === name)?.observers[0]?.options.staleTime

  beforeEach(() => {
    queryClient.clear()
    h.fetchItems.mockReset()
    h.fetchItems.mockResolvedValue([])
    root = createRoot(document.createElement('div'))
  })
  afterEach(async () => { await act(async () => { root.unmount() }) })

  it('gives halls 10 minutes and leaves other collections on the default', async () => {
    await mount(<><Halls /><Games /></>)
    expect(staleTimeOf('halls')).toBe(REFERENCE_STALE_MS.halls)
    expect(staleTimeOf('halls')).toBe(600_000)
    expect(staleTimeOf('games')).toBeUndefined() // falls back to the 30 s client default
  })

  it('lets an explicit staleTime win', async () => {
    await mount(<Halls staleTime={0} />)
    expect(staleTimeOf('halls')).toBe(0)
  })

  it('refetches on invalidation although the data is still fresh', async () => {
    await mount(<Halls />)
    expect(h.fetchItems).toHaveBeenCalledTimes(1)
    await act(async () => { invalidateForCollection('halls') })
    await flush()
    expect(h.fetchItems).toHaveBeenCalledTimes(2)
  })

  it('is emptied by queryClient.clear() (sign-out)', async () => {
    await mount(<Halls />)
    expect(queryClient.getQueryCache().getAll()).toHaveLength(1)
    queryClient.clear()
    expect(queryClient.getQueryCache().getAll()).toHaveLength(0)
  })
})
