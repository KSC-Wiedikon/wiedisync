/**
 * BasketplanOfficials — basketball officials' licences that differ from Basketplan.
 *
 * The weekly check (kscw-endpoints/src/bp-officials.js, Mondays) reads OTR 1/2 and
 * OTN 1/2 from each basketball member's Basketplan page and stages every
 * difference. Here an admin decides: "Basketplan" writes Basketplan's value into
 * Wiedisync, "Wiedisync" keeps ours and the check never asks again for it.
 * A licence that would go away lists the person's upcoming table duties, so a
 * seat can be reassigned first.
 */
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { AlertTriangle, Loader2, RefreshCcw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { kscwApi } from '../../../lib/api'
import { formatDateZurich, formatDateTimeCompactZurich } from '../../../utils/dateHelpers'

interface Duty { date: string; time: string | null; role: string; home_team: string; away_team: string }
interface Row {
  id: number
  member_id: number
  member_name: string
  field: 'otr1_bb' | 'otr2_bb' | 'otn1_bb' | 'otn2_bb'
  proposed_value: boolean
  since: string | null
  last_scored_at: string | null
  duties: Duty[]
}
interface Resp {
  proposals: Row[]
  not_found: { id: number; name: string }[]
  last_run: { at: string; status: string; error: string | null } | null
  running: boolean
}

const LICENCE: Record<Row['field'], string> = { otr1_bb: 'OTR 1', otr2_bb: 'OTR 2', otn1_bb: 'OTN 1', otn2_bb: 'OTN 2' }

export default function BasketplanOfficials() {
  const { t } = useTranslation('admin')
  const [data, setData] = useState<Resp | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<number | 'all' | 'sync' | null>(null)

  const load = useCallback(async () => {
    try {
      setData(await kscwApi<Resp>('/admin/bp-officials/proposals'))
      setError(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }, [])

  useEffect(() => {
    let alive = true
    void (async () => {
      try {
        const r = await kscwApi<Resp>('/admin/bp-officials/proposals')
        if (alive) setData(r)
      } catch (e) {
        if (alive) setError(e instanceof Error ? e.message : String(e))
      }
    })()
    return () => { alive = false }
  }, [])

  const decide = async (ids: number[], decision: 'accept' | 'refuse', key: number | 'all') => {
    setBusy(key)
    try {
      const r = await kscwApi<{ decided: number }>('/admin/bp-officials/decide', { method: 'POST', body: { ids, decision } })
      toast.success(t(decision === 'accept' ? 'bpoAccepted' : 'bpoRefused', { count: r.decided }))
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(null)
      await load()
    }
  }

  const runCheck = async () => {
    setBusy('sync')
    try {
      await kscwApi('/admin/bp-officials/sync', { method: 'POST' })
      toast.info(t('bpoCheckStarted'))
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(null)
    }
  }

  if (error) {
    return (
      <div className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
        <AlertTriangle className="h-4 w-4" aria-hidden="true" />
        {error}
      </div>
    )
  }
  if (!data) {
    return (
      <div className="flex items-center gap-2 rounded-xl border border-hairline bg-surface-sunken px-4 py-6 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
        {t('bpoLoading')}
      </div>
    )
  }

  const rows = data.proposals ?? []
  const notFound = data.not_found ?? []
  const bpValue = (r: Row) => r.proposed_value
    ? (r.since ? t('bpoSince', { date: formatDateZurich(r.since) }) : t('common:yes'))
    : t('common:no')

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-hairline bg-card shadow-card">
        <div className="space-y-2 border-b border-border px-4 py-3">
          <div>
            <h3 className="text-sm font-medium text-foreground">{t('bpoTitle', { count: rows.length })}</h3>
            <p className="mt-0.5 text-xs text-muted-foreground">{t('bpoHint')}</p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {data.last_run
                ? t(data.last_run.status === 'ok' ? 'bpoLastRun' : 'bpoLastRunFailed', {
                  when: formatDateTimeCompactZurich(data.last_run.at), error: data.last_run.error ?? '',
                })
                : t('bpoNeverRun')}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {rows.length > 1 && (
              <Button type="button" size="sm" variant="outline" disabled={busy !== null} aria-busy={busy === 'all'}
                onClick={() => void decide(rows.map((r) => r.id), 'accept', 'all')}>
                {t('bpoAcceptAll', { count: rows.length })}
              </Button>
            )}
            <Button type="button" size="sm" variant="outline" disabled={busy !== null || data.running} aria-busy={busy === 'sync'}
              onClick={() => void runCheck()}>
              <RefreshCcw className="h-4 w-4" aria-hidden="true" />
              {t('bpoCheckNow')}
            </Button>
          </div>
        </div>

        {rows.length === 0 ? (
          <p className="px-4 py-6 text-center text-sm text-muted-foreground">{t('bpoNone')}</p>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('bpoColMember')}</TableHead>
                  <TableHead>{t('bpoColLicence')}</TableHead>
                  <TableHead className="hidden sm:table-cell">{t('bpoColWiedisync')}</TableHead>
                  <TableHead>{t('bpoColBasketplan')}</TableHead>
                  <TableHead className="hidden md:table-cell">{t('bpoColLastGame')}</TableHead>
                  <TableHead>{t('bpoColDuties')}</TableHead>
                  <TableHead className="w-32 text-right">{t('bpoColAction')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((r) => (
                  <TableRow key={r.id} className="min-h-11">
                    <TableCell className="whitespace-normal break-words font-medium">{r.member_name}</TableCell>
                    <TableCell>{LICENCE[r.field]}</TableCell>
                    <TableCell className="hidden text-muted-foreground sm:table-cell">
                      {r.proposed_value ? t('common:no') : t('common:yes')}
                    </TableCell>
                    <TableCell className={r.proposed_value ? '' : 'font-medium text-red-700 dark:text-red-400'}>{bpValue(r)}</TableCell>
                    <TableCell className="hidden text-muted-foreground md:table-cell">
                      {r.last_scored_at ? formatDateZurich(r.last_scored_at) : '—'}
                    </TableCell>
                    <TableCell className="whitespace-normal break-words text-xs">
                      {r.duties.length === 0 ? '—' : r.duties.map((d, i) => (
                        <span key={i} className="block">
                          {formatDateZurich(d.date)} · {t(`bpoRole_${d.role}`)} · {d.home_team} – {d.away_team}
                        </span>
                      ))}
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex flex-col justify-end gap-1 sm:flex-row">
                        <Button type="button" size="sm" variant="outline" disabled={busy !== null} aria-busy={busy === r.id}
                          title={t('bpoRefuseTitle')} onClick={() => void decide([r.id], 'refuse', r.id)}>
                          {t('bpoRefuse')}
                        </Button>
                        <Button type="button" size="sm" variant="outline" disabled={busy !== null} aria-busy={busy === r.id}
                          title={t('bpoAcceptTitle')} onClick={() => void decide([r.id], 'accept', r.id)}>
                          {t('bpoAccept')}
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </div>

      {data.last_run && notFound.length > 0 && (
        <div className="rounded-2xl border border-hairline bg-card px-4 py-3 shadow-card">
          <h3 className="text-sm font-medium text-foreground">{t('bpoNotFoundTitle', { count: notFound.length })}</h3>
          <p className="mt-0.5 text-xs text-muted-foreground">{t('bpoNotFoundHint')}</p>
          <p className="mt-2 text-sm">{notFound.map((m) => m.name).join(', ')}</p>
        </div>
      )}
    </div>
  )
}
