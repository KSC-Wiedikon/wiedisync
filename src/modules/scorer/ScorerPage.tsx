import { useState, useMemo, useCallback } from 'react'
import DOMPurify from 'dompurify'
import { matchesSearch } from '../../utils/searchText'
import { toast } from 'sonner'
import { useTranslation } from 'react-i18next'
import type { Game, Member, Team, MemberTeam, ScorerDelegation, Absence } from '../../types'
import { licencesOf } from '../../types'
import { memberDisplayName } from '../../utils/relations'
import { useCollection } from '../../lib/query'
import { useRealtime } from '../../hooks/useRealtime'
import { useDebouncedRefetch } from '../../hooks/useDebouncedRefetch'
import { useAuth } from '../../hooks/useAuth'
import { useTeamPeopleIds } from '../../hooks/useTeamPeopleIds'
import { useAdminMode } from '../../hooks/useAdminMode'
import { logActivity } from '../../utils/logActivity'
import { todayLocal, isWithinGameContactWindow } from '../../utils/dateHelpers'
import { Button } from '@/components/ui/button'
import { FormInput } from '@/components/FormField'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import DatePicker from '@/components/ui/DatePicker'
import TeamSelect from '../../components/TeamSelect'
import TabBar from '../../components/TabBar'
import SportToggle from '../../components/SportToggle'
import type { SportView } from '../../hooks/useSportPreference'
import ScorerRow from './components/ScorerRow'
import { RowList } from '@/components/ActivityRow'
import { hasAnyVbAssignment, hasAnyBbAssignment, isFullyAssigned } from './components/assignmentStatus'
import RosterModal from './components/RosterModal'
import TeamOverview from './components/TeamOverview'
import DutyHistory from './components/DutyHistory'
import DelegationRequestBanner from './components/DelegationRequestBanner'
import DutyRecheckCards from './components/DutyRecheckCards'
import { useScorerDelegations } from './hooks/useScorerDelegations'
import { useOfficialContacts } from './hooks/useOfficialContacts'
import LoadingSpinner from '../../components/LoadingSpinner'
import { Bell, BellOff, ChevronDown, ChevronUp, Filter, Info, Clock, AlertTriangle, ClipboardList, Lightbulb } from 'lucide-react'
import { GuideHelpButton } from '../guide/GuideHelpButton'
import { updateRecord } from '../../lib/api'
import { mayEscore, paperScorerNeeded } from './lib/escorer'
import { useReportPageLoading } from '../../hooks/usePageReady'
import { bbAllDutyTeamIds } from './lib/bbDutyTeams'
import { seasonRolloverDate } from '../../utils/season'

type Tab = 'games' | 'overview'
type SportTab = 'volleyball' | 'basketball'
type VbDutyTypeFilter = 'all' | 'scorer' | 'scoreboard' | 'scorer_scoreboard'
type VbUnassignedFilter = 'all' | 'scorer' | 'scoreboard' | 'scorer_scoreboard' | 'any'
type BbUnassignedFilter = 'all' | 'bb_scorer' | 'bb_timekeeper' | 'bb_24s_official' | 'any'


// A duty is "open" (signable) when a duty slot exists — a team is assigned (or a
// person already is) — but no member has taken it yet. Mirrors the "any
// unassigned" filter branch. Used to keep the Playing-team dropdown to teams
// whose games still need someone.
function getGameSport(g: Game): 'volleyball' | 'basketball' {
  const teamObj = g.kscw_team != null && typeof g.kscw_team === 'object' ? g.kscw_team as unknown as Team : null
  return teamObj?.sport ?? (g.source === 'basketplan' ? 'basketball' : 'volleyball')
}

