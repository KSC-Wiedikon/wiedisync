import { Check, Circle } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { passwordRuleStatus } from '@/lib/passwordRules'
import SwapIcon from '@/components/SwapIcon'
import { cn } from '@/lib/utils'

/** Live checklist of the password rules; each row ticks as soon as it is met. */
export default function PasswordRules({ password, className }: { password: string; className?: string }) {
  const { t } = useTranslation('auth')
  const status = passwordRuleStatus(password)
  const rows = [
    { ok: status.length, label: t('passwordRuleLength') },
    { ok: status.letter, label: t('passwordRuleLetter') },
    { ok: status.numberOrSpecial, label: t('passwordRuleNumber') },
  ]
  return (
    <ul className={cn('space-y-1 text-xs', className)} aria-label={t('passwordRequirements')}>
      {rows.map((row) => (
        <li
          key={row.label}
          className={cn('flex items-center gap-1.5 transition-colors duration-200', row.ok ? 'text-green-700 dark:text-green-400' : 'text-muted-foreground')}
        >
          <SwapIcon
            active={row.ok}
            off={<Circle className="size-3.5" />}
            on={<Check className="size-3.5" strokeWidth={3} />}
          />
          <span>{row.label}</span>
          {/* Colour and icon are visual only: say the state to screen readers. */}
          <span className="sr-only" aria-live="polite">{row.ok ? t('passwordRuleMet') : t('passwordRuleNotMet')}</span>
        </li>
      ))}
      {/* Neutral hint: the server also rejects common passwords, which no rule above can predict. */}
      <li className="flex items-center gap-1.5 text-muted-foreground">
        <Circle className="size-3.5 opacity-40" aria-hidden />
        <span>{t('passwordRuleCommon')}</span>
      </li>
    </ul>
  )
}
