import { useEffect } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useReportPageLoading } from '../../hooks/usePageReady'
import { useMailboxAccounts } from '../../hooks/useMailboxAccounts'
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
  const { data, isError: failed, refetch } = useMailboxAccounts()
  const accounts = data?.accounts
  useReportPageLoading(!accounts && !failed)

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
      {failed && !accounts && <p className="text-sm text-muted-foreground">{t('mailboxListFailed')}</p>}
      {active && <OpenMailbox key={active.key} account={active} onRead={refetch} />}
    </div>
  )
}

/** Keyed by account, so switching starts clean; an unfinished mail is kept in Drafts. */
function OpenMailbox({ account, onRead }: { account: MailboxAccountInfo; onRead: () => unknown }) {
  const mailbox = useMailbox(true, account.key)
  // Reading a mail or fetching new ones changes this box's count, so refresh the dots.
  const { unread, configured } = mailbox
  useEffect(() => { if (configured) void onRead() }, [unread, configured, onRead])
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
