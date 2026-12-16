import { useEffect, useRef, useState } from 'react'
import { Copy } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import SwapIcon from '@/components/SwapIcon'
import SuccessCheck from '@/components/SuccessCheck'
import { cn } from '@/lib/utils'

interface CopyButtonProps {
  value: string
  /** Accessible name + tooltip. */
  title: string
  /** Visible text; when set, it swaps to `copiedLabel` for a moment. */
  label?: string
  copiedLabel?: string
  /** Toast text when the clipboard is denied. A silent failure would leave the user pasting nothing. */
  failedMessage: string
  className?: string
}

/**
 * Copy-to-clipboard with in-place feedback: the icon crossfades into a drawing
 * check, the button pulses once and the label swaps. No toast on success, so
 * copying several values in a row does not stack toasts over the table.
 */
export default function CopyButton({ value, title, label, copiedLabel, failedMessage, className }: CopyButtonProps) {
  const [copied, setCopied] = useState(false)
  const [copyCount, setCopyCount] = useState(0)
  const timer = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(timer.current), [])

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value)
      setCopied(true)
      setCopyCount((n) => n + 1)
      window.clearTimeout(timer.current)
      timer.current = window.setTimeout(() => setCopied(false), 1500)
    } catch {
      toast.error(failedMessage)
    }
  }

  return (
    <Button
      type="button"
      size="sm"
      variant="outline"
      onClick={() => { void copy() }}
      title={title}
      aria-label={title}
      // Dense `sm` tier. Icon-only it would be ~30px wide, so min-width keeps it square (36 → 32).
      className={cn('min-w-9 shrink-0 gap-1 px-2 text-muted-foreground sm:min-w-8', copied && 'animate-pulse-confirm', className)}
    >
      <SwapIcon
        active={copied}
        off={<Copy className="h-3.5 w-3.5" />}
        on={<SuccessCheck key={copyCount} play className="h-3.5 w-3.5 text-green-600 dark:text-green-400" />}
      />
      {label && (
        <span key={copied ? 'done' : 'idle'} className={copied ? 'animate-swap-in' : undefined}>
          {copied && copiedLabel ? copiedLabel : label}
        </span>
      )}
      <span className="sr-only" aria-live="polite">{copied ? (copiedLabel ?? title) : ''}</span>
    </Button>
  )
}
