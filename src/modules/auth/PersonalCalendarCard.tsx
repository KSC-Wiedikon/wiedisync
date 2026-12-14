import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { CalendarClock, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { Checkbox } from '@/components/ui/checkbox'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { FormInput } from '@/components/FormField'
import LoadingSpinner from '@/components/LoadingSpinner'
import { useConfirm } from '@/components/ConfirmProvider'
import { useAuth } from '../../hooks/useAuth'
import { formatDateTimeCompact } from '../../utils/dateHelpers'
import {
  calendarErrorCode, getPersonalCalendar, removePersonalCalendar, savePersonalCalendar, syncPersonalCalendar,
  type CalendarAffects, type CalendarAnswer, type PersonalCalendarSettings, type PersonalCalendarState,
} from '../../lib/personalCalendar'

const ALERT = 'rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300'
const BUFFER_OPTIONS = [0, 30, 60, 90, 120]
const AFFECTS: CalendarAffects[] = ['trainings', 'games', 'events']
const ERROR_KEYS: Record<string, string> = {
  invalid_url: 'calendarErrInvalidUrl',
  not_found: 'calendarErrNotFound',
  forbidden: 'calendarErrForbidden',
  not_calendar: 'calendarErrNotCalendar',
  timeout: 'calendarErrUnreachable',
  network: 'calendarErrUnreachable',
  blocked: 'calendarErrUnreachable',
  http_error: 'calendarErrUnreachable',
  too_many_redirects: 'calendarErrUnreachable',
  too_large: 'calendarErrTooLarge',
  too_many: 'calendarErrTooMany',
  vault_unavailable: 'calendarErrUnavailable',
}

/**
 * Profile → Personal calendar (migration 464): link a private iCal address; the
 * server answers unanswered activities that clash with it and alerts on the rest.
 * The member's own account only — hidden while acting for someone else.
 */
export default function PersonalCalendarCard() {
  const { realUser, isActingForOther, isImpersonating } = useAuth()
  if (!realUser || isActingForOther || isImpersonating) return null
  return <PersonalCalendarBody />
}

function PersonalCalendarBody() {
  const { t } = useTranslation('auth')
  const confirm = useConfirm()
  const queryClient = useQueryClient()
  const queryKey = ['personal-calendar']
  const { data, isLoading, isError } = useQuery({ queryKey, queryFn: getPersonalCalendar })

  const [url, setUrl] = useState('')
  const [editingUrl, setEditingUrl] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState('')

  const errorText = (code: string | null | undefined) => (code ? t(ERROR_KEYS[code] ?? 'calendarErrGeneric') : '')
  const put = (next: PersonalCalendarState) => queryClient.setQueryData(queryKey, next)

  async function run(what: string, job: () => Promise<PersonalCalendarState | void>) {
    setBusy(what)
    setError('')
    try {
      const next = await job()
      if (next) put(next)
      return true
    } catch (err) {
      setError(errorText(calendarErrorCode(err)))
      return false
    } finally {
      setBusy(null)
    }
  }

  async function connect(e: React.FormEvent) {
    e.preventDefault()
    if (!url.trim()) return
    const ok = await run('connect', () => savePersonalCalendar({ url: url.trim() }))
    if (ok) {
      setUrl('')
      setEditingUrl(false)
      toast.success(t('calendarLinked'))
    }
  }

  const save = (settings: PersonalCalendarSettings) => run('settings', () => savePersonalCalendar(settings))

  async function disconnect() {
    if (!(await confirm({ message: t('calendarRemoveConfirm'), danger: true }))) return
    const ok = await run('remove', async () => {
      await removePersonalCalendar()
      return { connected: false, vault: data?.vault ?? true }
    })
    if (ok) toast.success(t('calendarRemoved'))
  }

  const linkForm = (
    <form onSubmit={connect} className="space-y-3">
      <FormInput
        label={t('calendarUrlLabel')}
        value={url}
        onChange={(e) => setUrl(e.target.value)}
        placeholder="https://…/basic.ics"
        inputMode="url"
        autoComplete="off"
        spellCheck={false}
      />
      <details className="text-xs text-muted-foreground">
        <summary className="cursor-pointer select-none font-medium text-foreground/85">{t('calendarWhereTitle')}</summary>
        <ul className="mt-2 list-disc space-y-1 pl-5">
          <li>{t('calendarWhereGoogle')}</li>
          <li>{t('calendarWhereIcloud')}</li>
          <li>{t('calendarWhereOutlook')}</li>
        </ul>
      </details>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" loading={busy === 'connect'} disabled={!url.trim()}>{t('calendarConnect')}</Button>
        {editingUrl && <Button type="button" variant="ghost" onClick={() => { setEditingUrl(false); setUrl('') }}>{t('calendarCancel')}</Button>}
      </div>
    </form>
  )

  return (
    <div className="mt-8" data-testid="personal-calendar-card">
      <h2 className="flex items-center gap-2 text-base font-semibold tracking-tight text-foreground">
        <CalendarClock className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
        {t('calendarTitle')}
      </h2>
      <p className="mt-1 text-xs text-muted-foreground">{t('calendarHint')}</p>
      <div className="mt-3 rounded-2xl border border-hairline bg-card shadow-card">
        <div className="space-y-4 p-4">
          {isLoading && <LoadingSpinner size="sm" />}
          {isError && <p role="alert" className={ALERT}>{t('calendarErrGeneric')}</p>}
          {error && <p role="alert" className={ALERT}>{error}</p>}
          {data && !data.vault && <p className="text-sm text-muted-foreground">{t('calendarErrUnavailable')}</p>}

          {data && data.vault && !data.connected && linkForm}

          {data?.connected && (
            <>
              <div className="flex min-h-[44px] items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-foreground">
                    {t('calendarLinkedTo', { provider: t(`calendarProvider_${data.provider ?? 'other'}`) })}
                  </p>
                  <p className="mt-0.5 text-xs tabular-nums text-muted-foreground">
                    {data.last_sync_at
                      ? t('calendarLastRead', { when: formatDateTimeCompact(data.last_sync_at), count: data.block_count ?? 0 })
                      : t('calendarNotReadYet')}
                  </p>
                </div>
                <Switch
                  checked={data.enabled !== false}
                  disabled={busy === 'settings'}
                  onCheckedChange={(v) => save({ enabled: v })}
                  aria-label={t('calendarOn')}
                  className="shrink-0"
                />
              </div>
              {data.last_error && <p role="alert" className={ALERT}>{errorText(data.last_error)}</p>}

              {data.enabled !== false && (
                <div className="space-y-3 rounded-xl bg-surface-sunken p-3">
                  <AnswerRule
                    label={t('calendarRuleAllDay')}
                    value={data.all_day_status ?? 'tentative'}
                    disabled={busy === 'settings'}
                    onChange={(v) => save({ all_day_status: v })}
                  />
                  <AnswerRule
                    label={t('calendarRuleOverlap')}
                    value={data.overlap_status ?? 'declined'}
                    disabled={busy === 'settings'}
                    onChange={(v) => save({ overlap_status: v })}
                  />
                  <div className="flex min-h-[44px] items-center justify-between gap-3">
                    <span className="text-sm text-foreground" id="calendar-buffer-label">{t('calendarRuleNear')}</span>
                    <Select
                      value={String(data.buffer_minutes ?? 60)}
                      onValueChange={(v) => save({ buffer_minutes: Number(v) })}
                      disabled={busy === 'settings'}
                    >
                      <SelectTrigger className="w-40 shrink-0" aria-labelledby="calendar-buffer-label">
                        <SelectValue>{bufferLabel(t, data.buffer_minutes ?? 60)}</SelectValue>
                      </SelectTrigger>
                      <SelectContent>
                        {BUFFER_OPTIONS.map((m) => <SelectItem key={m} value={String(m)}>{bufferLabel(t, m)}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                  <fieldset>
                    <legend className="text-sm text-foreground">{t('calendarUseFor')}</legend>
                    <div className="mt-1 flex flex-wrap gap-x-5 gap-y-1">
                      {AFFECTS.map((a) => {
                        const list = data.affects ?? AFFECTS
                        const checked = list.includes(a)
                        return (
                          <label key={a} className="flex min-h-[44px] items-center gap-2 text-sm text-foreground">
                            <Checkbox
                              checked={checked}
                              disabled={busy === 'settings' || (checked && list.length === 1)}
                              onCheckedChange={(v) => save({ affects: v ? [...list, a] : list.filter((x) => x !== a) })}
                            />
                            {t(`calendarUse_${a}`)}
                          </label>
                        )
                      })}
                    </div>
                  </fieldset>
                  <p className="text-xs text-muted-foreground">{t('calendarRulesNote')}</p>
                </div>
              )}

              {editingUrl ? linkForm : (
                <div className="flex flex-wrap gap-2">
                  <Button variant="outline" size="sm" loading={busy === 'sync'} onClick={() => run('sync', syncPersonalCalendar)}>
                    <RefreshCw aria-hidden="true" />{t('calendarReadNow')}
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => setEditingUrl(true)}>{t('calendarChangeLink')}</Button>
                  <Button variant="ghost" size="sm" loading={busy === 'remove'} onClick={disconnect}
                    className="text-red-600 hover:text-red-700 dark:text-red-400">
                    {t('calendarRemove')}
                  </Button>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  )
}

function bufferLabel(t: TFunction<'auth'>, minutes: number) {
  return minutes === 0 ? t('calendarNearOff') : t('calendarNearMinutes', { count: minutes })
}

function AnswerRule({ label, value, disabled, onChange }: {
  label: string
  value: CalendarAnswer
  disabled: boolean
  onChange: (v: CalendarAnswer) => void
}) {
  const { t } = useTranslation('auth')
  return (
    <div className="flex min-h-[44px] items-center justify-between gap-3">
      <span className="min-w-0 text-sm text-foreground">{label}</span>
      <ToggleGroup
        type="single"
        variant="outline"
        value={value}
        disabled={disabled}
        onValueChange={(v) => { if (v === 'tentative' || v === 'declined') onChange(v) }}
        aria-label={label}
        className="shrink-0"
      >
        <ToggleGroupItem value="tentative" className="px-3 text-sm">{t('calendarAnswerMaybe')}</ToggleGroupItem>
        <ToggleGroupItem value="declined" className="px-3 text-sm">{t('calendarAnswerNo')}</ToggleGroupItem>
      </ToggleGroup>
    </div>
  )
}
