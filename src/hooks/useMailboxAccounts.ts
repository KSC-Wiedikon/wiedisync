import { useQuery } from '@tanstack/react-query'
import { useAuth } from './useAuth'
import { canOpenMailbox } from '../lib/mailboxAccess'
import { kscwApi } from '../lib/api'
import type { MailboxAccountInfo } from '../modules/gameScheduling/hooks/useMailbox'

/** The mailboxes this member may open, with their new-mail counts (menu dot + selector). */
export function useMailboxAccounts() {
  const auth = useAuth()
  return useQuery({
    queryKey: ['mailbox-accounts', auth.user?.id ?? null],
    queryFn: () => kscwApi<{ accounts: MailboxAccountInfo[] }>('/admin/mailbox/accounts'),
    enabled: !!auth.user && canOpenMailbox(auth),
    staleTime: 60_000,
    refetchInterval: 5 * 60_000,
    refetchOnWindowFocus: true,
  })
}

/** New mails over all mailboxes the member may open. */
export function useNewMailCount(): number {
  return (useMailboxAccounts().data?.accounts ?? []).reduce((n, a) => n + a.unread, 0)
}
