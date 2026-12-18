import { useCallback, useEffect, useState, useMemo } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useAuth } from '../../hooks/useAuth'
import { useDeepLinkedActivity, DEEP_LINK_FIELDS } from '../../hooks/useDeepLinkedActivity'
import { useAdminMode } from '../../hooks/useAdminMode'
import { useSportPreference } from '../../hooks/useSportPreference'
import { useMutation } from '../../hooks/useMutation'
import type { Game, Ranking, Team, Participation, ParticipationWithMember } from '../../types'
import { useCollection, useActivitiesWithParticipations } from '../../lib/query'
import { useRealtime } from '../../hooks/useRealtime'
import { useDebouncedRefetch } from '../../hooks/useDebouncedRefetch'
import { useEffectiveSeason } from '../../hooks/useEffectiveSeason'
import { useQuery } from '@tanstack/react-query'
import { useKscwRankingTeams } from '../../hooks/useKscwRankingTeams'
import { todayLocal, getCurrentSeason, formatSeasonLong, hasGameEnded } from '../../utils/dateHelpers'
import { useNow } from '../../hooks/useNow'
import { fetchSeasons } from '../../lib/api'
import { isCupGame } from '../../utils/leagueClassification'
import { dedupeProvisionalGames, NON_STANDINGS_LEAGUE } from '../../utils/gameResult'
import { asObj, relId } from '../../utils/relations'
import { useTeamPermissions } from '../../hooks/useTeamPermissions'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import SportToggle from '../../components/SportToggle'
import TeamFilterBar from './components/TeamFilterBar'
import GameTabs from './components/GameTabs'
import type { TabKey } from './components/GameTabs'
import GameCard from './components/GameCard'
import { RowList } from '../../components/ActivityRow'
import { Button } from '@/components/ui/button'
import RankingsTable from './components/RankingsTable'
import KscwScoreboard from './components/KscwScoreboard'
import GameDetailModal from './components/GameDetailModal'
import GameCoachDashboard from './components/GameCoachDashboard'
import SharedEmptyState from '../../components/EmptyState'
import ParticipationRosterModal from '../../components/ParticipationRosterModal'
import ConfirmDialog from '@/components/ConfirmDialog'
import { getGameWarnings, type Warning } from '../../utils/participationWarnings'
import { Calendar, Trophy, BarChart3, LayoutGrid } from 'lucide-react'
import { GuideHelpButton } from '../guide/GuideHelpButton'
import { BulkRsvpToggle, BulkRsvpBar } from '../../components/BulkRsvp'
import { useBulkRsvp, BulkRsvpContext } from '../../hooks/useBulkRsvp'
import { bulkKey } from '../../utils/bulkRsvp'
import { useReportPageLoading } from '../../hooks/usePageReady'
import { useUserVisibleGameIds } from '../../hooks/useUserVisibleGameIds'
import LiveNowBanner from '../live/components/LiveNowBanner'
import { useLiveGameScores } from '../live/useLiveNow'
import SearchField from '../../components/SearchField'
import { matchesSearch, dateSearchText, timeSearchText } from '../../utils/searchText'

/**
 * `guestGameIds` are the fixtures this member was called up to (migration 271).
 * They are filed under another team, so the team filter would drop them — and they
 * are OR-ed back in UNCONDITIONALLY, exactly as `HomePage` and the calendar do it.
 *
 * ⚠ This used to be conditional on "the user has not explicitly picked teams", on
 * the theory that an explicit "H3" filter should be answered literally. Twice over
 * that cost the user the fixture and never once bought anything:
 *   1. the condition was `selectedTeams.length === 0`, but the page auto-selects the
 *      member's own teams on mount (twice — the autoSelect block and the sport sync),
 *      so for anyone with a team it is never empty and the OR-branch was dead code;
 *   2. narrowing it instead to "called up THROUGH a selected team"
 *      (`game_guests.via_team`) still left a fixture that is unambiguously yours
 *      hidden behind a filter state you cannot see.
 * A call-up is per PERSON, not per team — being on it is the whole point — so it
 * outranks a team filter the same way it does on every other surface. Keeping the
 * three surfaces on one rule is worth more than answering a chip literally.
 */
function buildTeamFilter(teamPbIds: string[], guestGameIds: string[] = []): Record<string, unknown> | null {
  const teamPart = teamPbIds.length === 0
    ? null
    : teamPbIds.length === 1
      ? { kscw_team: { _eq: teamPbIds[0] } }
      : { kscw_team: { _in: teamPbIds } }
  if (guestGameIds.length === 0) return teamPart
  if (!teamPart) return null
  return { _or: [teamPart, { id: { _in: guestGameIds } }] }
}

