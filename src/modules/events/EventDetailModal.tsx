import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import Modal from '@/components/Modal'
import StatusBadge from '../../components/StatusBadge'
import { trimBBTeamName } from '../../utils/teamColors'
import RichText from '../../components/RichText'
import ParticipationSummary from '../../components/ParticipationSummary'
import RsvpAnswerButtons from '../../components/RsvpAnswerButtons'
import IconButton from '../../components/IconButton'
import { Button } from '@/components/ui/button'
import ParticipationRosterModal from '../../components/ParticipationRosterModal'
import SessionParticipationSheet from '../../components/SessionParticipationSheet'
import { useAuth } from '../../hooks/useAuth'
import { useEventSessions } from '../../hooks/useEventSessions'
import { useAdminMode } from '../../hooks/useAdminMode'
import { useTeamPermissions } from '../../hooks/useTeamPermissions'
import { useParticipation } from '../../hooks/useParticipation'
import { useMyCoveringAbsence } from '../../hooks/useMyCoveringAbsence'
import { useAbsenceNoteText } from '../../hooks/useAbsenceNoteText'
import { useCollection } from '../../lib/query'
import { kscwApi } from '../../lib/api'
import { sanitizeUrl } from '../../utils/sanitizeUrl'
import { useMutation } from '../../hooks/useMutation'
import { useConfirm } from '../../components/ConfirmProvider'
import { formatDate, formatTime, getDeadlineDate } from '../../utils/dateHelpers'
import { mayDeclineAfterDeadline } from '../../utils/lateDecline'
import BroadcastButton from '../broadcast/BroadcastButton'
import ShareActivityButton from '../../components/ShareActivityButton'
import { isFeatureEnabled } from '../../utils/featureToggles'
import { Calendar, Clock, MapPin, Users, Check, MessageSquare, UserPlus, Share2, ClipboardList, Link2, AlarmClock, Minus, Plus, Pencil } from 'lucide-react'
import { toast } from 'sonner'
import EventSignupsModal from './EventSignupsModal'
import { confirmFormSignOut } from './formSignOut'
import { teamCoachIds } from '../../utils/relations'
import { asTeams, teamId, isHtml, isSameDay, isGuestExcludedFromEvent, ALL_GUEST_LEVELS } from './eventHelpers'
import type { Event, EventSession, Participation, VolleyPosition } from '../../types'
import CancelActivityButton from '../../components/CancelActivityButton'
import CarpoolPanel from '../carpool/CarpoolPanel'

const VOLLEY_POSITIONS: VolleyPosition[] = ['Setter', 'Outside', 'Middle', 'Opposite', 'Libero', 'Universal']

interface EventDetailModalProps {
  event: Event | null
  onClose: () => void
  /**
   * Every participation row the opening surface already fetched for this event.
   * Passing it means the modal opens with the counters AND the viewer's own
   * Yes/Maybe/No selection already painted, instead of firing two queries on
   * open and settling a round-trip later.
   */
  participations?: Participation[]
}

/** The event's respond-by moment (same rule as EventCard), or null without one. */
function eventDeadline(event: Event): Date | null {
  return event.respond_by
    ? getDeadlineDate(event.respond_by, event.start_date ? formatTime(event.start_date) : undefined)
    : null
}

