import { toast } from 'sonner'
import type { TFunction } from 'i18next'
import type { ConfirmOptions } from '../../components/ConfirmProvider'
import type { Participation } from '../../types'

/**
 * Form-only events (migration 434): the form is the way in, the app only the way out.
 * Yes/Maybe → "fill in the form again"; No → confirm, warning that the seat goes to
 * the waiting list when somebody waits. Resolves true when the No should be saved.
 */
export async function confirmFormSignOut(
  status: Participation['status'],
  ownStatus: Participation['status'] | null | undefined,
  participations: Participation[] | undefined,
  confirm: (o: ConfirmOptions) => Promise<boolean>,
  t: TFunction,
): Promise<boolean> {
  if (status !== 'declined') {
    if (ownStatus !== 'confirmed' && ownStatus !== 'waitlisted') toast.info(t('formSignupRejoin'))
    return false
  }
  if (ownStatus === 'declined') return false
  const holdsSeat = ownStatus === 'confirmed' || ownStatus === 'tentative'
  const othersWaiting = (participations ?? []).some((p) => p.status === 'waitlisted')
  return confirm({
    message: holdsSeat && othersWaiting ? t('formSignOutWaitlist') : t('formSignOutConfirm'),
    confirmLabel: t('formSignOutButton'),
    danger: true,
  })
}
