import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useAuth } from './useAuth'
import { useMutation } from './useMutation'
import type { Participation } from '../types'
import { planBulkRsvp, type BulkAnswer, type BulkRsvpItem, type BulkSkip } from '../utils/bulkRsvp'

export interface BulkRsvpController {
  active: boolean
  enter: () => void
  exit: () => void
  busy: boolean
  selected: Set<string>
  selectedItems: BulkRsvpItem[]
  toggle: (key: string) => void
  selectAll: () => void
  /** Cards call these (via useBulkRegister) with their own item, once per change. */
  register: (item: BulkRsvpItem) => void
  unregister: (key: string) => void
  apply: (answer: BulkAnswer, note: string) => Promise<void>
}

/** Null outside a list page: cards then render no checkbox and report nothing. */
export const BulkRsvpContext = createContext<BulkRsvpController | null>(null)

export function useBulkRsvpContext(): BulkRsvpController | null {
  return useContext(BulkRsvpContext)
}

/**
 * Bulk Yes / Maybe / No for a list page. Picks are keys of cards that have
 * registered their item; the write goes through the same `participations`
 * collection and the same create/update calls as a single card. The server
 * still enforces the deadline, the seat rule and permissions.
 */
export function useBulkRsvp({ onSaved }: { onSaved?: () => void } = {}): BulkRsvpController {
  const { t } = useTranslation('participation')
  const { user } = useAuth()
  const { create, update } = useMutation<Participation>('participations')
  const [active, setActive] = useState(false)
  const [busy, setBusy] = useState(false)
  const [selected, setSelected] = useState<Set<string>>(() => new Set())
  const [registry, setRegistry] = useState<Map<string, BulkRsvpItem>>(() => new Map())

  const register = useCallback((item: BulkRsvpItem) => {
    setRegistry((prev) => {
      const current = prev.get(item.key)
      if (current && JSON.stringify(current) === JSON.stringify(item)) return prev
      const next = new Map(prev)
      next.set(item.key, item)
      return next
    })
  }, [])

  const unregister = useCallback((key: string) => {
    setRegistry((prev) => {
      if (!prev.has(key)) return prev
      const next = new Map(prev)
      next.delete(key)
      return next
    })
  }, [])

  const toggle = useCallback((key: string) => {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }, [])

  const selectAll = useCallback(() => setSelected(new Set(registry.keys())), [registry])
  const enter = useCallback(() => setActive(true), [])
  const exit = useCallback(() => {
    setActive(false)
    setSelected(new Set())
  }, [])

  // Keys whose card is no longer on screen (filter changed) drop out of the pick.
  const selectedItems = useMemo(
    () => [...selected].map((k) => registry.get(k)).filter((i): i is BulkRsvpItem => !!i),
    [selected, registry],
  )

  const apply = useCallback(async (answer: BulkAnswer, note: string) => {
    if (!user || busy || selectedItems.length === 0) return
    const { writes, skipped } = planBulkRsvp(selectedItems, answer, note)
    const typed = note.trim()
    setBusy(true)
    const results = await Promise.allSettled(writes.map((item) => (
      item.existing
        ? update(String(item.existing.id), { status: answer, ...(typed ? { note: typed } : {}) })
        : create({
          member: user.id,
          activity_type: item.activityType,
          activity_id: item.activityId,
          status: answer,
          note: typed,
          guest_count: 0,
          is_staff: item.isStaff,
        })
    )))
    setBusy(false)

    let saved = 0
    let waitlisted = 0
    let failed = 0
    results.forEach((r) => {
      if (r.status === 'rejected') { failed += 1; return }
      saved += 1
      if (r.value?.status === 'waitlisted' && answer === 'confirmed') waitlisted += 1
    })

    const reasons = new Map<BulkSkip, number>()
    for (const s of skipped) {
      if (s.reason === 'unchanged') continue
      reasons.set(s.reason, (reasons.get(s.reason) ?? 0) + 1)
    }
    const reasonLabel: Record<Exclude<BulkSkip, 'unchanged'>, string> = {
      closed: t('bulkReasonClosed'),
      notAllowed: t('bulkReasonNotAllowed'),
      perSession: t('bulkReasonPerSession'),
      formSignup: t('bulkReasonFormSignup'),
      maybeOff: t('bulkReasonMaybeOff'),
      noteRequired: t('bulkReasonNoteRequired'),
      deadline: t('bulkReasonDeadline'),
    }

    if (saved > 0) toast.success(t('bulkSaved', { count: saved }))
    if (waitlisted > 0) toast.info(t('bulkWaitlisted', { count: waitlisted }))
    for (const [reason, count] of reasons) {
      toast.warning(t('bulkSkipped', { count, reason: reasonLabel[reason as Exclude<BulkSkip, 'unchanged'>] }))
    }
    if (failed > 0) toast.error(t('bulkFailed', { count: failed }))
    if (saved > 0 || failed === 0) exit()
    onSaved?.()
  }, [user, busy, selectedItems, create, update, t, exit, onSaved])

  return useMemo(() => ({
    active, enter, exit, busy, selected, selectedItems, toggle, selectAll, register, unregister, apply,
  }), [active, enter, exit, busy, selected, selectedItems, toggle, selectAll, register, unregister, apply])
}

/**
 * A card publishes its item while it is on screen and not a past fixture (pass null for those).
 * The item is a fresh object each render, so the write is deduplicated by content in register:
 * an unchanged item returns the same registry, which bails out instead of looping.
 */
export function useBulkRegister(item: BulkRsvpItem | null) {
  const bulk = useBulkRsvpContext()
  const register = bulk?.register
  const unregister = bulk?.unregister
  const key = item?.key
  useEffect(() => {
    if (!key || !unregister) return
    return () => unregister(key)
  }, [key, unregister])
  useEffect(() => {
    if (item && register) register(item)
  })
}
