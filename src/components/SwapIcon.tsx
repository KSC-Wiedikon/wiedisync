import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

/**
 * Crossfades two icons (scale + a touch of blur) instead of hard-swapping them.
 * Both stay mounted, stacked in one grid cell, so the swap is interruptible and
 * the box never changes size. Decorative: put the accessible name on the parent.
 */
export default function SwapIcon({ active, on, off, className }: {
  active: boolean
  on: ReactNode
  off: ReactNode
  className?: string
}) {
  const layer = 'col-start-1 row-start-1 flex items-center justify-center transition-[opacity,scale,filter] duration-200 ease-out-strong motion-reduce:transition-none'
  const hidden = 'scale-[0.4] opacity-0 blur-[2px]'
  return (
    <span className={cn('inline-grid place-items-center', className)} aria-hidden="true">
      <span className={cn(layer, active && hidden)}>{off}</span>
      <span className={cn(layer, !active && hidden)}>{on}</span>
    </span>
  )
}
