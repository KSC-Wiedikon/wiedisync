import { useTranslation } from 'react-i18next'
import BaseCopyButton from '@/components/CopyButton'

/**
 * Copy-to-clipboard button for the transfers page. Icon-only when no `label`
 * is given, so it fits inline next to a value inside a table cell. The tick is
 * local feedback rather than a toast: player number, address and request text
 * are often copied one after another. A FAILED copy still toasts.
 */
export function CopyButton({ value, title, label }: { value: string; title: string; label?: string }) {
  const { t } = useTranslation('admin')
  return <BaseCopyButton value={value} title={title} label={label} copiedLabel={t('trCopied')} failedMessage={t('trCopyFailed')} />
}
