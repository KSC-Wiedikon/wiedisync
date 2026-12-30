import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useReportPageLoading } from '../../hooks/usePageReady'
import { kscwApi } from '../../lib/api'
import { useMailbox, type MailboxAccountInfo } from '../gameScheduling/hooks/useMailbox'
import MailboxPanel from '../gameScheduling/components/MailboxPanel'

/**
 * Every club mailbox behind one address selector. The server lists the ones the caller
 * may open (mailboxAccountAllowed in scheduling-mailbox.js) and says from which they may
 * mail groups; nothing is decided here. The open mailbox is in the URL (?box=).
 *
 * Matching mails to opponents is volleyball scheduling's own tool and stays in the
 * Spielplanung app, so the panel gets no opponents here.
 */
export default function AdminMailboxPage() {
  const { t } = useTranslation('gameScheduling')
  const [params, setParams] = useSearchParams()
  const [accounts, setAccounts] = useState<MailboxAccountInfo[] | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    kscwApi<{ accounts: MailboxAccountInfo[] }>('/admin/mailbox/accounts')
      .then((r) => setAccounts(r.accounts))
      .catch(() => setFailed(true))
  }, [])
  useReportPageLoading(accounts === null && !failed)

  const active = accounts?.find((a) => a.key === params.get('box'))
    ?? accounts?.find((a) => a.key === 'admin') ?? accounts?.[0]
  const domains = [...new Set((accounts ?? []).map((a) => a.address.split('@')[1]))]

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <h1 className="text-xl font-bold tracking-tight text-foreground sm:text-2xl">
          {t('mailboxAdminPageTitle')}
        </h1>
        {accounts && active && (
          <Select value={active.key} onValueChange={(box) => setParams({ box })}>
            <SelectTrigger className="sm:w-80" aria-label={t('mailboxSelect')}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {domains.map((domain) => (
                <SelectGroup key={domain}>
                  <SelectLabel>@{domain}</SelectLabel>
                  {accounts.filter((a) => a.address.endsWith(`@${domain}`)).map((a) => (
                    <SelectItem key={a.key} value={a.key}>
                      {a.address}{a.unread > 0 && ` (${a.unread})`}
                    </SelectItem>
                  ))}
                </SelectGroup>
              ))}
            </SelectContent>
          </Select>
        )}
      </div>
      {failed && <p className="text-sm text-muted-foreground">{t('mailboxListFailed')}</p>}
      {active && <OpenMailbox key={active.key} account={active} />}
    </div>
  )
}

/** Keyed by account, so switching starts clean; an unfinished mail is kept in Drafts. */
function OpenMailbox({ account }: { account: MailboxAccountInfo }) {
  const mailbox = useMailbox(true, account.key)
  return (
    <MailboxPanel
      mailbox={mailbox}
      sport={account.key}
      address={account.address}
      canGroup={account.can_group}
      opponentContacts={[]}
      focusOpponent={null}
      onClearFocus={() => {}}
    />
  )
}
