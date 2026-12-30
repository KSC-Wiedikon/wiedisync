/**
 * ConfirmProvider — mounts the branded confirm + prompt dialogs and publishes
 * the promise-based `confirm()` / `prompt()` functions on their contexts.
 *
 * Split out of `components/ConfirmProvider.tsx` (which keeps the contexts, the
 * `useConfirm` / `usePrompt` hooks and the option types) so neither module
 * exports both a React component and non-component values — required by
 * react-refresh/only-export-components (Fast Refresh).
 */

import { useCallback, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import ConfirmDialog from './ConfirmDialog'
import {
  ConfirmContext,
  PromptContext,
  splitQuestion,
  type ConfirmFn,
  type ConfirmOptions,
  type PromptFn,
  type PromptOptions,
} from './ConfirmProvider'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const { t } = useTranslation('common')

  const [confirmState, setConfirmState] = useState<ConfirmOptions | null>(null)
  const confirmResolver = useRef<((v: boolean) => void) | null>(null)

  const [promptState, setPromptState] = useState<PromptOptions | null>(null)
  const [promptValue, setPromptValue] = useState('')
  const promptResolver = useRef<((v: string | null) => void) | null>(null)

  const confirm = useCallback<ConfirmFn>((opts) => {
    setConfirmState(opts)
    return new Promise<boolean>((resolve) => { confirmResolver.current = resolve })
  }, [])

  const settleConfirm = useCallback((result: boolean) => {
    confirmResolver.current?.(result)
    confirmResolver.current = null
    setConfirmState(null)
  }, [])

  const prompt = useCallback<PromptFn>((opts) => {
    setPromptState(opts)
    setPromptValue(opts.defaultValue ?? '')
    return new Promise<string | null>((resolve) => { promptResolver.current = resolve })
  }, [])

  const settlePrompt = useCallback((result: string | null) => {
    promptResolver.current?.(result)
    promptResolver.current = null
    setPromptState(null)
  }, [])

  const asked = confirmState?.title ? confirmState : splitQuestion(confirmState?.message ?? '')
  // "Cancel this training?" with Cancel / Confirm is a riddle; Yes / No is not.
  const yesNo = !confirmState?.title && !confirmState?.confirmLabel && !!asked.title

  return (
    <ConfirmContext.Provider value={confirm}>
      <PromptContext.Provider value={prompt}>
        {children}

        <ConfirmDialog
          open={confirmState !== null}
          title={asked.title ?? t('confirmTitle')}
          message={asked.message}
          confirmLabel={yesNo ? t('yes') : confirmState?.confirmLabel}
          cancelLabel={yesNo ? t('no') : undefined}
          danger={confirmState?.danger}
          hold={confirmState?.hold}
          onConfirm={() => settleConfirm(true)}
          onClose={() => settleConfirm(false)}
        />

        <Dialog open={promptState !== null} onOpenChange={(o) => { if (!o) settlePrompt(null) }}>
          <DialogContent
            className="w-[calc(100%-2rem)] rounded-xl sm:max-w-md"
            {...(promptState?.title ? {} : { 'aria-describedby': undefined })}
          >
            <DialogHeader>
              <DialogTitle>{promptState?.title ?? promptState?.message ?? t('confirmTitle')}</DialogTitle>
              {promptState?.title && (
                <DialogDescription className="whitespace-pre-line break-words">
                  {promptState.message}
                </DialogDescription>
              )}
            </DialogHeader>
            <form
              onSubmit={(e) => { e.preventDefault(); settlePrompt(promptValue) }}
            >
              <input
                autoFocus
                type={promptState?.pin ? 'password' : 'text'}
                inputMode={promptState?.pin ? 'numeric' : undefined}
                autoComplete={promptState?.pin ? 'off' : undefined}
                maxLength={promptState?.pin}
                aria-label={promptState?.message || promptState?.title || t('confirmTitle')}
                value={promptValue}
                placeholder={promptState?.placeholder}
                onChange={(e) => setPromptValue(promptState?.pin
                  ? e.target.value.replace(/\D/g, '').slice(0, promptState.pin)
                  : e.target.value)}
                className="flex h-11 w-full rounded-lg border border-input bg-card px-3 text-base text-foreground transition-colors placeholder:text-muted-foreground/70 focus-visible:border-primary/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:bg-input/20 sm:h-9 md:text-sm"
              />
              <DialogFooter className="mt-4">
                <Button type="button" variant="outline" size="sm" onClick={() => settlePrompt(null)}>
                  {t('cancel')}
                </Button>
                <Button
                  type="submit"
                  size="sm"
                  disabled={!!promptState?.pin && promptValue.length !== promptState.pin}
                >
                  {promptState?.confirmLabel ?? t('confirm')}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      </PromptContext.Provider>
    </ConfirmContext.Provider>
  )
}
