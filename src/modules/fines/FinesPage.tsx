import { Fragment, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'
import { ChevronDown, Gavel, Search } from 'lucide-react'
import { useAuth } from '../../hooks/useAuth'
import { useAdminMode } from '../../hooks/useAdminMode'
import { useCollection } from '../../lib/query'
import { useRealtime } from '../../hooks/useRealtime'
import { useFines, formatFineAmount, fineRef, parseFineRef } from '../../hooks/useFines'
import { updateRecord } from '../../lib/api'
import { formatDateTimeCompactZurich } from '../../utils/dateHelpers'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import IconButton from '../../components/IconButton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import EmptyState from '../../components/EmptyState'
import TabBar from '../../components/TabBar'
import { useReportPageLoading } from '../../hooks/usePageReady'
import WaiveFineModal from './WaiveFineModal'
import IssueFineModal from './IssueFineModal'
import IssueFinePickerModal, { type FinePickSelection } from './IssueFinePickerModal'
import type { Fine, FineStatus, Member, Team } from '../../types'

type Scope = 'mine' | 'team'

const STATUSES: Array<{ key: FineStatus | 'all'; tKey: string }> = [
  { key: 'all', tKey: 'filterAll' },
  { key: 'open', tKey: 'statusOpen' },
  { key: 'paid', tKey: 'statusPaid' },
  { key: 'waived', tKey: 'statusWaived' },
]

function StatusBadge({ status }: { status: FineStatus }) {
  const cls =
    status === 'open' ? 'bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-300'
    : status === 'paid' ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-300'
    : 'bg-muted text-muted-foreground'
  const { t } = useTranslation('fines')
  const label =
    status === 'open' ? t('statusOpen')
    : status === 'paid' ? t('statusPaid')
    : t('statusWaived')
  return <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-medium ${cls}`}>{label}</span>
}

function categoryLabelKey(c: string): string {
  return `category${c.charAt(0).toUpperCase()}${c.slice(1).replace(/_(.)/g, (_, ch) => ch.toUpperCase())}`
}

export default function FinesPage() {
  const { t } = useTranslation(['fines', 'common'])
  const { user, coachTeamIds, memberTeamIds } = useAuth()
  const { effectiveIsAdmin, effectiveIsVorstand, effectiveIsCoach } = useAdminMode()
  // ⚠ Not `useAuth().isCoach` — that one is `coachTeamIds.length > 0 ||
  // isGlobalAdmin`, mode-blind, so a global admin with the toggle OFF still got
  // the "Issue fine" button and the team-first default (2026-09-15).
  // effectiveIsCoach is the real coach/TR check plus admin ONLY in admin mode.
  const isLeader = effectiveIsCoach || effectiveIsAdmin || effectiveIsVorstand
  const isBoard = effectiveIsAdmin || effectiveIsVorstand

  // The scope lives in the URL (`?scope=mine|team`) so the home card and the
  // Team finance page can deep-link straight into one view; the toggle itself
  // is visible to everyone since migration 350 gave every roster member team
  // fines to look at. Fallback: leaders open on their teams, members on their own.
  const [params, setParams] = useSearchParams()
  const scopeParam = params.get('scope')
  const scope: Scope = scopeParam === 'mine' || scopeParam === 'team' ? scopeParam : (isLeader ? 'team' : 'mine')
  const setScope = (next: Scope) => {
    const p = new URLSearchParams(params)
    p.set('scope', next)
    setParams(p, { replace: true })
  }
  const [statusFilter, setStatusFilter] = useState<FineStatus | 'all'>('open')
  const [teamFilter, setTeamFilter] = useState<string | 'all'>('all')
  // Search: a payment reference (F-56) looks the fine up by id across every
  // status and team, so a paid one is found too; anything else filters the
  // loaded list by member, team or reason.
  const [search, setSearch] = useState('')
  const refId = parseFineRef(search)
  const textQuery = refId == null ? search.trim().toLocaleLowerCase('de-CH') : ''

  const [waiving, setWaiving] = useState<Fine | null>(null)
  // Phones: the row whose Mark as paid / Waive buttons are folded open.
  const [openActions, setOpenActions] = useState<string | null>(null)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [issuing, setIssuing] = useState<FinePickSelection | null>(null)

  // Fine query — "My fines" is strictly the member's own rows; "Team" is every
  // fine of a coached/TR team plus the TEAM-level fines (member IS NULL,
  // migration 350) of the teams the member is on; board/admin see all.
  // `userId` is read out of `user` before the memo so the compiler-inferred
  // dependency matches the declared one (a `user?.id` dep infers as `user`).
  const userId = user?.id
  const finesFilter = useMemo<Record<string, unknown> | undefined>(() => {
    const filters: Record<string, unknown>[] = []
    if (scope === 'mine') {
      if (!userId) return { id: { _eq: -1 } }
      filters.push({ member: { _eq: userId } })
    } else if (!isBoard) {
      // Single-level `_in` filters only — a deep M2M walk here would collide
      // with the policy's own walk and silently return [] (CLAUDE.md).
      const branches: Record<string, unknown>[] = []
      if (coachTeamIds.length) branches.push({ team: { _in: coachTeamIds } })
      if (memberTeamIds.length) branches.push({ _and: [{ member: { _null: true } }, { team: { _in: memberTeamIds } }] })
      if (branches.length === 0) return { id: { _eq: -1 } }
      filters.push(branches.length === 1 ? branches[0] : { _or: branches })
    }
    if (refId != null) {
      filters.push({ id: { _eq: refId } })
    } else {
      if (statusFilter !== 'all') filters.push({ status: { _eq: statusFilter } })
      if (scope === 'team' && teamFilter !== 'all') filters.push({ team: { _eq: teamFilter } })
    }
    if (filters.length === 0) return undefined
    if (filters.length === 1) return filters[0]
    return { _and: filters }
  }, [scope, isBoard, userId, coachTeamIds, memberTeamIds, statusFilter, teamFilter, refId])

  const { data: finesRaw, refetch, isLoading } = useFines({ filter: finesFilter })
  const fines = finesRaw ?? []

  useRealtime('fines', () => refetch())

  // Resolve member + team names. Members can only see own fines so the
  // visible set is tiny; leaders may see hundreds — keep this lean by fetching
  // only the IDs the table needs.
  const memberIds = [...new Set(fines.filter((f) => f.member != null).map((f) => String(f.member)))]
  const teamIds = [...new Set(fines.map((f) => String(f.team)))]
  const { data: membersRaw, isLoading: membersLoading } = useCollection<Member>('members', {
    filter: memberIds.length ? { id: { _in: memberIds } } : undefined,
    fields: ['id', 'first_name', 'last_name', 'nickname'],
    enabled: memberIds.length > 0,
    all: true,
  })
  const { data: teamsRaw, isLoading: teamsLoading } = useCollection<Team>('teams', {
    filter: teamIds.length ? { id: { _in: teamIds } } : undefined,
    fields: ['id', 'name'],
    enabled: teamIds.length > 0,
    all: true,
  })

  // Wait for ALL primary data before rendering the table: fines, plus the
  // chained members + teams lookups that feed the table cells + leader team
  // picker. Disabled (enabled:false) queries report isLoading=false, so OR-ing
  // is safe — they never hang the gate.
  const pageLoading = isLoading || membersLoading || teamsLoading

  // Report to app boot gate — see usePageReady.tsx
  useReportPageLoading(pageLoading)

  const memberMap = useMemo(() => new Map((membersRaw ?? []).map((m) => [String(m.id), m])), [membersRaw])
  const teamMap = useMemo(() => new Map((teamsRaw ?? []).map((tm) => [String(tm.id), tm])), [teamsRaw])

  // A text search narrows the loaded list (the reference search already
  // narrowed the query itself).
  const shown = textQuery
    ? fines.filter((f) => {
      const m = memberMap.get(String(f.member))
      const hay = [
        m ? `${m.last_name ?? ''} ${m.first_name ?? ''} ${m.nickname ?? ''}` : '',
        (teamMap.get(String(f.team))?.name as string) ?? '',
        f.reason ?? '',
        t(`fines:${categoryLabelKey(f.category)}`),
      ].join(' ').toLocaleLowerCase('de-CH')
      return hay.includes(textQuery)
    })
    : fines
  const searching = refId != null || !!textQuery

  // Leader-only team picker
  const leaderTeams = (teamsRaw ?? []).filter((tm) => coachTeamIds.includes(String(tm.id)))
  const canManageTeam = (teamId: string | number): boolean => {
    if (effectiveIsAdmin || effectiveIsVorstand) return true
    return coachTeamIds.includes(String(teamId))
  }

  // Teams the leader may ISSUE a fine for: their coached/TR teams, or every
  // active team for admins/Vorstand. Separate from `leaderTeams` above, which
  // only lists teams that already have fines (so it can't seed a new fine).
  const issueTeamsFilter = useMemo<Record<string, unknown>>(
    () =>
      effectiveIsAdmin || effectiveIsVorstand
        ? { active: { _eq: true } }
        : coachTeamIds.length ? { id: { _in: coachTeamIds } } : { id: { _eq: -1 } },
    [effectiveIsAdmin, effectiveIsVorstand, coachTeamIds],
  )
  const { data: issueTeamsRaw } = useCollection<Team>('teams', {
    filter: issueTeamsFilter,
    // `sport` feeds the picker's per-sport <optgroup>s.
    fields: ['id', 'name', 'sport'],
    enabled: isLeader,
    all: true,
  })
  const issueTeams = useMemo(
    () => [...(issueTeamsRaw ?? [])].sort((a, b) => String(a.name).localeCompare(String(b.name))),
    [issueTeamsRaw],
  )

  // Totals strip (for the active filter)
  const total = shown.reduce((acc, f) => acc + (Number(f.amount) || 0), 0)
  // The "outstanding" strip is the member's PERSONAL balance — a team fine is
  // owed by the Teamkasse and must never inflate it (migration 350).
  const openOnly = fines.filter((f) => f.status === 'open' && f.member != null)
  const openTotal = openOnly.reduce((acc, f) => acc + (Number(f.amount) || 0), 0)

  async function handleMarkPaid(fine: Fine) {
    try {
      await updateRecord<Fine>('fines', fine.id, {
        status: 'paid',
        paid_at: new Date().toISOString(),
      })
      toast.success(t('fines:markPaidSuccess'))
      refetch()
    } catch (err) {
      console.error('mark-paid failed', err)
      toast.error(err instanceof Error ? err.message : String(err))
    }
  }

  return (
    <div className="mx-auto max-w-6xl space-y-4 px-4 py-6">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <h1 className="flex items-center gap-2 text-xl font-bold tracking-tight text-foreground sm:text-2xl">
            <Gavel className="h-6 w-6 shrink-0 text-amber-600 dark:text-amber-500" />
            {t('fines:title')}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">{t('fines:subtitle')}</p>
        </div>
        {isLeader && (
          <Button onClick={() => setPickerOpen(true)} className="shrink-0 gap-1.5">
            <Gavel className="h-4 w-4" />
            {t('fines:issueFine')}
          </Button>
        )}
      </div>

      {/* Member outstanding strip */}
      {scope === 'mine' && openOnly.length > 0 && !searching && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm dark:border-amber-900/60 dark:bg-amber-950/40">
          <div className="font-medium tabular-nums text-amber-900 dark:text-amber-200">
            {t('fines:outstanding', { amount: formatFineAmount(openTotal) })}
          </div>
          <div className="text-xs text-amber-700 dark:text-amber-300">
            {t('fines:outstandingCount', { count: openOnly.length })}
          </div>
          <div className="mt-1 text-xs text-amber-700 dark:text-amber-300">
            {t('fines:refHint', { ref: fineRef(openOnly[0].id) })}
          </div>
        </div>
      )}

      {/* Scope toggle — everyone: a plain member's "Team" view is the Teamkasse's fines */}
      <TabBar<Scope>
        tabs={[{ key: 'team', label: t('fines:filterTeam') }, { key: 'mine', label: t('fines:filterMine') }]}
        active={scope}
        onChange={setScope}
      />

      {/* Search: a payment reference (F-56) or a name */}
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={t('fines:searchPlaceholder')}
          aria-label={t('fines:searchPlaceholder')}
          className="h-11 w-full rounded-lg border border-input bg-card pl-9 pr-3 text-sm text-foreground placeholder:text-muted-foreground dark:bg-gray-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:h-9"
        />
      </div>
      {refId != null && (
        <p className="-mt-2 text-xs text-muted-foreground">{t('fines:searchRefHint', { ref: fineRef(refId) })}</p>
      )}

      {/* Status + team filters (a reference search looks past both) */}
      <div className="flex flex-wrap items-center gap-2">
        <select
          disabled={refId != null}
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as FineStatus | 'all')}
          className="h-11 sm:h-9 rounded-lg border border-input bg-card px-3 text-sm text-foreground dark:bg-gray-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
        >
          {STATUSES.map((s) => (
            <option key={s.key} value={s.key}>{t(`fines:${s.tKey}`)}</option>
          ))}
        </select>

        {scope === 'team' && leaderTeams.length > 0 && (
          <select
            disabled={refId != null}
            value={teamFilter}
            onChange={(e) => setTeamFilter(e.target.value)}
            className="h-11 sm:h-9 rounded-lg border border-input bg-card px-3 text-sm text-foreground dark:bg-gray-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
          >
            <option value="all">{t('fines:filterAll')}</option>
            {/* Grouped by sport (CLAUDE.md → team pickers): someone coaching in both
                sports can't tell "Herren 2" apart by name alone. */}
            {(['volleyball', 'basketball', 'other'] as const).map((sport) => {
              const list = leaderTeams.filter((tm) => (tm.sport === 'volleyball' || tm.sport === 'basketball' ? tm.sport : 'other') === sport)
              return list.length === 0 ? null : (
                <optgroup key={sport} label={t(`common:${sport}`)}>
                  {list.map((tm) => (
                    <option key={tm.id} value={String(tm.id)}>{tm.name as string}</option>
                  ))}
                </optgroup>
              )
            })}
          </select>
        )}

        <div className="ml-auto shrink-0 text-xs tabular-nums text-muted-foreground">
          {shown.length > 0 ? `${shown.length} · ${formatFineAmount(total)}` : null}
        </div>
      </div>

      {/* Loading spinner, then table or empty state */}
      <div className={!pageLoading && shown.length > 0 ? 'overflow-hidden rounded-2xl border border-hairline bg-card shadow-card' : undefined}>
      {pageLoading ? null : shown.length === 0 && searching ? (
        <EmptyState
          icon={<Search className="h-10 w-10" />}
          title={t('fines:searchEmpty', { query: search.trim() })}
        />
      ) : shown.length === 0 ? (
        <EmptyState
          icon={<Gavel className="h-10 w-10" />}
          title={scope === 'mine' ? t('fines:emptyMember') : isBoard ? t('fines:empty') : t('fines:emptyTeam')}
        />
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              {scope === 'team' && <TableHead>{t('fines:colMember')}</TableHead>}
              <TableHead className="hidden sm:table-cell">{t('fines:colTeam')}</TableHead>
              <TableHead>{t('fines:colCategory')}</TableHead>
              {/* Phones: the heading carries the currency so the cells can drop it. */}
              <TableHead className="text-right">
                <span className="sm:hidden">CHF</span>
                <span className="hidden sm:inline">{t('fines:colAmount')}</span>
              </TableHead>
              <TableHead className="hidden sm:table-cell">{t('fines:colStatus')}</TableHead>
              <TableHead className="hidden md:table-cell">{t('fines:colIssued')}</TableHead>
              <TableHead className="hidden lg:table-cell">{t('fines:colReason')}</TableHead>
              {isLeader && (
                <TableHead className="w-11 px-0.5 sm:w-auto sm:px-2.5">
                  <span className="sr-only sm:not-sr-only">{t('fines:colActions')}</span>
                </TableHead>
              )}
            </TableRow>
          </TableHeader>
          <TableBody>
            {shown.map((f) => {
              const m = memberMap.get(String(f.member))
              const tm = teamMap.get(String(f.team))
              const memberName = f.member == null
                ? t('fines:teamFineRow')
                : m ? `${m.last_name ?? ''} ${m.nickname || m.first_name || ''}`.trim() : `#${f.member}`
              const teamName = (tm?.name as string) ?? `Team ${f.team}`
              return (
                <Fragment key={f.id}>
                <TableRow className="min-h-[44px]">
                  {scope === 'team' && (
                    <TableCell className={`font-medium whitespace-normal wrap-anywhere sm:wrap-break-word ${f.member == null ? 'italic text-amber-700 dark:text-amber-400' : ''}`}>
                      {memberName}
                      {/* The team column is hidden on phones — a Teamkasse row still has to say WHICH team. */}
                      <span className="block text-xs font-normal not-italic text-muted-foreground sm:hidden">{teamName}</span>
                    </TableCell>
                  )}
                  {/* Hidden on phones in BOTH scopes, like its header. On "My fines" it
                      used to stay visible under a hidden header, so every value sat one
                      column right of its title and the row scrolled sideways (08.11.2026). */}
                  <TableCell className="hidden text-xs text-muted-foreground sm:table-cell">
                    {teamName}
                    {scope === 'mine' && f.member == null && (
                      <span className="ml-1 inline-block whitespace-nowrap rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-800 dark:bg-amber-900/30 dark:text-amber-300">
                        {t('fines:teamFineRow')}
                      </span>
                    )}
                  </TableCell>
                  <TableCell className="text-sm">
                    {t(`fines:${categoryLabelKey(f.category)}`)}
                    {/* Payment reference; on "My fines" on a phone the team rides along. */}
                    <span className="block text-xs text-muted-foreground">
                      {scope === 'mine' && (
                        <span className="sm:hidden">
                          {teamName}
                          {f.member == null && ` · ${t('fines:teamFineRow')}`}
                          {' · '}
                        </span>
                      )}
                      <span className="font-mono" title={t('fines:refTitle')}>{fineRef(f.id)}</span>
                      {/* Phones: the Issued column is hidden, so the date rides here. */}
                      <span className="block whitespace-nowrap tabular-nums md:hidden">{formatDateTimeCompactZurich(f.issued_at)}</span>
                    </span>
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-right font-medium tabular-nums">
                    <span className="sm:hidden">
                      {(f.currency ?? 'CHF') === 'CHF' ? Number(f.amount).toFixed(2) : formatFineAmount(f.amount, f.currency)}
                    </span>
                    <span className="hidden sm:inline">{formatFineAmount(f.amount, f.currency)}</span>
                    {/* Phones: the status rides under the amount, so the actions fit. */}
                    <span className="mt-1 block sm:hidden"><StatusBadge status={f.status} /></span>
                  </TableCell>
                  <TableCell className="hidden sm:table-cell"><StatusBadge status={f.status} /></TableCell>
                  <TableCell className="hidden md:table-cell text-xs text-muted-foreground">
                    {formatDateTimeCompactZurich(f.issued_at)}
                  </TableCell>
                  <TableCell className="hidden lg:table-cell text-xs text-muted-foreground max-w-xs truncate" title={f.reason ?? undefined}>
                    {f.reason ?? '—'}
                  </TableCell>
                  {isLeader && (
                    <TableCell className="px-0.5 text-right sm:px-2.5 sm:text-left">
                      {canManageTeam(f.team) && f.status === 'open' && (
                        <>
                          {/* Phones: one chevron; the two actions open in a row beneath. */}
                          <IconButton
                            variant="ghost"
                            label={t('fines:colActions')}
                            aria-expanded={openActions === f.id}
                            onClick={() => setOpenActions((cur) => (cur === f.id ? null : f.id))}
                            className="sm:hidden"
                          >
                            <ChevronDown className={`transition-transform ${openActions === f.id ? 'rotate-180' : ''}`} />
                          </IconButton>
                          <div className="hidden gap-1 sm:flex">
                            <Button size="sm" variant="outline" onClick={() => handleMarkPaid(f)}>
                              {t('fines:markPaid')}
                            </Button>
                            <Button size="sm" variant="ghost" onClick={() => setWaiving(f)}>
                              {t('fines:waive')}
                            </Button>
                          </div>
                        </>
                      )}
                    </TableCell>
                  )}
                </TableRow>
                {isLeader && openActions === f.id && canManageTeam(f.team) && f.status === 'open' && (
                  <TableRow className="sm:hidden">
                    <TableCell colSpan={9} className="bg-surface-sunken">
                      <div className="flex flex-wrap gap-2">
                        <Button size="sm" variant="outline" className="h-auto min-h-9 min-w-0 flex-1 whitespace-normal py-1.5" onClick={() => { setOpenActions(null); void handleMarkPaid(f) }}>
                          {t('fines:markPaid')}
                        </Button>
                        <Button size="sm" variant="ghost" className="h-auto min-h-9 min-w-0 flex-1 whitespace-normal py-1.5" onClick={() => { setOpenActions(null); setWaiving(f) }}>
                          {t('fines:waive')}
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                )}
                </Fragment>
              )
            })}
          </TableBody>
        </Table>
      )}
      </div>

      {waiving && (
        <WaiveFineModal
          open={!!waiving}
          onClose={() => setWaiving(null)}
          fine={waiving}
          onSuccess={() => refetch()}
        />
      )}

      {isLeader && pickerOpen && (
        <IssueFinePickerModal
          open
          onClose={() => setPickerOpen(false)}
          teams={issueTeams}
          onPicked={(sel) => { setPickerOpen(false); setIssuing(sel) }}
        />
      )}
      {issuing && (
        <IssueFineModal
          open
          onClose={() => setIssuing(null)}
          memberId={issuing.memberId}
          memberName={issuing.memberName}
          teamId={issuing.teamId}
          teamName={issuing.teamName}
          category="custom"
          onSuccess={() => { setIssuing(null); refetch() }}
        />
      )}
    </div>
  )
}
