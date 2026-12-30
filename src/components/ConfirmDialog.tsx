import { useTranslation } from 'react-i18next'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import HoldToConfirmButton from '@/components/HoldToConfirmButton'
import { cn } from '@/lib/utils'

interface ConfirmDialogProps {
  open: boolean
  onClose: () => void
  onConfirm: () => void
  title: string
  /** Only what the title and the buttons cannot say. */
  message?: string
  confirmLabel?: string
  cancelLabel?: string
  danger?: boolean
  hold?: boolean
}

export default function ConfirmDialog({
  open,
  onClose,
  onConfirm,
  title,
  message,
  confirmLabel,
  cancelLabel,
  danger = false,
  hold = false,
}: ConfirmDialogProps) {
  const { t } = useTranslation()
  return (
    <AlertDialog open={open} onOpenChange={(o) => !o && onClose()}>
      <AlertDialogContent
        className="w-[calc(100%-2rem)] max-w-sm rounded-xl p-6 sm:p-6"
        {...(message ? {} : { 'aria-describedby': undefined })}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          {message && <AlertDialogDescription className="whitespace-pre-line break-words">{message}</AlertDialogDescription>}
          {hold && <p className="text-xs text-muted-foreground">{t('holdToConfirm')}</p>}
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel onClick={onClose}>{cancelLabel ?? t('cancel')}</AlertDialogCancel>
          {hold ? (
            <HoldToConfirmButton variant={danger ? 'destructive' : 'default'} onConfirm={() => { onConfirm(); onClose() }}>
              {confirmLabel ?? t('confirm')}
            </HoldToConfirmButton>
          ) : (
            <AlertDialogAction
              onClick={() => {
                onConfirm()
                onClose()
              }}
              className={cn(danger && 'bg-destructive text-destructive-foreground hover:bg-destructive/90')}
            >
              {confirmLabel ?? t('confirm')}
            </AlertDialogAction>
          )}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
