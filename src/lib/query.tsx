/**
 * TanStack Query integration — owns the shared `queryClient` and the reusable
 * hook factories for Directus collections. The `<QueryProvider>` component that
 * mounts the client lives in `lib/QueryProvider.tsx` (Fast Refresh requires a
 * module to export either components or non-components, not both).
 *
 * Usage:
 *   const { data, isLoading } = useCollection('teams', { filter: { active: { _eq: true } } })
 *   const { mutate } = useCreate('participations')
 */

import { QueryClient, QueryCache, useQuery, useMutation, useQueryClient, keepPreviousData } from '@tanstack/react-query'
import { fetchItems, fetchAllItems, fetchItem, countItems, aggregateItems, createRecord, updateRecord, deleteRecord, kscwApi, stringifyIds, getActingMemberId } from './api'
import { isSessionExpired } from './sessionError'
import { toast } from 'sonner'
import i18n from '../i18n'
import { captureApiError } from './sentry'

// ── Query Client ────────────────────────────────────────────────────

/**
 * Global QUERY error handling.
 *
 * Two failures this closes, both of which used to be invisible:
 *
 *  1. A failed query rendered as "there is no data". Every list in the app shows an
 *     empty state when `data` is empty, and a rejected query leaves it empty — so a
 *     dropped request looked identical to an empty roster, an empty fixture list, or,
 *     most consequentially, a scorer-duty banner that simply was not there. Someone
 *     misses their duty and nothing ever told them the request failed.
 *  2. A session that died mid-use left the logged-in shell with everything empty and
 *     no prompt to sign in again.
 *
 * ⚠ TanStack v5 REMOVED per-query `onError`, so a QueryCache handler is the only place
 * a failed query can be observed centrally — hence this rather than touching hooks.
 *
 * ⚠ Gated on `isSessionExpired` (401 only, never 403) and deduped. The app documents a
 * ~350-request boot: without the cooldown, one dead session at load would raise ~350
 * identical toasts. And a toast, not a forced logout — AuthProvider explains why
 * tearing down on an ambiguous failure makes a blip into an outage.
 */
let lastSessionNotice = 0
const SESSION_NOTICE_COOLDOWN_MS = 30_000

const queryCache = new QueryCache({
  onError: (error, query) => {
    captureApiError(error, {
      operation: 'query_global_fallback',
      // The key identifies WHICH query died — the whole point, since the UI shows nothing.
      collection: String(Array.isArray(query.queryKey) ? query.queryKey[0] : query.queryKey),
    })

    if (!isSessionExpired(error)) return
    const now = Date.now()
    if (now - lastSessionNotice < SESSION_NOTICE_COOLDOWN_MS) return
    lastSessionNotice = now

    try {
      toast.error(i18n.t('common:sessionExpiredTitle'), {
        description: i18n.t('common:sessionExpiredText'),
        duration: Infinity,
        action: {
          label: i18n.t('common:sessionExpiredAction'),
          // Navigate rather than reload: a reload re-fires the whole boot against a
          // session already known to be dead.
          onClick: () => { window.location.href = '/login' },
        },
      })
    } catch { /* toast/i18n not ready during early boot — never mask the original error */ }
  },
})

export const queryClient = new QueryClient({
  queryCache,
  defaultOptions: {
    queries: {
      staleTime: 30_000,        // 30s before refetch
      gcTime: 5 * 60_000,       // 5min garbage collection
      refetchOnWindowFocus: false,
      retry: 1,
      // Keep showing the previous result while a query with a changed key (e.g. a new
      // fiscal year / filter) refetches — no blank/“whole page reloading” flash.
      placeholderData: keepPreviousData,
    },
    mutations: {
      onError: (error) => {
        // Global fallback — individual api.ts helpers already capture with full context,
        // but this catches anything that slips through (e.g. post-mutation logic errors)
        captureApiError(error, { operation: 'mutation_global_fallback' })
      },
    },
  },
})

// ── Query key factory ───────────────────────────────────────────────

/**
 * Identity namespace for every cache key.
 *
 * A household guardian (migration 348) can change WHO the app is without a
 * reload. `switchTo()` calls `queryClient.clear()` on both directions, which is
 * the actual correctness guarantee — this prefix is the belt to that braces: it
 * stops a request already in flight for the previous child from resolving into
 * the cache under a key the new child would read.
 *
 * `null` for everyone who is not acting, so ordinary members' keys are
 * unchanged and nothing else in the app has to know this exists.
 *
 * ⚠ KNOWN SPLIT: ~60 call sites build their own `queryKey: ['finance', …]`
 * literals instead of using this factory, and those are NOT namespaced. They are
 * safe today because (a) `switchTo()` clears the whole cache, and (b) every one
 * of them is an admin, finance or scheduling surface that a managed member — a
 * plain Member by construction — cannot reach. If a member-scoped hook is ever
 * added with a hand-built key, namespace it here too rather than relying on
 * clear() alone. Prefix invalidation still works: `keys.collection(c)` remains a
 * prefix of `keys.list(c)` within one identity.
 */
