import { useState, useCallback, useEffect } from 'react'
import { kscwApi } from '../../lib/api'
import { useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import {
  ScrollText, RefreshCcw, ChevronDown, ChevronRight,
  Search, X, ChevronLeft, ChevronsLeft, ChevronsRight,
  AlertCircle, Info, AlertTriangle,
} from 'lucide-react'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../../components/ui/table'
import DatePicker from '@/components/ui/DatePicker'
import { Button } from '@/components/ui/button'
import IconButton from '@/components/IconButton'
import { useReportPageLoading } from '../../hooks/usePageReady'

interface AuditEntry {
  ts: string
  level: 'info' | 'warn' | 'error'
  action: string
  collection: string
  record_id: string
  actor: string
  details: Record<string, unknown>
}

interface AuditResponse {
  items: AuditEntry[]
  total: number
  page: number
  perPage: number
  totalPages: number
  collections: string[]
}

interface AuditStats {
  today_events: number
  today_errors: number
  archive_days: number
}

interface AuditFilters {
  collection: string
  action: string
  level: string
  actor: string
  recordId: string
  search: string
  from: string
  to: string
}

const ACTIONS = ['create', 'update', 'delete', 'auth', 'system', 'error']
const LEVELS = ['info', 'warn', 'error']

function levelIcon(level: string) {
  switch (level) {
    case 'error':
      return <AlertCircle className="h-3.5 w-3.5 text-red-500" />
    case 'warn':
      return <AlertTriangle className="h-3.5 w-3.5 text-amber-500" />
    default:
      return <Info className="h-3.5 w-3.5 text-blue-400" />
  }
}

function actionBadge(action: string) {
  const colors: Record<string, string> = {
    create: 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400',
    update: 'bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400',
    delete: 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400',
    auth: 'bg-purple-100 text-purple-700 dark:bg-purple-900/30 dark:text-purple-400',
    system: 'bg-muted text-foreground/85',
    error: 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400',
  }
  return colors[action] || colors.system
}

function formatTs(ts: string) {
  try {
    const d = new Date(ts)
    // Swiss-format dd.mm.yyyy + 24h HH:MM:SS regardless of user locale.
    // See CLAUDE.md → Time & Date Formatting.
    return d.toLocaleString('de-CH', {
      day: '2-digit', month: '2-digit', year: 'numeric',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
      hour12: false,
    })
  } catch {
    return ts
  }
}

function DiffView({ changes }: { changes: Record<string, { old: unknown; new: unknown }> }) {
  const { t } = useTranslation('admin')
  // Only what actually changed: entries whose value is identical are dropped.
  const changed = Object.entries(changes).filter(([, c]) => JSON.stringify(c?.old) !== JSON.stringify(c?.new))
  if (changed.length === 0) return <p className="text-xs text-muted-foreground">{t('auditNoFieldChanges')}</p>
  return (
    <div className="space-y-1">
      {changed.map(([field, c]) => (
        <div key={field} className="text-xs">
          <span className="font-medium text-muted-foreground">{field}:</span>
          <span className="ml-2 text-red-500 line-through">{JSON.stringify(c?.old)}</span>
          <span className="ml-2 text-green-600">{JSON.stringify(c?.new)}</span>
        </div>
      ))}
    </div>
  )
}

function AuditRow({ entry, onFilterCollection, onFilterActor, onFilterRecord }: {
  entry: AuditEntry
  onFilterCollection: (c: string) => void
  onFilterActor: (a: string) => void
  onFilterRecord: (r: string) => void
}) {
  const [expanded, setExpanded] = useState(false)
  const hasDetails = Object.keys(entry.details).length > 0

  return (
    <>
      <TableRow
        onClick={() => hasDetails && setExpanded(!expanded)}
        className={`border-border/60 ${hasDetails ? 'cursor-pointer' : 'cursor-default'}`}
      >
        <TableCell className="w-6 px-1">
          {hasDetails
            ? expanded
              ? <ChevronDown className="h-3 w-3 text-muted-foreground/80" />
              : <ChevronRight className="h-3 w-3 text-muted-foreground/80" />
            : null}
        </TableCell>
        <TableCell className="hidden sm:table-cell font-mono text-[10px] text-muted-foreground/80">
          {formatTs(entry.ts)}
        </TableCell>
        <TableCell className="w-6 px-1">{levelIcon(entry.level)}</TableCell>
        <TableCell>
          <span className={`inline-block rounded-full px-2 py-0.5 text-[10px] font-semibold ${actionBadge(entry.action)}`}>
            {entry.action}
          </span>
        </TableCell>
        <TableCell>
          <button
            onClick={(ev) => { ev.stopPropagation(); onFilterCollection(entry.collection) }}
            className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground hover:bg-stone-200 dark:hover:bg-gray-600"
          >
            {entry.collection}
          </button>
        </TableCell>
        <TableCell className="hidden md:table-cell">
          {entry.record_id && (
            <button
              onClick={(ev) => { ev.stopPropagation(); onFilterRecord(entry.record_id) }}
              className="font-mono text-[10px] text-muted-foreground/80 hover:text-primary dark:hover:text-brand-300"
              title={entry.record_id}
            >
              {entry.record_id.substring(0, 12)}…
            </button>
          )}
        </TableCell>
        <TableCell className="hidden lg:table-cell text-right">
          {entry.actor && entry.actor !== 'system' ? (
            <button
              onClick={(ev) => { ev.stopPropagation(); onFilterActor(entry.actor) }}
              className="text-xs text-muted-foreground hover:text-primary dark:hover:text-brand-300"
              title={entry.actor}
            >
              {entry.actor}
            </button>
          ) : (
            <span className="text-[10px] text-muted-foreground/80">system</span>
          )}
        </TableCell>
      </TableRow>
      {expanded && hasDetails && (
        <TableRow className="border-border/60 bg-surface-sunken/50 hover:bg-surface-sunken/50">
          <TableCell colSpan={7} className="whitespace-normal px-8 py-2">
            {entry.details.changes ? (
              <DiffView changes={entry.details.changes as Record<string, { old: unknown; new: unknown }>} />
            ) : (
              <pre className="whitespace-pre-wrap text-[10px] text-muted-foreground">
                {JSON.stringify(entry.details, null, 2)}
              </pre>
            )}
          </TableCell>
        </TableRow>
      )}
    </>
  )
}

export default function AuditLogPage() {
  const { t } = useTranslation('admin')
  const [searchParams, setSearchParams] = useSearchParams()

  // Filters (initialized from URL params for cross-linking)
  const [collection, setCollection] = useState(searchParams.get('collection') || '')
  const [action, setAction] = useState(searchParams.get('action') || '')
  const [level, setLevel] = useState(searchParams.get('level') || '')
  const [actor, setActor] = useState(searchParams.get('actor') || '')
  const [recordId, setRecordId] = useState(searchParams.get('record_id') || '')
  const [search, setSearch] = useState(searchParams.get('search') || '')
  const [from, setFrom] = useState(searchParams.get('from') || '')
  const [to, setTo] = useState(searchParams.get('to') || '')

  const [page, setPage] = useState(1)
  // Starts true: the mount effect below immediately fires the initial fetch, and
  // that is exactly what the old effect's synchronous `setLoading(true)` did.
  const [loading, setLoading] = useState(true)
  const [result, setResult] = useState<AuditResponse | null>(null)
  const [stats, setStats] = useState<AuditStats | null>(null)
  const [availableCollections, setAvailableCollections] = useState<string[]>([])

  // Report to the app boot gate — see usePageReady.tsx. Only the very first
  // fetch (before any result exists) should hold the boot spinner; later
  // refetches keep the page visible and use the inline refresh state.
  useReportPageLoading(loading && !result)

  // The request itself. Every state write lives in a promise callback, so this
  // is safe to call straight from an effect.
  const runFetchLogs = useCallback((p: number, f: AuditFilters) => {
    return kscwApi('/admin/audit', {
      method: 'POST',
      body: {
        collection: f.collection, action: f.action, level: f.level, actor: f.actor,
        record_id: f.recordId, search: f.search, from: f.from, to: f.to,
        page: p, per_page: 100,
      },
    }).then(
      (raw) => {
        const res = raw as AuditResponse
        setResult(res)
        setPage(p)
        if (res.collections.length > 0) {
          setAvailableCollections(res.collections)
        }
        setLoading(false)
      },
      (err: unknown) => {
        toast.error(String(err))
        setLoading(false)
      },
    )
  }, [])

  const fetchLogs = useCallback(async (p = 1, override?: Partial<AuditFilters>) => {
    // Merge any explicit overrides over the current state. Callers that mutate a
    // filter and immediately search (filter-link click, clear) MUST pass the new
    // values here — reading them back from state in a deferred closure races the
    // async setState and would search with the previous filter values.
    const f: AuditFilters = { collection, action, level, actor, recordId, search, from, to, ...override }
    setLoading(true)
    await runFetchLogs(p, f)
  }, [collection, action, level, actor, recordId, search, from, to, runFetchLogs])

  const fetchStats = useCallback(() => {
    return kscwApi('/admin/audit/stats', { method: 'GET' }).then(
      (res) => { setStats(res as AuditStats) },
      () => { /* stats are non-critical */ },
    )
  }, [])

  // Initial load. `loading` already starts true (see above), so the effect body
  // performs no synchronous state write — it just fires the two requests with
  // the mount-time filter values (seeded from the URL params), exactly as the
  // old `fetchLogs(1)` closure did.
  useEffect(() => {
    void runFetchLogs(1, { collection, action, level, actor, recordId, search, from, to })
    void fetchStats()
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  function handleSearch(override?: Partial<AuditFilters>) {
    const f: AuditFilters = { collection, action, level, actor, recordId, search, from, to, ...override }
    // Update URL params for bookmarkability
    const params = new URLSearchParams()
    if (f.collection) params.set('collection', f.collection)
    if (f.action) params.set('action', f.action)
    if (f.level) params.set('level', f.level)
    if (f.actor) params.set('actor', f.actor)
    if (f.recordId) params.set('record_id', f.recordId)
    if (f.search) params.set('search', f.search)
    if (f.from) params.set('from', f.from)
    if (f.to) params.set('to', f.to)
    setSearchParams(params, { replace: true })
    fetchLogs(1, override)
  }

  function clearFilters() {
    setCollection('')
    setAction('')
    setLevel('')
    setActor('')
    setRecordId('')
    setSearch('')
    setFrom('')
    setTo('')
    setSearchParams({}, { replace: true })
    // Fetch with the cleared values explicitly — the setState calls above are
    // async, so a deferred fetch that read them back would still see the old ones.
    fetchLogs(1, { collection: '', action: '', level: '', actor: '', recordId: '', search: '', from: '', to: '' })
  }

  function setFilterAndSearch(key: string, value: string) {
    const override: Partial<AuditFilters> = {}
    if (key === 'collection') { setCollection(value); override.collection = value }
    if (key === 'actor') { setActor(value); override.actor = value }
    if (key === 'record_id') { setRecordId(value); override.recordId = value }
    // Search with the new value passed explicitly (state update is async).
    handleSearch(override)
  }

  const hasFilters = collection || action || level || actor || recordId || search || from || to

  return (
    <div className="mx-auto max-w-5xl space-y-4 p-4">
      {/* Header */}
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="flex items-center gap-2 text-xl font-bold tracking-tight text-foreground sm:text-2xl">
            <ScrollText className="h-5 w-5" />
            {t('auditTitle')}
          </h1>
          <p className="text-xs text-muted-foreground">{t('auditDescription')}</p>
        </div>
        <Button
          onClick={() => { fetchLogs(page); fetchStats() }}
          disabled={loading}
          className="shrink-0"
          icon={<RefreshCcw className={loading ? 'animate-spin' : ''} />}
        >
          {t('auditRefresh')}
        </Button>
      </div>

      {/* Stats cards */}
      {stats && (
        <div className="grid grid-cols-3 gap-3">
          <div className="min-w-0 rounded-2xl border border-hairline bg-card px-3 py-2.5 shadow-card">
            <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">{t('auditToday')}</p>
            <p className="text-lg font-bold tabular-nums text-foreground">{stats.today_events}</p>
          </div>
          <div className="min-w-0 rounded-2xl border border-hairline bg-card px-3 py-2.5 shadow-card">
            <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">{t('auditTodayErrors')}</p>
            <p className={`text-lg font-bold tabular-nums ${stats.today_errors > 0 ? 'text-red-500' : 'text-foreground'}`}>
              {stats.today_errors}
            </p>
          </div>
          <div className="min-w-0 rounded-2xl border border-hairline bg-card px-3 py-2.5 shadow-card">
            <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">{t('auditArchiveDays')}</p>
            <p className="text-lg font-bold tabular-nums text-foreground">{stats.archive_days}</p>
          </div>
        </div>
      )}

      {/* Filters */}
      <div className="rounded-2xl border border-hairline bg-card p-3 shadow-card sm:p-4">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <select
            value={collection}
            onChange={(ev) => setCollection(ev.target.value)}
            className="h-11 min-w-0 rounded-lg border border-input bg-card px-2 text-sm sm:h-9 sm:text-xs text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:bg-gray-800"
          >
            <option value="">{t('auditAllCollections')}</option>
            {availableCollections.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>

          <select
            value={action}
            onChange={(ev) => setAction(ev.target.value)}
            className="h-11 min-w-0 rounded-lg border border-input bg-card px-2 text-sm sm:h-9 sm:text-xs text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:bg-gray-800"
          >
            <option value="">{t('auditAllActions')}</option>
            {ACTIONS.map((a) => <option key={a} value={a}>{a}</option>)}
          </select>

          <select
            value={level}
            onChange={(ev) => setLevel(ev.target.value)}
            className="h-11 min-w-0 rounded-lg border border-input bg-card px-2 text-sm sm:h-9 sm:text-xs text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:bg-gray-800"
          >
            <option value="">{t('auditAllLevels')}</option>
            {LEVELS.map((l) => <option key={l} value={l}>{l}</option>)}
          </select>

          <input
            type="text"
            placeholder={t('auditRecordId')}
            value={recordId}
            onChange={(ev) => setRecordId(ev.target.value)}
            className="h-11 min-w-0 rounded-lg border border-input bg-card px-2 text-sm sm:h-9 sm:text-xs text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:bg-input/20 placeholder:text-muted-foreground/70"
          />

          <input
            type="text"
            placeholder={t('auditActorId')}
            value={actor}
            onChange={(ev) => setActor(ev.target.value)}
            className="h-11 min-w-0 rounded-lg border border-input bg-card px-2 text-sm sm:h-9 sm:text-xs text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:bg-input/20 placeholder:text-muted-foreground/70"
          />

          <input
            type="text"
            placeholder={t('auditSearchDetails')}
            value={search}
            onChange={(ev) => setSearch(ev.target.value)}
            className="h-11 min-w-0 rounded-lg border border-input bg-card px-2 text-sm sm:h-9 sm:text-xs text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:bg-input/20 placeholder:text-muted-foreground/70"
          />

          <div className="col-span-2 min-w-0 sm:col-span-1">
            <DatePicker value={from} onChange={setFrom} />
          </div>

          <div className="col-span-2 min-w-0 sm:col-span-1">
            <DatePicker value={to} onChange={setTo} />
          </div>
        </div>

        <div className="mt-2 flex items-center gap-2">
          <Button onClick={() => handleSearch()} disabled={loading} icon={<Search />}>
            {t('auditSearch')}
          </Button>
          {hasFilters && (
            <Button variant="outline" onClick={clearFilters} icon={<X />}>
              {t('auditClearFilters')}
            </Button>
          )}
          {result && (
            <span className="ml-auto text-[10px] text-muted-foreground/80">
              {result.total} {t('auditResults')}
            </span>
          )}
        </div>
      </div>

      {/* Results */}
      <div className="overflow-hidden rounded-2xl border border-hairline bg-card shadow-card">
        {loading && !result && (
          <div className="p-8 text-center text-sm text-muted-foreground/80">{t('auditLoading')}</div>
        )}

        {result && result.items.length === 0 && (
          <div className="p-8 text-center text-sm text-muted-foreground/80">{t('auditNoResults')}</div>
        )}

        {result && result.items.length > 0 && (
          <>
            <div className="max-h-[calc(100dvh-380px)] overflow-y-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-6 px-1" />
                    <TableHead className="hidden sm:table-cell">{t('auditWhen')}</TableHead>
                    <TableHead className="w-6 px-1" />
                    <TableHead>{t('auditAction')}</TableHead>
                    <TableHead>{t('auditCollection')}</TableHead>
                    <TableHead className="hidden md:table-cell">{t('auditRecord')}</TableHead>
                    <TableHead className="hidden lg:table-cell text-right">{t('auditActor')}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {result.items.map((entry, idx) => (
                    <AuditRow
                      key={`${entry.ts}-${idx}`}
                      entry={entry}
                      onFilterCollection={(c) => setFilterAndSearch('collection', c)}
                      onFilterActor={(a) => setFilterAndSearch('actor', a)}
                      onFilterRecord={(r) => setFilterAndSearch('record_id', r)}
                    />
                  ))}
                </TableBody>
              </Table>
            </div>

            {/* Pagination */}
            {result.totalPages > 1 && (
              <div className="flex items-center justify-center gap-1 border-t border-border/60 px-3 py-2">
                <IconButton
                  size="sm"
                  onClick={() => fetchLogs(1)}
                  disabled={page === 1}
                  className="text-muted-foreground/80 disabled:opacity-30"
                  label={t('auditFirstPage')}
                >
                  <ChevronsLeft />
                </IconButton>
                <IconButton
                  size="sm"
                  onClick={() => fetchLogs(page - 1)}
                  disabled={page === 1}
                  className="text-muted-foreground/80 disabled:opacity-30"
                  label={t('auditPrevPage')}
                >
                  <ChevronLeft />
                </IconButton>
                <span className="px-2 text-xs tabular-nums text-muted-foreground">
                  {page} / {result.totalPages}
                </span>
                <IconButton
                  size="sm"
                  onClick={() => fetchLogs(page + 1)}
                  disabled={page >= result.totalPages}
                  className="text-muted-foreground/80 disabled:opacity-30"
                  label={t('auditNextPage')}
                >
                  <ChevronRight />
                </IconButton>
                <IconButton
                  size="sm"
                  onClick={() => fetchLogs(result.totalPages)}
                  disabled={page >= result.totalPages}
                  className="text-muted-foreground/80 disabled:opacity-30"
                  label={t('auditLastPage')}
                >
                  <ChevronsRight />
                </IconButton>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  )
}
