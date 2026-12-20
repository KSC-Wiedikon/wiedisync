import { createPortal } from 'react-dom'
import { useState, useEffect, useMemo } from 'react'
import DOMPurify from 'dompurify'
import { toast } from 'sonner'
import { useTranslation } from 'react-i18next'
import { kscwApi } from '../../../lib/api'
import type { Game, Member, Team, Hall, LicenceType, MemberTeam, ScorerDelegation, Absence } from '../../../types'
import { absenceCoversActivity } from '../../../utils/absenceHelpers'
import TeamChip from '../../../components/TeamChip'
import AssignmentEditor from './AssignmentEditor'
import DelegationModal from './DelegationModal'
import { downloadICal } from '../../../utils/icalGenerator'
import type { CalendarEntry } from '../../../types/calendar'
import { currentLocale, formatTime, formatDayMonthZurich, formatWeekdayZurich, toUtcIsoFromDatetimeLocal, isWithinGameContactWindow, DUTY_ARRIVAL_MIN } from '../../../utils/dateHelpers'
import { Calendar, MapPin, Clock, AlertTriangle, FileText, Users, Check, Plus, Tablet } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { ActivityRow, DateRail, RowChip, TeamPair } from '@/components/ActivityRow'
import { hasApiErrorCode } from '@/lib/apiErrorCode'
import type { RowTone } from '@/components/activityRowTokens'
import { sanitizeUrl } from '../../../utils/sanitizeUrl'
import { gameNumberLabel } from '../../../utils/leagueShort'
import { RailLeague } from '@/components/RailLeague'
import { useNow } from '../../../hooks/useNow'
import { useAuth } from '../../../hooks/useAuth'
import RosterModal from './RosterModal'
import { TeamPickerMulti } from '@/components/ui/TeamPicker'
import { bbGameDutyTeamIds, bbSeatDutyTeamIds, bbDutyTeamsPayload } from '../lib/bbDutyTeams'
import { BB_OTR1_OR_HIGHER, BB_OTR2_OR_HIGHER, resolveBbRequirement } from '../lib/bbLeagueRequirements'
import { canBeEscored, paperScorerNeeded } from '../lib/escorer'

interface ScorerRowProps {
  game: Game
  members: Member[]
  teams: Team[]
  teamMemberIds: Map<string, Set<string>>
  memberTeams: MemberTeam[]
  onUpdate: (gameId: string, fields: Partial<Game>) => void
  /** Refetch games after a member self-claims via the duty-claim endpoint (the
   *  raw-knex write doesn't emit a realtime event, so we refresh explicitly). */
  onRefetch?: () => void
  canEdit: boolean
  /** Sport/global admin — gates admin-only metadata (who confirmed the duty). */
  isAdmin?: boolean
  showContact: boolean
  userId?: string
  /** Teams whose duty this user may claim — roster ∪ coach/TR (see myDutyTeamIds). */
  userTeamIds?: string[]
  userLicences?: LicenceType[]
  /** The user holds the scorer licence and the eScorer flag. */
  userMayEscore?: boolean
  /** Members an admin may put on the eScorer seat (licence + flag). */
  escorerIds?: Set<string>
  sport: 'volleyball' | 'basketball'
  guestMemberIds?: Set<string>
  onDelegate?: (gameId: string, role: ScorerDelegation['role'], toMemberId: string, fromTeamId: string, toTeamId: string) => void
  getPendingForRole: (gameId: string, role: string) => ScorerDelegation | undefined
  getDelegationTargetName: (delegation: ScorerDelegation, members: Member[]) => string
  /** The current user's own absences — used to warn (not block) on self-claim. */
  myAbsences?: Absence[]
}

import { asObj } from '../../../utils/relations'
import { hasAnyAssignment, isFullyAssigned, isVbCombinedMode, isVbRefereeMode } from './assignmentStatus'

// Stable URL on kscw.ch (kscw-website public/docs/basketball); file is replaced in place on new ProBasket versions.
const BB_SCORESHEET_GUIDE_URL = 'https://kscw.ch/docs/basketball/anleitung-digitales-matchblatt-probasket.pdf'

export type ExpandedGame = Game

// Named weekday/month parts follow the active UI language; the strict de-CH
// rule (CLAUDE.md) applies to numeric dd.mm.yyyy dates only.
function getDateFormatter() {
  return new Intl.DateTimeFormat(currentLocale(), { weekday: 'short', day: 'numeric', month: 'short' })
}

export function DutyStatus({ game, sport }: { game: Game; sport: 'volleyball' | 'basketball' }) {
  const { t } = useTranslation('scorer')
  // A duty is confirmed once it has a person; the game badge is "Confirmed" only
  // when every applicable duty is filled, otherwise "Open". No "Assigned" state.
  if (isFullyAssigned(game, sport)) {
    return (
      <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-green-200 bg-green-50 px-2 py-0.5 text-[11px] font-medium text-green-700 dark:border-green-800/60 dark:bg-green-900/30 dark:text-green-300">
        <Check className="h-3 w-3" strokeWidth={3} aria-hidden />
        {t('statusConfirmed')}
      </span>
    )
  }
  return (
    <span className="whitespace-nowrap rounded-full border border-red-200 bg-red-50 px-2 py-0.5 text-[11px] font-medium text-red-700 dark:border-red-800/60 dark:bg-red-900/30 dark:text-red-300">
      {t('statusOpen')}
    </span>
  )
}

