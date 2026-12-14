import { useCallback, useMemo } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { useTranslation } from 'react-i18next'
import { useAuth } from './useAuth'
import { dismissCalendarConflict, listCalendarConflicts, type CalendarConflict } from '../lib/personalCalendar'

/** Open personal-calendar clashes (migration 464), keyed `type:id`, and a dismiss. */
export function useCalendarConflicts() {
  const { user } = useAuth()
  const { t } = useTranslation('home')
  const queryClient = useQueryClient()
  const queryKey = useMemo(() => ['calendar-conflicts', user?.id], [user?.id])
  const { data } = useQuery({
    queryKey,
    queryFn: listCalendarConflicts,
    enabled: !!user,
    staleTime: 60_000,
  })
  const byKey = useMemo(
    () => new Map((data ?? []).map((c) => [`${c.activity_type}:${c.activity_id}`, c])),
    [data],
  )
  const dismiss = useCallback(async (id: number) => {
    const prev = queryClient.getQueryData<CalendarConflict[]>(queryKey)
    queryClient.setQueryData<CalendarConflict[]>(queryKey, (list) => (list ?? []).filter((c) => c.id !== id))
    try {
      await dismissCalendarConflict(id)
    } catch {
      queryClient.setQueryData(queryKey, prev)
      toast.error(t('calendarClashDismissFailed'))
    }
  }, [queryClient, queryKey, t])
  return { byKey, dismiss }
}
