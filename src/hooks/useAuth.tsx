/**
 * Auth context + the `useAuth` hook (imported ~100 places).
 *
 * The provider COMPONENT lives in `hooks/AuthProvider.tsx` — a module may export
 * either React components or non-components, not both (react-refresh /
 * Fast Refresh). This file therefore exports only the context, the types and the
 * hook.
 */

import { createContext, useContext } from 'react'
import type { Member } from '../types'

// ── Types ───────────────────────────────────────────────────────────

export type MemberUser = Member & { id: string }

/**
 * A member the logged-in user administers on behalf of (migration 348) —
 * typically a parent's child. Served by GET /kscw/household/me; deliberately a
 * thin shape, not a full `Member`, because the switcher only needs enough to
 * render a row.
 */
export interface HouseholdMember {
  id: number
  first_name: string | null
  last_name: string | null
  photo: string | null
  /** Stable colour token for the switcher — sky | ochre | plum | teal | rose. */
  accent: string
  household: number
  teams: string[]
}

export interface AuthContextValue {
  user: MemberUser | null
  /** A superadmin is currently viewing the app as another member (read-only). */
  isImpersonating: boolean
  /** The real logged-in superadmin may start a read-only "View as" session. */
  canImpersonate: boolean
  /** The actual logged-in member — unchanged while impersonating or acting. */
  realUser: MemberUser | null
  /** Members this login may act for (parent → children). Empty for everyone else. */
  householdMembers: HouseholdMember[]
  /** The member currently being acted for, or null when acting as oneself. */
  actingMember: MemberUser | null
  /** True while this login is acting as one of its household members. */
  isActingForOther: boolean
  /**
   * Switch the app to a household member, or back to oneself with `null`.
   * ⚠ Unlike impersonation this is WRITE-CAPABLE — the server genuinely resolves
   * the request as that member.
   */
  switchTo: (memberId: number | null) => Promise<void>
  /**
   * The household member last used on this device, offered as a one-tap
   * "Continue with <name>" while the guardian is herself. Null while acting, or
   * when that member is no longer in the household. A HINT, never a restore.
   */
  resumeCandidate: HouseholdMember | null
  /** The effective member id — the identity every query key is namespaced by. */
  identityMemberId: string | null
  /** Start a read-only "View as <member>" session (superadmin only). */
  startImpersonation: (memberId: string) => Promise<void>
  /** Exit the read-only "View as" session and restore the real identity. */
  stopImpersonation: () => Promise<void>
  isSuperAdmin: boolean
  isAdmin: boolean
  isGlobalAdmin: boolean
  isVbAdmin: boolean
  isBbAdmin: boolean
  hasAdminAccessToSport: (sport: 'volleyball' | 'basketball') => boolean
  hasAdminAccessToTeam: (teamId: string) => boolean
  isApproved: boolean
  isProfileComplete: boolean
  isCoach: boolean
  isCoachOfOrAdmin: (teamId: string) => boolean
  canParticipateIn: (teamId: string) => boolean
  isStaffOnly: (teamId: string) => boolean
  /** Staff-only across a multi-team activity — see AuthProvider. */
  isStaffOnlyForTeams: (teamIds: string[]) => boolean
  coachTeamIds: string[]
  /** May use the Livestream page (Stream Pi): admin / superuser, vb_admin, or coach / TR of an active volleyball team. */
  canUseLivestream: boolean
  coachTeamNames: string[]
  teamResponsibleIds: string[]
  captainTeamIds: string[]
  spielplanerTeamIds: string[]
  is_spielplaner: boolean
  matchesRole: (role: string) => boolean
  memberTeamIds: string[]
  memberTeamNames: string[]
  teamsLoading: boolean
  memberSports: Set<'volleyball' | 'basketball'>
  /** Sport(s) of every active team the member plays in OR coaches / is TR of. */
  primarySport: 'volleyball' | 'basketball' | 'both'
  /** Sport(s) of the teams the member PLAYS in (member_teams) — for player-only
   *  fields (positions, federation of origin). Falls back to primarySport when
   *  the member plays nowhere (pure coach/TR). */
  playerSport: 'volleyball' | 'basketball' | 'both'
  canViewTeam: (teamId: string) => boolean
  isVorstand: boolean
  /** Member has the orthogonal 'finance' role (treasurer / finance team). */
  isFinance: boolean
  /** May open the club-finance dashboard — board OR finance role. */
  canAccessFinance: boolean
  /** Only the read-only auditor role ('revisor'), without board/finance powers. */
  isRevisor: boolean
  /** May READ the books (accounting app): board, finance, or 'revisor'. */
  canReadFinance: boolean
  getGuestLevel: (teamId: string) => number
  isGuestIn: (teamId: string) => boolean
  isLoading: boolean
  login: (email: string, password: string, turnstileToken?: string) => Promise<void>
  /** Sign in with this device's passkey (fingerprint, face, PIN). Rejects on a cancelled
   *  device sheet too — `isPasskeyCancel` (lib/passkeys) tells the caller. */
  loginWithPasskey: () => Promise<void>
  logout: () => void
  /** Re-derive team context (member/coach team ids etc.) after a membership
   *  change — e.g. leaving a team — without a full page reload. */
  refreshTeamContext: () => Promise<void>
  /** Re-fetch the current member record (e.g. after a profile edit / new
   *  photo) so the UI updates without a full page reload. */
  refreshUser: () => Promise<void>
}

export const AuthContext = createContext<AuthContextValue | null>(null)

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used within AuthProvider')
  return ctx
}