const identityScope = () => getActingMemberId()

export const keys = {
  collection: (name: string) => [identityScope(), name] as const,
  list: (name: string, query?: Record<string, unknown>) =>
    query ? [identityScope(), name, 'list', query] as const : [identityScope(), name, 'list'] as const,
  detail: (name: string, id: string | number) => [identityScope(), name, 'detail', id] as const,
  count: (name: string, filter?: Record<string, unknown>) =>
    filter ? [identityScope(), name, 'count', filter] as const : [identityScope(), name, 'count'] as const,
}

// ── Collection query hook ───────────────────────────────────────────

/**
 * Reference data that is edited a few times a year, by admins only, and that the
 * app reads on most pages (15 call sites for halls, each with its own key). With
 * the 30 s default every page change after half a minute refetched it. The longer
 * time is only the default: an explicit `staleTime` on the call wins, and every
 * write through `useMutation` / `useCreate` / `useUpdate` / `useDelete` or
 * `invalidateForCollection` marks it stale at once, so an admin sees their own
 * edit immediately. Other people see an edit after at most this long. The cache
 * is per identity (`keys`) and `queryClient.clear()` empties it on sign-out.
 */
export const REFERENCE_STALE_MS: Record<string, number> = {
  halls: 10 * 60_000,
  rankings: 5 * 60_000, // written by the sync jobs, not by users
}

interface UseCollectionOptions {
  filter?: Record<string, unknown>
  sort?: string | string[]
  fields?: string[]
  limit?: number
  offset?: number
  deep?: Record<string, unknown>
  search?: string
  enabled?: boolean
  /** Fetch all items (limit: -1). Default false. */
  all?: boolean
  /** Stale time override in ms. */
  staleTime?: number
}

/**
 * Fetch items from a Directus collection with automatic caching.
 */
export function useCollection<T = Record<string, unknown>>(
  collection: string,
  options?: UseCollectionOptions,
) {
  const {
    filter, sort, fields, limit, offset, deep, search,
    enabled = true, all = false, staleTime,
  } = options ?? {}

  const sortArr = sort ? (Array.isArray(sort) ? sort : sort.split(',').map(s => s.trim())) : undefined
  const queryOpts = { filter, sort: sortArr, fields, deep, search, limit: all ? -1 : limit, offset }
  const effectiveStale = staleTime ?? REFERENCE_STALE_MS[collection]

  return useQuery<T[]>({
    queryKey: keys.list(collection, queryOpts as Record<string, unknown>),
    queryFn: () => all
      ? fetchAllItems<T>(collection, { filter, sort: sortArr, fields, deep })
      : fetchItems<T>(collection, { filter, sort: sortArr, fields, limit, offset, deep, search }),
    enabled,
    staleTime: effectiveStale,
  })
}

// ── Combined activity + participations hook ─────────────────────────

interface UseActivitiesWithParticipationsOptions {
  filter?: Record<string, unknown>
  sort?: string | string[]
  fields?: string[]
  limit?: number
  offset?: number
  /** Fields to fetch on each participation row. Endpoint has a safe default. */
  participationFields?: string[]
  enabled?: boolean
  staleTime?: number
}

/**
 * Fetch activities (games or trainings) AND their participations in one
 * HTTP round-trip via `POST /kscw/activities/:type/with-participations`.
 *
 * Eliminates the waterfall where the client fetches activities first, then
 * issues a second request for participations keyed by activity IDs.
 * Permissions are enforced server-side with the requester's accountability.
 */
export function useActivitiesWithParticipations<T = Record<string, unknown>, P = Record<string, unknown>>(
  type: 'game' | 'training',
  options?: UseActivitiesWithParticipationsOptions,
) {
  const {
    filter, sort, fields, limit, offset, participationFields,
    enabled = true, staleTime,
  } = options ?? {}

  const sortArr = sort ? (Array.isArray(sort) ? sort : sort.split(',').map(s => s.trim())) : undefined
  const body = {
    filter,
    sort: sortArr,
    fields,
    limit,
    offset,
    participation_fields: participationFields,
  }

  return useQuery<{ items: T[]; participations: P[] }>({
    queryKey: ['activities-with-participations', type, body],
    queryFn: async () => {
      const resp = await kscwApi<{ data: { items: T[]; participations: P[] } }>(
        `/activities/${type}/with-participations`,
        { method: 'POST', body },
      )
      // Match the rest of the app's convention (see fetchItems → stringifyIds):
      // stringify integer FKs so comparisons like `p.member === user.id` work
      // across both the standard REST path and this custom endpoint.
      return {
        items: stringifyIds(resp.data.items),
        participations: stringifyIds(resp.data.participations),
      }
    },
    enabled,
    staleTime,
  })
}

