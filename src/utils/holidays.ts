/**
 * Holiday look + greeting, picked from the device date alone (no backend, no switch):
 * it turns itself on and off every year.
 *
 *   xmas       1.–25. Dec   hat + star on the crest, snow       greeting on 25.12
 *   nye        31. Dec – 1. Jan   fireworks                     greeting 31.12 + 1.1
 *   easter     Good Friday – Easter Monday   eggs on the crest   greeting on Easter Sunday
 *   aug1       1. Aug       Swiss flag, red-white band, crosses  greeting
 *   halloween  31. Oct      pumpkin, bats, cobweb                greeting
 *
 * `?holiday=<theme>` (or `?holiday=off`) previews a look for the rest of the tab session.
 */

export type HolidayTheme = 'xmas' | 'nye' | 'easter' | 'aug1' | 'halloween'
export type HolidayGreeting = 'xmas' | 'nye' | 'newYear' | 'easter' | 'aug1' | 'halloween'

export interface Holiday {
  theme: HolidayTheme | null
  greeting: HolidayGreeting | null
}

/** Easter Sunday (Gregorian, anonymous algorithm). */
export function easterSunday(year: number): Date {
  const a = year % 19, b = Math.floor(year / 100), c = year % 100
  const d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3)
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4
  const l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451)
  const month = Math.floor((h + l - 7 * m + 114) / 31)
  const day = ((h + l - 7 * m + 114) % 31) + 1
  return new Date(year, month - 1, day)
}

export function holidayFor(date: Date): Holiday {
  const m = date.getMonth() + 1, d = date.getDate()
  if (m === 12 && d <= 25) return { theme: 'xmas', greeting: d === 25 ? 'xmas' : null }
  if (m === 12 && d === 31) return { theme: 'nye', greeting: 'nye' }
  if (m === 1 && d === 1) return { theme: 'nye', greeting: 'newYear' }
  if (m === 8 && d === 1) return { theme: 'aug1', greeting: 'aug1' }
  if (m === 10 && d === 31) return { theme: 'halloween', greeting: 'halloween' }
  const day = new Date(date.getFullYear(), date.getMonth(), d).getTime()
  const easter = easterSunday(date.getFullYear()).getTime()
  const DAY = 86_400_000
  // Math.round: the spring DST change makes one of these days 23 h long.
  const offset = Math.round((day - easter) / DAY)
  if (offset >= -2 && offset <= 1) return { theme: 'easter', greeting: offset === 0 ? 'easter' : null }
  return { theme: null, greeting: null }
}

const THEMES: HolidayTheme[] = ['xmas', 'nye', 'easter', 'aug1', 'halloween']
const GREETING_OF: Record<HolidayTheme, HolidayGreeting> = {
  xmas: 'xmas', nye: 'nye', easter: 'easter', aug1: 'aug1', halloween: 'halloween',
}

/** Today's holiday, honouring a `?holiday=` preview for the tab session. */
export function currentHoliday(): Holiday {
  let preview: string | null = null
  try {
    const q = new URLSearchParams(window.location.search).get('holiday')
    if (q) sessionStorage.setItem('wiedisync-holiday-preview', q)
    preview = q ?? sessionStorage.getItem('wiedisync-holiday-preview')
  } catch { /* storage blocked: no preview */ }
  if (preview === 'off') return { theme: null, greeting: null }
  if (preview && (THEMES as string[]).includes(preview)) {
    const theme = preview as HolidayTheme
    return { theme, greeting: GREETING_OF[theme] }
  }
  return holidayFor(new Date())
}
