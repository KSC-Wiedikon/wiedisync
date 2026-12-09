import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { AlertTriangle, Phone, ClipboardList, Send } from 'lucide-react'
import { kscwApi } from '../../../lib/api'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'
import { formatDate, formatTime } from '../../../utils/dateHelpers'
import {
  useMyDuties,
  type MyDuty,
  DUTY_ROLE_LABEL_KEYS,
  DUTY_BANNER_LEAD_MS,
  DUTY_EVENT_DURATION_MS,
  DUTY_EMERGENCY_LEAD_MS,
  DUTY_EMERGENCY_GRACE_MS,
} from '../../../hooks/useMyDuties'

type DutyStatus = 'late' | 'absent'
type Leader = { id: number; name: string; role: 'coach' | 'responsible'; phone: string | null; email: string | null }

// Passed as a lazy useState initializer (a reference, not an inline call) so the
// render body stays pure and the effect never calls setState synchronously.
const nowMs = () => Date.now()

/**
 * Homepage banner for the games the logged-in member is on duty for. Shows from
 * one week before until the game ends (yellow). Within 60' of kickoff it also
 * shows the "Emergency: contact team leaders" button, which reveals the playing
 * team's Coach/TR contact and alerts the club (POST duty-leader-contact).
 */
export default function MyDutyBanner() {
  const { duties } = useMyDuties()

  // Live clock: lazy-initialised to the current time, refreshed every 30s so the
  // banner + emergency button appear/expire without a reload.
  const [now, setNow] = useState(nowMs)
  useEffect(() => {
    const id = setInterval(() => setNow(nowMs()), 30_000)
    return () => clearInterval(id)
  }, [])

  const visible = duties.filter(
    (d) => d.startMs != null && now >= d.startMs - DUTY_BANNER_LEAD_MS && now <= d.startMs + DUTY_EVENT_DURATION_MS,
  )
  if (visible.length === 0) return null

  return (
    <div className="mb-6 space-y-3 lg:flex lg:flex-col lg:items-center">
      {visible.map((duty) => (
        <DutyBannerCard key={`${duty.game.id}-${duty.role}`} duty={duty} now={now} />
      ))}
    </div>
  )
}

function DutyBannerCard({ duty, now }: { duty: MyDuty; now: number }) {
  const { t } = useTranslation('scorer')
  const [revealed, setRevealed] = useState<Leader[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  // Emergency flow: the button opens the choice, then the (mandatory) note, then Send.
  const [open, setOpen] = useState(false)
  const [choice, setChoice] = useState<DutyStatus | null>(null)
  const { game, role, startMs } = duty

  const showEmergency =
    startMs != null && now >= startMs - DUTY_EMERGENCY_LEAD_MS && now <= startMs + DUTY_EMERGENCY_GRACE_MS
  const roleLabel = t(DUTY_ROLE_LABEL_KEYS[role] ?? role)
  const matchup = `${game.home_team} – ${game.away_team}`
  const when = `${game.date ? formatDate(game.date) : ''}${game.time ? ` · ${formatTime(game.time)}` : ''}`

  async function onSend() {
    if (!choice || !note.trim()) return
    setBusy(true)
    try {
      const res = await kscwApi<{ leaders: Leader[] }>(`/games/${game.id}/duty-leader-contact`, {
        method: 'POST',
        body: { status: choice, note: note.trim() },
      })
      setRevealed(res.leaders ?? [])
      toast.success(t('dutyStatusSent'))
    } catch {
      toast.error(t('dutyEmergencyError'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="w-full rounded-2xl border border-amber-300 bg-amber-50 p-4 shadow-card lg:max-w-2xl dark:border-amber-700/60 dark:bg-amber-950/40">
      <div className="flex items-start gap-3">
        <ClipboardList className="mt-0.5 h-5 w-5 shrink-0 text-amber-600 dark:text-amber-400" />
        <div className="min-w-0 flex-1">
          <h3 className="text-sm font-semibold text-amber-900 dark:text-amber-100">
            {t('dutyBannerTitle', { role: roleLabel })}
          </h3>
          <p className="mt-1 break-words text-sm text-amber-800 dark:text-amber-200/90">{matchup}</p>
          <p className="text-xs text-amber-700/90 dark:text-amber-300/80">{when}</p>

          {showEmergency && revealed === null && !open && (
            <Button
              variant="destructive"
              size="lg"
              onClick={() => setOpen(true)}
              icon={<AlertTriangle />}
              className="mt-3 w-full font-semibold"
            >
              {t('dutyEmergencyButton')}
            </Button>
          )}

          {showEmergency && revealed === null && open && (
            <div className="mt-3 space-y-2">
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {(['late', 'absent'] as const).map((s) => (
                  <Button
                    key={s}
                    variant="outline"
                    onClick={() => setChoice(s)}
                    aria-pressed={choice === s}
                    className={cn('w-full', choice === s && 'bg-selected text-selected-foreground hover:bg-selected/90 hover:text-selected-foreground')}
                  >
                    {t(s === 'late' ? 'dutyLateButton' : 'dutyAbsentButton')}
                  </Button>
                ))}
              </div>
              {choice && (
                <>
                  <label htmlFor={`duty-note-${game.id}-${role}`} className="block text-xs font-medium text-amber-900 dark:text-amber-100">
                    {t('dutyEmergencyNoteLabel')}
                  </label>
                  <Textarea
                    id={`duty-note-${game.id}-${role}`}
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    maxLength={500}
                    rows={2}
                    required
                    autoFocus
                    placeholder={t('dutyEmergencyNotePlaceholder')}
                  />
                  <Button
                    variant="destructive"
                    size="lg"
                    onClick={onSend}
                    disabled={busy || !note.trim()}
                    icon={<Send />}
                    className="w-full font-semibold"
                  >
                    {t('dutySendButton')}
                  </Button>
                </>
              )}
            </div>
          )}

          {revealed !== null && (
            <div className="mt-3 rounded-xl border border-red-300 bg-red-50 p-3 dark:border-red-900/60 dark:bg-red-950/40">
              <p className="mb-2 text-xs font-semibold text-red-700 dark:text-red-300">{t('dutyEmergencyRevealed')}</p>
              {revealed.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t('dutyEmergencyNoLeaders')}</p>
              ) : (
                <ul className="space-y-2">
                  {revealed.map((l) => (
                    <li key={l.id} className="flex flex-col gap-0.5">
                      <span className="flex items-center gap-1.5 text-sm font-medium text-foreground">
                        {l.name}
                        <span className="rounded border border-border bg-surface-sunken px-1.5 py-0.5 text-[10px] font-medium uppercase text-muted-foreground">
                          {l.role === 'coach' ? t('roleCoach') : t('roleResponsible')}
                        </span>
                      </span>
                      <span className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
                        {l.phone && (
                          <a href={`tel:${l.phone}`} className="flex items-center gap-1 font-medium hover:text-primary dark:hover:text-brand-300">
                            <Phone className="h-3 w-3" />{l.phone}
                          </a>
                        )}
                        {l.email && (
                          <a href={`mailto:${l.email}`} className="font-medium hover:text-primary dark:hover:text-brand-300">{l.email}</a>
                        )}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