/** Fetch a single item by ID. */
export function useItem<T = Record<string, unknown>>(
  collection: string,
  id: string | number | null | undefined,
  options?: { fields?: string[]; enabled?: boolean },
) {
  return useQuery<T>({
    // `enabled: id != null` gates the query, so the sentinel key + guard below are
    // only ever hit when id is set — no `!` assertion needed to satisfy the types.
    queryKey: keys.detail(collection, id ?? ''),
    queryFn: () => {
      if (id == null) return Promise.reject(new Error('useItem called without an id'))
      return fetchItem<T>(collection, id, { fields: options?.fields })
    },
    enabled: (options?.enabled ?? true) && id != null,
  })
}

/** Count items in a collection. */
export function useCount(
  collection: string,
  filter?: Record<string, unknown>,
  options?: { enabled?: boolean },
) {
  return useQuery<number>({
    queryKey: keys.count(collection, filter),
    queryFn: () => countItems(collection, filter),
    enabled: options?.enabled ?? true,
  })
}

interface UseAggregateOptions {
  aggregate: Record<string, string | string[]>
  groupBy?: string[]
  filter?: Record<string, unknown>
  sort?: string[]
  enabled?: boolean
  staleTime?: number
}

/**
 * Run a Directus aggregate/`groupBy` query with caching. Lets a view compute
 * grouped totals (e.g. players vs guests per team) without pulling every row.
 * The key is prefixed with the collection so `invalidateForCollection(collection)`
 * (and any `keys.collection(collection)` invalidation) refetches it too.
 */
export function useAggregate<R = Record<string, unknown>>(
  collection: string,
  options: UseAggregateOptions,
) {
  const { aggregate, groupBy, filter, sort, enabled = true, staleTime } = options
  return useQuery<R[]>({
    queryKey: [collection, 'aggregate', { aggregate, groupBy, filter, sort }],
    queryFn: () => aggregateItems<R>(collection, { aggregate, groupBy, filter, sort }),
    enabled,
    staleTime,
  })
}

// ── Mutation hooks ──────────────────────────────────────────────────

/**
 * Invalidate the caches that depend on a mutated collection. Shared by the
 * TanStack `useCreate`/`useUpdate`/`useDelete` hooks AND the legacy
 * `hooks/useMutation.ts` wrapper so every write refreshes the same set of keys.
 *
 * The combined activities+participations query (games / trainings pages) lives
 * under its OWN key (`['activities-with-participations', …]`), so the standard
 * `keys.collection('participations')` = `['participations']` invalidation misses
 * it. Without this, clicking an RSVP in the game/training detail modal left the
 * card grid's participation counter + the viewer's own "reply" banner stale until
 * a manual reload — realtime was the only other refresh path and isn't guaranteed
 * on mobile / PWA.
 */
export function invalidateForCollection(collection: string) {
  queryClient.invalidateQueries({ queryKey: keys.collection(collection) })
  if (collection === 'participations') {
    queryClient.invalidateQueries({ queryKey: ['activities-with-participations'] })
  }
}

interface MutationCallbacks<T = Record<string, unknown>> {
  onSuccess?: (data: T) => void
  onError?: (error: Error) => void
}

/** Create a record in a collection. Invalidates the collection cache. */
export function useCreate<T = Record<string, unknown>>(
  collection: string,
  callbacks?: MutationCallbacks<T>,
) {
  return useMutation<T, Error, Record<string, unknown>>({
    mutationFn: (data) => createRecord<T>(collection, data),
    onSuccess: (data) => {
      invalidateForCollection(collection)
      callbacks?.onSuccess?.(data)
    },
    onError: (error) => {
      captureApiError(error, { operation: 'useCreate', collection })
      callbacks?.onError?.(error)
    },
  })
}

/** Update a record. Invalidates the collection cache. */
export function useUpdate<T = Record<string, unknown>>(
  collection: string,
  callbacks?: MutationCallbacks<T>,
) {
  return useMutation<T, Error, { id: string | number; data: Record<string, unknown> }>({
    mutationFn: ({ id, data }) => updateRecord<T>(collection, id, data),
    onSuccess: (data) => {
      invalidateForCollection(collection)
      callbacks?.onSuccess?.(data)
    },
    onError: (error, variables) => {
      captureApiError(error, { operation: 'useUpdate', collection, recordId: variables.id })
      callbacks?.onError?.(error)
    },
  })
}

/** Delete a record. Invalidates the collection cache. */
export function useDelete(
  collection: string,
  callbacks?: MutationCallbacks<void>,
) {
  return useMutation<void, Error, string | number>({
    mutationFn: (id) => deleteRecord(collection, id),
    onSuccess: () => {
      invalidateForCollection(collection)
      callbacks?.onSuccess?.(undefined)
    },
    onError: (error, id) => {
      captureApiError(error, { operation: 'useDelete', collection, recordId: id })
      callbacks?.onError?.(error)
    },
  })
}

/** Invalidate all queries for a collection (triggers refetch). */
export function useInvalidate() {
  const qc = useQueryClient()
  return (collection: string) => qc.invalidateQueries({ queryKey: keys.collection(collection) })
}
