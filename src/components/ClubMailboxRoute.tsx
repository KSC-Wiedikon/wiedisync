import type { ReactNode } from 'react'
import RoleGuard from './RoleGuard'
import { canOpenMailbox } from '../lib/mailboxAccess'

/** Guards /admin/mailbox: anyone with at least one club mailbox. */
export default function ClubMailboxRoute({ children }: { children: ReactNode }) {
  return (
    <RoleGuard redirects={[{ when: (a) => !canOpenMailbox(a), to: '/' }]}>
      {children}
    </RoleGuard>
  )
}
