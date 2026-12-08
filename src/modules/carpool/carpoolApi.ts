import { useCallback } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { kscwApi } from '../../lib/api'
import { useAuth } from '../../hooks/useAuth'
import { invalidateForCollection } from '../../lib/query'

/**
 * Car pooling (migration 378) — client for /kscw/carpools/*. The tables are
 * endpoint-only (no /items grant), so everything goes through kscwApi and the
 * server answers every mutation with the fresh board, which is written straight
 * into the query cache.
 */

export type CarpoolActivityType = 'game' | 'training' | 'event'
export type CarpoolKind = 'offer' | 'request'
/** One way per ride (migration 393): the Going board or the Return board. */
export type CarpoolDirection = 'there' | 'back'

export interface CarpoolPerson {
  id: number
  first_name: string
  last_name: string
  nickname: string | null
}

interface CarpoolEntryBase {
  id: number
  kind: CarpoolKind
  member: CarpoolPerson
  direction: CarpoolDirection
  seats: number
  /** YYYY-MM-DD (migration 393). */
  departure_date: string | null
  departure_time: string | null
  /** Offer only: team ids the ride is for (migration 380). Empty = all. */
  teams: number[]
  departure_location: string | null
  notes: string | null
  mine: boolean
}

export interface CarpoolOffer extends CarpoolEntryBase {
  kind: 'offer'
  seats_taken: number
  seats_free: number
  i_am_passenger: boolean
  passengers: Array<{ id: number; seats: number; added_by_name: string | null; member: CarpoolPerson }>
}

export interface CarpoolRequest extends CarpoolEntryBase {
  kind: 'request'
  covered: boolean
  covered_by: CarpoolPerson[]
}

export interface CarpoolTotals { offers: number; seats_free: number; requests_open: number }

/** One way's board — Going (`there`) or Return (`back`). */
export interface CarpoolLeg {
  offers: CarpoolOffer[]
  requests: CarpoolRequest[]
  totals: CarpoolTotals
  mine: { offer: number | null; request: number | null; riding_in: number[] }
}

/** Two separate car pools per activity (migration 393); `totals` sums both. */
export interface CarpoolBoard {
  there: CarpoolLeg
  back: CarpoolLeg
  totals: CarpoolTotals
}

export interface CarpoolActivityInfo {
  type: CarpoolActivityType
  id: number
  label: string
  team: string | null
  date: string | null
  /** Last day (multi-day events; else = date) — the Return board's default day. */
  last_date?: string | null
  time: string | null
  enabled: boolean
  cancelled: boolean
  past: boolean
  /** enabled && not cancelled && not over — new rides and seats allowed. */
  open: boolean
  /** Team ids the board is open to (migration 379). Empty = everyone who can see it. */
  scope: number[]
}

export interface CarpoolBoardResponse {
  activity: CarpoolActivityInfo
  data: CarpoolBoard
  me: number | null
  /** False when the board is scoped to teams the viewer is not in — render nothing. */
  in_scope: boolean
  scope_teams: Array<{ id: number; name: string; sport: 'volleyball' | 'basketball' | null }>
  /** Teams a ride can be offered to (migration 380) — the "For teams" choices. */
  activity_teams?: Array<{ id: number; name: string; sport: 'volleyball' | 'basketball' | null }>
}

export interface CarpoolUpcoming extends CarpoolActivityInfo {
  offers: number
  seats_free: number
  requests_open: number
  my_role: 'driver' | 'passenger' | 'requester' | null
}

export interface CarpoolEntryInput {
  kind?: CarpoolKind
  direction: CarpoolDirection
  seats: number
  departure_date: string | null
  departure_time: string | null
  teams?: number[]
  departure_location: string | null
  notes: string | null
}

export const carpoolBoardKey = (type: string, id: string | number, memberId: string | null | undefined) =>
  ['carpool', 'board', type, String(id), memberId ?? null] as const
export const carpoolUpcomingKey = (memberId: string | null | undefined) =>
  ['carpool', 'upcoming', memberId ?? null] as const

export function useCarpoolBoard(type: CarpoolActivityType, id: string | number | null | undefined, enabled = true) {
  const { user } = useAuth()
  return useQuery({
    queryKey: carpoolBoardKey(type, id ?? '', user?.id),
    queryFn: () => kscwApi<CarpoolBoardResponse>(`/carpools/${type}/${id}`),
    enabled: enabled && !!user && id != null && id !== '',
    // Short: the toggle lives on the activity row and is flipped from forms that
    // never touch this cache, so a reopened modal must not show a stale board.
    staleTime: 5_000,
    refetchOnWindowFocus: true,
    // Off the global keepPreviousData: another activity's rides, with live Join and
    // Leave buttons acting on their entry ids, are never a useful stand-in for this one.
    placeholderData: undefined,
  })
}

