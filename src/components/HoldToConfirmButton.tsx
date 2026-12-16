import { useCallback, useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Button, type ButtonProps } from '@/components/ui/button'
import { cn } from '@/lib/utils'

interface HoldToConfirmButtonProps extends Omit<ButtonProps, 'onClick' | 'onPointerDown' | 'children'> {
  onConfirm: () => void
  /** Hold time in ms. */
  duration?: number
  children: ReactNode
}

/**
 * Destructive action that needs a deliberate hold instead of a second dialog tap.
 * Pointer: press and hold. Keyboard: hold Space or Enter. Release early and the
 * fill drains back; nothing fires. Screen readers hear "Hold to confirm".
 */
export default function HoldToConfirmButton({ onConfirm, duration = 1000, children, className, disabled, variant = 'destructive', ...props }: HoldToConfirmButtonProps) {
  const { t } = useTranslation('common')
  const [holding, setHolding] = useState(false)
  const timer = useRef<number | undefined>(undefined)
  const hintId = useId()

  const stop = useCallback(() => {
    window.clearTimeout(timer.current)
    timer.current = undefined
    setHolding(false)
  }, [])
  const start = useCallback(() => {
    if (timer.current !== undefined) return
    setHolding(true)
    timer.current = window.setTimeout(() => {
      timer.current = undefined
      setHolding(false)
      onConfirm()
    }, duration)
  }, [duration, onConfirm])
  useEffect(() => () => window.clearTimeout(timer.current), [])

  return (
    <Button
      type="button"
      variant={variant}
      disabled={disabled}
      aria-describedby={hintId}
      className={cn('relative select-none overflow-hidden [-webkit-touch-callout:none]', className)}
      onPointerDown={(e) => { if (e.button === 0) { e.currentTarget.setPointerCapture?.(e.pointerId); start() } }}
      onPointerMove={(e) => {
        const r = e.currentTarget.getBoundingClientRect()
        if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) stop()
      }}
      onPointerUp={stop}
      onPointerCancel={stop}
      onLostPointerCapture={stop}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); if (!e.repeat) start() }
      }}
      onKeyUp={(e) => { if (e.key === ' ' || e.key === 'Enter') stop() }}
      onBlur={stop}
      // Assistive tech (switch access, VoiceOver, browse mode) sends a bare click, no press: the dialog is the safety net.
      onClick={(e) => { if (e.detail === 0 && timer.current === undefined) onConfirm() }}
      {...props}
    >
      {/* Fill: fills linearly over the hold, drains back quickly on release. */}
      <span
        aria-hidden="true"
        data-holding={holding}
        className="hold-fill pointer-events-none absolute inset-0 origin-left bg-black/25"
        style={{
          '--hold-ms': `${duration}ms`,
          transform: `scaleX(${holding ? 1 : 0})`,
          transition: holding ? `transform ${duration}ms linear` : 'transform 200ms var(--ease-out-strong)',
        } as CSSProperties}
      />
      <span className="relative inline-flex items-center gap-1.5">{children}</span>
      <span id={hintId} aria-hidden="true" className="sr-only">{t('holdToConfirm')}</span>
    </Button>
  )
}
