import { useEffect, type RefObject } from 'react'
import { useLocation, useNavigationType } from 'react-router-dom'

// <main> is the scroller (not the window), so the browser's own restoration never
// applies. Remember its scrollTop per history entry and put it back on Back/Forward.
const saved = new Map<string, number>()

export function useMainScrollRestore(ref: RefObject<HTMLElement | null>, ready: boolean) {
  const { key } = useLocation()
  const navType = useNavigationType()

  useEffect(() => {
    const el = ref.current
    if (!ready || !el) return
    const onScroll = () => saved.set(key, el.scrollTop)
    el.addEventListener('scroll', onScroll, { passive: true })

    // Pages fill in after their data loads, so keep trying until the content is tall enough.
    const target = navType === 'POP' ? saved.get(key) : undefined
    let raf = 0
    let tries = 0
    const restore = () => {
      if (target == null) return
      el.scrollTop = target
      if (Math.abs(el.scrollTop - target) > 1 && tries++ < 60) raf = requestAnimationFrame(restore)
    }
    restore()

    return () => {
      el.removeEventListener('scroll', onScroll)
      cancelAnimationFrame(raf)
    }
  }, [key, navType, ready, ref])
}
