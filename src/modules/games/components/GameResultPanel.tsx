import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Minus, Plus } from 'lucide-react'
import { toast } from 'sonner'
import type { Game } from '../../../types'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import { kscwApi } from '../../../lib/api'
import { gameKickoffMs } from '../../../utils/dateHelpers'
import { pickResultPrefill, validateSets, type SetScore } from '../../../utils/gameResult'

/**
 * Result entry for a played volleyball game (migration 395): one set-score form
 * whose action stores a PROVISIONAL result until the official one arrives from the
 * SV feed.
 *
 * Asks `/kscw/game-result/:id` only from kickoff + 3 h to kickoff + 14 d (the
 * endpoint's own window). Who may report is the live-scoring set; the endpoint decides.
 */
const OPENS_AFTER_MS = 3 * 60 * 60 * 1000
const CLOSES_AFTER_MS = 14 * 24 * 60 * 60 * 1000

interface ReportSets { sets: SetScore[]; home: number; away: number }

interface ResultInfo {
  can_report: boolean
  code: string | null
  official: boolean
  game: { home_score: number | null; away_score: number | null; sets_json: unknown }
  provisional: (ReportSets & { source: string | null; by_name: string | null; at: string | null }) | null
  live: (ReportSets & { final: boolean }) | null
}

type FormSet = { home: string; away: string }

/** The "Provisional" pill next to a not-yet-official score (cards, modal, rankings). */
export function ProvisionalPill({ className }: { className?: string }) {
  const { t } = useTranslation('live')
  return (
    <span className={cn(
      'inline-flex items-center whitespace-nowrap rounded-full border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium leading-none text-amber-700 dark:border-amber-800/60 dark:bg-amber-900/30 dark:text-amber-300',
      className,
    )}>
      {t('result_provisional')}
    </span>
  )
}

function setsLine(r: ReportSets): string {
  return `${r.home}:${r.away} (${r.sets.map((s) => `${s.home}:${s.away}`).join(', ')})`
}

function toForm(sets: SetScore[]): FormSet[] {
  return sets.map((s) => ({ home: String(s.home), away: String(s.away) }))
}

function emptyForm(n: number): FormSet[] {
  return Array.from({ length: n }, () => ({ home: '', away: '' }))
}

function parseForm(form: FormSet[]): SetScore[] {
  // An empty field is NaN, which validateSets reports as `not_integer`.
  return form.map((s) => ({
    home: s.home.trim() === '' ? Number.NaN : Number(s.home),
    away: s.away.trim() === '' ? Number.NaN : Number(s.away),
  }))
}

/** The form's first content — the order lives in pickResultPrefill. */
function prefill(info: ResultInfo): { form: FormSet[]; fromLive: boolean } {
  const p = pickResultPrefill({ provisional: info.provisional, live: info.live })
  return { form: p.sets ? toForm(p.sets) : emptyForm(3), fromLive: p.from === 'live' }
}

interface Props {
  game: Game
  sport: 'volleyball' | 'basketball' | undefined
  homeLabel: string
  awayLabel: string
  /** After a save: the modal reloads the game so the score block shows the result. */
  onSaved?: () => void
}