export default function GamesPage() {
  const { t } = useTranslation('games')
  const { t: tc } = useTranslation('common')
  const { user, memberTeamIds, memberTeamNames, coachTeamIds, coachTeamNames, primarySport, teamsLoading } = useAuth()
  // Merge member + coach teams for visibility (coaches see teams they manage)
  const allUserTeamIds = useMemo(() => [...new Set([...memberTeamIds, ...coachTeamIds])], [memberTeamIds, coachTeamIds])
  const allUserTeamNames = useMemo(() => [...new Set([...memberTeamNames, ...coachTeamNames])], [memberTeamNames, coachTeamNames])
  const { effectiveIsAdmin, effectiveIsVorstand, effectiveIsCoach } = useAdminMode()
  const { sport, setSport } = useSportPreference()
  const showSportToggle = !teamsLoading && (effectiveIsAdmin || effectiveIsVorstand || !user || primarySport === 'both')
  const [searchParams] = useSearchParams()
  const [activeTab, setActiveTab] = useState<TabKey>(() => {
    const tab = searchParams.get('tab')
    return tab === 'rankings' || tab === 'results' || tab === 'scoreboard' || tab === 'dashboard' ? tab : 'upcoming'
  })
  const [selectedTeams, setSelectedTeams] = useState<string[]>([])
  const [selectedGame, setSelectedGame] = useState<Game | null>(null)
  const [rosterGame, setRosterGame] = useState<Game | null>(null)
  const [deletingGameId, setDeletingGameId] = useState<string | null>(null)
  const [showAll, setShowAll] = useState(false)
  const [showAllPast, setShowAllPast] = useState(false)
  const [autoSelected, setAutoSelected] = useState(false)

  // ── Share link (`/games/:gameId`) ──────────────────────────────────
  //
  // Fetched independently of the tab and team filter: a link to a played fixture
  // arrives while the recipient is on "Upcoming", and one to another team's game
  // is filtered out entirely. Neither should break the link.
  const { gameId } = useParams()
  const navigate = useNavigate()
  const { item: linkedGame, notFound: linkedGameMissing } = useDeepLinkedActivity<Game>(
    'games', gameId, [...DEEP_LINK_FIELDS.games],
  )
  const modalGame = selectedGame ?? linkedGame
  // Delete lives in the game dialog (not on the card) — same gate the card's
  // Delete had: a manual game the viewer can manage.
  const { canManageTeam } = useTeamPermissions()
  const canDeleteModalGame = !!user && !!modalGame && modalGame.source === 'manual' && canManageTeam(relId(modalGame.kscw_team))
  useEffect(() => {
    if (linkedGameMissing) {
      toast.error(tc('linkNotAvailable'))
      navigate('/games', { replace: true })
    }
  }, [linkedGameMissing, navigate, tc])

  // The two blocks below used to be effects; they are now adjust-state-during-
  // render (react-hooks/set-state-in-effect). They fire on exactly the same
  // triggers, in the same source order, so on a render where both apply the
  // sport-reset still wins the last write — same as when they were two effects
  // flushed in declaration order.

  // Auto-select user's teams on initial load
  if (!autoSelected && allUserTeamNames.length > 0) {
    setSelectedTeams(allUserTeamNames)
    setAutoSelected(true)
  }

  // Reset team selection when sport changes (old selections may not match new sport).
  // `''` is not a valid SportView, so this also runs once on mount — as the old
  // effect (deps: [sport]) did.
  const [syncedSport, setSyncedSport] = useState<string>('')
  if (syncedSport !== sport) {
    setSyncedSport(sport)
    // Non-admin users: reset to their own teams; admins: show all
    setSelectedTeams((effectiveIsAdmin || effectiveIsVorstand) ? [] : allUserTeamNames)
  }

  const INITIAL_LIMIT = 20

  // Fetch all KSCW teams to map name → id
  // Active teams only: after a rollover both the archived and the new team
  // share a name, and an arbitrary tie-break could resolve name→archived id,
  // making the games filter return nothing (games re-sync onto the active team).
  const { data: allTeamsRaw, isLoading: allTeamsLoading } = useCollection<Team>('teams', { sort: ['name'], all: true, fields: ['id', 'name', 'sport'], filter: { active: { _eq: true } } })
  const allTeams = allTeamsRaw ?? []
  const teamNameToId = useMemo(() => {
    const map = new Map<string, string>()
    for (const t of allTeams) map.set(t.name, t.id)
    return map
  }, [allTeams])

  const today = useMemo(() => todayLocal(), [])
  // For non-admins, always scope to their teams (even if filter cleared)
  const effectiveTeams = selectedTeams.length > 0
    ? selectedTeams
    : (!(effectiveIsAdmin || effectiveIsVorstand) && allUserTeamNames.length > 0 ? allUserTeamNames : [])
  // Convert name codes to record IDs for the kscw_team filter
  const effectiveTeamIds = effectiveTeams
    .map((name) => teamNameToId.get(name))
    .filter((id): id is string => !!id)
  // For non-admins, also include their team IDs as fallback
  const filterTeamIds = effectiveTeamIds.length > 0
    ? effectiveTeamIds
    : (!(effectiveIsAdmin || effectiveIsVorstand) && allUserTeamIds.length > 0 ? allUserTeamIds : [])
  // Fixtures this member was called up to — always kept, see buildTeamFilter.
  const { guestGameIds } = useUserVisibleGameIds(user?.id, !!user)
  const teamFilter = buildTeamFilter(filterTeamIds, guestGameIds)

  // Dashboard team ID resolution (priority: first selected → first coached → null).
  // Note: selectedTeams holds team NAMES; effectiveTeamIds is the resolved ID array
  // from name→id lookup above. coachTeamIds (from useAuth) is always ID-typed.
  const dashboardTeamId = useMemo<string | null>(() => {
    if (effectiveTeamIds.length > 0) return effectiveTeamIds[0] ?? null
    return coachTeamIds[0] ?? null
  }, [effectiveTeamIds, coachTeamIds])

  const visibleTabs = useMemo<TabKey[]>(() => {
    const base: TabKey[] = ['upcoming', 'results', 'rankings', 'scoreboard']
    // ⚠ effectiveIsCoach, not useAuth().isCoach: that one folds isGlobalAdmin
    // in mode-blind, so an admin with the toggle OFF got the coach Dashboard
    // tab and the `effectiveIsAdmin` half here was dead code (2026-09-15).
    if (effectiveIsCoach || effectiveIsAdmin) base.push('dashboard')
    return base
  }, [effectiveIsCoach, effectiveIsAdmin])

  // Preserve the user's multi-select while they're on the dashboard tab,
  // so switching back to upcoming/results restores it. Snapshot when entering
  // the dashboard tab; restore when leaving. Adjust-state-during-render, keyed on
  // `activeTab` alone — exactly the old effect's dep array (a selection change
  // made *while* on the dashboard must not re-snapshot). `null` seeds a first
  // pass on mount, matching the effect's mount run. The snapshot moved from a ref
  // to state because refs may not be read or written during render.
  const [preservedSelection, setPreservedSelection] = useState<string[] | null>(null)
  const [syncedTab, setSyncedTab] = useState<TabKey | null>(null)
  if (syncedTab !== activeTab) {
    setSyncedTab(activeTab)
    if (activeTab === 'dashboard') {
      if (preservedSelection === null) {
        setPreservedSelection(selectedTeams)
      }
      if (selectedTeams.length > 1) {
        // Collapse to single team on entering dashboard.
        setSelectedTeams(selectedTeams.slice(0, 1))
      }
    } else if (preservedSelection !== null) {
      setSelectedTeams(preservedSelection)
      setPreservedSelection(null)
    }
  }

  // Sport filter clause for Directus queries
  const sportFilter = useMemo((): Record<string, unknown> | null => {
    if (sport === 'vb') return { kscw_team: { sport: { _eq: 'volleyball' } } }
    if (sport === 'bb') return { kscw_team: { sport: { _eq: 'basketball' } } }
    return null
  }, [sport])

  // Season-scoped so games + rankings flip to the new season once its data lands
  // (falls back to the latest season with data until then).
  const effGameSeason = useEffectiveSeason('games')
  const effRankSeason = useEffectiveSeason('rankings')

  // Rankings season selector. The list of seasons that actually have rows
  // (shared cache with useEffectiveSeason) plus the current season, which is
  // always offered even before Swiss Volley publishes its data — selecting it
  // shows the "coming soon" placeholder until the sync lands real rows. User
  // choice (rankSeason) overrides the auto-resolved latest-with-data default.
  const { data: rankSeasonsRaw } = useQuery<string[]>({
    queryKey: ['effective-season', 'rankings'],
    queryFn: () => fetchSeasons('rankings'),
    staleTime: 60_000,
  })
  const [rankSeason, setRankSeason] = useState<string | null>(null)
  const selectedRankSeason = rankSeason ?? effRankSeason
  const rankSeasonOptions = useMemo(() => {
    const set = new Set<string>(rankSeasonsRaw ?? [])
    set.add(getCurrentSeason())
    set.add(selectedRankSeason)
    return [...set].sort().reverse()
  }, [rankSeasonsRaw, selectedRankSeason])

  // Build game filter/sort based on active tab
  const gameQuery = useMemo(() => {
    if (activeTab === 'rankings' || activeTab === 'scoreboard') return null

    // Exclude incomplete games (no date, time, or opponent)
    const conditions: Record<string, unknown>[] = [
      { date: { _nnull: true } },
      { time: { _nnull: true } },
      { away_team: { _nnull: true } },
    ]
    switch (activeTab) {
      case 'upcoming':
        conditions.push({ status: { _eq: 'scheduled' } }, { date: { _gte: today } })
        break
      case 'results':
        // Plus played-but-not-yet-synced fixtures (still `scheduled`, date gone): the
        // score lags the sync, and they fell between both tabs — the only way to open
        // one (e.g. to add its recording link) was a deep link.
        conditions.push({ _or: [
          { status: { _in: ['completed', 'live'] } },
          { _and: [{ status: { _eq: 'scheduled' } }, { date: { _lt: today } }] },
        ] })
        break
    }
    if (teamFilter) conditions.push(teamFilter)
    if (sportFilter) conditions.push(sportFilter)
    conditions.push({ season: { _eq: effGameSeason } })

    return {
      filter: conditions.length === 1 ? conditions[0] : { _and: conditions },
      sort: activeTab === 'upcoming' ? 'date,time' : '-date,-time',
    }
  }, [activeTab, teamFilter, sportFilter, today, effGameSeason])

  const perPage = showAll ? 500 : INITIAL_LIMIT

  // Single round-trip: games + their participations in one request.
  // Eliminates the old waterfall (games → gameIds → participations) that
  // caused ~1s of empty cards on mobile.
  const {
    data: combined,
    isLoading: gamesLoading,
    refetch: refetchCombined,
  } = useActivitiesWithParticipations<Game, Participation>('game', {
    filter: gameQuery?.filter,
    sort: gameQuery?.sort.split(','),
    limit: perPage,
    fields: ['*', 'kscw_team.*', 'kscw_team.coach.members_id', 'kscw_team.team_responsible.members_id', 'hall.*'],
    enabled: !!gameQuery && !teamsLoading,
  })
  const fetchedGames = useMemo(() => combined?.items ?? [], [combined])
  // Upcoming cuts at `date >= today`, so a game played this morning would sit at
  // the top until its result syncs. Once it is over (kickoff + an assumed length)
  // it moves down into the greyed "past" block instead.
  const now = useNow()
  const { games, endedToday } = useMemo(() => {
    if (activeTab !== 'upcoming') return { games: fetchedGames, endedToday: [] as Game[] }
    const live: Game[] = []
    const ended: Game[] = []
    for (const g of fetchedGames) (hasGameEnded(now, g) ? ended : live).push(g)
    return { games: live, endedToday: ended.reverse() }
  }, [fetchedGames, activeTab, now])
  const allParticipations = combined?.participations ?? []

  // Upcoming tab: this season's already-played fixtures, greyed out BELOW the future
  // ones — so a past game stays one click away (recording links, details) even
  // before its result has synced into the Results tab. No participations: the
  // cards render without RSVP (`past`).
  const { data: pastGamesRaw } = useCollection<Game>('games', {
    filter: { _and: [
      { date: { _nnull: true } },
      { date: { _lt: today } },
      { away_team: { _nnull: true } },
      { season: { _eq: effGameSeason } },
      ...(teamFilter ? [teamFilter] : []),
      ...(sportFilter ? [sportFilter] : []),
    ] },
    sort: ['-date', '-time'],
    limit: showAllPast ? 500 : INITIAL_LIMIT,
    fields: ['*', 'kscw_team.*', 'kscw_team.coach.members_id', 'kscw_team.team_responsible.members_id', 'hall.*'],
    enabled: activeTab === 'upcoming' && !teamsLoading,
  })
  const pastGames = useMemo(() => [...endedToday, ...(pastGamesRaw ?? [])], [endedToday, pastGamesRaw])

  // Search: teams, league, hall, game number, date/time (utils/searchText). Typing loads
  // the longer lists, so the search covers the season, not just the first page.
  const [query, setQuery] = useState('')
  const searching = query.trim() !== ''
  const matchesGame = useCallback((g: Game) => matchesSearch(query, [
    g.home_team, g.away_team, g.league, g.game_id, asObj<{ name?: string }>(g.kscw_team)?.name,
    asObj<{ name?: string }>(g.hall)?.name, dateSearchText(g.date), timeSearchText(g.time),
  ]), [query])
  const shownGames = useMemo(() => (searching ? games.filter(matchesGame) : games), [games, searching, matchesGame])
  const shownPastGames = useMemo(() => (searching ? pastGames.filter(matchesGame) : pastGames), [pastGames, searching, matchesGame])
  const onSearch = (value: string) => {
    setQuery(value)
    if (value.trim()) { setShowAll(true); setShowAllPast(true) }
  }

  // Same two guards as TrainingsPage: debounce the burst, and ignore RSVPs that cannot
  // belong to this page. `perPage` reaches 500 after "show all", so an unguarded
  // refetch here re-reads a whole season's games plus their participations through the
  // permission engine. Delete frames carry no `activity_type` — fall through.
  const debouncedRefetchCombined = useDebouncedRefetch(refetchCombined)
  // Select mode: a card click toggles its pick instead of opening the detail.
  const bulk = useBulkRsvp({ onSaved: refetchCombined })
  const openOrPick = (g: Game) => (bulk.active ? bulk.toggle(bulkKey('game', g.id)) : setSelectedGame(g))
  useRealtime<Participation>('participations', (e) => {
    if (e.record.activity_type && e.record.activity_type !== 'game') return
    debouncedRefetchCombined()
  })

  const { remove: removeGame } = useMutation<Game>('games')

  const handleEdit = (g: Game) => {
    setSelectedGame(g)
  }
  const confirmDelete = async () => {
    if (!deletingGameId) return
    await removeGame(deletingGameId)
    setDeletingGameId(null)
    refetchCombined()
  }

  // Build maps: gameId → participations[], gameId → user's participation
  const { participationsByGame, myParticipationByGame, warningsByGame } = useMemo(() => {
    const byGame = new Map<string, Participation[]>()
    const myByGame = new Map<string, Participation>()
    for (const p of allParticipations) {
      const list = byGame.get(p.activity_id) ?? []
      list.push(p)
      byGame.set(p.activity_id, list)
      if (user && p.member === user.id) {
        myByGame.set(p.activity_id, p)
      }
    }
    // Compute warnings per game
    const warnsByGame = new Map<string, Warning[]>()
    for (const g of games) {
      const kscwTeamObj = asObj<Team>(g.kscw_team)
      const sport = kscwTeamObj?.sport as 'volleyball' | 'basketball' | undefined
      if (!sport) continue
      const parts = (byGame.get(g.id) ?? []) as ParticipationWithMember[]
      const warnings = getGameWarnings(parts, sport, g.min_participants || undefined)
      if (warnings.length > 0) warnsByGame.set(g.id, warnings)
    }
    return { participationsByGame: byGame, myParticipationByGame: myByGame, warningsByGame: warnsByGame }
  }, [allParticipations, user, games])

  // Rankings — always fetch (small dataset), group client-side
  const { data: allRankingsRaw, isLoading: rankingsLoading } = useCollection<Ranking>('rankings', {
    filter: { season: { _eq: selectedRankSeason } },
    sort: ['league', 'rank'],
    fields: ['id', 'league', 'rank', 'team_id', 'team_name', 'points', 'won', 'lost', 'wins_clear', 'wins_narrow', 'defeats_clear', 'defeats_narrow', 'sets_won', 'sets_lost', 'points_won', 'points_lost', 'played', 'season'],
    limit: 2000,
  })
  const allRankings = allRankingsRaw ?? []

  // Played KSCW games with a provisional result the SV feed has not made official
  // yet (migration 395) — RankingsTable counts them in, marked. One small query for
  // every league table instead of one per table. Logged-in only: anonymous visitors
  // have no `games` read, and a 403 here would fail the public rankings page.
  // 'scheduled' only — a postponed / cancelled game's leftover result must not count.
  const { data: provisionalGamesRaw } = useCollection<Game>('games', {
    filter: { _and: [
      { season: { _eq: selectedRankSeason } },
      { status: { _eq: 'scheduled' } },
      { provisional_home_score: { _nnull: true } },
    ] },
    fields: ['id', 'game_id', 'status', 'league', 'round', 'home_team', 'away_team', 'season', 'provisional_home_score', 'provisional_away_score', 'provisional_sets_json', 'provisional_source', 'provisional_at'],
    limit: 500,
    enabled: !!user && activeTab === 'rankings',
  })
  // A derby is two rows sharing a game_id — count it once.
  const provisionalGames = useMemo(
    () => (provisionalGamesRaw?.length ? dedupeProvisionalGames(provisionalGamesRaw) : undefined),
    [provisionalGamesRaw],
  )

  // Ranking team_ids of the teams in the filter — scopes both which leagues show
  // and which games a standings row's drill-down lists.
  const kscwTeams = useKscwRankingTeams()
  const effectiveTeamsKey = effectiveTeams.join('|')
  const selectedSvIds = useMemo(() => {
    const names = new Set(effectiveTeamsKey ? effectiveTeamsKey.split('|') : [])
    return new Set(
      [...kscwTeams].filter(([, team]) => names.has(team.name)).map(([id]) => id),
    )
  }, [effectiveTeamsKey, kscwTeams])

  const leagueGroups = useMemo(() => {
    const grouped = new Map<string, Ranking[]>()
    for (const r of allRankings) {
      // Skip cup/tournament/match-group leagues — not regular season standings
      if (NON_STANDINGS_LEAGUE.test(r.league)) continue

      // Sport filter: bb_ prefix = basketball, vb_ = volleyball
      if (!r.team_id) continue
      const isBbRanking = r.team_id.startsWith('bb_')
      if (sport === 'vb' && isBbRanking) continue
      if (sport === 'bb' && !isBbRanking) continue

      const existing = grouped.get(r.league) ?? []
      existing.push(r)
      grouped.set(r.league, existing)
    }

    // For basketball: only show leagues that contain at least one KSCW team
    if (sport === 'bb' || sport === 'all') {
      for (const [league, rows] of grouped) {
        const isBbLeague = rows.some((r) => r.team_id.startsWith('bb_'))
        if (isBbLeague && !rows.some((r) => kscwTeams.has(r.team_id))) {
          grouped.delete(league)
        }
      }
    }

    if (effectiveTeams.length === 0) return grouped

    // Filter to leagues containing a selected team
    const filtered = new Map<string, Ranking[]>()
    for (const [league, rows] of grouped) {
      if (rows.some((r) => selectedSvIds.has(r.team_id))) {
        filtered.set(league, rows)
      }
    }
    return filtered
  }, [allRankings, effectiveTeams.length, selectedSvIds, sport, kscwTeams])

  // Games tabs render from games + the active-teams map (name→id) + auth team
  // context — gate on ALL of them so cards never pop in over a half-built view.
  // Rankings/scoreboard keep their own loading flag.
  const gamesGateLoading = gamesLoading || allTeamsLoading || teamsLoading
  const isLoading = (activeTab === 'rankings' || activeTab === 'scoreboard') ? rankingsLoading : gamesGateLoading
  const showGames = activeTab !== 'rankings' && activeTab !== 'scoreboard' && !isLoading

  // Report to app boot gate — see usePageReady.tsx.
  //
  // Deliberately NOT plain `isLoading`: on the rankings/scoreboard tabs that
  // narrows to `rankingsLoading` alone, so the page revealed while the team
  // scaffolding (`allTeamsLoading` / `teamsLoading`) was still in flight and
  // the team filter bar popped in afterwards. The team scope is chrome for
  // every tab, so it always gates; the tab's own data gates on top.
  useReportPageLoading(allTeamsLoading || teamsLoading || isLoading)
  // games.id → the hall board's running score, so a game being played reads as live here.
  const liveScores = useLiveGameScores()

  // Shared renderer for the upcoming (card grid) and results (compact list)
  // tabs — both split games into league vs Cup sections and render GameCard.
  const renderGameSections = (variant: 'card' | 'compact') => {
    const leagueGames = shownGames.filter((g) => !isCupGame(g.league))
    const cupGames = shownGames.filter((g) => isCupGame(g.league))
    const showHeadings = leagueGames.length > 0 && cupGames.length > 0
    const sections: Array<{ key: 'league' | 'cup'; label: string; items: typeof games }> = []
    if (leagueGames.length > 0) sections.push({ key: 'league', label: t('sectionLeague'), items: leagueGames })
    if (cupGames.length > 0) sections.push({ key: 'cup', label: t('sectionCup'), items: cupGames })
    // Upcoming: the section holding the next game comes first. A fixed league-then-Cup
    // order buried tonight's cup game under weeks of league fixtures (2026-09-22, D1
    // coach could not find the game to show IDs; Home, which is date-sorted, had it).
    if (variant === 'card') {
      const firstKickoff = (items: typeof games) => `${items[0].date ?? ''} ${items[0].time ?? ''}`
      sections.sort((a, b) => firstKickoff(a.items).localeCompare(firstKickoff(b.items)))
    }
    return sections.map((section) => (
      <div key={section.key} className="mb-6 last:mb-0">
        {showHeadings && (
          <h2 className={variant === 'compact'
            ? 'mb-2 text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground md:text-center'
            : 'mb-3 text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground'}>
            {section.label}
          </h2>
        )}
        {variant === 'compact' ? (
          // A RowList of ActivityRows, not the old md:w-fit subgrid: its `auto`
          // names column sized to the longest team name, so names never
          // truncated/wrapped and the list outgrew the page. Rows now align on
          // the fixed rail and a minmax(0,1fr) names track (TeamPair).
          <RowList className="rounded-2xl border border-hairline bg-card px-1 shadow-card md:mx-auto md:max-w-3xl">
            {section.items.map((g) => (
              <GameCard
                key={g.id}
                game={g}
                onClick={openOrPick}
                onOpenRoster={setRosterGame}
                onEdit={handleEdit}
                variant="compact"
                participations={participationsByGame.get(g.id)}
                myParticipation={myParticipationByGame.get(g.id)}
                warnings={warningsByGame.get(g.id)}
                live={liveScores[g.id]}
              />
            ))}
          </RowList>
        ) : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {section.items.map((g) => (
              <GameCard
                key={g.id}
                game={g}
                onClick={openOrPick}
                onOpenRoster={setRosterGame}
                onEdit={handleEdit}
                participations={participationsByGame.get(g.id)}
                myParticipation={myParticipationByGame.get(g.id)}
                warnings={warningsByGame.get(g.id)}
                onParticipationSaved={refetchCombined}
                live={liveScores[g.id]}
              />
            ))}
          </div>
        )}
      </div>
    ))
  }

  return (
    <BulkRsvpContext.Provider value={bulk}>
    <div className="min-w-0">
      <div className="flex items-center gap-2">
        <h1 className="text-xl font-bold tracking-tight text-foreground sm:text-2xl">{t('title')}</h1>
        <GuideHelpButton />
        <BulkRsvpToggle className="ml-auto" />
      </div>

      {/* Renders nothing unless the hall scoreboard is mid-match. */}
      <div className="mt-4">
        <LiveNowBanner />
      </div>

      <div className="mt-6 space-y-4">
        {showSportToggle && (
          <div className="flex items-center gap-4">
            <SportToggle value={sport} onChange={setSport} />
          </div>
        )}
        <div>
          <TeamFilterBar teams={allTeams} selected={selectedTeams} onChange={setSelectedTeams} sport={sport} limitToTeams={effectiveIsAdmin || effectiveIsVorstand || !user ? undefined : allUserTeamNames} singleSelect={activeTab === 'dashboard'} />
        </div>
        <div>
          <GameTabs activeTab={activeTab} onChange={(tab) => { setActiveTab(tab); setShowAll(false) }} tabs={visibleTabs} />
        </div>
        {(activeTab === 'upcoming' || activeTab === 'results') && (
          <SearchField className="max-w-md" value={query} onChange={onSearch} placeholder={t('searchPlaceholder')} />
        )}
      </div>

      <div className="mt-6">
        {isLoading && null}

        {/* Upcoming: card grid, split by league vs Cup */}
        {showGames && activeTab === 'upcoming' && (
          <>
            {shownGames.length === 0 ? (
              <EmptyState tab={activeTab} searching={searching} />
            ) : (
              <>
                {renderGameSections('card')}
                {!showAll && fetchedGames.length >= INITIAL_LIMIT && (
                  <Button type="button" variant="outline" onClick={() => setShowAll(true)} className="mt-4 w-full">
                    {t('showMore')}
                  </Button>
                )}
              </>
            )}
            {shownPastGames.length > 0 && (
              <div className="mt-10">
                <div className="mb-3 flex items-center gap-3">
                  <h2 className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">{t('sectionPast')}</h2>
                  <div className="h-px flex-1 bg-border" />
                </div>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {shownPastGames.map((g) => (
                    <GameCard key={g.id} game={g} onClick={setSelectedGame} onEdit={handleEdit} past live={liveScores[g.id]} />
                  ))}
                </div>
                {!showAllPast && pastGames.length >= INITIAL_LIMIT && (
                  <Button type="button" variant="outline" onClick={() => setShowAllPast(true)} className="mt-4 w-full">
                    {t('showMore')}
                  </Button>
                )}
              </div>
            )}
          </>
        )}

        {/* Results: compact list, split by league vs Cup */}
        {showGames && activeTab === 'results' && (
          <>
            {shownGames.length === 0 ? (
              <EmptyState tab={activeTab} searching={searching} />
            ) : (
              <>
                {renderGameSections('compact')}
                {!showAll && fetchedGames.length >= INITIAL_LIMIT && (
                  <Button type="button" variant="outline" onClick={() => setShowAll(true)} className="mt-4 w-full">
                    {t('showMore')}
                  </Button>
                )}
              </>
            )}
          </>
        )}

        {/* Rankings */}
        {activeTab === 'rankings' && !rankingsLoading && (
          <>
            <div className="mb-4 flex items-center gap-2">
              <span className="text-sm font-medium text-foreground/85">{t('season')}</span>
              <Select value={selectedRankSeason} onValueChange={setRankSeason}>
                <SelectTrigger className="min-h-[44px] w-[160px]" aria-label={t('season')}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {rankSeasonOptions.map((s) => (
                    <SelectItem key={s} value={s}>{formatSeasonLong(s)}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {allRankings.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-input px-6 py-12 text-center">
                <Trophy className="mx-auto mb-3 h-10 w-10 text-muted-foreground/50" />
                <p className="text-sm font-medium text-foreground/85">{formatSeasonLong(selectedRankSeason)}</p>
                <p className="mx-auto mt-1 max-w-xs text-sm text-muted-foreground">{t('rankingsUpcoming')}</p>
              </div>
            ) : leagueGroups.size === 0 ? (
              <EmptyState tab="rankings" />
            ) : (
              <div className="grid gap-6 lg:grid-cols-2">
                {[...leagueGroups.entries()].map(([league, rows]) => (
                  <RankingsTable key={league} league={league} rankings={rows} provisionalGames={provisionalGames} focusTeamIds={selectedSvIds} />
                ))}
              </div>
            )}
          </>
        )}

        {/* Scoreboard */}
        {activeTab === 'scoreboard' && !rankingsLoading && (
          <KscwScoreboard rankings={allRankings} />
        )}

        {/* Coach Dashboard */}
        {activeTab === 'dashboard' && (
          <GameCoachDashboard teamId={dashboardTeamId} />
        )}
      </div>

      <GameDetailModal
        game={modalGame}
        onClose={() => {
          if (selectedGame) setSelectedGame(null)
          else navigate('/games', { replace: true })
        }}
        // A deep-linked game is usually absent from this page's participation
        // map (different tab, filtered-out team), so the modal falls back to its
        // own fetch rather than rendering an empty roster.
        participations={modalGame ? participationsByGame.get(modalGame.id) : undefined}
        onDelete={canDeleteModalGame ? () => {
          const id = modalGame.id
          if (selectedGame) setSelectedGame(null)
          else navigate('/games', { replace: true })
          setDeletingGameId(id)
        } : undefined}
      />

      <ParticipationRosterModal
        open={rosterGame !== null}
        onClose={() => setRosterGame(null)}
        activityType="game"
        activityId={rosterGame?.id ?? ''}
        activityDate={rosterGame?.date ?? ''}
        teamIds={rosterGame ? [String(typeof rosterGame.kscw_team === 'object' ? (rosterGame.kscw_team as Team).id : rosterGame.kscw_team)] : []}
        title={t('participation')}
        activityKind={rosterGame ? `${rosterGame.home_team ?? ''} vs ${rosterGame.away_team ?? ''}`.trim() : undefined}
      />

      <ConfirmDialog
        open={deletingGameId !== null}
        onClose={() => setDeletingGameId(null)}
        onConfirm={confirmDelete}
        title={t('deleteGame')}
        message={t('deleteConfirm')}
        confirmLabel={t('deleteGame')}
        danger
      />
      <BulkRsvpBar />
    </div>
    </BulkRsvpContext.Provider>
  )
}

const tabIcons: Record<string, React.ReactNode> = {
  upcoming: <Calendar className="h-10 w-10" />,
  results: <Trophy className="h-10 w-10" />,
  rankings: <BarChart3 className="h-10 w-10" />,
  scoreboard: <LayoutGrid className="h-10 w-10" />,
  dashboard: <BarChart3 className="h-10 w-10" />,
}

function EmptyState({ tab, searching = false }: { tab: string; searching?: boolean }) {
  const { t } = useTranslation('games')
  if (searching) return <SharedEmptyState icon={tabIcons[tab]} title={t('common:noResults')} />

  const messages: Record<string, string> = {
    upcoming: t('noUpcoming'),
    results: t('noResults'),
    rankings: t('noRankings'),
    scoreboard: t('noScoreboard'),
  }

  return (
    <SharedEmptyState
      icon={tabIcons[tab]}
      title={messages[tab] ?? t('common:noData')}
      description={t('common:tryAdjustingFilter')}
    />
  )
}
