import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { X } from 'lucide-react'
import { currentHoliday, type HolidayGreeting as Greeting } from '../../utils/holidays'

const STYLE: Record<Greeting, { emoji: string; bg: string }> = {
  xmas: { emoji: '🎄', bg: 'linear-gradient(120deg,#8e0b22,#c8102e)' },
  nye: { emoji: '🥂', bg: 'linear-gradient(120deg,#1b2350,#3D4A99)' },
  newYear: { emoji: '🎉', bg: 'linear-gradient(120deg,#3D4A99,#5865c2)' },
  easter: { emoji: '🐣', bg: 'linear-gradient(120deg,#2f7d5b,#57a57c)' },
  aug1: { emoji: '🇨🇭', bg: 'linear-gradient(120deg,#b3001b,#e2001a)' },
  halloween: { emoji: '🎃', bg: 'linear-gradient(120deg,#2a1240,#c25e0a)' },
}

/** The day's holiday greeting at the top of Home. Closing it hides it on this device for the year. */
export default function HolidayGreeting() {
  const { t } = useTranslation('home')
  const greeting = useMemo(() => currentHoliday().greeting, [])
  const key = greeting ? `wiedisync-greeting-${greeting}-${new Date().getFullYear()}` : ''
  const [closed, setClosed] = useState(() => {
    try { return !!key && localStorage.getItem(key) === '1' } catch { return false }
  })
  if (!greeting || closed) return null
  const s = STYLE[greeting]
  const close = () => {
    try { localStorage.setItem(key, '1') } catch { /* storage blocked: hide for this visit only */ }
    setClosed(true)
  }
  return (
    <div className="mb-5 flex items-center gap-3 rounded-2xl px-4 py-3 text-white shadow-card" style={{ background: s.bg }}>
      <span className="text-3xl leading-none" aria-hidden="true">{s.emoji}</span>
      <div className="min-w-0 flex-1">
        <p className="font-semibold">{t(`greeting_${greeting}_title`)}</p>
        <p className="text-sm text-white/85">{t(`greeting_${greeting}_body`)}</p>
      </div>
      <button
        type="button"
        onClick={close}
        aria-label={t('greetingClose')}
        className="-m-2 flex h-11 w-11 shrink-0 items-center justify-center self-start rounded-xl text-white/80 transition-colors hover:bg-white/15 hover:text-white"
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  )
}
