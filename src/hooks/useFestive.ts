import { useSyncExternalStore } from 'react'
import { currentHoliday, type HolidayTheme } from '../utils/holidays'

// Per-device switch in Options: hides the crest decoration and the page effects.
// The Home greeting has its own close button and is not affected.
const KEY = 'wiedisync-festive-off'
const EVENT = 'wiedisync-festive-change'

let today: HolidayTheme | null | undefined
const todayTheme = () => (today === undefined ? (today = currentHoliday().theme) : today)

function readOff(): boolean {
  try { return localStorage.getItem(KEY) === '1' } catch { return false }
}

function subscribe(cb: () => void) {
  window.addEventListener(EVENT, cb)
  window.addEventListener('storage', cb) // another tab flipped it
  return () => { window.removeEventListener(EVENT, cb); window.removeEventListener('storage', cb) }
}

export function setFestiveOff(off: boolean) {
  try { if (off) localStorage.setItem(KEY, '1'); else localStorage.removeItem(KEY) } catch { /* storage blocked */ }
  window.dispatchEvent(new Event(EVENT))
}

/** Today's holiday look, or null when there is none or the member switched it off. */
export function useFestiveTheme(): HolidayTheme | null {
  const off = useSyncExternalStore(subscribe, readOff, () => false)
  return off ? null : todayTheme()
}

/** For the Options switch: today's look (null = no switch to show) and whether it is off. */
export function useFestiveSwitch(): { theme: HolidayTheme | null; off: boolean } {
  const off = useSyncExternalStore(subscribe, readOff, () => false)
  return { theme: todayTheme(), off }
}
