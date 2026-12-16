// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (k: string) => k }) }))

import HoldToConfirmButton from './HoldToConfirmButton'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('HoldToConfirmButton', () => {
  let host: HTMLDivElement
  let root: Root
  const onConfirm = vi.fn()
  beforeEach(() => {
    vi.useFakeTimers()
    onConfirm.mockReset()
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    act(() => root.render(<HoldToConfirmButton onConfirm={onConfirm} duration={1000}>Delete</HoldToConfirmButton>))
  })
  afterEach(() => {
    act(() => root.unmount())
    host.remove()
    vi.useRealTimers()
  })
  const key = (type: 'keydown' | 'keyup', k: string) =>
    act(() => { host.querySelector('button')!.dispatchEvent(new KeyboardEvent(type, { key: k, bubbles: true, cancelable: true })) })

  it('confirms after holding Space for the full duration', () => {
    key('keydown', ' ')
    act(() => { vi.advanceTimersByTime(999) })
    expect(onConfirm).not.toHaveBeenCalled()
    act(() => { vi.advanceTimersByTime(2) })
    expect(onConfirm).toHaveBeenCalledTimes(1)
  })

  it('does nothing when released early', () => {
    key('keydown', 'Enter')
    act(() => { vi.advanceTimersByTime(500) })
    key('keyup', 'Enter')
    act(() => { vi.advanceTimersByTime(2000) })
    expect(onConfirm).not.toHaveBeenCalled()
  })

  it('announces the hold requirement to screen readers', () => {
    const btn = host.querySelector('button')!
    const hint = host.querySelector(`#${CSS.escape(btn.getAttribute('aria-describedby')!)}`)
    expect(hint?.textContent).toBe('holdToConfirm')
  })
})