function handleExportICal(game: ExpandedGame, title: string) {
  const hallName = asObj<Hall>(game.hall)?.name ?? ''
  const entry: CalendarEntry = {
    id: `duty-${game.id}`,
    type: 'game',
    title,
    date: new Date(game.date + 'T00:00:00'),
    startTime: game.time ? formatTime(game.time) : null,
    endTime: null,
    allDay: false,
    location: hallName,
    teamNames: [],
    description: `${game.home_team} vs ${game.away_team}\n${game.league}`,
    source: game,
  }
  downloadICal([entry], `scorer-duty-${game.date}.ics`)
}

type VbAssignRole = 'scorer' | 'scoreboard' | 'scorer_scoreboard' | 'referee' | 'escorer'
type BbAssignRole = 'bb_scorer' | 'bb_timekeeper' | 'bb_24s_official'
type AssignRole = VbAssignRole | BbAssignRole

// ⚠ A BB role is NOT its column: the scorer + timekeeper seats are
// `bb_scorer_member` / `bb_timekeeper_member`; only the 24s seat is named like
// its role. Reading `game[role]` made both look empty forever — no Delegate
// button for the person on the seat, a Self-assign offer on a taken one.
const BB_SEAT_COL: Record<BbAssignRole, 'bb_scorer_member' | 'bb_timekeeper_member' | 'bb_24s_official'> = {
  bb_scorer: 'bb_scorer_member',
  bb_timekeeper: 'bb_timekeeper_member',
  bb_24s_official: 'bb_24s_official',
}

// Per-role "confirmed by"/at columns (migration 123/182), keyed by assign role.
const CONFIRM_COLS: Record<AssignRole, { byName: keyof Game; at: keyof Game }> = {
  scorer: { byName: 'scorer_confirmed_by_name', at: 'scorer_confirmed_at' },
  scoreboard: { byName: 'scoreboard_confirmed_by_name', at: 'scoreboard_confirmed_at' },
  scorer_scoreboard: { byName: 'scorer_scoreboard_confirmed_by_name', at: 'scorer_scoreboard_confirmed_at' },
  referee: { byName: 'referee_confirmed_by_name', at: 'referee_confirmed_at' },
  escorer: { byName: 'escorer_confirmed_by_name', at: 'escorer_confirmed_at' },
  bb_scorer: { byName: 'bb_scorer_confirmed_by_name', at: 'bb_scorer_confirmed_at' },
  bb_timekeeper: { byName: 'bb_timekeeper_confirmed_by_name', at: 'bb_timekeeper_confirmed_at' },
  bb_24s_official: { byName: 'bb_24s_confirmed_by_name', at: 'bb_24s_confirmed_at' },
}

