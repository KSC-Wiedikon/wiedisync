import { useCallback, useMemo, useState } from 'react'
import { useAuth } from '../../../hooks/useAuth'

const STORAGE_KEY = 'wiedisync-followed-teams'

export function parseFollowedTeams(raw: string | null): string[] {
  try {
    const parsed: unknown = JSON.parse(raw ?? '[]')
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : []
  } catch { return [] }
}

function read(key: string): string | null {
  try { return localStorage.getItem(key) } catch { return null }
}

/**
 * Teams whose games the member wants on their calendar without belonging to them.
 * Keyed per member and derived from the key, like `useSportPreference`: household
 * guardians switch between children on one phone.
 *
 * shortcut: stored on this device only, move to a `members` field once people ask
 * for it on all their devices or in the calendar subscription.
 */
export function useFollowedTeams() {
  const { user } = useAuth()
  const storageKey = `${STORAGE_KEY}:${user?.id ?? ''}`
  const [bump, setBump] = useState(0)
  const followedTeamIds = useMemo(
    () => parseFollowedTeams(read(storageKey)),
    // `bump` re-reads localStorage after a write; the linter cannot see that store.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [storageKey, bump],
  )
  const setFollowedTeamIds = useCallback((ids: string[]) => {
    try { localStorage.setItem(storageKey, JSON.stringify(ids)) } catch { /* storage unavailable */ }
    setBump((n) => n + 1)
  }, [storageKey])
  return { followedTeamIds, setFollowedTeamIds }
}
