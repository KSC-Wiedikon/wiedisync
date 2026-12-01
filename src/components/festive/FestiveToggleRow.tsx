import { useTranslation } from 'react-i18next'
import { Sparkles, X } from 'lucide-react'
import SwitchToggle from '../SwitchToggle'
import { setFestiveOff, useFestiveSwitch } from '../../hooks/useFestive'

/** Options row: switch the holiday look (crest decoration + snow etc.) off on this device. Only while one is active. */
export default function FestiveToggleRow({ className, size }: { className: string; size?: 'sm' }) {
  const { t } = useTranslation('nav')
  const { theme, off } = useFestiveSwitch()
  if (!theme) return null
  return (
    <div className={className}>
      <span className="font-medium text-foreground/85">{t('festiveLook')}</span>
      <SwitchToggle enabled={!off} onChange={() => setFestiveOff(!off)} size={size} ariaLabel={t('festiveLook')}
        iconOn={<Sparkles />} iconOff={<X />} />
    </div>
  )
}
