import { useCallback, useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Navigate } from 'react-router-dom'
import { toast } from 'sonner'
import { Check, Play, Square, RefreshCw, CalendarPlus, Copy } from 'lucide-react'
import IconButton from '../../components/IconButton'
import Modal from '../../components/Modal'
import OwnCameraPanel from './OwnCameraPanel'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { Switch } from '@/components/ui/switch'
import { sanitizeUrl } from '../../utils/sanitizeUrl'
import { useAuth } from '../../hooks/useAuth'
import { useConfirm } from '../../components/ConfirmProvider'
import LoadingSpinner from '../../components/LoadingSpinner'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { formatDateZurich } from '../../utils/dateHelpers'
import {
  fetchLivestream, startLivestream, stopLivestream, reconnectScore, scheduleLivestream,
  type Quality, type StreamState, type UpcomingGame,
} from './livestreamApi'

const POLL_MS = 3000
const TAB_KEY = 'wiedisync-livestream-tab'
type Tab = 'own' | 'pi'

/** Last tab on this device; "Own camera" by default. */
function readTab(): Tab {
  try { return localStorage.getItem(TAB_KEY) === 'pi' ? 'pi' : 'own' } catch { return 'own' }
}

// Dot colour of the stream state; the words next to it carry the meaning.
const STATE_DOT: Record<StreamState, string> = {
  live: 'bg-red-500',
  starting: 'bg-amber-500',
  waiting: 'bg-amber-500',
  retrying: 'bg-amber-500',
  stopped: 'bg-stone-400 dark:bg-muted-foreground',
}
const PILL_ONLINE = 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/60 dark:bg-emerald-900/30 dark:text-emerald-300'
const PILL_OFFLINE = 'border-red-200 bg-red-50 text-red-700 dark:border-red-800/60 dark:bg-red-900/30 dark:text-red-300'

