/**
 * ThemeProvider — dark/light theme provider component.
 *
 * Split out of `hooks/useTheme.tsx` (which keeps the context + the `useTheme`
 * hook) so neither module exports both a React component and non-component
 * values — required by react-refresh/only-export-components (Fast Refresh).
 */

import { useEffect, useState, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { ThemeContext, type Theme } from './useTheme'

// Where the user last pressed: the theme change grows out of that point.
let lastPress: { x: number; y: number } | null = null

const applyThemeClass = (next: Theme) => {
  document.documentElement.classList.toggle('dark', next === 'dark')
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setTheme] = useState<Theme>(() => {
    const stored = localStorage.getItem('wiedisync-theme') as Theme | null
    return stored === 'light' ? 'light' : 'dark'
  })

  useEffect(() => {
    const root = document.documentElement
    if (theme === 'dark') {
      root.classList.add('dark')
    } else {
      root.classList.remove('dark')
    }
    localStorage.setItem('wiedisync-theme', theme)
  }, [theme])

  useEffect(() => {
    const remember = (e: PointerEvent) => { lastPress = { x: e.clientX, y: e.clientY } }
    document.addEventListener('pointerdown', remember, { capture: true, passive: true })
    // A keyboard toggle grows from the centre, not from an old click.
    const forget = () => { lastPress = null }
    document.addEventListener('keydown', forget, { capture: true, passive: true })
    return () => {
      document.removeEventListener('pointerdown', remember, { capture: true })
      document.removeEventListener('keydown', forget, { capture: true })
    }
  }, [])

  const toggleTheme = () => {
    const next: Theme = theme === 'dark' ? 'light' : 'dark'
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (reduced || typeof document.startViewTransition !== 'function') {
      setTheme(next)
      return
    }
    // Same-document view transition: snapshot, swap the theme, then reveal the new
    // snapshot through a circle that grows from the pressed button. Instant fallback above.
    // Taps are swallowed by the snapshot layer until it ends (pointer-events: none on
    // ::view-transition does not help in Chromium), so keep it under 200 ms.
    const x = lastPress?.x ?? window.innerWidth / 2
    const y = lastPress?.y ?? window.innerHeight / 2
    const radius = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y))
    const transition = document.startViewTransition(() => {
      flushSync(() => setTheme(next))
      applyThemeClass(next)
    })
    transition.ready.then(() => {
      document.documentElement.animate(
        { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`] },
        { duration: 180, easing: 'cubic-bezier(0.77, 0, 0.175, 1)', pseudoElement: '::view-transition-new(root)' },
      )
    }).catch(() => {})
  }

  return (
    <ThemeContext.Provider value={{ theme, toggleTheme }}>
      {children}
    </ThemeContext.Provider>
  )
}
