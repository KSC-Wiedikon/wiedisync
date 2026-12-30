import { useTranslation } from 'react-i18next'
import { cn } from '@/lib/utils'

/** Red dot for new mail in the shared mailboxes. Renders nothing at 0. */
export default function NewMailDot({ count, className }: { count: number; className?: string }) {
  const { t } = useTranslation('gameScheduling')
  if (count <= 0) return null
  return (
    <span className={cn('h-2 w-2 shrink-0 rounded-full bg-red-500', className)}>
      <span className="sr-only">{t('mailboxNewMails', { count })}</span>
    </span>
  )
}
