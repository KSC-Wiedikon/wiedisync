// Personal calendar link (Profile) and its clash alerts (Home) —
// kscw-endpoints/src/personal-calendar.js, migration 464.
import { kscwApi } from './api'

export type CalendarAnswer = 'tentative' | 'declined'
export type CalendarAffects = 'trainings' | 'games' | 'events'

export interface PersonalCalendarState {
  connected: boolean
  vault: boolean
  provider?: 'google' | 'icloud' | 'outlook' | 'other'
  enabled?: boolean
  all_day_status?: CalendarAnswer
  overlap_status?: CalendarAnswer
  buffer_minutes?: number
  affects?: CalendarAffects[]
  last_sync_at?: string | null
  last_error?: string | null
  block_count?: number
}

export interface PersonalCalendarSettings {
  url?: string
  enabled?: boolean
  all_day_status?: CalendarAnswer
  overlap_status?: CalendarAnswer
  buffer_minutes?: number
  affects?: CalendarAffects[]
}

export interface CalendarConflict {
  id: number
  activity_type: 'training' | 'game' | 'event'
  activity_id: string
  wanted_status: CalendarAnswer
  reason: 'answered' | 'deadline' | 'capacity'
  created_at: string
}

export async function getPersonalCalendar(): Promise<PersonalCalendarState> {
  return (await kscwApi<{ data: PersonalCalendarState }>('/me/calendar')).data
}

export async function savePersonalCalendar(settings: PersonalCalendarSettings): Promise<PersonalCalendarState> {
  return (await kscwApi<{ data: PersonalCalendarState }>('/me/calendar', { method: 'PATCH', body: settings })).data
}

export async function syncPersonalCalendar(): Promise<PersonalCalendarState> {
  return (await kscwApi<{ data: PersonalCalendarState }>('/me/calendar/sync', { method: 'POST' })).data
}

export async function removePersonalCalendar(): Promise<void> {
  await kscwApi('/me/calendar', { method: 'DELETE' })
}

export async function listCalendarConflicts(): Promise<CalendarConflict[]> {
  return (await kscwApi<{ data: CalendarConflict[] }>('/me/calendar/conflicts')).data ?? []
}

export async function dismissCalendarConflict(id: number): Promise<void> {
  await kscwApi(`/me/calendar/conflicts/${id}/dismiss`, { method: 'POST' })
}

/** The backend's error code from a failed kscwApi call ({ error: 'invalid_url' } etc.). */
export function calendarErrorCode(err: unknown): string {
  const e = err as { data?: { error?: unknown }; body?: { error?: unknown }; message?: unknown }
  const code = e?.data?.error ?? e?.body?.error ?? e?.message
  return typeof code === 'string' && /^[a-z_]+$/.test(code) ? code : 'generic'
}