export default function EventDetailModal({ event, onClose, participations }: EventDetailModalProps) {
  const { t } = useTranslation('events')
  const { t: tP } = useTranslation('participation')
  const { t: tc } = useTranslation('common')
  const { user, isCoach, canParticipateIn, isStaffOnlyForTeams, coachTeamIds, teamResponsibleIds, memberTeamIds, getGuestLevel } = useAuth()
  const navigate = useNavigate()
  const { canManageTeam } = useTeamPermissions()
  const { effectiveIsAdmin } = useAdminMode()
  const [rosterOpen, setRosterOpen] = useState(false)
  const [signupsOpen, setSignupsOpen] = useState(false)
  const [sessionSheetOpen, setSessionSheetOpen] = useState(false)

  // ── Public signup link (migration 310) ────────────────────────────
  const confirm = useConfirm()
  const [shareToken, setShareToken] = useState<string | null>(event?.public_share_token ?? null)
  const [shareBusy, setShareBusy] = useState(false)
  // Re-seed when the modal is pointed at a different event, without a
  // render-phase write of fetched data (React #301).
  const [shareForEvent, setShareForEvent] = useState(event?.id)
  if (shareForEvent !== event?.id) {
    setShareForEvent(event?.id)
    setShareToken(event?.public_share_token ?? null)
  }
  // Mirrors the endpoint's own rule: admin, sport admin, or the event's creator.
  // The server enforces it; this only decides whether to render the controls.
  const canManageShare = !!event && (effectiveIsAdmin
    || (!!user && event.created_by != null && String(event.created_by) === String(user.id)))
  const publicSignupUrl = shareToken ? `${window.location.origin}/e/${shareToken}` : ''

  async function mintShareToken(rotating: boolean) {
    if (!event) return
    if (rotating && !(await confirm({ message: t('shareTokenRotateConfirm'), danger: true }))) return
    setShareBusy(true)
    try {
      const res = await kscwApi<{ public_share_token: string }>(
        `/events/${event.id}/share-token`, { method: 'POST' },
      )
      setShareToken(res.public_share_token)
      toast.success(t('shareTokenCreated'))
    } catch {
      toast.error(t('publicSignupError'))
    } finally {
      setShareBusy(false)
    }
  }

  async function revokeShareToken() {
    if (!event) return
    if (!(await confirm({ message: t('shareTokenRevokeConfirm'), danger: true }))) return
    setShareBusy(true)
    try {
      await kscwApi(`/events/${event.id}/share-token`, { method: 'DELETE' })
      setShareToken(null)
      toast.success(t('shareTokenRevoked'))
    } catch {
      toast.error(t('publicSignupError'))
    } finally {
      setShareBusy(false)
    }
  }

  // Migration 324: `invite_guests: false` drops the invited teams' guest players
  // from the audience. They keep READ access (the policy is untouched) — the
  // RSVP block is what changes, mirroring a training's excluded guest tier.
  const guestExcluded = !!event && isGuestExcludedFromEvent(event, { memberId: user?.id, memberTeamIds, getGuestLevel, staffTeamIds: coachTeamIds })
  const canParticipate = !!user && !!event && !guestExcluded && (
    !event.teams?.length || event.teams.some((tid) => canParticipateIn(teamId(tid)))
  )
  // Both questions span EVERY invited team — asking only `teams[0]` mislabels a
  // coach of the second team as a plain player (their RSVP then counts in the
  // player tally instead of the Staff section).
  const eventTeamIds = (event?.teams ?? []).map((tid) => teamId(tid))
  const isStaff = eventTeamIds.some((id) => canManageTeam(id))
  const isStaffParticipant = isStaffOnlyForTeams(eventTeamIds)
  // Same rule as EventsPage's card: admins, or coaches of the event's teams (any coach for a team-less event).
  const canEdit = effectiveIsAdmin || (isCoach && (eventTeamIds.length === 0 || isStaff))

  // Fetch sessions for multi-session events
  const hasSessionMode = event?.participation_mode && event.participation_mode !== 'whole'
  const { sessions, isLoading: sessionsLoading } = useEventSessions(event?.id, !!user && !!hasSessionMode)

  if (!event) return null

  const sessionDeadline = eventDeadline(event)
  const sessionsLocked = !!sessionDeadline && sessionDeadline < new Date()
  const teams = asTeams(event.teams)
  const coachIds = teams.flatMap((tm) => teamCoachIds(tm))

  const rosterTools = (
    <>
      <IconButton label={tP('participation')} onClick={() => setRosterOpen(true)} className="text-primary hover:bg-primary/10 dark:text-brand-300 dark:hover:bg-primary/25">
        <Users className="!size-5" />
      </IconButton>
      {/* Admin-only: the merged view, which is the only place the guest
          (OpnForm) half of the signups is visible at all. */}
      {effectiveIsAdmin && (
        <IconButton label={t('signupsTitle')} onClick={() => setSignupsOpen(true)} className="text-primary hover:bg-primary/10 dark:text-brand-300 dark:hover:bg-primary/25">
          <ClipboardList className="!size-5" />
        </IconButton>
      )}
    </>
  )

  // Counters + roster for viewers who don't answer here (not invited, guest-excluded,
  // or answering per session in the sheet).
  const countsRow = (
    <div className="flex items-center gap-2">
      <div className="min-w-0 flex-1">
        <ParticipationSummary activityType="event" activityId={event.id} bars coachMemberIds={coachIds} participations={participations} />
      </div>
      <div className="flex shrink-0 items-center gap-1">{rosterTools}</div>
    </div>
  )

  // A fragment, not a wrapper: Modal lays headerAction out in its own
  // `flex flex-wrap items-center gap-2`, and a nested non-wrapping flex would
  // defeat the wrap. All three are the small tier of the Button scale (Share =
  // IconButton sm, Cancel/Contact = sm Buttons), so they never step and fit one line.
  const headerBroadcast = (
    <>
      {/* Members' door. Distinct from the `signup_url` block further down, which
          is the guests' door — see ShareActivityButton for why they must not be
          collapsed into one link. */}
      <ShareActivityButton kind="event" id={event.id} title={event.title} iconOnly size="sm" />
      {canEdit && (
        <Button size="sm" variant="outline" onClick={() => { onClose(); navigate(`/events?edit=${event.id}`) }}>
          <Pencil className="h-4 w-4" />
          {tc('edit')}
        </Button>
      )}
      <CancelActivityButton
        kind="event"
        activityId={event.id}
        isCancelled={!!event.cancelled}
        teamIds={teams.map((tm) => String(tm.id))}
        variant="inline"
        onDone={onClose}
      />
      {user ? (
        <BroadcastButton
          size="sm"
          activity={{
            type: 'event',
            id: Number(event.id),
            title: event.title,
            start_date: event.start_date,
            location: event.location,
            sport: null,
          }}
          member={{
            id: user.id,
            role: user.role ?? null,
            isCoachOf: coachTeamIds,
            isResponsibleOf: teamResponsibleIds,
          }}
        />
      ) : null}
    </>
  )

  return (
    <>
      <Modal open={!!event} onClose={onClose} title={event.title} size="md" headerAction={headerBroadcast} disableAutoFocus>
        <div className="space-y-4">
          {/* Type badge and teams are two different kinds of fact, so they get
              two rows. Sharing one wrapping row let a 12-team event push the
              type chip and the team chips into one undifferentiated cloud. */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge status={event.event_type} />
              {event.cancelled && (
                <span className="rounded-full bg-red-100 px-2 py-0.5 text-xs font-semibold text-red-700 dark:bg-red-900/30 dark:text-red-400">
                  {t('cancelled')}
                </span>
              )}
            </div>
            {teams.length > 0 && (
              // A plain comma list rather than chips: a club-wide event can
              // invite a dozen teams, and that many coloured pills read as a
              // block of noise rather than "who is invited". `trimBBTeamName`
              // is the same shortener TeamChip applies, so the names match the
              // chips used elsewhere (Herren 3 → H3, BB- prefix dropped).
              <p className="text-sm text-foreground/85">
                <span className="font-medium text-muted-foreground">{t('teamsLabel')}</span>{' '}
                {teams.map((tm) => trimBBTeamName(tm.name)).join(', ')}
              </p>
            )}
          </div>

          {event.cancelled && event.cancel_reason && (
            <p className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
              {event.cancel_reason}
            </p>
          )}

          {/* Details */}
          <div className="space-y-2 text-sm text-foreground/85">
            <div className="flex items-center gap-2">
              <Calendar className="h-4 w-4 shrink-0 text-muted-foreground" />
              <span>
                {formatDate(event.start_date)}
                {!isSameDay(event.start_date, event.end_date) && ` — ${formatDate(event.end_date)}`}
                {event.all_day && ` · ${t('allDay')}`}
              </span>
            </div>
            {!event.all_day && event.start_date && (
              <div className="flex items-center gap-2">
                <Clock className="h-4 w-4 shrink-0 text-muted-foreground" />
                <span>
                  {formatTime(event.start_date)}
                  {event.end_date && ` – ${formatTime(event.end_date)}`}
                </span>
              </div>
            )}
            {event.meeting_time && (
              <div className="flex items-center gap-2">
                <AlarmClock className="h-4 w-4 shrink-0 text-muted-foreground" />
                <span>{tc('meetingTime')}: {formatTime(event.meeting_time)}</span>
              </div>
            )}
            {event.location && (
              <div className="flex items-center gap-2">
                <MapPin className="h-4 w-4 shrink-0 text-muted-foreground" />
                <a
                  href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(event.location)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-primary underline decoration-primary/40 hover:decoration-primary dark:text-brand-300"
                  onClick={(e) => e.stopPropagation()}
                >
                  {event.location} ↗
                </a>
              </div>
            )}
            {/* Only for those who can change it (same gate as Edit). */}
            {canEdit && Number(event.max_players) > 0 && (
              <div className="flex items-center gap-2">
                <Users className="h-4 w-4 shrink-0 text-muted-foreground" />
                <span>{t('maxPlayers')}: {event.max_players}</span>
              </div>
            )}
          </div>

          {/* Description */}
          {event.description && (
            <div className="text-sm text-muted-foreground">
              {isHtml(event.description)
                ? <RichText html={event.description} />
                : <p>{event.description}</p>
              }
            </div>
          )}

          {/* Public signup link — deliberately a SHARE affordance, not a signup
              CTA. It exists so members can invite non-members (who have no
              account and so cannot RSVP). A member who followed it instead of
              using the RSVP buttons below would leave no participation row, and
              the event's own count and roster would silently under-report. */}
          {event.signup_url && sanitizeUrl(event.signup_url) && (
            <div className="mt-3 flex flex-col gap-2 rounded-xl border border-hairline bg-surface-sunken p-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex min-w-0 items-start gap-2 text-sm">
                <Share2 className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                <div className="min-w-0">
                  <span className="font-medium">{t('signupLinkTitle')}</span>
                  <p className="text-xs text-muted-foreground">{t('signupLinkHint')}</p>
                </div>
              </div>
              <div className="flex shrink-0 gap-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={(e) => {
                    e.stopPropagation()
                    navigator.clipboard.writeText(sanitizeUrl(event.signup_url!))
                    toast.success(tc('copied'))
                  }}
                >
                  {t('signupLinkCopy')}
                </Button>
                <Button asChild variant="outline">
                  <a
                    href={sanitizeUrl(event.signup_url)}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={(e) => e.stopPropagation()}
                  >
                    {t('signupLinkOpen')} ↗
                  </a>
                </Button>
              </div>
            </div>
          )}

          {/* Native public signup link (migration 310) — the guests' door.
              Managers only: minting it publishes a URL that reaches outside the
              club. Distinct from the members' share button in the header, and
              from `signup_url` above (the OpnForm door). Hidden when the event has
              a form: then the form is the only way in. */}
          {canManageShare && !event.signup_url && (
            <div className="mt-3 rounded-xl border border-hairline bg-surface-sunken p-3">
              <div className="flex items-start gap-2 text-sm">
                <Link2 className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                <div className="min-w-0">
                  <span className="font-medium">{t('shareTokenTitle')}</span>
                  <p className="text-xs text-muted-foreground">{t('shareTokenHint')}</p>
                </div>
              </div>

              {shareToken ? (
                <>
                  <p className="mt-2 truncate rounded border border-border bg-card px-2 py-1 font-mono text-xs" title={publicSignupUrl}>
                    {publicSignupUrl}
                  </p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => { navigator.clipboard.writeText(publicSignupUrl); toast.success(tc('copied')) }}
                    >
                      {t('signupLinkCopy')}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={shareBusy}
                      onClick={() => void mintShareToken(true)}
                    >
                      {t('shareTokenRotate')}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      className="text-red-600 hover:bg-red-50 hover:text-red-700 dark:text-red-400 dark:hover:bg-red-900/20"
                      disabled={shareBusy}
                      onClick={() => void revokeShareToken()}
                    >
                      {t('shareTokenRevoke')}
                    </Button>
                  </div>
                </>
              ) : (
                <Button
                  type="button"
                  variant="outline"
                  className="mt-2"
                  disabled={shareBusy}
                  onClick={() => void mintShareToken(false)}
                >
                  {t('shareTokenCreate')}
                </Button>
              )}
            </div>
          )}

          {/* Targeting indicators */}
          {((event.invited_roles ?? []).length > 0 || (event.invited_members ?? []).length > 0) && (
            <div className="mt-3 space-y-2">
              {(event.invited_roles ?? []).length > 0 && (
                <div>
                  <p className="text-xs font-medium text-muted-foreground">{t('invitedRoles', { ns: 'invitations' })}</p>
                  <div className="mt-1 flex flex-wrap gap-1">
                    {event.invited_roles!.map(role => (
                      <span key={role} className="rounded-full bg-purple-100 px-2 py-0.5 text-xs text-purple-700 dark:bg-purple-900/40 dark:text-purple-300">
                        {t(`role_${role}`, { ns: 'invitations' })}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Participation section */}
          {!event.cancelled && (
          <div className="space-y-3 border-t border-border pt-3">
            {guestExcluded ? (
              <>
                <p className="text-sm italic text-muted-foreground">{t('guestNotInvited')}</p>
                {countsRow}
              </>
            ) : sessionsLoading ? (
              // Not the whole-event buttons below: on a per-day event a tap there would
              // save an answer that belongs to no day.
              <div aria-busy="true" className="h-10 animate-pulse rounded-lg bg-stone-200/80 dark:bg-muted" />
            ) : hasSessionMode && sessions.length > 0 ? (
              // Per-day / per-session RSVP (participations.session_id) lives in
              // SessionParticipationSheet — untouched; this is only its entry
              // point, plus the event-wide counters + roster.
              <>
                {/* Hidden after the deadline, like EventCard's sheet button. */}
                {!sessionsLocked && <Button
                  type="button"
                  variant="secondary"
                  onClick={() => setSessionSheetOpen(true)}
                  className="bg-brand-100 text-brand-700 hover:bg-brand-200 dark:bg-brand-900/30 dark:text-brand-400 dark:hover:bg-brand-900/50"
                >
                  {t('sessionParticipation')}
                </Button>}
                {sessionSheetOpen && (
                  <SessionParticipationSheet
                    activityId={event.id}
                    sessions={sessions}
                    isStaff={isStaffParticipant}
                    onClose={() => setSessionSheetOpen(false)}
                  />
                )}
                {canParticipate && (
                  <EventSessionNote eventId={event.id} sessions={sessions} />
                )}
                {countsRow}
              </>
            ) : canParticipate ? (
              // Answer buttons carry the totals (RsvpAnswerButtons) — no separate counters row.
              <EventParticipation
                event={event}
                isStaff={isStaff}
                isStaffParticipant={isStaffParticipant}
                participations={participations}
                coachMemberIds={coachIds}
                rosterTools={rosterTools}
              />
            ) : countsRow}
          </div>
          )}

          {/* Car pooling banner (migration 378) — renders nothing unless switched on. */}
          <CarpoolPanel type="event" id={event.id} suggestedTime={event.meeting_time ? event.meeting_time.slice(0, 5) : null} />
        </div>
      </Modal>

      <ParticipationRosterModal
        open={rosterOpen}
        onClose={() => setRosterOpen(false)}
        activityType="event"
        activityId={event.id}
        activityDate={event.start_date}
        teamIds={(event.teams ?? []).map(t => teamId(t))}
        title={`${event.title} — ${formatDate(event.start_date)}`}
        respondBy={event.respond_by}
        maxPlayers={event.max_players}
        participationMode={event.participation_mode}
        eventSessions={hasSessionMode ? sessions : undefined}
        showRsvpTime={asTeams(event.teams).some(t => isFeatureEnabled(t.features_enabled, 'show_rsvp_time'))}
        allowMaybe={event.allow_maybe !== false}
        excludedGuestLevels={event.invite_guests === false ? ALL_GUEST_LEVELS : undefined}
        invitedRoles={event.invited_roles}
        socialEvent={event.event_type === 'social'}
      />

      <EventSignupsModal
        open={signupsOpen}
        onClose={() => setSignupsOpen(false)}
        event={event}
      />
    </>
  )
}

function EventParticipation({ event, isStaff, isStaffParticipant, participations, coachMemberIds, rosterTools }: { event: Event; isStaff: boolean; isStaffParticipant: boolean; participations?: Participation[]; coachMemberIds: string[]; rosterTools: ReactNode }) {
  const { t } = useTranslation('participation')
  const { t: tEvents } = useTranslation('events')
  const confirm = useConfirm()
  const { t: tc } = useTranslation('common')
  const { participation, effectiveStatus, hasAbsence, note: savedNote, setStatus, saveConfirmed, dismissConfirmed, isLoading: rsvpLoading } = useParticipation(
    'event',
    event.id,
    event.start_date?.split('T')[0],
    undefined,
    isStaffParticipant,
    participations,
  )
  const { absence } = useMyCoveringAbsence('event', event.start_date)
  const absenceLabel = absence?.type === 'weekly' ? 'declinedUnavailable' : 'absent'
  const absenceNoteText = useAbsenceNoteText(absence)
  const [noteText, setNoteText] = useState(savedNote)
  const [noteSaved, setNoteSaved] = useState(false)
  // Previously-synced note value. Held in state (not a ref) so the compare +
  // re-sync below is a plain adjust-state-during-render, not a render-phase ref
  // write. Seeded with `savedNote` — exactly what `useRef(savedNote)` held.
  const [prevNoteSync, setPrevNoteSync] = useState(savedNote)
  const serverGuestCount = participation?.guest_count ?? 0
  const [guestCount, setGuestCount] = useState(serverGuestCount)
  const [prevServerGuestCount, setPrevServerGuestCount] = useState(serverGuestCount)
  const [noteRequiredError, setNoteRequiredError] = useState(false)
  const [positionsRequiredError, setPositionsRequiredError] = useState(false)
  const requireNote = !!event.require_note_if_absent
  // Same lock as EventCard: answers close at respond_by, except a No from
  // somebody the waiting list holds (migration 438).
  const deadline = eventDeadline(event)
  const deadlinePassed = !!deadline && deadline < new Date()
  const lateDecline = deadlinePassed && mayDeclineAfterDeadline(participation, deadline)
  const allowMaybe = event.allow_maybe !== false
  const showPositions = isFeatureEnabled(event.features_enabled, 'position_preferences')
  const serverPos1: VolleyPosition | '' = participation?.position_1 || ''
  const serverPos2: VolleyPosition | '' = participation?.position_2 || ''
  const serverPos3: VolleyPosition | '' = participation?.position_3 || ''
  const [pos1, setPos1] = useState<VolleyPosition | ''>(serverPos1)
  const [pos2, setPos2] = useState<VolleyPosition | ''>(serverPos2)
  const [pos3, setPos3] = useState<VolleyPosition | ''>(serverPos3)
  const serverPosKey = `${serverPos1}|${serverPos2}|${serverPos3}`
  const [prevServerPosKey, setPrevServerPosKey] = useState(serverPosKey)

  // Sync position picks from the existing participation whenever the server
  // values change (they load async). Reset-on-value-change → done during render
  // (React's adjust-state-during-render pattern), same trigger as the effect.
  if (prevServerPosKey !== serverPosKey) {
    setPrevServerPosKey(serverPosKey)
    setPos1(serverPos1)
    setPos2(serverPos2)
    setPos3(serverPos3)
  }

  // Sync guest count from existing participation
  if (prevServerGuestCount !== serverGuestCount) {
    setPrevServerGuestCount(serverGuestCount)
    setGuestCount(serverGuestCount)
  }

  const effectiveSync = savedNote || absenceNoteText
  if (effectiveSync !== prevNoteSync) {
    setPrevNoteSync(effectiveSync)
    setNoteText(effectiveSync)
  }

  useEffect(() => {
    if (!saveConfirmed) return
    const timer = setTimeout(dismissConfirmed, 2000)
    return () => clearTimeout(timer)
  }, [saveConfirmed, dismissConfirmed])

  useEffect(() => {
    if (!noteSaved) return
    const timer = setTimeout(() => setNoteSaved(false), 2000)
    return () => clearTimeout(timer)
  }, [noteSaved])

  const positionsPayload = showPositions ? { position_1: pos1 || null, position_2: pos2 || null, position_3: pos3 || null } : undefined

  const saveNote = () => {
    if (noteText !== savedNote && effectiveStatus) {
      setStatus(effectiveStatus as 'confirmed' | 'tentative' | 'declined', noteText, guestCount, positionsPayload)
      setNoteSaved(true)
    }
  }

  async function handleGuestChange(delta: number) {
    const newCount = Math.max(0, guestCount + delta)
    setGuestCount(newCount)
    if (effectiveStatus) {
      await setStatus(effectiveStatus as 'confirmed' | 'tentative' | 'declined', noteText, newCount, positionsPayload)
    }
  }

  async function savePositions(p1: VolleyPosition | '', p2: VolleyPosition | '', p3: VolleyPosition | '') {
    if (p1 && p2 && p3) setPositionsRequiredError(false)
    if (effectiveStatus) {
      await setStatus(
        effectiveStatus as 'confirmed' | 'tentative' | 'declined',
        noteText,
        guestCount,
        { position_1: p1 || null, position_2: p2 || null, position_3: p3 || null },
      )
    }
  }

  // Migration 434: on a form-only event the form is the way in; here the member can
  // only sign out (no note, positions or +1: the server refuses those writes).
  if (event.form_signup_only) {
    return (
      <RsvpAnswerButtons
        activityType="event"
        activityId={event.id}
        participations={participations}
        coachMemberIds={coachMemberIds}
        value={effectiveStatus}
        loading={rsvpLoading}
        options={['confirmed', 'declined']}
        trailing={rosterTools}
        onSelect={(status) => {
          void confirmFormSignOut(status, effectiveStatus as Participation['status'] | null, participations, confirm, tEvents)
            .then((ok) => { if (ok) void setStatus('declined', noteText, 0) })
        }}
      />
    )
  }

  return (
    <div className="space-y-2">
      {hasAbsence && (
        <p className="text-xs italic text-muted-foreground">{t(absenceLabel)}</p>
      )}
      {/* Waitlist / max_players is decided server side (migration 437): a full
          event saves a Yes as `waitlisted`, which RsvpAnswerButtons shows as an
          orange Yes with an hourglass, and counts next to the label. */}
      <RsvpAnswerButtons
        activityType="event"
        activityId={event.id}
        participations={participations}
        coachMemberIds={coachMemberIds}
        value={effectiveStatus}
        loading={rsvpLoading}
        saved={saveConfirmed}
        locked={deadlinePassed}
        lateDecline={lateDecline}
        options={allowMaybe ? ['confirmed', 'tentative', 'declined'] : ['confirmed', 'declined']}
        trailing={rosterTools}
        onSelect={(status) => {
          if (requireNote && (status === 'declined' || status === 'tentative') && !noteText.trim()) {
            setNoteRequiredError(true)
            return
          }
          if (showPositions && status === 'confirmed' && (!pos1 || !pos2 || !pos3)) {
            setPositionsRequiredError(true)
            return
          }
          setNoteRequiredError(false)
          setPositionsRequiredError(false)
          setStatus(status, noteText, guestCount, showPositions ? { position_1: pos1 || null, position_2: pos2 || null, position_3: pos3 || null } : undefined)
        }}
      />

      {/* Note field */}
      {(effectiveStatus || requireNote) && (
        <div className="relative">
          <div className="flex items-center gap-2">
            <MessageSquare className="h-4 w-4 shrink-0 text-muted-foreground/80" />
            <input
              type="text"
              value={noteText}
              onChange={(e) => { setNoteText(e.target.value); setNoteRequiredError(false) }}
              onKeyDown={(e) => { if (e.key === 'Enter') saveNote() }}
              placeholder={requireNote ? t('noteRequiredError') : t('notePlaceholder')}
              className={`min-w-0 flex-1 rounded-lg border bg-card px-2.5 py-1 text-sm text-foreground placeholder:text-muted-foreground/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:bg-input/20 ${
                noteRequiredError ? 'border-red-400 dark:border-red-500' : 'border-input'
              }`}
            />
            <IconButton
              label={tc('save')}
              onClick={saveNote}
              disabled={noteText === savedNote}
              className="shrink-0 text-muted-foreground/80 hover:text-green-600 disabled:opacity-30 dark:hover:text-green-400"
            >
              <Check />
            </IconButton>
          </div>
          {noteRequiredError && (
            <p className="mt-0.5 ml-6 text-[11px] text-red-500 dark:text-red-400">{t('noteRequiredError')}</p>
          )}
        </div>
      )}

      {/* Position preferences — only when feature enabled and user confirmed */}
      {showPositions && effectiveStatus === 'confirmed' && (
        <div className="space-y-1.5">
          <span className="text-sm font-medium text-foreground/85">{t('positions', 'Position Preferences')}</span>
          {([
            { label: '1.', value: pos1, set: setPos1 },
            { label: '2.', value: pos2, set: setPos2 },
            { label: '3.', value: pos3, set: setPos3 },
          ] as const).map(({ label, value, set }, i) => {
            const others = [pos1, pos2, pos3].filter((_, j) => j !== i).filter(Boolean)
            return (
              <div key={label} className="flex items-center gap-2">
                <span className="w-5 text-right text-xs font-medium text-muted-foreground/80">{label}</span>
                <select
                  value={value}
                  onChange={(e) => {
                    const v = e.target.value as VolleyPosition | ''
                    set(v)
                    const newPos = [pos1, pos2, pos3] as (VolleyPosition | '')[]
                    newPos[i] = v
                    savePositions(newPos[0], newPos[1], newPos[2])
                  }}
                  className="flex-1 rounded-lg border border-input bg-card px-2.5 py-1 text-sm text-foreground dark:bg-gray-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <option value="">{t('positionRequired', 'Select position...')}</option>
                  {VOLLEY_POSITIONS.map((pos) => (
                    <option key={pos} value={pos} disabled={others.includes(pos)}>{pos}</option>
                  ))}
                </select>
              </div>
            )
          })}
          {positionsRequiredError && (
            <p className="text-[11px] text-red-500 dark:text-red-400">{t('positionsRequiredError', 'All 3 positions are required')}</p>
          )}
        </div>
      )}

      {/* Guest counter — staff only */}
      {effectiveStatus && isStaff && (
        <div className="flex items-center gap-2">
          <UserPlus className="h-4 w-4 shrink-0 text-muted-foreground/80" />
          <span className="text-sm text-muted-foreground">{t('guests')}</span>
          <div className="flex items-center gap-1.5">
            <IconButton
              label={t('decreaseGuests', { defaultValue: 'Remove guest' })}
              variant="secondary"
              onClick={() => handleGuestChange(-1)}
              disabled={guestCount <= 0}
            >
              <Minus />
            </IconButton>
            <span className="min-w-[1.5rem] text-center text-sm font-medium tabular-nums text-foreground" aria-live="polite">
              {guestCount}
            </span>
            <IconButton
              label={t('increaseGuests', { defaultValue: 'Add guest' })}
              variant="secondary"
              onClick={() => handleGuestChange(1)}
            >
              <Plus />
            </IconButton>
          </div>
        </div>
      )}
    </div>
  )
}

/** Note field for per-session events — saves the same note to all session participations */
function EventSessionNote({ eventId, sessions }: { eventId: string; sessions: EventSession[] }) {
  const { t } = useTranslation('participation')
  const { user } = useAuth()
  const { update } = useMutation<Participation>('participations')

  const { data: allPartsRaw, refetch } = useCollection<Participation>('participations', {
    filter: user && eventId ? {
      _and: [
        { member: { _eq: user.id } },
        { activity_type: { _eq: 'event' } },
        { activity_id: { _eq: eventId } },
        { session_id: { _in: sessions.map(s => s.id) } },
      ],
    } : undefined,
    all: true,
    enabled: !!user && !!eventId && sessions.length > 0,
  })
  const allParts = allPartsRaw ?? []

  const savedNote = allParts[0]?.note ?? ''
  const [noteText, setNoteText] = useState(savedNote)
  const [noteSaved, setNoteSaved] = useState(false)
  const noteInitRef = useRef(savedNote)

  if (savedNote !== noteInitRef.current) {
    noteInitRef.current = savedNote
    setNoteText(savedNote)
  }

  useEffect(() => {
    if (!noteSaved) return
    const timer = setTimeout(() => setNoteSaved(false), 2000)
    return () => clearTimeout(timer)
  }, [noteSaved])

  const saveNote = async () => {
    if (noteText === savedNote || allParts.length === 0) return
    await Promise.all(allParts.map(p => update(p.id, { note: noteText })))
    setNoteSaved(true)
    refetch()
  }

  // Only show if user has at least one session participation
  if (allParts.length === 0) return null

  return (
    <div className="relative">
      <div className="flex items-center gap-2">
        <MessageSquare className="h-4 w-4 shrink-0 text-muted-foreground/80" />
        <input
          type="text"
          value={noteText}
          onChange={(e) => setNoteText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') saveNote() }}
          onBlur={saveNote}
          placeholder={t('notePlaceholder')}
          className="min-w-0 flex-1 rounded-lg border border-input bg-card px-2.5 py-1 text-sm text-foreground placeholder:text-muted-foreground/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:bg-input/20"
        />
        <IconButton
          label={t('save', { ns: 'common' })}
          onClick={saveNote}
          disabled={noteText === savedNote}
          className="shrink-0 text-muted-foreground/80 hover:text-green-600 disabled:opacity-30 dark:hover:text-green-400"
        >
          <Check />
        </IconButton>
      </div>
      {noteSaved && (
        <span className="absolute -top-7 left-1/2 -translate-x-1/2 flex items-center gap-1 whitespace-nowrap rounded-md bg-green-600 px-2 py-0.5 text-[11px] font-medium text-white shadow-lg animate-fade-in">
          <Check className="h-3 w-3" />
          {t('saved')}
        </span>
      )}
    </div>
  )
}