export default function ScorerRow({
  game,
  members,
  teams,
  teamMemberIds,
  memberTeams,
  onUpdate,
  onRefetch,
  canEdit,
  isAdmin = false,
  showContact,
  userId,
  userTeamIds = [],
  userLicences = [],
  userMayEscore = false,
  escorerIds,
  sport,
  guestMemberIds,
  onDelegate,
  getPendingForRole,
  getDelegationTargetName,
  myAbsences = [],
}: ScorerRowProps) {
  const { t } = useTranslation('scorer')
  const expanded = game as ExpandedGame
  const kscwTeamObj = asObj<Team>(expanded.kscw_team)
  const kscwTeam = kscwTeamObj?.name ?? ''
  const hall = asObj<Hall>(expanded.hall)
  const dateStr = game.date ? getDateFormatter().format(new Date(game.date + 'T00:00:00')) : ''
  const gameNumber = gameNumberLabel(game.game_id)

  // A game is "past" once its Zurich kickoff has passed (covers same-day games
  // already played — those still sit in the upcoming list). Past games are
  // read-only: admins can't re-assign / de-confirm a duty after the game starts.
  // `now` ticks once a minute (useNow) rather than being read during render, so
  // an open list flips the row to read-only within a minute of kickoff instead
  // of waiting for an unrelated re-render.
  const now = useNow()
  const isGamePast = (() => {
    if (!game.date || !game.time) return false
    try {
      const ms = new Date(toUtcIsoFromDatetimeLocal(`${String(game.date).slice(0, 10)}T${String(game.time).slice(0, 5)}`)).getTime()
      return !Number.isNaN(ms) && ms < now
    } catch { return false }
  })()
  // Admins assign/clear duties via the dropdowns; clearing a person de-confirms
  // that one duty. Disabled once the game has started.
  const effectiveCanEdit = canEdit && !isGamePast

  // ── BB duty teams: the coach / TR puts a player on a seat directly ──
  // (HU16 request 01.10.2026, every BB team since 15.10.2026; server:
  // /games/:id/duty-assign). Only for a seat whose duty pool holds a BB team
  // this user coaches or is TR of, and only while the seat is empty or held by
  // one of that team's core players — anyone else's seat stays read-only.
  const { coachTeamIds, teamResponsibleIds } = useAuth()
  const staffTeamIds = useMemo(
    () => new Set([...coachTeamIds, ...teamResponsibleIds].map(String)),
    [coachTeamIds, teamResponsibleIds],
  )
  function staffTeamFor(role: BbAssignRole): string | null {
    if (sport !== 'basketball' || effectiveCanEdit || isGamePast || !staffTeamIds.size) return null
    for (const tid of bbSeatDutyTeamIds(game, role)) {
      const tm = teams.find((x) => String(x.id) === tid)
      if (tm && tm.sport === 'basketball' && tm.active !== false && staffTeamIds.has(tid)) return tid
    }
    return null
  }
  const corePlayersOf = (teamId: string) => new Set(
    memberTeams.filter((mt) => String(mt.team) === teamId && !((mt.guest_level ?? 0) > 0)).map((mt) => String(mt.member)),
  )
  /** Props that turn a BB seat into the staff picker, or {} when it isn't one. */
  function staffProps(role: BbAssignRole) {
    const tid = staffTeamFor(role)
    if (!tid) return {}
    const players = corePlayersOf(tid)
    const holder = game[BB_SEAT_COL[role]]
    if (holder && !players.has(String(holder))) return {}
    return {
      canEdit: true,
      disabled: false,
      teamPool: [tid],
      members: members.filter((m) => players.has(String(m.id))),
      onPersonChange: (v: string) => { void handleStaffAssign(role, v) },
      onDelegate: undefined,
    }
  }
  async function handleStaffAssign(role: BbAssignRole, memberId: string) {
    try {
      await kscwApi(`/games/${game.id}/duty-assign`, { method: 'POST', body: { role, member: memberId || null } })
      toast.success(memberId ? t('staffAssignSuccess') : t('staffUnassignSuccess'))
    } catch (err) {
      toast.error(hasApiErrorCode(err, 'duty_clash') ? t('staffAssignClash') : t('staffAssignError'))
    } finally {
      onRefetch?.()
    }
  }

  const vbCombined = isVbCombinedMode(game)
  // eScorer (OpenVolley): an optional extra seat on regional + Züri Cup home games.
  const escorable = sport === 'volleyball' && canBeEscored(game)
  const escorerCoversScorer = sport === 'volleyball' && !paperScorerNeeded(game)
  // The paper seat the user gives back by switching to eScorer, if any.
  const switchFromRole: VbAssignRole | null = !userId ? null
    : game.scorer_member === userId ? 'scorer'
      : game.scorer_scoreboard_member === userId ? 'scorer_scoreboard' : null
  // HU20 games are referee + Täfeler (data-driven: referee_duty_team is written
  // by the admin-assign page). kscw_team isn't expanded here, so no name check.
  const vbReferee = isVbRefereeMode(game)
  // A game staffed before HU20 had a Täfeler has no such spot, so it shows none.
  const vbRefereeHasBoard = vbReferee && !!(game.scoreboard_duty_team || game.scoreboard_member)

  // The user has an absence on this game's date — self-claim is still allowed,
  // but we warn them in the confirmation dialog.
  const hasAbsenceOnGameDate = myAbsences.some((a) => absenceCoversActivity(a, 'game', String(game.date).slice(0, 10)))

  // Self-assign confirmation state
  const [confirmRole, setConfirmRole] = useState<AssignRole | null>(null)
  // Delegation modal state
  const [delegateRole, setDelegateRole] = useState<AssignRole | null>(null)
  // 24s official toggle — auto-open if already assigned. Where ProBasket
  // Tabelle I makes the third seat mandatory (D1/H1/H2, interregional youth) it
  // is always open: behind a "+ 24s" button nobody opened it and the seat stayed
  // empty. Mirrors `requiresThirdSeat` in lib/dutySpots.ts.
  const requires24s = resolveBbRequirement(game.league).seats.length >= 3
  const [show24sToggle, setShow24s] = useState(!!game.bb_24s_official)
  const show24s = requires24s || show24sToggle
  // Home-team roster modal (Schreiber only, ±1h around kickoff)
  const [showRoster, setShowRoster] = useState(false)

  // Close the self-assign confirmation dialog on Escape (parity with GameDetailModal).
  useEffect(() => {
    if (!confirmRole) return
    function handleKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setConfirmRole(null)
    }
    document.addEventListener('keydown', handleKey)
    return () => document.removeEventListener('keydown', handleKey)
  }, [confirmRole])

  // The assigned Schreiber (scorer / scorer_scoreboard / bb_scorer — NOT the
  // pure Täfeler/timekeeper roles) may view the home team's roster, but only
  // from 1h before until 1h after the game. The endpoint re-checks both; this
  // just gates the button. Matches ROSTER_ROLE_COLS in scorer-roster.js.
  const canViewRoster = !!userId
    && (sport === 'volleyball'
      ? game.scorer_member === userId || game.scorer_scoreboard_member === userId || game.escorer_member === userId
      : game.bb_scorer_member === userId)
    && isWithinGameContactWindow(game.date, game.time)

  // Can this user self-assign to a role? (A role is takeable only while it has
  // no person — per-role checks below; there is no game-level confirmed lock.)
  function canSelfAssign(role: AssignRole): boolean {
    if (!userId) return false
    // Nobody signs up for a game that has already started.
    if (isGamePast) return false

    if (sport === 'volleyball') {
      const vbRole = role as VbAssignRole
      // eScorer: licence + flag, an e-scorable game, and one of the user's teams
      // on duty for it. Holding this game's paper scorer seat is fine (the claim
      // switches); the Täfeler or the referee cannot be the eScorer too.
      if (vbRole === 'escorer') {
        return userMayEscore && escorable && !game.escorer_member
          && game.scoreboard_member !== userId && game.referee_member !== userId
          && [game.scorer_duty_team, game.scorer_scoreboard_duty_team, game.scoreboard_duty_team, game.referee_duty_team]
            .some((tid) => !!tid && userTeamIds.includes(tid))
      }
      // Separate-mode scorer (3L and up / HU23) needs a scorer licence; the
      // combined scorer/Täfeler, the pure Täfeler and the referee need none.
      if (vbRole === 'scorer' && !userLicences.includes('scorer_vb')) return false
      // The eScorer of this game takes no second seat on it.
      if (game.escorer_member === userId) return false
      let dutyTeamId: string | undefined
      let currentPerson: string | undefined
      if (vbRole === 'scorer') {
        dutyTeamId = game.scorer_duty_team
        currentPerson = game.scorer_member
      } else if (vbRole === 'scoreboard') {
        dutyTeamId = game.scoreboard_duty_team
        currentPerson = game.scoreboard_member
      } else if (vbRole === 'referee') {
        dutyTeamId = game.referee_duty_team
        currentPerson = game.referee_member
      } else {
        dutyTeamId = game.scorer_scoreboard_duty_team
        currentPerson = game.scorer_scoreboard_member
      }
      if (currentPerson) return false
      if (!dutyTeamId) return false
      return userTeamIds.includes(dutyTeamId)
    } else {
      const bbRole = role as BbAssignRole
      if ((bbRole === 'bb_scorer' || bbRole === 'bb_timekeeper') && !BB_OTR1_OR_HIGHER.some((l) => userLicences.includes(l))) return false
      // OTR2 or either OTN level opens the 24s desk.
      if (bbRole === 'bb_24s_official' && !BB_OTR2_OR_HIGHER.some((l) => userLicences.includes(l))) return false
      const currentPerson = game[BB_SEAT_COL[bbRole]]
      if (currentPerson) return false
      // Any team sharing the game's duty may take the seat (migration 371).
      return bbSeatDutyTeamIds(game, bbRole).some((tid) => userTeamIds.includes(tid))
    }
  }

  // Members have no games.update permission, so self-claim goes through the
  // duty-claim endpoint (validates open + duty-team membership + licence, writes
  // + stamps confirmed-by server-side). Raw-knex write → refetch explicitly.
  async function handleSelfAssign(role: AssignRole) {
    if (!userId) return
    setConfirmRole(null)
    try {
      await kscwApi(`/games/${game.id}/duty-claim`, { method: 'POST', body: { role } })
      toast.success(t('selfAssignSuccess'))
    } catch (err) {
      // 409 (someone else just took it / a clashing duty), 403 (licence/team), etc.
      toast.error(hasApiErrorCode(err, 'duty_clash') ? t('selfAssignClash') : t('selfAssignError'))
    } finally {
      onRefetch?.()
    }
  }

  function handleAdminUpdate(gameId: string, fields: Partial<Game>) {
    // Assigning/clearing a role's member is the confirm/de-confirm; the hook
    // stamps (or wipes) that role's actor + time. A cleared dropdown emits '' —
    // coerce to null, since the *_member / *_duty_team columns are integer FKs
    // that reject "" (Postgres 500: invalid input syntax for type integer).
    const clean: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(fields)) clean[k] = v === '' ? null : v
    onUpdate(gameId, clean as Partial<Game>)
  }

  const roleLabel = (role: AssignRole) => {
    if (role === 'scorer') return t('scorer')
    if (role === 'scoreboard') return t('scoreboard')
    if (role === 'scorer_scoreboard') return t('scorerTaefeler')
    if (role === 'referee') return t('referee')
    if (role === 'escorer') return t('escorer')
    if (role === 'bb_scorer') return t('bbScorer')
    if (role === 'bb_timekeeper') return t('bbTimekeeper')
    if (role === 'bb_24s_official') return t('bb24sOfficial')
    return role
  }

  // Get the duty team ID for a role
  function getDutyTeamForRole(role: AssignRole): string {
    if (sport === 'volleyball') {
      if (role === 'scorer') return game.scorer_duty_team ?? ''
      if (role === 'scoreboard') return game.scoreboard_duty_team ?? ''
      if (role === 'referee') return game.referee_duty_team ?? ''
      if (role === 'escorer') return ''
      return game.scorer_scoreboard_duty_team ?? ''
    }
    // Shared duty: the pool team the user is in (the delegation's from-team),
    // else the primary.
    const pool = bbSeatDutyTeamIds(game, role as BbAssignRole)
    return pool.find((tid) => userTeamIds.includes(tid)) ?? pool[0] ?? ''
  }

  // Basketball staffs the table per GAME: one or more teams, any member of any
  // of them takes any seat they're licensed for.
  const bbGameTeams = sport === 'basketball' ? bbGameDutyTeamIds(game) : []
  const bbTeamOptions = teams
    .filter((tm) => tm.sport === 'basketball')
    .map((tm) => ({ id: String(tm.id), label: tm.name, sport: 'basketball' as const, active: tm.active }))
  const bbTeamName = (id: string) => teams.find((tm) => String(tm.id) === id)?.name ?? '?'
  // Picking a person with no duty team yet: their team becomes the game's.
  const bbTeamFromPerson = (v: string) => { if (v) handleAdminUpdate(game.id, bbDutyTeamsPayload([v]) as Partial<Game>) }

  // Check if current user is the assigned member for a role
  function isUserAssigned(role: AssignRole): boolean {
    if (!userId) return false
    if (sport === 'volleyball') {
      if (role === 'scorer') return game.scorer_member === userId
      if (role === 'scoreboard') return game.scoreboard_member === userId
      if (role === 'referee') return game.referee_member === userId
      if (role === 'escorer') return game.escorer_member === userId
      return game.scorer_scoreboard_member === userId
    }
    return game[BB_SEAT_COL[role as BbAssignRole]] === userId
  }

  // Get pending delegation name for a role
  function pendingNameForRole(role: AssignRole): string | undefined {
    const pending = getPendingForRole(game.id, role)
    if (!pending) return undefined
    return getDelegationTargetName(pending, members)
  }

  function handleDelegateConfirm(toMemberId: string, toTeamId: string) {
    if (!delegateRole || !onDelegate) return
    const fromTeamId = getDutyTeamForRole(delegateRole)
    onDelegate(game.id, delegateRole as ScorerDelegation['role'], toMemberId, fromTeamId, toTeamId)
    setDelegateRole(null)
  }

  const gameLabel = `${game.home_team} – ${game.away_team}`

  // Duty state → stripe + rail tone: every seat filled = green, some filled =
  // amber, none = red. (The sport tab above already says VB vs BB, so the old
  // sport-coloured border carried nothing.)
  const dutyTone: RowTone = isFullyAssigned(game, sport) ? 'green' : hasAnyAssignment(game) ? 'amber' : 'red'

  // Helper to render a VB assignment editor
  const renderVbEditor = (role: VbAssignRole, labelKey: string, requiredLicence: LicenceType | undefined, teamField: keyof Game, personField: keyof Game) => (
    <AssignmentEditor
      label={t(labelKey)}
      requiredLicence={requiredLicence}
      teamValue={(game[teamField] as string) ?? ''}
      personValue={(game[personField] as string) ?? ''}
      members={members}
      teams={teams}
      teamMemberIds={teamMemberIds}
      sport={sport}
      onTeamChange={(v) => handleAdminUpdate(game.id, { [teamField]: v })}
      onPersonChange={(v) => handleAdminUpdate(game.id, { [personField]: v })}
      disabled={!effectiveCanEdit}
      showContact={showContact}
      selfAssignButton={canSelfAssign(role)}
      onSelfAssign={() => setConfirmRole(role)}
      guestMemberIds={guestMemberIds}
      canEdit={effectiveCanEdit}
      isCurrentUserAssigned={isUserAssigned(role)}
      onDelegate={onDelegate ? () => setDelegateRole(role) : undefined}
      pendingDelegationName={pendingNameForRole(role)}
      dutyConfirmed={!!game[personField]}
      confirmedByName={game[CONFIRM_COLS[role].byName] as string | null}
      confirmedAt={game[CONFIRM_COLS[role].at] as string | null}
      showConfirmedBy={isAdmin}
    />
  )

  return (
    <div>
      <ActivityRow
        tone={dutyTone}
        rail={
          <DateRail
            tone={dutyTone}
            eyebrow={formatWeekdayZurich(game.date)}
            main={formatDayMonthZurich(game.date)}
            sub={game.time ? formatTime(game.time) : undefined}
            extra={game.league ? <RailLeague league={game.league} /> : undefined}
            matchNo={gameNumber || undefined}
          />
        }
        title={
          <TeamPair
            home={game.home_team}
            away={game.away_team}
            emphasis={game.type === 'away' ? 'away' : 'home'}
          />
        }
        status={<DutyStatus game={game} sport={sport} />}
        chips={<>
          {kscwTeam && <TeamChip team={kscwTeam} size="xs" />}
          {hall && (
            // Hall names run long ("Sporthalle Utogrund …") — the one chip
            // allowed to wrap, so it never pushes the row wider than a phone.
            <RowChip wrap title={hall.name}>
              <MapPin aria-hidden />
              {hall.maps_url && sanitizeUrl(hall.maps_url) ? (
                <a href={sanitizeUrl(hall.maps_url)} target="_blank" rel="noopener noreferrer" className="underline hover:text-primary dark:hover:text-brand-300">
                  {hall.name}
                </a>
              ) : (
                hall.name
              )}
            </RowChip>
          )}
        </>}
        tools={<>
          {/* The roster (filled) leads — it's what the assigned Schreiber came for. */}
          {canViewRoster && (
            <Button
              type="button"
              size="tool"
              onClick={() => setShowRoster(true)}
              title={t('viewRoster')}
              aria-label={t('viewRoster')}
              icon={<Users aria-hidden />}
            >
              {t('viewRoster')}
            </Button>
          )}
          <Button
            type="button"
            size="tool"
            variant="outline"
            onClick={() => handleExportICal(expanded, t('scorerDutyIcal', { home: game.home_team, away: game.away_team }))}
            title={t('exportICal')}
            aria-label={t('exportICal')}
            icon={<Calendar aria-hidden />}
          >
            {t('common:calendar')}
          </Button>
        </>}
        footer={
          /* Assignment editors — in the footer, NOT the body: on a phone the
             rail would leave the dropdowns ~240px, so they take the full width
             there and line up with the body from sm (the stripe runs beside). */
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">

        {sport === 'volleyball' ? (
          vbCombined ? (
            renderVbEditor('scorer_scoreboard', 'scorerTaefeler', undefined, 'scorer_scoreboard_duty_team', 'scorer_scoreboard_member')
          ) : vbReferee ? (
            <>
              {renderVbEditor('referee', 'referee', undefined, 'referee_duty_team', 'referee_member')}
              {(vbRefereeHasBoard || effectiveCanEdit) && renderVbEditor('scoreboard', 'scoreboard', undefined, 'scoreboard_duty_team', 'scoreboard_member')}
            </>
          ) : (
            <>
              {/* An eScorer covers the paper scorer (not at the team's first
                  e-scored game): the empty seat is then shown to admins only. */}
              {(game.scorer_member || !escorerCoversScorer || effectiveCanEdit) && renderVbEditor('scorer', 'scorer', 'scorer_vb', 'scorer_duty_team', 'scorer_member')}
              {renderVbEditor('scoreboard', 'scoreboard', undefined, 'scoreboard_duty_team', 'scoreboard_member')}
            </>
          )
        ) : null}
        {sport === 'volleyball' ? (
          /* Shown once taken, to whoever may take it, and to admins. */
          (game.escorer_member || (escorable && (effectiveCanEdit || canSelfAssign('escorer')))) && (
            <AssignmentEditor
              label={t('escorer')}
              noTeam
              hideTeam
              teamValue=""
              personValue={game.escorer_member ?? ''}
              members={effectiveCanEdit ? members.filter((m) => escorerIds?.has(m.id) || m.id === game.escorer_member) : members}
              teams={teams}
              teamMemberIds={teamMemberIds}
              sport={sport}
              onTeamChange={() => {}}
              onPersonChange={(v) => handleAdminUpdate(game.id, { escorer_member: v })}
              disabled={!effectiveCanEdit}
              showContact={showContact}
              selfAssignButton={canSelfAssign('escorer')}
              onSelfAssign={() => setConfirmRole('escorer')}
              guestMemberIds={guestMemberIds}
              canEdit={effectiveCanEdit}
              dutyConfirmed={!!game.escorer_member}
              confirmedByName={game.escorer_confirmed_by_name}
              confirmedAt={game.escorer_confirmed_at}
              showConfirmedBy={isAdmin}
            />
          )
        ) : (
          <>
            <div className="space-y-1.5 sm:col-span-2 xl:col-span-3">
              <span className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">{t('bbDutyTeams')}</span>
              {effectiveCanEdit ? (
                <TeamPickerMulti
                  value={bbGameTeams}
                  onChange={(ids) => handleAdminUpdate(game.id, bbDutyTeamsPayload(ids) as Partial<Game>)}
                  teams={bbTeamOptions}
                  placeholder={t('selectTeam')}
                />
              ) : bbGameTeams.length ? (
                <div className="flex flex-wrap items-stretch gap-1.5">
                  {bbGameTeams.map((tid) => (
                    <RowChip key={tid}>{bbTeamName(tid)}</RowChip>
                  ))}
                </div>
              ) : (
                <div className="text-sm text-muted-foreground/80">{t('unassigned')}</div>
              )}
            </div>
            <AssignmentEditor
              label={t('bbScorer')}
              requiredLicence={BB_OTR1_OR_HIGHER}
              teamValue=""
              teamPool={bbSeatDutyTeamIds(game, 'bb_scorer')}
              hideTeam
              personValue={game.bb_scorer_member ?? ''}
              members={members}
              teams={teams}
              teamMemberIds={teamMemberIds}
              sport={sport}
              onTeamChange={bbTeamFromPerson}
              onPersonChange={(v) => handleAdminUpdate(game.id, { bb_scorer_member: v })}
              disabled={!effectiveCanEdit}
              showContact={showContact}
              selfAssignButton={canSelfAssign('bb_scorer')}
              onSelfAssign={() => setConfirmRole('bb_scorer')}
              guestMemberIds={guestMemberIds}
              canEdit={effectiveCanEdit}
              isCurrentUserAssigned={isUserAssigned('bb_scorer')}
              onDelegate={onDelegate ? () => setDelegateRole('bb_scorer') : undefined}
              pendingDelegationName={pendingNameForRole('bb_scorer')}
              dutyConfirmed={!!game.bb_scorer_member}
              confirmedByName={game.bb_scorer_confirmed_by_name}
              confirmedAt={game.bb_scorer_confirmed_at}
              showConfirmedBy={isAdmin}
              {...staffProps('bb_scorer')}
            />
            <AssignmentEditor
              label={t('bbTimekeeper')}
              requiredLicence={BB_OTR1_OR_HIGHER}
              teamValue=""
              teamPool={bbSeatDutyTeamIds(game, 'bb_timekeeper')}
              hideTeam
              personValue={game.bb_timekeeper_member ?? ''}
              members={members}
              teams={teams}
              teamMemberIds={teamMemberIds}
              sport={sport}
              onTeamChange={bbTeamFromPerson}
              onPersonChange={(v) => handleAdminUpdate(game.id, { bb_timekeeper_member: v })}
              disabled={!effectiveCanEdit}
              showContact={showContact}
              selfAssignButton={canSelfAssign('bb_timekeeper')}
              onSelfAssign={() => setConfirmRole('bb_timekeeper')}
              guestMemberIds={guestMemberIds}
              canEdit={effectiveCanEdit}
              isCurrentUserAssigned={isUserAssigned('bb_timekeeper')}
              onDelegate={onDelegate ? () => setDelegateRole('bb_timekeeper') : undefined}
              pendingDelegationName={pendingNameForRole('bb_timekeeper')}
              dutyConfirmed={!!game.bb_timekeeper_member}
              confirmedByName={game.bb_timekeeper_confirmed_by_name}
              confirmedAt={game.bb_timekeeper_confirmed_at}
              showConfirmedBy={isAdmin}
              {...staffProps('bb_timekeeper')}
            />
            {show24s ? (
              <AssignmentEditor
                label={t('bb24sOfficial')}
                requiredLicence={BB_OTR2_OR_HIGHER}
                teamValue=""
                teamPool={bbSeatDutyTeamIds(game, 'bb_24s_official')}
                hideTeam
                personValue={game.bb_24s_official ?? ''}
                members={members}
                teams={teams}
                teamMemberIds={teamMemberIds}
                sport={sport}
                onTeamChange={bbTeamFromPerson}
                onPersonChange={(v) => handleAdminUpdate(game.id, { bb_24s_official: v })}
                disabled={!effectiveCanEdit}
                showContact={showContact}
                selfAssignButton={canSelfAssign('bb_24s_official')}
                onSelfAssign={() => setConfirmRole('bb_24s_official')}
                guestMemberIds={guestMemberIds}
                canEdit={effectiveCanEdit}
                isCurrentUserAssigned={isUserAssigned('bb_24s_official')}
                onDelegate={onDelegate ? () => setDelegateRole('bb_24s_official') : undefined}
                pendingDelegationName={pendingNameForRole('bb_24s_official')}
                dutyConfirmed={!!game.bb_24s_official}
                confirmedByName={game.bb_24s_confirmed_by_name}
                confirmedAt={game.bb_24s_confirmed_at}
                showConfirmedBy={isAdmin}
                {...staffProps('bb_24s_official')}
                onHide={!game.bb_24s_official && !requires24s ? () => setShow24s(false) : undefined}
              />
            ) : (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setShow24s(true)}
                icon={<Plus aria-hidden />}
                className="justify-self-start text-muted-foreground"
              >
                {t('bb24sOfficial')}
              </Button>
            )}
          </>
        )}

        {/* Per-duty "Confirmed by … · time" is shown inside each AssignmentEditor
            (admins only). De-confirming a duty = clearing its person dropdown
            (disabled on past games via effectiveCanEdit). */}
          </div>
        }
      >
        {/* Arrival reminder — how early each duty must be in the hall */}
        <p className="mt-1.5 flex items-start gap-1.5 text-xs text-muted-foreground">
          <Clock className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden />
          <span className="min-w-0">
            {sport === 'basketball'
              ? t('arrivalHintSingle', { min: DUTY_ARRIVAL_MIN.bb_scorer })
              : vbCombined
                ? t('arrivalHintSingle', { min: DUTY_ARRIVAL_MIN.scorer_scoreboard })
                : vbRefereeHasBoard
                  ? t('arrivalHintRefereeBoard', { referee: DUTY_ARRIVAL_MIN.referee, board: DUTY_ARRIVAL_MIN.scoreboard })
                  : vbReferee
                  ? t('arrivalHintReferee', { min: DUTY_ARRIVAL_MIN.referee })
                  : t('arrivalHintSplit', { scorer: DUTY_ARRIVAL_MIN.scorer, board: DUTY_ARRIVAL_MIN.scoreboard })}
          </span>
        </p>
        {sport === 'volleyball' && game.escorer_member && (
          <p className="mt-1 flex items-start gap-1.5 text-xs text-muted-foreground">
            <Tablet className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden />
            <span className="min-w-0">{t(game.escorer_paper_backup ? 'escorerFirstGameHint' : 'escorerHint')}</span>
          </p>
        )}
      </ActivityRow>

      {/* Self-assign confirmation popup */}
      {confirmRole && (() => {
        const arrivalKey = sport === 'basketball'
          ? 'confirmSelfAssignArrival_bb'
          : `confirmSelfAssignArrival_${confirmRole}` as const
        return createPortal(
          <div role="dialog" aria-modal="true" aria-label={t('confirmSelfAssignTitle')} className="fixed inset-0 z-50 flex items-center justify-center bg-stone-900/60 backdrop-blur-sm dark:bg-black/70" onClick={() => setConfirmRole(null)}>
            <div className="mx-4 w-full max-w-sm rounded-xl border border-hairline bg-card shadow-2xl" onClick={(e) => e.stopPropagation()}>
              {/* Header */}
              <div className="border-b border-hairline px-5 pb-4 pt-5">
                <h3 className="text-lg font-bold tracking-tight text-foreground">
                  {t('confirmSelfAssignTitle')}
                </h3>
                {/* i18n string with markup; the interpolated team names come from
                    the federation sync, so they are HTML-escaped (escapeValue:
                    true overrides the app-wide false) and DOMPurify is limited to
                    the inline tags the translations actually use. */}
                <p
                  className="mt-1.5 text-sm leading-relaxed text-muted-foreground [&_strong]:font-semibold [&_strong]:text-foreground"
                  dangerouslySetInnerHTML={{
                    __html: DOMPurify.sanitize(t('confirmSelfAssignMessage', {
                      role: roleLabel(confirmRole),
                      game: gameLabel,
                      date: dateStr,
                      interpolation: { escapeValue: true },
                    }), { ALLOWED_TAGS: ['strong', 'b', 'br', 'em'], ALLOWED_ATTR: [] }),
                  }}
                />
              </div>

              {/* Info items */}
              <div className="space-y-0 px-5 py-3">
                {/* Arrival time — hardcoded i18n string, DOMPurify-sanitized before injection */}
                <div className="flex gap-3 rounded-lg px-1 py-2.5">
                  <Clock className="mt-0.5 h-4 w-4 shrink-0 text-brand-500 dark:text-brand-400" />
                  <p
                    className="text-sm leading-relaxed text-muted-foreground [&_strong]:font-semibold [&_strong]:text-foreground"
                    dangerouslySetInnerHTML={{
                      __html: DOMPurify.sanitize(t(arrivalKey, { interpolation: { escapeValue: false } })),
                    }}
                  />
                </div>

                {confirmRole === 'escorer' && (
                  <div className="flex gap-3 rounded-lg px-1 py-2.5">
                    <Tablet className="mt-0.5 h-4 w-4 shrink-0 text-brand-500 dark:text-brand-400" />
                    <p className="text-sm leading-relaxed text-muted-foreground">
                      {t('confirmEscorerInfo')}
                      {switchFromRole && ` ${t('confirmEscorerSwitch', { role: roleLabel(switchFromRole) })}`}
                    </p>
                  </div>
                )}

                {sport === 'basketball' && (
                  <a href={BB_SCORESHEET_GUIDE_URL} target="_blank" rel="noopener noreferrer" className="flex gap-3 rounded-lg px-1 py-2.5 text-sm leading-relaxed text-brand-600 underline-offset-2 hover:underline dark:text-brand-400">
                    <FileText className="mt-0.5 h-4 w-4 shrink-0" />
                    {t('confirmSelfAssignGuide_bb')}
                  </a>
                )}

                {/* Absence alert — the user is marked absent on this date. Does
                    NOT block the claim, just warns. */}
                {hasAbsenceOnGameDate && (
                  <div className="flex gap-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 dark:border-red-900/60 dark:bg-red-950/40">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-500 dark:text-red-400" />
                    <p className="text-sm leading-relaxed text-red-700 dark:text-red-400">
                      {t('confirmSelfAssignAbsence')}
                    </p>
                  </div>
                )}

                {/* Warning: final — delegation only */}
                <div className="flex gap-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 dark:border-amber-900/60 dark:bg-amber-950/40">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-500 dark:text-amber-400" />
                  {/* Hardcoded i18n string, DOMPurify-sanitized before injection */}
                  <p
                    className="text-sm leading-relaxed text-amber-700 dark:text-amber-400 [&_strong]:font-semibold"
                    dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(t('confirmSelfAssignWarning')) }}
                  />
                </div>
              </div>

              {/* Actions */}
              <div className="flex flex-wrap items-center justify-end gap-2 rounded-b-xl border-t border-hairline bg-surface-sunken/60 px-5 pb-5 pt-4">
                <Button type="button" variant="ghost" onClick={() => setConfirmRole(null)}>
                  {t('cancelAction')}
                </Button>
                <Button type="button" onClick={() => handleSelfAssign(confirmRole)}>
                  {t('confirmAction')}
                </Button>
              </div>
            </div>
          </div>
        , document.body)
      })()}

      {/* Delegation modal */}
      {delegateRole && (
        <DelegationModal
          role={delegateRole as ScorerDelegation['role']}
          roleLabel={roleLabel(delegateRole)}
          gameLabel={`${gameLabel} · ${dateStr}`}
          dutyTeamId={getDutyTeamForRole(delegateRole)}
          members={members}
          teams={teams}
          memberTeams={memberTeams}
          dutyTeamPeopleIds={teamMemberIds.get(getDutyTeamForRole(delegateRole))}
          teamPeopleIds={teamMemberIds}
          currentUserId={userId ?? ''}
          onDelegate={handleDelegateConfirm}
          onClose={() => setDelegateRole(null)}
        />
      )}

      {/* Home-team roster (Schreiber only, ±1h around kickoff) */}
      {showRoster && (
        <RosterModal key={game.id} gameId={game.id} onClose={() => setShowRoster(false)} />
      )}
    </div>
  )
}