export default function GameResultPanel({ game, sport, homeLabel, awayLabel, onSaved }: Props) {
  const { t } = useTranslation('live')
  const [info, setInfo] = useState<ResultInfo | null>(null)
  const [form, setForm] = useState<FormSet[]>([])
  const [prefilledLive, setPrefilledLive] = useState(false)
  const [touched, setTouched] = useState(false)
  const [saving, setSaving] = useState(false)
  const [reloadKey, setReloadKey] = useState(0)

  // Read once per mount: the modal is short-lived, and the endpoint re-checks anyway.
  const [now] = useState(() => Date.now())
  const kickoff = gameKickoffMs(game.date, game.time)
  const inWindow = kickoff != null && now >= kickoff + OPENS_AFTER_MS && now <= kickoff + CLOSES_AFTER_MS
  const enabled = sport === 'volleyball' && !!game.kscw_team && inWindow
  const gameId = String(game.id)

  useEffect(() => {
    if (!enabled) return
    let cancelled = false
    kscwApi<ResultInfo>(`/game-result/${gameId}`)
      .then((r) => {
        if (cancelled) return
        setInfo(r)
        // A re-read after a save keeps what the member typed.
        if (reloadKey === 0) {
          const p = prefill(r)
          setForm(p.form)
          setPrefilledLive(p.fromLive)
        }
      })
      .catch(() => { /* no panel — the modal works without it */ })
    return () => { cancelled = true }
  }, [enabled, gameId, reloadKey])

  const parsed = useMemo(() => parseForm(form), [form])
  const validation = useMemo(() => validateSets(parsed, null), [parsed])
  const allFilled = form.length > 0 && form.every((s) => s.home.trim() !== '' && s.away.trim() !== '')

  if (!enabled || !info) return null
  if (!info.can_report) return null

  const title = (
    <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">{t('result_title')}</p>
  )

  if (info.official) {
    const sets = Array.isArray(info.game.sets_json) ? (info.game.sets_json as SetScore[]) : []
    return (
      <div className="rounded-xl border border-hairline bg-surface-sunken p-3.5">
        {title}
        <p className="mt-1 text-sm text-foreground">
          {t('result_official')}
          {info.game.home_score != null && (
            <span className="ml-1.5 font-semibold tabular-nums">
              {setsLine({ home: Number(info.game.home_score), away: Number(info.game.away_score), sets })}
            </span>
          )}
        </p>
      </div>
    )
  }

  const showError = !validation.ok && (touched || allFilled)
  const errorText = validation.error
    ? t(`result_invalid_${validation.error}`, { n: validation.set ?? '' })
    : ''
  const maxSets = 5

  const edit = (i: number, side: 'home' | 'away', value: string) => {
    const clean = value.replace(/[^0-9]/g, '').slice(0, 2)
    setTouched(true)
    setPrefilledLive(false)
    setForm((f) => f.map((s, j) => (j === i ? { ...s, [side]: clean } : s)))
  }

  async function submit() {
    if (!validation.ok) { setTouched(true); return }
    setSaving(true)
    try {
      await kscwApi(`/game-result/${gameId}`, { method: 'POST', body: { sets: parsed } })
      toast.success(t('result_savedLocal'))
      setReloadKey((k) => k + 1)
      onSaved?.()
    } catch (e) {
      const code = (e as { code?: string }).code
      toast.error(code ? t(`result_err_${code}`, t('result_saveFailed')) : t('result_saveFailed'))
      // An official / closed answer means our picture is stale — re-read it.
      if (code) setReloadKey((k) => k + 1)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-3 rounded-xl border border-hairline bg-surface-sunken p-3.5">
      {title}

      {prefilledLive && <p className="text-xs text-muted-foreground">{t('result_prefill_live')}</p>}

      {/* Set grid: label | home | away. Names wrap above their column. */}
      <div className="grid grid-cols-[3.5rem_minmax(0,1fr)_minmax(0,1fr)] items-end gap-x-2 gap-y-1.5">
        <span />
        <span className="break-words text-center text-xs font-medium leading-snug text-muted-foreground">{homeLabel}</span>
        <span className="break-words text-center text-xs font-medium leading-snug text-muted-foreground">{awayLabel}</span>
        {form.map((s, i) => (
          <SetRow
            key={i}
            index={i}
            set={s}
            homeLabel={homeLabel}
            awayLabel={awayLabel}
            onChange={edit}
          />
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          variant="outline"
          icon={<Plus />}
          disabled={form.length >= maxSets}
          onClick={() => { setTouched(true); setForm((f) => [...f, { home: '', away: '' }]) }}
        >
          {t('result_addSet')}
        </Button>
        <Button
          size="sm"
          variant="outline"
          icon={<Minus />}
          disabled={form.length <= 1}
          onClick={() => { setTouched(true); setForm((f) => f.slice(0, -1)) }}
        >
          {t('result_removeSet')}
        </Button>
        {validation.ok && (
          <span className="ml-auto text-xs font-semibold tabular-nums text-foreground">
            {t('result_setsWon', { home: validation.home, away: validation.away })}
          </span>
        )}
      </div>

      {showError && <p className="text-xs font-medium text-destructive">{errorText}</p>}

      <div className="flex flex-wrap items-center gap-2">
        <Button onClick={() => submit()} loading={saving} disabled={!validation.ok && touched}>
          {t('result_report')}
        </Button>
      </div>
    </div>
  )
}

function SetRow({ index, set, homeLabel, awayLabel, onChange }: {
  index: number
  set: FormSet
  homeLabel: string
  awayLabel: string
  onChange: (i: number, side: 'home' | 'away', value: string) => void
}) {
  const { t } = useTranslation('live')
  return (
    <>
      <span className="text-xs font-medium text-muted-foreground">{t('set', { n: index + 1 })}</span>
      <Input
        inputMode="numeric"
        pattern="[0-9]*"
        autoComplete="off"
        className="text-center tabular-nums"
        value={set.home}
        onChange={(e) => onChange(index, 'home', e.target.value)}
        aria-label={t('result_setInput', { n: index + 1, team: homeLabel })}
      />
      <Input
        inputMode="numeric"
        pattern="[0-9]*"
        autoComplete="off"
        className="text-center tabular-nums"
        value={set.away}
        onChange={(e) => onChange(index, 'away', e.target.value)}
        aria-label={t('result_setInput', { n: index + 1, team: awayLabel })}
      />
    </>
  )
}
