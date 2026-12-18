import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, HelpCircle, ListChecks, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import { useBulkRsvpContext, type BulkRsvpController } from '../hooks/useBulkRsvp'
import { useAuth } from '../hooks/useAuth'
import type { BulkAnswer } from '../utils/bulkRsvp'

/** Checkbox on a card in select mode; renders nothing outside it. Stops the card's own click. */
export function BulkSelectCheck({ itemKey }: { itemKey: string }) {
  const { t } = useTranslation('participation')
  const bulk = useBulkRsvpContext()
  if (!bulk?.active) return null
  const checked = bulk.selected.has(itemKey)
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-label={t('bulkSelectItem')}
      onClick={(e) => { e.stopPropagation(); bulk.toggle(itemKey) }}
      onKeyDown={(e) => e.stopPropagation()}
      className="-m-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <span className={cn(
        'flex size-5 items-center justify-center rounded-[5px] border',
        checked ? 'border-primary bg-primary text-primary-foreground' : 'border-input bg-card',
      )}>
        {checked && <Check className="size-3.5" aria-hidden />}
      </span>
    </button>
  )
}

/** "Select" in a list header; turns into the bar's Cancel while selecting. */
export function BulkRsvpToggle({ className }: { className?: string }) {
  const { t } = useTranslation('participation')
  const { user } = useAuth()
  const bulk = useBulkRsvpContext()
  if (!bulk || !user) return null
  return (
    <Button
      type="button"
      size="sm"
      variant={bulk.active ? 'dark' : 'outline'}
      className={className}
      aria-pressed={bulk.active}
      onClick={() => (bulk.active ? bulk.exit() : bulk.enter())}
    >
      <ListChecks aria-hidden />
      {bulk.active ? t('bulkCancel') : t('bulkSelect')}
    </Button>
  )
}

const ANSWERS: Array<{ answer: BulkAnswer; label: 'yes' | 'maybe' | 'no'; icon: typeof Check }> = [
  { answer: 'confirmed', label: 'yes', icon: Check },
  { answer: 'tentative', label: 'maybe', icon: HelpCircle },
  { answer: 'declined', label: 'no', icon: X },
]

/** Sticky action bar for the picked activities: Yes / Maybe / No plus an optional note. */
export function BulkRsvpBar() {
  const bulk = useBulkRsvpContext()
  if (!bulk?.active) return null
  return <BulkRsvpBarInner bulk={bulk} />
}

function BulkRsvpBarInner({ bulk }: { bulk: BulkRsvpController }) {
  const { t } = useTranslation('participation')
  const [note, setNote] = useState('')
  const count = bulk.selected.size
  const anyMaybe = bulk.selectedItems.some((i) => i.allowMaybe)
  return (
    <div
      role="region"
      aria-label={t('bulkSelectedCount', { count })}
      className="fixed inset-x-3 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-40 mx-auto max-w-2xl rounded-2xl border border-hairline bg-card p-3 shadow-card-lg lg:bottom-4"
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="mr-auto text-sm font-semibold tabular-nums text-foreground">
          {count > 0 ? t('bulkSelectedCount', { count }) : t('bulkNothingSelected')}
        </span>
        <Button type="button" size="sm" variant="outline" onClick={bulk.selectAll} disabled={bulk.busy}>
          {t('bulkSelectAll')}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={bulk.exit} disabled={bulk.busy}>
          {t('bulkCancel')}
        </Button>
      </div>
      <Input
        value={note}
        onChange={(e) => setNote(e.target.value)}
        placeholder={t('bulkNotePlaceholder')}
        className="mt-2"
        maxLength={255}
        disabled={bulk.busy}
      />
      <div className="mt-2 grid grid-cols-3 gap-2">
        {ANSWERS.map(({ answer, label, icon: Icon }) => (
          <Button
            key={answer}
            type="button"
            variant={answer === 'confirmed' ? 'default' : 'outline'}
            disabled={count === 0 || bulk.busy || (answer === 'tentative' && !anyMaybe)}
            loading={bulk.busy}
            onClick={() => { void bulk.apply(answer, note) }}
            icon={<Icon aria-hidden />}
          >
            {t(label)}
          </Button>
        ))}
      </div>
    </div>
  )
}
