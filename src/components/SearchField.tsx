import { Search, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'

/** Search box for filtering a list in place (events, games). */
export default function SearchField({ value, onChange, placeholder, className }: {
  value: string
  onChange: (value: string) => void
  placeholder: string
  className?: string
}) {
  const { t } = useTranslation('common')
  return (
    <div className={cn('relative', className)}>
      <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
      <Input
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-label={placeholder}
        className="pl-9 pr-10 [&::-webkit-search-cancel-button]:hidden"
      />
      {/* Always mounted so it can dissolve (fade + shrink + blur) when the text is cleared. */}
      <button
        type="button"
        tabIndex={value ? 0 : -1}
        aria-hidden={!value}
        aria-label={t('clear')}
        onClick={() => onChange('')}
        className={cn(
          'absolute right-1.5 top-1/2 flex size-8 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground transition-[opacity,scale,filter,color] duration-200 ease-out-strong hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none',
          !value && 'pointer-events-none scale-50 opacity-0 blur-[2px]',
        )}
      >
        <X className="size-4" />
      </button>
    </div>
  )
}
