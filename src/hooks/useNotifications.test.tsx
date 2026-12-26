// @vitest-environment happy-dom
//
// Bell actions: mark-read is optimistic and rolls back with a toast on failure;
// "mark all read" and "clear read" are ONE batch request, not one per row.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, useEffect } from 'react'
import { createRoot } from 'react-dom/client'

const api = vi.hoisted(() => ({
  fetchItems: vi.fn(),
  updateRecord: vi.fn(),
  updateRecords: vi.fn(),
  deleteRecord: vi.fn(),
  deleteRecords: vi.fn(),
}))
vi.mock('../lib/api', () => api)
vi.mock('./useAuth', () => ({ useAuth: () => ({ user: { id: 'u1' }, isLoading: false }) }))
vi.mock('./useRealtime', () => ({ useRealtime: vi.fn() }))
vi.mock('../i18n', () => ({ default: { t: (k: string) => k } }))
const toastError = vi.hoisted(() => vi.fn())
vi.mock('sonner', () => ({ toast: { error: toastError } }))

import { useNotifications } from './useNotifications'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let result: ReturnType<typeof useNotifications>
function Probe() {
  const r = useNotifications()
  useEffect(() => { result = r })
  return null
}
const rows = [
  { id: 'a', read: false, member: 'u1' },
  { id: 'b', read: false, member: 'u1' },
  { id: 'c', read: true, member: 'u1' },
]
const mount = async () => {
  const root = createRoot(document.createElement('div'))
  await act(async () => { root.render(<Probe />) })
}
const reads = () => result.notifications.map((n) => n.read)

describe('useNotifications', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    api.fetchItems.mockResolvedValue(rows.map((r) => ({ ...r })))
  })

  it('markAsRead shows read at once and rolls back with a toast when the write fails', async () => {
    await mount()
    let reject!: (e: Error) => void
    api.updateRecord.mockReturnValue(new Promise((_, rj) => { reject = rj }))
    let p!: Promise<void>
    await act(async () => { p = result.markAsRead('a') })
    expect(reads()).toEqual([true, false, true])
    await act(async () => { reject(new Error('x')); await p })
    expect(reads()).toEqual([false, false, true])
    expect(toastError).toHaveBeenCalledTimes(1)
  })

  it('markAllAsRead sends one batch request', async () => {
    await mount()
    api.updateRecords.mockResolvedValue(undefined)
    await act(async () => { await result.markAllAsRead() })
    expect(api.updateRecords).toHaveBeenCalledTimes(1)
    expect(api.updateRecords).toHaveBeenCalledWith('notifications', ['a', 'b'], { read: true })
    expect(api.updateRecord).not.toHaveBeenCalled()
    expect(reads()).toEqual([true, true, true])
  })

  it('markAllAsRead rolls back only the rows it flipped when the batch fails', async () => {
    await mount()
    api.updateRecords.mockRejectedValue(new Error('x'))
    await act(async () => { await result.markAllAsRead() })
    expect(reads()).toEqual([false, false, true])
    expect(toastError).toHaveBeenCalledTimes(1)
  })

  it('clearAllRead deletes the read rows in one batch request', async () => {
    await mount()
    api.deleteRecords.mockResolvedValue(undefined)
    await act(async () => { await result.clearAllRead() })
    expect(api.deleteRecords).toHaveBeenCalledWith('notifications', ['c'])
    expect(result.notifications.map((n) => n.id)).toEqual(['a', 'b'])
  })
})