export default function ScorerPage() {
  const { t } = useTranslation('scorer')
  const { user, isSuperAdmin, hasAdminAccessToSport, coachTeamIds, teamResponsibleIds } = useAuth()
  const { effectiveIsAdmin, effectiveIsVorstand } = useAdminMode()

  // Tab is reflected in the URL (?tab=overview) so it's deep-linkable + survives
  // a refresh; default (games) keeps the URL clean.
  const [tab, setTabState] = useState<Tab>(
    () => (typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('tab') === 'overview' ? 'overview' : 'games'),
  )
  const setTab = useCallback((next: Tab) => {
    setTabState(next)
    const url = new URL(window.location.href)
    if (next === 'overview') url.searchParams.set('tab', 'overview')
    else url.searchParams.delete('tab')
    window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash)
  }, [])
  // Sport shown: an explicit choice (toggle or ?sport=basketball deep link) wins,
  // otherwise the user's own sport — derived further down from their teams.
  // A fixed 'volleyball' default sent every basketball member to an empty VB
  // list with no way across: the toggle was admin-only (23.09.2026).
  const [sportChoice, setSportChoice] = useState<SportTab | null>(() => {
    if (typeof window === 'undefined') return null
    const v = new URLSearchParams(window.location.search).get('sport')
    return v === 'basketball' || v === 'bb' ? 'basketball' : v === 'volleyball' || v === 'vb' ? 'volleyball' : null
  })
  const [overviewGroup, setOverviewGroup] = useState<'team' | 'game' | 'history'>('team')

  // Deep-link from a calendar duty event: /scorer?roster=<gameId> opens the
  // home-team roster directly (the endpoint still enforces scorer + time window).
  const [rosterGameId, setRosterGameId] = useState<string | null>(
    () => (typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get('roster')),
  )
  const closeRoster = useCallback(() => {
    setRosterGameId(null)
    const url = new URL(window.location.href)
    url.searchParams.delete('roster')
    window.history.replaceState({}, '', url.toString())
  }, [])
  const [dutyScope, setDutyScope] = useState<'all' | 'mine'>('all')
  const [filtersOpen, setFiltersOpen] = useState(false)

  // Filters
  const [dateFilter, setDateFilter] = useState('')
  const [dutyTeamFilter, setDutyTeamFilter] = useState('')
  // Filter by the team PLAYING the game (e.g. "I want a duty when team X plays"),
  // distinct from dutyTeamFilter (the team assigned the scoring duty).
  const [playingTeamFilter, setPlayingTeamFilter] = useState('')
  const [dutyTypeFilter, setDutyTypeFilter] = useState<VbDutyTypeFilter>('all')
  const [unassignedFilter, setUnassignedFilter] = useState<VbUnassignedFilter | BbUnassignedFilter>('all')
  const [searchAssignee, setSearchAssignee] = useState('')

  const [reminderToggling, setReminderToggling] = useState(false)

  const today = useMemo(() => todayLocal(), [])
  // Only today's and upcoming games — past games are not shown at all, so
  // nobody signs up for (or is reminded of) a duty that is already over
  // (23.09.2026). The duty history stays in the DB for fines and audits.

  const {
    data: upcomingGamesRaw,
    isLoading: gamesLoading,
    refetch,
  } = useCollection<Game>('games', {
    filter: { _and: [{ type: { _eq: 'home' } }, { date: { _gte: today } }, { status: { _nin: ['completed', 'postponed'] } }] },
    sort: ['date', 'time'],
    // `all`, not a limit: 2025/26 had 196 home games against the old limit of
    // 200, so at the start of a season the list sat 4 games from silently
    // dropping its tail — with no empty state and nothing in the logs to show
    // for it. Both queries are season-bounded above, so the volume is capped at
    // one season either way. Same pattern as /admin/scorer-assign.
    all: true,
  })
  const upcomingGames = upcomingGamesRaw ?? []

  // Duties already served this season — only for the "Done so far" overview,
  // fetched when that tab opens. Seat columns only: this list is never edited.
  const historyOpen = tab === 'overview' && overviewGroup === 'history'
  const { data: pastGamesRaw, isLoading: pastGamesLoading } = useCollection<Game>('games', {
    filter: { _and: [
      { type: { _eq: 'home' } },
      { date: { _gte: seasonRolloverDate() } },
      { date: { _lt: today } },
      { status: { _nin: ['postponed', 'cancelled'] } },
    ] },
    fields: ['id', 'date', 'time', 'source', 'kscw_team',
      'scorer_member', 'scoreboard_member', 'scorer_scoreboard_member', 'referee_member', 'escorer_member',
      'bb_scorer_member', 'bb_timekeeper_member', 'bb_24s_official'],
    sort: ['date', 'time'],
    all: true,
    enabled: historyOpen && !!user,
  })


  // Reminder email toggle (superuser only)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: appSettingsRaw, refetch: refetchSettings } = useCollection<any>('app_settings', {
    filter: { key: { _eq: 'scorer_reminders_enabled' } },
    limit: 1,
    enabled: isSuperAdmin,
  })
  const appSettings = appSettingsRaw ?? []
  const reminderSetting = appSettings[0] as { id: string; enabled: boolean } | undefined
  const remindersEnabled = reminderSetting?.enabled ?? false

  async function toggleReminders() {
    if (!reminderSetting) return
    setReminderToggling(true)
    try {
      await updateRecord('app_settings', reminderSetting.id, { enabled: !remindersEnabled })
      refetchSettings()
    } catch (err) {
      console.error('Failed to toggle reminders:', err)
      toast.error(t('errorToggleReminders'))
    } finally {
      setReminderToggling(false)
    }
  }

  const { data: membersRaw, isLoading: membersLoading } = useCollection<Member>('members', {
    filter: { kscw_membership_active: { _eq: true } },
    sort: ['last_name', 'first_name'],
    all: true,
    // otn1_bb/otn2_bb must be selected too — an unfetched column arrives
    // undefined and reads as false, silently hiding eligible 24s officials.
    fields: ['id', 'first_name', 'last_name', 'nickname', 'scorer_vb', 'otr1_bb', 'otr2_bb', 'otn1_bb', 'otn2_bb', 'kscw_membership_active', 'phone', 'email'],
  })
  const members = membersRaw ?? []

  // The current user's own absences — to warn (not block) on self-claim.
  const { data: myAbsencesRaw } = useCollection<Absence>('absences', {
    filter: { member: { _eq: user?.id ?? '' } },
    fields: ['id', 'member', 'start_date', 'end_date', 'affects', 'type', 'days_of_week'],
    all: true,
    enabled: !!user,
  })
  const myAbsences = myAbsencesRaw ?? []

  // Contact details (email/phone) for officials of the coach/TR's own duty games.
  // Empty for admins (they read contacts via the items API) and non-leaders.
  const officialContacts = useOfficialContacts()
  // ⚠ Size 0 means BOTH "still fetching" and "this viewer gets no contacts", so
  // without the flag an official's phone and email were simply absent mid-load —
  // indistinguishable from a member who hid them.
  const membersWithContact = useMemo(() => {
    if (officialContacts.isLoading || officialContacts.size === 0) return members
    return members.map((m) => {
      const c = officialContacts.get(m.id)
      return c
        ? { ...m, phone: c.phone ?? m.phone, email: c.email ?? m.email, hide_phone: c.hide_phone, hide_email: c.hide_email }
        : m
    })
  }, [members, officialContacts])

  const { data: teamsRaw, isLoading: teamsDataLoading } = useCollection<Team>('teams', {
    filter: { active: { _eq: true } },
    fields: ['id', 'name', 'sport'],
    sort: ['name'],
    all: true,
  })
  const teams = teamsRaw ?? []

  // Active teams only. `guestMemberIds` below is derived from these rows, and an
  // all-seasons read meant a guest flag from ANY past season permanently removed
  // that member from every duty picker — accumulating one season a year and
  // never self-healing.
  const { data: allMemberTeamsRaw, isLoading: memberTeamsLoading } = useCollection<MemberTeam>('member_teams', {
    filter: { team: { active: { _eq: true } } },
    fields: ['id', 'team', 'member', 'guest_level'],
    all: true,
    enabled: !!user,
  })
  const allMemberTeams = useMemo(() => allMemberTeamsRaw ?? [], [allMemberTeamsRaw])

  // Duty-team → everyone on it: the roster PLUS the coaches / team responsibles,
  // who have no `member_teams` row at all. Built from `member_teams` alone this
  // map meant "players only", so a staff-only coach was unpickable for their own
  // team's duty (and could not self-claim it either — see `myDutyTeamIds` below).
  const { teamPeopleIds: teamMemberIds, staffLoading } = useTeamPeopleIds(allMemberTeams, !!user)

  // Supporting data ScorerRow renders from (members/teams/member_teams/staff).
  // Both the upcoming and past sections gate on this in addition to games loading
  // so rows never render against empty lookup maps.
  const supportingLoading = membersLoading || teamsDataLoading || memberTeamsLoading || staffLoading

  const guestMemberIds = useMemo(() => {
    const guests = new Set<string>()
    for (const mt of allMemberTeams) {
      if ((mt.guest_level ?? 0) > 0) guests.add(mt.member)
    }
    return guests
  }, [allMemberTeams])

  const userTeamIds = useMemo(() => {
    if (!user) return []
    const ids: string[] = []
    for (const mt of allMemberTeams) {
      if (String(mt.member) === String(user.id)) ids.push(mt.team)
    }
    return ids
  }, [allMemberTeams, user])

  // Teams whose duty games this user may see AND may claim: teams they play in
  // PLUS teams they coach / are responsible for (so a staff-only coach — not a
  // roster member — still sees their team's duty games, the assigned official's
  // contact, and gets the self-claim button on their own team's open duties;
  // the duty-claim endpoint applies the same union server-side).
  const myDutyTeamIds = useMemo(
    () => [...new Set([...userTeamIds, ...coachTeamIds, ...teamResponsibleIds])],
    [userTeamIds, coachTeamIds, teamResponsibleIds],
  )

  // Sports this user is involved in: their duty teams plus the sports they
  // administer (in admin mode).
  const mySports = useMemo(() => {
    const out = new Set<SportTab>()
    for (const tm of teams) {
      if ((tm.sport === 'volleyball' || tm.sport === 'basketball') && myDutyTeamIds.includes(tm.id)) out.add(tm.sport)
    }
    if (effectiveIsAdmin) {
      if (hasAdminAccessToSport('volleyball')) out.add('volleyball')
      if (hasAdminAccessToSport('basketball')) out.add('basketball')
    }
    return out
  }, [teams, myDutyTeamIds, effectiveIsAdmin, hasAdminAccessToSport])
  const sportTab: SportTab = sportChoice
    ?? (mySports.has('basketball') && !mySports.has('volleyball') ? 'basketball' : 'volleyball')
  // Anyone in both sports (or seeing every game) can switch.
  const showSportToggle = effectiveIsAdmin || effectiveIsVorstand || mySports.size > 1
  const setSportTab = useCallback((next: SportTab) => {
    setSportChoice(next)
    const url = new URL(window.location.href)
    url.searchParams.set('sport', next)
    window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash)
  }, [])
  const pastGamesOfSport = useMemo(
    () => (pastGamesRaw ?? []).filter((g) => getGameSport(g) === sportTab),
    [pastGamesRaw, sportTab],
  )

  const canEdit = effectiveIsAdmin && hasAdminAccessToSport(sportTab)
  // Who an admin may put on an eScorer seat: licence + eScorer flag. The flag is
  // not club-readable, so only admins ask for it; its own query, so a refusal
  // costs the picker and nothing else.
  const { data: escorersRaw } = useCollection<Member>('members', {
    filter: { escorer_trained: { _eq: true }, scorer_vb: { _eq: true }, kscw_membership_active: { _eq: true } },
    fields: ['id'],
    all: true,
    enabled: canEdit && sportTab === 'volleyball',
  })
  const escorerIds = useMemo(() => new Set((escorersRaw ?? []).map((m) => String(m.id))), [escorersRaw])
  // Admins see the assigned official's contact on any game (items API).
  // Coaches / team-responsibles see it only for their own duty games AND only
  // within the contact window (1h before kickoff → 1h after) — the per-game
  // gate below; the data itself is server-scoped per game via useOfficialContacts.
  const isSportAdmin = effectiveIsAdmin && hasAdminAccessToSport(sportTab)
  const isLeader = coachTeamIds.length > 0 || teamResponsibleIds.length > 0
  const showContactForGame = (g: Game): boolean =>
    isSportAdmin || (isLeader && isWithinGameContactWindow(g.date, g.time))

  const memberMap = useMemo(() => {
    const map = new Map<string, Member>()
    for (const m of members) map.set(m.id, m)
    return map
  }, [members])

  // Delegation hook
  const {
    pendingIncoming,
    createDelegation,
    acceptDelegation,
    declineDelegation,
    getPendingForRole,
    getDelegationTargetName,
  } = useScorerDelegations()

  // ⚠ Debounced: `ScorerAssignPage` saves a whole season as ~200 chunked PATCHes, and
  // Directus emits one frame per changed row. Undebounced, every client sitting on
  // /scorer re-issued this deliberately unbounded season query per frame — and
  // TanStack's `refetch()` defaults to `cancelRefetch: true`, so in-flight requests
  // were torn down and restarted rather than deduped. Tens of MB on a mobile
  // connection and a visibly churning list for ~20s, once or twice a season.
  // (`games` read is unfiltered for Member, so this is a plain single-table scan of
  // 565 rows, NOT the participations cross-product — the cost here is request count
  // and payload size, not the permission engine.)
  const debouncedRefetch = useDebouncedRefetch(refetch)
  useRealtime<Game>('games', debouncedRefetch, ['update'])

  // Teams of the current sport — the team filters must never offer the other
  // sport (a VB view listing BB teams like 1xDU18 is just noise).
  const sportTeams = useMemo(() => teams.filter((tm) => tm.sport === sportTab), [teams, sportTab])

  // Which upcoming games this user can see at all: admins/Vorstand every game
  // of the sport; a regular member only games where one of their teams holds a
  // duty or they are personally assigned. Shared by the list filter below and
  // the playing-team options, so the dropdown never offers a team whose games
  // the member could not see anyway.
  const canSeeGame = useCallback((g: Game): boolean => {
    if (getGameSport(g) !== sportTab) return false
    if (effectiveIsAdmin || effectiveIsVorstand || !user) return true
    const isPersonallyAssigned = sportTab === 'volleyball'
      ? [g.scorer_member, g.scoreboard_member, g.scorer_scoreboard_member, g.referee_member, g.escorer_member].includes(String(user.id))
      : [g.bb_scorer_member, g.bb_timekeeper_member, g.bb_24s_official].includes(String(user.id))
    const teamHasDuty = sportTab === 'volleyball'
      ? myDutyTeamIds.some((tid) => tid === g.scorer_duty_team || tid === g.scoreboard_duty_team || tid === g.scorer_scoreboard_duty_team || tid === g.referee_duty_team)
      : bbAllDutyTeamIds(g).some((tid) => myDutyTeamIds.includes(tid))
    return isPersonallyAssigned || teamHasDuty
  }, [sportTab, effectiveIsAdmin, effectiveIsVorstand, user, myDutyTeamIds])

  // Playing-team options: every team of this sport with an upcoming home game
  // the user can see. Until 2026-09 this was narrowed to games that still had
  // an OPEN duty — once a season is fully staffed (which is the normal state
  // after /admin/scorer-assign runs) the dropdown offered nothing but "All
  // teams", and the filter's other use, "who is on duty when D1 plays", was
  // unreachable exactly when it mattered.
  const playingTeamOptions = useMemo(() => {
    const playing = new Set<string>()
    for (const g of upcomingGames) {
      if (!canSeeGame(g)) continue
      const pid = g.kscw_team != null && typeof g.kscw_team === 'object'
        ? String((g.kscw_team as unknown as Team).id)
        : String(g.kscw_team ?? '')
      if (pid) playing.add(pid)
    }
    return sportTeams.filter((tm) => playing.has(tm.id))
  }, [upcomingGames, canSeeGame, sportTeams])

  // Duty-team filter options: club-wide for admins/Vorstand (who see every
  // game); for a regular member, only their own team(s) — they can only cover
  // their own team's duties and their game list is already scoped to those.
  // The filter is hidden entirely below when this leaves ≤1 option (a member in
  // a single team has nothing to filter).
  const dutyTeamOptions = useMemo(() => {
    if (effectiveIsAdmin || effectiveIsVorstand) return sportTeams
    return sportTeams.filter((tm) => myDutyTeamIds.includes(tm.id))
  }, [effectiveIsAdmin, effectiveIsVorstand, sportTeams, myDutyTeamIds])

  // How many upcoming games of this sport carry MY name — shown on the tab so
  // the member sees at a glance whether there is anything to look at.
  const myUpcomingCount = useMemo(() => {
    if (!user) return 0
    return upcomingGames.filter((g) => getGameSport(g) === sportTab && (sportTab === 'volleyball'
      ? [g.scorer_member, g.scoreboard_member, g.scorer_scoreboard_member, g.referee_member, g.escorer_member].includes(String(user.id))
      : [g.bb_scorer_member, g.bb_timekeeper_member, g.bb_24s_official].includes(String(user.id)))).length
  }, [upcomingGames, sportTab, user])

  const filteredGames = useMemo(() => {
    return upcomingGames.filter((g) => {
      // Sport + non-admin visibility scope (own team's duties / personally assigned)
      if (!canSeeGame(g)) return false

      // "Selected" scope: only games I'm personally assigned to (signed up for)
      if (dutyScope === 'mine' && user) {
        const isPersonallyAssigned = sportTab === 'volleyball'
          ? [g.scorer_member, g.scoreboard_member, g.scorer_scoreboard_member, g.referee_member, g.escorer_member].includes(String(user.id))
          : [g.bb_scorer_member, g.bb_timekeeper_member, g.bb_24s_official].includes(String(user.id))
        if (!isPersonallyAssigned) return false
      }

      if (dateFilter && g.date !== dateFilter) return false

      if (playingTeamFilter) {
        // kscw_team is the home (playing) team; it may arrive as an id or an
        // expanded object depending on the fetch (mirror getGameSport above).
        const playingId = g.kscw_team != null && typeof g.kscw_team === 'object'
          ? String((g.kscw_team as unknown as Team).id)
          : String(g.kscw_team ?? '')
        if (playingId !== playingTeamFilter) return false
      }

      if (dutyTeamFilter) {
        if (sportTab === 'volleyball') {
          const matchesTeam =
            g.scorer_duty_team === dutyTeamFilter ||
            g.scoreboard_duty_team === dutyTeamFilter ||
            g.scorer_scoreboard_duty_team === dutyTeamFilter ||
            g.referee_duty_team === dutyTeamFilter
          if (!matchesTeam) return false
        } else {
          const matchesTeam = bbAllDutyTeamIds(g).includes(dutyTeamFilter)
          if (!matchesTeam) return false
        }
      }

      if (sportTab === 'volleyball' && dutyTypeFilter !== 'all') {
        if (dutyTypeFilter === 'scorer_scoreboard') {
          if (!g.scorer_scoreboard_duty_team && !g.scorer_scoreboard_member) return false
        } else if (dutyTypeFilter === 'scorer') {
          if (!g.scorer_duty_team && !g.scorer_member) return false
        } else if (dutyTypeFilter === 'scoreboard') {
          if (!g.scoreboard_duty_team && !g.scoreboard_member) return false
        }
      }

      if (unassignedFilter !== 'all') {
        if (sportTab === 'volleyball') {
          const vbFilter = unassignedFilter as VbUnassignedFilter
          if (vbFilter === 'any') {
            const hasUnassigned =
              ((g.scorer_duty_team || g.scorer_member) && !g.scorer_member && paperScorerNeeded(g)) ||
              ((g.scoreboard_duty_team || g.scoreboard_member) && !g.scoreboard_member) ||
              ((g.scorer_scoreboard_duty_team || g.scorer_scoreboard_member) && !g.scorer_scoreboard_member) ||
              ((g.referee_duty_team || g.referee_member) && !g.referee_member)
            if (!hasUnassigned && hasAnyVbAssignment(g)) return false
            if (!hasUnassigned && !hasAnyVbAssignment(g)) return true
          } else if (vbFilter === 'scorer') {
            if (g.scorer_member || !paperScorerNeeded(g)) return false
            if (!g.scorer_duty_team) return false
          } else if (vbFilter === 'scoreboard') {
            if (g.scoreboard_member) return false
            if (!g.scoreboard_duty_team) return false
          } else if (vbFilter === 'scorer_scoreboard') {
            if (g.scorer_scoreboard_member) return false
            if (!g.scorer_scoreboard_duty_team) return false
          }
        } else {
          const bbFilter = unassignedFilter as BbUnassignedFilter
          if (bbFilter === 'any') {
            const hasUnassigned =
              ((g.bb_scorer_duty_team || g.bb_duty_team) && !g.bb_scorer_member) ||
              ((g.bb_timekeeper_duty_team || g.bb_duty_team) && !g.bb_timekeeper_member)
            if (!hasUnassigned && hasAnyBbAssignment(g)) return false
            if (!hasUnassigned && !hasAnyBbAssignment(g)) return true
          } else if (bbFilter === 'bb_scorer') {
            if (g.bb_scorer_member) return false
            if (!(g.bb_scorer_duty_team || g.bb_duty_team)) return false
          } else if (bbFilter === 'bb_timekeeper') {
            if (g.bb_timekeeper_member) return false
            if (!(g.bb_timekeeper_duty_team || g.bb_duty_team)) return false
          } else if (bbFilter === 'bb_24s_official') {
            if (g.bb_24s_official) return false
            if (!(g.bb_24s_duty_team || g.bb_duty_team)) return false
          }
        }
      }

      if (searchAssignee.trim()) {
        const ids = sportTab === 'volleyball'
          ? [g.scorer_member, g.scoreboard_member, g.scorer_scoreboard_member, g.referee_member, g.escorer_member].filter(Boolean) as string[]
          : [g.bb_scorer_member, g.bb_timekeeper_member, g.bb_24s_official].filter(Boolean) as string[]
        const matches = ids.some((id) => {
          const m = memberMap.get(id)
          if (!m) return false
          return matchesSearch(searchAssignee, [memberDisplayName(m)])
        })
        if (!matches) return false
      }

      return true
    }).sort((a, b) => {
      // Primary: sort by date ascending
      if (a.date !== b.date) return a.date < b.date ? -1 : 1
      // Secondary: not-fully-confirmed games first (a duty is confirmed once it
      // has a person; "fully assigned" = every applicable duty filled).
      const aFull = isFullyAssigned(a, sportTab)
      const bFull = isFullyAssigned(b, sportTab)
      if (aFull !== bFull) return aFull ? 1 : -1
      // Among incomplete: fully-open before partially assigned
      if (!aFull && !bFull) {
        const aAssigned = sportTab === 'volleyball' ? hasAnyVbAssignment(a) : hasAnyBbAssignment(a)
        const bAssigned = sportTab === 'volleyball' ? hasAnyVbAssignment(b) : hasAnyBbAssignment(b)
        if (aAssigned !== bAssigned) return aAssigned ? 1 : -1
      }
      // Tiebreaker: sort by time ascending
      if (a.time !== b.time) return (a.time || '') < (b.time || '') ? -1 : 1
      return 0
    })
  }, [upcomingGames, canSeeGame, sportTab, dutyScope, user, dateFilter, dutyTeamFilter, playingTeamFilter, dutyTypeFilter, unassignedFilter, searchAssignee, memberMap])


  const hasActiveFilters = !!(dateFilter || dutyTeamFilter || playingTeamFilter || dutyTypeFilter !== 'all' || unassignedFilter !== 'all' || searchAssignee)

  function clearFilters() {
    setDateFilter('')
    setDutyTeamFilter('')
    setPlayingTeamFilter('')
    setDutyTypeFilter('all')
    setUnassignedFilter('all')
    setSearchAssignee('')
  }

  async function handleUpdate(gameId: string, fields: Partial<Game>) {
    const oldGame = upcomingGames.find((g) => g.id === gameId)
    try {
      await updateRecord('games', gameId, fields as Record<string, unknown>)
      if (oldGame) {
        const changes: Record<string, { old: string; new: string }> = {}
        for (const [key, newVal] of Object.entries(fields)) {
          const oldVal = (oldGame as Record<string, unknown>)[key]
          if (oldVal !== newVal) {
            changes[key] = { old: String(oldVal ?? ''), new: String(newVal ?? '') }
          }
        }
        if (Object.keys(changes).length > 0) {
          logActivity('update', 'games', gameId, changes)
        }
      }
      refetch()
    } catch (err) {
      console.error('Failed to update game:', err)
      toast.error(t('errorUpdate'))
    }
  }

  const handleDelegate = useCallback(
    async (gameId: string, role: ScorerDelegation['role'], toMemberId: string, fromTeamId: string, toTeamId: string) => {
      try {
        const delegation = await createDelegation(gameId, role, toMemberId, fromTeamId, toTeamId)
        if (delegation.same_team) {
          refetch()
        }
      } catch (err) {
        console.error('Failed to create delegation:', err)
        toast.error(t('errorDelegate'))
      }
    },
    [createDelegation, refetch, t],
  )

  const handleAcceptDelegation = useCallback(
    async (delegationId: string) => {
      try {
        await acceptDelegation(delegationId)
        refetch()
      } catch (err) {
        console.error('Failed to accept delegation:', err)
        toast.error(t('errorAcceptDelegation'))
      }
    },
    [acceptDelegation, refetch, t],
  )

  const handleDeclineDelegation = useCallback(
    async (delegationId: string) => {
      try {
        await declineDelegation(delegationId)
      } catch (err) {
        console.error('Failed to decline delegation:', err)
        toast.error(t('errorDeclineDelegation'))
      }
    },
    [declineDelegation, t],
  )

  const allGames = upcomingGames

  // Each games section waits for its games query AND the supporting data its rows
  // render from, so ScorerRow never paints against empty lookup maps.
  const upcomingLoading = gamesLoading || supportingLoading

  // Report to the app boot gate — see usePageReady.tsx. Gate on the upcoming
  // games + their supporting lookups (the page's primary content); past games
  // are a secondary, user-triggered load and keep their own section spinner.
  useReportPageLoading(upcomingLoading)

  const filterLabelClass = 'mb-1 block text-[11px] font-semibold uppercase tracking-wide text-muted-foreground'

  const renderScorerRow = (g: Game) => (
    <ScorerRow
      key={g.id}
      game={g}
      members={membersWithContact}
      teams={teams}
      teamMemberIds={teamMemberIds}
      memberTeams={allMemberTeams}
      guestMemberIds={guestMemberIds}
      onUpdate={handleUpdate}
      onRefetch={refetch}
      canEdit={canEdit}
      isAdmin={isSportAdmin}
      showContact={showContactForGame(g)}
      userId={user?.id}
      userTeamIds={myDutyTeamIds}
      userLicences={user ? licencesOf(user) : []}
      userMayEscore={mayEscore(user)}
      escorerIds={escorerIds}
      sport={sportTab}
      onDelegate={handleDelegate}
      getPendingForRole={getPendingForRole}
      getDelegationTargetName={getDelegationTargetName}
      myAbsences={myAbsences}
    />
  )

  return (
    <div>
      <div className="flex items-center gap-2">
        <h1 className="text-xl font-bold tracking-tight text-foreground sm:text-2xl">{t('title')}</h1>
        <GuideHelpButton />
      </div>
      <p className="mt-1 text-muted-foreground">{t(sportTab === 'basketball' ? 'subtitleBb' : 'subtitle')}</p>

      {/* Expandable info panel (volleyball only) */}
      {sportTab === 'volleyball' && (
        <details className="mt-3 rounded-lg border border-brand-200 bg-brand-50/50 dark:border-brand-800 dark:bg-brand-900/20 [&[open]>summary_.chevron-down]:hidden [&:not([open])>summary_.chevron-up]:hidden">
        <summary
          className="flex cursor-pointer list-none items-center justify-between px-4 py-3 text-sm font-medium text-brand-700 dark:text-brand-400 [&::-webkit-details-marker]:hidden"
        >
          <span className="flex items-center gap-2">
            <Info className="h-4 w-4" />
            {t('infoTitle')}
          </span>
          <ChevronDown className="h-4 w-4" />
        </summary>
        <div className="space-y-4 border-t border-brand-200 px-4 py-4 text-sm text-foreground/85 dark:border-brand-800">
          <div className="flex gap-3">
            <Clock className="mt-0.5 h-4 w-4 shrink-0 text-brand-500 dark:text-brand-400" />
            <div>
              <h3 className="font-semibold text-foreground">{t('infoArrivalTitle')}</h3>
              {/* Hardcoded i18n strings, DOMPurify-sanitized before injection */}
              <p className="mt-1 [&_strong]:font-semibold" dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(t('infoArrivalScorer')) }} />
              <p className="mt-1 [&_strong]:font-semibold" dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(t('infoArrivalTaefeler')) }} />
              <p className="mt-1 [&_strong]:font-semibold" dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(t('infoArrivalReferee')) }} />
            </div>
          </div>
          <div className="flex gap-3 rounded-lg bg-red-50/80 px-3 py-2.5 dark:bg-red-900/10">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-500 dark:text-red-400" />
            <div>
              <h3 className="font-semibold text-red-600 dark:text-red-400">{t('infoWarningTitle')}</h3>
              <p className="mt-1 text-red-600/80 dark:text-red-400/80">{t('infoWarningFine')}</p>
              {/* Hardcoded i18n string, DOMPurify-sanitized before injection */}
              <p className="mt-1 text-red-600/80 dark:text-red-400/80 [&_strong]:font-semibold" dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(t('confirmSelfAssignWarning')) }} />
            </div>
          </div>
          <div className="flex gap-3">
            <ClipboardList className="mt-0.5 h-4 w-4 shrink-0 text-brand-500 dark:text-brand-400" />
            <div>
              <h3 className="font-semibold text-foreground">{t('infoRequirementsTitle')}</h3>
              <p className="mt-1">{t('infoRequirements')}</p>
              {/* Hardcoded i18n string, DOMPurify-sanitized before injection */}
              <p className="mt-1 [&_strong]:font-semibold" dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(t('infoRequirementsArrival')) }} />
            </div>
          </div>
          <div className="flex gap-3">
            <Lightbulb className="mt-0.5 h-4 w-4 shrink-0 text-brand-500 dark:text-brand-400" />
            <div>
              <h3 className="font-semibold text-foreground">{t('infoHowToTitle')}</h3>
              <p className="mt-1">{t('infoHowTo')}</p>
            </div>
          </div>
        </div>
        </details>
      )}

      {/* Expandable info panel — basketball: 15' arrival, licence ladder, no fines */}
      {sportTab === 'basketball' && (
        <details className="mt-3 rounded-lg border border-brand-200 bg-brand-50/50 dark:border-brand-800 dark:bg-brand-900/20">
        <summary
          className="flex cursor-pointer list-none items-center justify-between px-4 py-3 text-sm font-medium text-brand-700 dark:text-brand-400 [&::-webkit-details-marker]:hidden"
        >
          <span className="flex items-center gap-2">
            <Info className="h-4 w-4" />
            {t('infoTitle')}
          </span>
          <ChevronDown className="h-4 w-4" />
        </summary>
        <div className="space-y-4 border-t border-brand-200 px-4 py-4 text-sm text-foreground/85 dark:border-brand-800">
          <div className="flex gap-3">
            <Clock className="mt-0.5 h-4 w-4 shrink-0 text-brand-500 dark:text-brand-400" />
            <div>
              <h3 className="font-semibold text-foreground">{t('infoArrivalTitle')}</h3>
              {/* Hardcoded i18n string, DOMPurify-sanitized before injection */}
              <p className="mt-1 [&_strong]:font-semibold" dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(t('infoArrivalBb')) }} />
            </div>
          </div>
          <div className="flex gap-3">
            <ClipboardList className="mt-0.5 h-4 w-4 shrink-0 text-brand-500 dark:text-brand-400" />
            <div>
              <h3 className="font-semibold text-foreground">{t('infoLicencesTitleBb')}</h3>
              <p className="mt-1">{t('infoLicencesBb')}</p>
            </div>
          </div>
          <div className="flex gap-3">
            <Lightbulb className="mt-0.5 h-4 w-4 shrink-0 text-brand-500 dark:text-brand-400" />
            <div>
              <h3 className="font-semibold text-foreground">{t('infoHowToTitle')}</h3>
              <p className="mt-1">{t('infoHowToBb')}</p>
              {/* Hardcoded i18n string, DOMPurify-sanitized before injection */}
              <p className="mt-1 [&_strong]:font-semibold" dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(t('confirmSelfAssignWarning')) }} />
            </div>
          </div>
        </div>
        </details>
      )}

      {/* Reminder email toggle (superuser only) */}
      {isSuperAdmin && effectiveIsAdmin && reminderSetting && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={toggleReminders}
          disabled={reminderToggling}
          icon={remindersEnabled ? <Bell aria-hidden /> : <BellOff aria-hidden />}
          className={`mt-3 ${
            remindersEnabled
              ? 'border-green-300 bg-green-50 text-green-700 hover:bg-green-100 hover:text-green-800 dark:border-green-700 dark:bg-green-900/30 dark:text-green-400 dark:hover:bg-green-900/50'
              : 'border-input bg-surface-sunken text-muted-foreground hover:bg-accent'
          }`}
        >
          {t('reminderEmails')}: {remindersEnabled ? t('reminderEmailsOn') : t('reminderEmailsOff')}
        </Button>
      )}

      {/* Sport toggle + Tab bar */}
      <div className="mt-4 flex items-center justify-between gap-4">
        {showSportToggle ? (
          <SportToggle
            value={sportTab === 'volleyball' ? 'vb' : 'bb'}
            onChange={(v: SportView) => {
              setSportTab(v === 'bb' ? 'basketball' : 'volleyball')
              clearFilters()
            }}
            showAll={false}
          />
        ) : <div />}
        <div className="flex gap-1 border-b border-border">
          {(['games', 'overview'] as Tab[]).map((key) => (
            <button
              key={key}
              onClick={() => setTab(key)}
              className={`px-4 py-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                tab === key
                  ? 'border-b-2 border-foreground font-semibold text-foreground'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              {key === 'games' ? t('tabGames') : t('tabOverview')}
            </button>
          ))}
        </div>
      </div>

      {tab === 'games' && (
        <>
          {/* Why the assignment dropdowns aren't there. Without this, a member who
              can't edit just sees controls missing with no explanation — the string
              existed in all 5 locales but had never been rendered anywhere. */}
          {!canEdit && (
            <p className="mt-4 rounded-lg border border-hairline bg-surface-sunken px-3 py-2 text-xs text-muted-foreground">
              {t('permissionsNotice')}
            </p>
          )}

          {/* All vs My duties (games I'm personally assigned to, with the count) */}
          <div className="mt-4">
            <TabBar<'all' | 'mine'>
              tabs={[
                { key: 'all', label: t('dutyScopeAll') },
                { key: 'mine', label: myUpcomingCount > 0 ? `${t('dutyScopeMine')} (${myUpcomingCount})` : t('dutyScopeMine') },
              ]}
              active={dutyScope}
              onChange={setDutyScope}
            />
          </div>

          <div className="mt-4">
            <DutyRecheckCards onChanged={() => refetch()} />
          </div>

          {/* Pending incoming delegation requests */}
          {pendingIncoming.length > 0 && (
            <div className="mt-4">
              <DelegationRequestBanner
                delegations={pendingIncoming}
                members={members}
                games={allGames}
                onAccept={handleAcceptDelegation}
                onDecline={handleDeclineDelegation}
              />
            </div>
          )}

          {/* Filters */}
          <div className="mt-4 rounded-2xl border border-hairline bg-card shadow-card">
            <button
              onClick={() => setFiltersOpen(!filtersOpen)}
              className="flex w-full items-center justify-between px-4 py-3.5 text-sm font-medium text-foreground/85"
            >
              <span className="flex items-center gap-2">
                <Filter className="h-4 w-4" />
                {t('filters')}
                {hasActiveFilters && (
                  <span className="rounded-full bg-primary px-1.5 py-0.5 text-[10px] font-bold text-primary-foreground">!</span>
                )}
              </span>
              {filtersOpen ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
            </button>
            {filtersOpen && (
              <div className="border-t border-hairline p-4">
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  <div>
                    <label htmlFor="scorer-date" className={filterLabelClass}>{t('filterDate')}</label>
                    <DatePicker id="scorer-date" value={dateFilter} onChange={setDateFilter} />
                  </div>
                  <div>
                    <label htmlFor="scorer-playing-team" className={filterLabelClass}>{t('filterPlayingTeam')}</label>
                    <TeamSelect value={playingTeamFilter} onChange={setPlayingTeamFilter} teams={playingTeamOptions} placeholder={t('filterAllTeams')} aria-label={t('filterPlayingTeam')} />
                  </div>
                  {dutyTeamOptions.length > 1 && (
                    <div>
                      <label htmlFor="scorer-duty-team" className={filterLabelClass}>{t('filterDutyTeam')}</label>
                      <TeamSelect value={dutyTeamFilter} onChange={setDutyTeamFilter} teams={dutyTeamOptions} placeholder={t('filterAllTeams')} aria-label={t('filterDutyTeam')} />
                    </div>
                  )}
                  {sportTab === 'volleyball' && (
                    <div>
                      <label htmlFor="scorer-duty-type" className={filterLabelClass}>{t('filterDutyType')}</label>
                      <Select value={dutyTypeFilter} onValueChange={(v) => setDutyTypeFilter(v as VbDutyTypeFilter)}>
                        <SelectTrigger>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="all">{t('filterAllTypes')}</SelectItem>
                          <SelectItem value="scorer">{t('scorer')}</SelectItem>
                          <SelectItem value="scoreboard">{t('scoreboard')}</SelectItem>
                          <SelectItem value="scorer_scoreboard">{t('scorerTaefeler')}</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  )}
                  <div>
                    <label htmlFor="scorer-unassigned" className={filterLabelClass}>{t('filterUnassigned')}</label>
                    <Select value={unassignedFilter} onValueChange={(v) => setUnassignedFilter(v as VbUnassignedFilter | BbUnassignedFilter)}>
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">{t('filterAllDuties')}</SelectItem>
                        <SelectItem value="any">{t('filterAnyUnassigned')}</SelectItem>
                        {sportTab === 'volleyball' ? (
                          <>
                            <SelectItem value="scorer">{t('scorer')}</SelectItem>
                            <SelectItem value="scoreboard">{t('scoreboard')}</SelectItem>
                            <SelectItem value="scorer_scoreboard">{t('scorerTaefeler')}</SelectItem>
                          </>
                        ) : (
                          <>
                            <SelectItem value="bb_scorer">{t('bbScorer')}</SelectItem>
                            <SelectItem value="bb_timekeeper">{t('bbTimekeeper')}</SelectItem>
                            <SelectItem value="bb_24s_official">{t('bb24sOfficial')}</SelectItem>
                          </>
                        )}
                      </SelectContent>
                    </Select>
                  </div>
                  <div>
                    <label htmlFor="scorer-search" className={filterLabelClass}>{t('filterSearchAssignee')}</label>
                    <FormInput id="scorer-search" type="text" value={searchAssignee} onChange={(e) => setSearchAssignee(e.target.value)} placeholder={t('searchAssigneePlaceholder')} />
                  </div>
                </div>
                {hasActiveFilters && (
                  <div className="mt-3 flex justify-center">
                    <Button variant="outline" size="sm" onClick={clearFilters} className="rounded-full">{t('clearFilters')}</Button>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Upcoming games */}
          <div className="mt-6">
            {upcomingLoading && <LoadingSpinner />}
            {!upcomingLoading && filteredGames.length === 0 && (
              <div className="py-12 text-center text-muted-foreground">
                <p>{t('noGames')}</p>
                <p className="mt-1 text-sm">{t('noGamesDescription')}</p>
              </div>
            )}
            {!upcomingLoading && filteredGames.length > 0 && (
              // Flat rows (ActivityRow), one game per line — the list owns the hairlines.
              <RowList>{filteredGames.map((g) => renderScorerRow(g))}</RowList>
            )}
          </div>
        </>
      )}

      {tab === 'overview' && (
        <div>
          <div className="mt-4">
            <TabBar<'team' | 'game' | 'history'>
              tabs={[{ key: 'team', label: t('overviewByTeam') }, { key: 'game', label: t('overviewByGame') }, { key: 'history', label: t('overviewHistory') }]}
              active={overviewGroup}
              onChange={setOverviewGroup}
            />
          </div>
          {overviewGroup === 'history' ? (
            <DutyHistory
              games={pastGamesOfSport}
              loading={pastGamesLoading || supportingLoading}
              members={members}
              teams={teams}
              memberTeams={allMemberTeams}
              sport={sportTab}
              scopeTeamIds={effectiveIsAdmin || effectiveIsVorstand ? null : myDutyTeamIds}
            />
          ) : (
            <TeamOverview
              games={upcomingGames}
              members={members}
              teams={teams}
              sport={sportTab}
              groupBy={overviewGroup}
              scopeTeamIds={effectiveIsAdmin || effectiveIsVorstand ? null : myDutyTeamIds}
            />
          )}
        </div>
      )}

      {rosterGameId && <RosterModal key={rosterGameId} gameId={rosterGameId} onClose={closeRoster} />}
    </div>
  )
}