export function useCarpoolUpcoming(enabled = true) {
  const { user } = useAuth()
  return useQuery({
    queryKey: carpoolUpcomingKey(user?.id),
    queryFn: async () => (await kscwApi<{ data: CarpoolUpcoming[] }>('/carpools/upcoming')).data ?? [],
    enabled: enabled && !!user,
    staleTime: 60_000,
  })
}

/**
 * Mutations. Each returns the fresh board from the server; it replaces the
 * cached one (keeping the activity header) and Home's list is invalidated.
 */
export function useCarpoolActions(type: CarpoolActivityType, id: string | number) {
  const { user } = useAuth()
  const qc = useQueryClient()
  const key = carpoolBoardKey(type, id, user?.id)

  const apply = useCallback(async (board: CarpoolBoard) => {
    // A board load started before this action (modal open, tab refocus) would
    // land after it and paint the old board over the fresh one. Awaited: the
    // cancel rolls the cache back, which must happen before the write below.
    await qc.cancelQueries({ queryKey: key, exact: true })
    qc.setQueryData<CarpoolBoardResponse>(key, (prev) => (prev ? { ...prev, data: board } : prev))
    // The cancelled load was the first one: no header to keep, so load again.
    if (!qc.getQueryData(key)) void qc.invalidateQueries({ queryKey: key, exact: true })
    void qc.invalidateQueries({ queryKey: ['carpool', 'upcoming'] })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qc, type, id, user?.id])

  const run = useCallback(async (path: string, method: string, body?: unknown) => {
    const res = await kscwApi<{ data: CarpoolBoard }>(path, { method, body })
    await apply(res.data)
    return res.data
  }, [apply])

  return {
    create: (input: CarpoolEntryInput & { kind: CarpoolKind }) => run(`/carpools/${type}/${id}`, 'POST', input),
    update: (entryId: number, input: Partial<CarpoolEntryInput>) => run(`/carpools/entries/${entryId}`, 'PATCH', input),
    withdraw: (entryId: number) => run(`/carpools/entries/${entryId}`, 'DELETE'),
    join: (entryId: number, seats: number) => run(`/carpools/entries/${entryId}/join`, 'POST', { seats }),
    leave: (entryId: number) => run(`/carpools/entries/${entryId}/join`, 'DELETE'),
    take: (requestId: number) => run(`/carpools/entries/${requestId}/take`, 'POST'),
    dropPassenger: (passengerRowId: number) => run(`/carpools/passengers/${passengerRowId}`, 'DELETE'),
    /** Re-read after the activity's toggle changed (it lives on the activity row). */
    refresh: () => qc.invalidateQueries({ queryKey: ['carpool'] }),
    /**
     * Game switch + scope for a coach/TR of a called-up guest team, who has no
     * /items grant on the game row (the playing team's staff use updateGame).
     */
    saveSettings: async (settings: { enabled?: boolean; teams?: number[] | null }) => {
      await kscwApi(`/carpools/${type}/${id}/settings`, { method: 'PATCH', body: settings })
      invalidateForCollection(`${type}s`)   // the switch lives on the game row
      await qc.invalidateQueries({ queryKey: ['carpool'] })
    },
  }
}

/** Server error codes (carpools.js) → i18n keys in the `carpool` namespace. */
export const CARPOOL_ERROR_KEYS: Record<string, string> = {
  carpool_full: 'errorFull',
  carpool_seats_below_taken: 'errorSeatsBelowTaken',
  carpool_duplicate: 'errorDuplicate',
  carpool_already_passenger: 'errorAlreadyPassenger',
  carpool_no_offer: 'errorNoOffer',
  carpool_disabled: 'errorDisabled',
  carpool_closed: 'errorClosed',
  carpool_driver_is_passenger: 'errorOwnCar',
  missing_location: 'errorMissingLocation',
  no_member: 'errorNoMember',
  carpool_not_in_scope: 'errorNotInScope',
  carpool_offer_other_teams: 'errorOfferOtherTeams',
  carpool_invalid_teams: 'errorInvalidTeams',
  carpool_invalid_date: 'errorInvalidDate',
}