/** ms → "m:ss" or "h:mm:ss". */
function duration(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const ss = String(s % 60).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`
}

export default function LivestreamPage() {
  const { t } = useTranslation('livestream')
  const { canUseLivestream } = useAuth()
  const confirm = useConfirm()
  const allowed = canUseLivestream

  const [gameId, setGameId] = useState<number | null>(null)
  const [quality, setQuality] = useState<Quality | null>(null)
  const pageTitle = t('title')
  // Tab title while on this page; restored on leave (the member app has no per-page titles).
  useEffect(() => {
    const before = document.title
    document.title = `${pageTitle} · Wiedisync`
    return () => { document.title = before }
  }, [pageTitle])
  const [tab, setTabState] = useState<Tab>(readTab)
  const setTab = (v: Tab) => {
    setTabState(v)
    try { localStorage.setItem(TAB_KEY, v) } catch { /* private mode: not remembered */ }
  }
  const [busy, setBusy] = useState<'start' | 'stop' | 'score' | null>(null)
  const [scheduling, setScheduling] = useState<number | null>(null)
  // The game whose "Schedule on YouTube" confirmation is open, and its kscw.ch switch (off each time).
  const [pending, setPending] = useState<UpcomingGame | null>(null)
  const [showOnWebsite, setShowOnWebsite] = useState(false)

  const errorText = useCallback((err: unknown) => {
    const e = err as { body?: { code?: string; detail?: string } }
    const code = e?.body?.code
    const known = ['not_configured', 'pi_unreachable', 'pi_auth', 'pi_locked', 'pi_error', 'already_running', 'start_failed', 'stop_failed', 'score_failed', 'forbidden', 'not_today',
      'already_scheduled', 'in_past', 'not_played', 'schedule_failed', 'too_many_links', 'not_volleyball', 'rtmp_failed']
    const base = code && known.includes(code) ? t(`error_${code}`) : t('error_generic')
    return e?.body?.detail ? `${base} (${e.body.detail})` : base
  }, [t])

  // Polls every 3 s while the page is open (react-query pauses it in a background tab).
  const query = useQuery({
    queryKey: ['livestream'],
    queryFn: fetchLivestream,
    enabled: allowed,
    // One read on load (online pill, "Pi is sending" warning); polling only on the Stream Pi tab.
    refetchInterval: tab === 'pi' ? POLL_MS : false,
    retry: false,
  })
  const data = query.data ?? null
  const loadError = query.error ? errorText(query.error) : null
  const load = query.refetch

  if (!allowed) return <Navigate to="/" replace />
  if (!data && !loadError) return <LoadingSpinner />

  const status = data?.status ?? null
  const startable = (data?.games ?? []).filter((g) => g.canStart)
  // Default pick: the only game the user may start.
  const selectedId = gameId ?? (startable.length === 1 ? startable[0].id : null)
  const chosenQuality: Quality = quality ?? status?.quality ?? '1080p'
  const running = !!status && status.state !== 'stopped'

  async function run(kind: 'start' | 'stop' | 'score', fn: () => Promise<unknown>, done: string) {
    setBusy(kind)
    try {
      await fn()
      toast.success(done)
      await load()
    } catch (err) {
      toast.error(errorText(err))
    } finally {
      setBusy(null)
    }
  }

  const onStart = () => selectedId != null && run('start', () => startLivestream(selectedId, chosenQuality), t('started'))
  const onStop = async () => {
    if (!(await confirm({ title: t('stopTitle'), message: t('stopConfirm'), confirmLabel: t('stop'), danger: true }))) return
    await run('stop', stopLivestream, t('stopped'))
  }
  const onScore = () => run('score', reconnectScore, t('scoreRequested'))
  const askSchedule = (g: UpcomingGame) => { setShowOnWebsite(false); setPending(g) }
  const onSchedule = async () => {
    const g = pending
    if (!g) return
    setPending(null)
    setScheduling(g.id)
    try {
      await scheduleLivestream(g.id, showOnWebsite)
      toast.success(t('scheduled'))
      await load()
    } catch (err) {
      toast.error(errorText(err))
    } finally {
      setScheduling(null)
    }
  }
  const copyLink = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url)
      toast.success(t('linkCopied'))
    } catch {
      toast.error(t('error_generic'))
    }
  }

  const cameraText = !status?.camera ? '–' : t(`camera_${status.camera}`)
  const scoreText = status?.overlay && status.overlay !== 'off' ? t(`overlay_${status.overlay}`) : '–'
  const rateText = status?.fps ? `${Math.round(status.fps)} fps · ${status.mbit != null ? `${status.mbit.toFixed(1)} Mbit/s` : '–'}` : '–'
  const titleText = status?.title
    || (!status ? '–' : !status.autoTitle ? t('titleOff') : !status.ytConnected ? t('titleNoYoutube') : status.state === 'stopped' ? t('titleWhenLive') : t('titleWaiting'))

  return (
    <div className="mx-auto max-w-xl space-y-4">
      <h1 className="text-xl font-bold tracking-tight text-foreground sm:text-2xl">{t('title')}</h1>

      <ToggleGroup
        type="single"
        variant="outline"
        value={tab}
        onValueChange={(v) => { if (v === 'own' || v === 'pi') setTab(v) }}
        aria-label={t('modeLabel')}
        className="grid w-full grid-cols-2"
      >
        <ToggleGroupItem value="own" className="w-full text-sm">{t('tabOwnCamera')}</ToggleGroupItem>
        <ToggleGroupItem value="pi" className="w-full text-sm">{t('tabStreamPi')}</ToggleGroupItem>
      </ToggleGroup>

      {tab === 'own' && <OwnCameraPanel errorText={errorText} piState={status?.state ?? null} />}

      {tab === 'pi' && (<>
      {/* Status */}
      <section className="rounded-2xl border border-hairline bg-card p-4 shadow-card sm:p-5">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-sm font-semibold text-foreground">{t('status')}</h2>
          {/* Reachability of the Pi — separate from whether it is streaming */}
          {(status || data?.piError) && (
            <span className={cn('inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium', status ? PILL_ONLINE : PILL_OFFLINE)}>
              <span className={cn('h-1.5 w-1.5 rounded-full', status ? 'bg-emerald-500' : 'bg-red-500')} aria-hidden />
              {status ? t('piOnline') : t('piUnreachable')}
            </span>
          )}
        </div>
        {status && (
          <p className="mt-3 flex items-center gap-2 text-base font-semibold text-foreground">
            <span className={cn('h-2.5 w-2.5 shrink-0 rounded-full', STATE_DOT[status.state] ?? STATE_DOT.stopped)} aria-hidden />
            {t(`state_${status.state}`)}
          </p>
        )}
        {(loadError || data?.piError) && (
          <p className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
            {loadError ?? t(`error_${data?.piError?.code}`, { defaultValue: data?.piError?.error })}
          </p>
        )}
        {status?.detail && <p className="mt-2 text-sm text-muted-foreground">{status.detail}</p>}
        <dl className="mt-3 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm">
          <dt className="text-muted-foreground">{t('camera')}</dt><dd className="min-w-0 break-words text-foreground">{cameraText}</dd>
          <dt className="text-muted-foreground">{t('score')}</dt><dd className="min-w-0 break-words text-foreground">{scoreText}</dd>
          <dt className="text-muted-foreground">{t('rate')}</dt><dd className="tabular-nums text-foreground">{rateText}</dd>
          <dt className="text-muted-foreground">{t('liveFor')}</dt><dd className="tabular-nums text-foreground">{status?.since ? duration(query.dataUpdatedAt - status.since) : '–'}</dd>
          <dt className="text-muted-foreground">{t('youtubeTitle')}</dt><dd className="min-w-0 break-words text-foreground">{titleText}</dd>
        </dl>
      </section>

      {/* Game + quality */}
      <section className="rounded-2xl border border-hairline bg-card p-4 shadow-card sm:p-5">
        <h2 className="text-sm font-semibold text-foreground">{t('todaysGames')}</h2>
        {(data?.games.length ?? 0) === 0 ? (
          <p className="mt-2 text-sm text-muted-foreground">{t('noGames')}</p>
        ) : (
          <div role="radiogroup" aria-label={t('todaysGames')} className="mt-3 space-y-2">
            {data!.games.map((g) => {
              const selected = g.id === selectedId
              return (
                <button
                  key={g.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  disabled={!g.canStart || running}
                  onClick={() => setGameId(g.id)}
                  className={cn(
                    'flex w-full min-h-11 items-center gap-3 rounded-xl border px-3 py-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                    selected ? 'border-transparent bg-selected text-selected-foreground' : 'border-border hover:bg-accent',
                    (!g.canStart || running) && !selected && 'opacity-50',
                  )}
                >
                  <span className="w-12 shrink-0 text-sm font-semibold tabular-nums">{g.time ?? '–'}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block break-words text-sm font-medium leading-snug">{g.home_team}</span>
                    <span className="block break-words text-sm leading-snug opacity-80">{g.away_team}</span>
                    {!g.canStart && <span className="block text-xs opacity-70">{t('notYourTeam')}</span>}
                  </span>
                  {selected && <Check className="size-4 shrink-0" aria-hidden />}
                </button>
              )
            })}
          </div>
        )}
        {status?.game?.home && (
          <p className="mt-3 text-xs text-muted-foreground">
            {t('gameOnPi', { home: status.game.home, away: status.game.away ?? '', date: formatDateZurich(status.game.date) })}
          </p>
        )}

        <div className="mt-4">
          <p className="mb-1.5 text-xs font-medium text-muted-foreground">{t('quality')}</p>
          <div role="radiogroup" aria-label={t('quality')} className="grid grid-cols-2 gap-0.5 rounded-lg border border-border bg-card p-0.5">
            {(['1080p', '720p'] as const).map((q) => (
              <button
                key={q}
                type="button"
                role="radio"
                aria-checked={chosenQuality === q}
                disabled={running}
                onClick={() => setQuality(q)}
                className={cn(
                  'h-10 rounded-md text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50',
                  chosenQuality === q ? 'bg-selected text-selected-foreground' : 'text-muted-foreground hover:bg-accent',
                )}
              >
                {q}
              </button>
            ))}
          </div>
          <p className="mt-1 text-xs text-muted-foreground">{t('qualityHint')}</p>
        </div>
      </section>

      {/* Actions — each on its own full-width row */}
      <section className="space-y-2">
        <Button className="w-full" size="lg" icon={<Play />} loading={busy === 'start'}
          disabled={busy != null || running || selectedId == null || !status} onClick={onStart}>
          {t('start')}
        </Button>
        <Button className="w-full" size="lg" variant="destructive" icon={<Square />} loading={busy === 'stop'}
          disabled={busy != null || !running || !data?.canControl} onClick={onStop}>
          {t('stop')}
        </Button>
        <Button className="w-full" size="lg" variant="outline" icon={<RefreshCw />} loading={busy === 'score'}
          disabled={busy != null || !running || !data?.canControl} onClick={onScore}>
          {t('connectScore')}
        </Button>
        <p className="pt-1 text-xs text-muted-foreground">{t('fallbackHint')}</p>
      </section>

      </>)}

      {/* Schedule a YouTube broadcast per game (today + 14 days) — shared by both tabs */}
      <section className="rounded-2xl border border-hairline bg-card p-4 shadow-card sm:p-5">
        <h2 className="text-sm font-semibold text-foreground">{t('upcoming')}</h2>
        <p className="mt-1 text-xs text-muted-foreground">{t('upcomingHint')}</p>
        {(data?.upcoming.length ?? 0) === 0 ? (
          <p className="mt-3 text-sm text-muted-foreground">{t('noUpcoming')}</p>
        ) : (
          <ul className="mt-3 divide-y divide-border">
            {data!.upcoming.map((g) => (
              <li key={g.id} className="py-3 first:pt-0 last:pb-0">
                <p className="text-xs tabular-nums text-muted-foreground">{formatDateZurich(g.date)}{g.time ? ` · ${g.time}` : ''}</p>
                <p className="break-words text-sm font-medium leading-snug text-foreground">{g.home_team}</p>
                <p className="break-words text-sm leading-snug text-muted-foreground">{g.away_team}</p>
                {g.livestream_url ? (
                  <div className="mt-2 flex items-center gap-2">
                    <a href={sanitizeUrl(g.livestream_url)} target="_blank" rel="noopener noreferrer"
                      className="min-w-0 flex-1 break-all text-sm text-primary hover:underline dark:text-brand-300">
                      {g.livestream_url}
                    </a>
                    <IconButton label={t('copyLink')} onClick={() => copyLink(g.livestream_url!)}><Copy /></IconButton>
                  </div>
                ) : g.canSchedule ? (
                  <Button className="mt-2 w-full" variant="outline" icon={<CalendarPlus />}
                    loading={scheduling === g.id} disabled={scheduling != null} onClick={() => askSchedule(g)}>
                    {t('schedule')}
                  </Button>
                ) : (
                  <p className="mt-1 text-xs text-muted-foreground">{t('alreadyStarted')}</p>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <Modal open={pending != null} onClose={() => setPending(null)} title={t('scheduleTitle')} size="sm">
        {pending && (
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground">
              {t('scheduleConfirm', {
                home: pending.home_team,
                away: pending.away_team,
                when: `${formatDateZurich(pending.date)}${pending.time ? ` ${pending.time}` : ''}`,
              })}
            </p>
            <label className="flex min-h-11 items-center justify-between gap-3 rounded-xl border border-hairline bg-surface-sunken px-3 py-2">
              <span className="min-w-0">
                <span className="block text-sm font-medium text-foreground">{t('showOnWebsite')}</span>
                <span className="block text-xs text-muted-foreground">{t('showOnWebsiteHint')}</span>
              </span>
              <Switch checked={showOnWebsite} onCheckedChange={setShowOnWebsite} aria-label={t('showOnWebsite')} />
            </label>
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button variant="outline" onClick={() => setPending(null)}>{t('cancel')}</Button>
              <Button icon={<CalendarPlus />} onClick={onSchedule}>{t('schedule')}</Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  )
}
