import { Suspense, useMemo, useRef, useState } from 'react'
import { Outlet, useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useAuth } from '../hooks/useAuth'
import { useIsDesktop } from '../hooks/useMediaQuery'
import { useNotificationsContext } from '../hooks/NotificationsContext'
import { isAuthenticated } from '../lib/api'
import { useAdminMode } from '../hooks/useAdminMode'
import { useProfileReviewDue } from '../hooks/useProfileReviewDue'
import { useMainScrollRestore } from '../hooks/useMainScrollRestore'
import { useIdentityAutoShrink } from '../hooks/useIdentityAutoShrink'
import { useIdentityAutoRepair } from '../hooks/useIdentityAutoRepair'
import { usePushSync } from '../hooks/usePushNotifications'
import LoadingSpinner from './LoadingSpinner'
import BottomTabBar from './BottomTabBar'
import MoreSheet from './MoreSheet'
import NotificationPanel from './NotificationPanel'
import TopNav from './TopNav'
import SupportContact from './SupportContact'
import ImpersonationBanner from './ImpersonationBanner'
import ActingBanner from './ActingBanner'
import { HouseholdSwitcherProvider } from './HouseholdSwitcher'
import ProfileEditModal from '../modules/auth/ProfileEditModal'

export default function Layout() {
  const [moreOpen, setMoreOpen] = useState(false)
  const [notifPanelOpen, setNotifPanelOpen] = useState(false)
  const { user, realUser, householdMembers, isApproved, isProfileComplete, isImpersonating, isLoading, teamsLoading, memberTeamNames, coachTeamNames } = useAuth()
  // Already excludes impersonation and unapproved accounts — see the hook.
  const profileReviewDue = useProfileReviewDue()
  // Re-encodes the member's own stored ID at WhatsApp size, once, in the background —
  // only a device holding their key can (see the hook).
  useIdentityAutoShrink()
  // Passes ID keys on to coaches/TRs entitled since the upload (a shared game, a new coach),
  // in the background — only a device holding a key can (see the hook).
  useIdentityAutoRepair()
  // Android app only: re-registers a push endpoint the distributor rotated (see the hook).
  usePushSync()
  const { notifications, unreadCount, markAsRead, markAllAsRead, deleteNotification, clearAllRead } = useNotificationsContext()
  const { t } = useTranslation('nav')
  const isDesktop = useIsDesktop()
  const { isAdminMode } = useAdminMode()
  const location = useLocation()
  // Match-scheduling (Terminplanung) is a spielplaner tool with its own per-team
  // scoping — the gold admin-mode banner is just noise there, so hide it on those
  // pages (the toggle itself stays on; only the banner is suppressed).
  const onScheduling = location.pathname.includes('/terminplanung')

  // NOTE: the admin-mode toggle is fully manual — nothing auto-flips it. The
  // navbar is always complete for privileged users (role-gated); the toggle only
  // changes the data scope (own teams vs club-wide) + the gold banner.
  // User-card team chips: teams the member plays in, then staff-only teams
  // (coach / team responsible) — a coach who doesn't play has no member_teams
  // row, so a member_teams-only list showed them no team at all. Both lists
  // come from the auth team context (active teams only, refreshed after a
  // leave), so no separate fetch here.
  const teamNames = useMemo(
    () => [...new Set([...memberTeamNames, ...coachTeamNames])],
    [memberTeamNames, coachTeamNames],
  )

  // Gate the chrome + page from mounting until auth/role context is ready
  // (memberTeamIds/coachTeamIds, which the pages depend on). The boot spinner
  // itself is the app-level <BootOverlay/>; here we only decide whether to
  // render the chrome underneath it.
  const authBooting = (isLoading || teamsLoading) && isAuthenticated()
  const mainRef = useRef<HTMLElement>(null)
  useMainScrollRestore(mainRef, !authBooting)

  // Which banner is top-most decides who takes the iOS safe-area padding (an
  // installed PWA uses `black-translucent`, so the page is drawn under the
  // status bar). Mirrors each banner's own render condition. With no banner,
  // the shell root itself clears the notch (`pt-safe`, 0 off iOS).
  const showImpersonation = !authBooting && isImpersonating && !!user
  const showActing = !authBooting && !!realUser && householdMembers.length > 0
  const bannerOnTop = showImpersonation || showActing

  return (
    <HouseholdSwitcherProvider>
    <div className={`flex h-dvh flex-col bg-background ${bannerOnTop ? '' : 'pt-safe'}`}>
      {/* Chrome + page mount only once auth/team context is ready; while the
          page's own data loads they render underneath <BootOverlay/> (masked). */}
      {!authBooting && (<>
      <ImpersonationBanner topInset={showImpersonation} />
      <ActingBanner topInset={showActing && !showImpersonation} />
      {/* Desktop top navbar (replaces the old side rail). Mobile keeps the
          bottom tab bar + More sheet below. */}
      {isDesktop && (
        <TopNav
          unreadCount={unreadCount}
          onOpenNotifications={() => setNotifPanelOpen(true)}
          teamNames={teamNames}
        />
      )}

      {/* Main content. Full-bleed workspace routes (desktop) manage their own
          internal scrolling — main stops scrolling and drops its padding so the
          page fills the viewport exactly (no outer scrollbar). */}
      <div className="flex flex-1 flex-col overflow-hidden">
        {/* `relative` is load-bearing, not cosmetic. Radix primitives (Switch, Select,
            RadioGroup …) each render a visually-hidden native form control with
            `position: absolute` for form participation. An absolutely-positioned box is
            laid out against its nearest POSITIONED ancestor — with none, that is the
            initial containing block, so those hidden inputs escape this scroll box's
            `overflow` clip entirely and stretch <html>'s scrollable height to wherever
            the lowest one sits. The result is a second, document-level scrollbar next to
            main's own, and a dead void below the content equal to how far down the page
            the last switch/select falls (461px on a phone at /profile/edit, where the
            Privacy card's last Switch sat at y=1313). Making main the containing block
            keeps them clipped here. */}
        <main ref={mainRef} className={
          isDesktop && location.pathname.startsWith('/admin/explore')
            ? 'relative flex min-h-0 flex-1 flex-col overflow-hidden'
            : `relative flex-1 overflow-y-auto overflow-x-hidden bg-gradient-to-b from-stone-50 to-background p-4 sm:p-6 lg:p-8 dark:from-background ${!isDesktop ? 'pb-28' : ''}`
        }>
          {isAdminMode && !onScheduling && (
            <div
              className={
                'border-b border-gold-300 bg-gold-50 px-4 py-1 text-center text-[11px] font-semibold uppercase tracking-[0.12em] text-gold-800 dark:border-gold-700/50 dark:bg-brand-900/50 dark:text-gold-300 ' +
                (isDesktop && location.pathname.startsWith('/admin/explore')
                  ? 'shrink-0'
                  : '-mx-4 -mt-4 mb-4 sm:-mx-6 sm:-mt-6 lg:-mx-8 lg:-mt-8')
              }
            >
              {t('adminMode')}
            </div>
          )}
          {/* For the pages loaded on demand (App.tsx). */}
          {/* Fade-through between top-level sections (150 ms, no travel, skipped under
              reduced motion). Keyed on the first path segment only, so moving between
              pages of one section — or changing /teams/1 to /teams/2 — never remounts. */}
          <Suspense fallback={<LoadingSpinner />}>
            <div
              key={location.pathname.split('/')[1] ?? ''}
              className={`animate-route-in ${location.pathname.startsWith('/admin/explore') ? (isDesktop ? 'flex min-h-0 flex-1 flex-col' : 'md:h-full') : ''}`}
            >
              <Outlet />
            </div>
          </Suspense>
          {/* Not under live scoring either: a phone at the court must not scroll. */}
          {!(isDesktop && location.pathname.startsWith('/admin/explore'))
            && !location.pathname.startsWith('/live/score/') && (
            <SupportContact className="mt-10 border-t border-hairline pt-4" />
          )}
        </main>
      </div>

      {/* Mobile bottom tab bar */}
      {!isDesktop && (
        <BottomTabBar
          onMoreTap={() => setMoreOpen(true)}
          moreActive={moreOpen}
          unreadNotifications={unreadCount}
        />
      )}
      </>)}

      {/* More sheet */}
      {moreOpen && (
        <MoreSheet
          onClose={() => setMoreOpen(false)}
          unreadNotifications={unreadCount}
          onOpenNotifications={() => { setMoreOpen(false); setNotifPanelOpen(true) }}
          teamNames={teamNames}
        />
      )}

      {/* Notification panel */}
      {notifPanelOpen && (
        <NotificationPanel
          notifications={notifications}
          unreadCount={unreadCount}
          onMarkAsRead={markAsRead}
          onMarkAllAsRead={markAllAsRead}
          onDelete={deleteNotification}
          onClearRead={clearAllRead}
          onClose={() => setNotifPanelOpen(false)}
        />
      )}

      {/* Onboarding modal — non-dismissable, blocks the app until the profile
          is complete (core contact set, see AuthProvider.isProfileComplete).
          Skipped while impersonating: the "View as" session can neither save
          (assertWritable blocks writes) nor refresh the impersonated member,
          so the gate would trap the admin in an unclosable modal. */}
      {user && isApproved && !isProfileComplete && !isImpersonating && (
        <ProfileEditModal
          open
          onClose={() => {}}
          onboarding
          dismissable={false}
        />
      )}

      {/* Annual pre-licence data check (migration 270) — same hard-gate
          machinery, but only once the profile is COMPLETE: an incomplete
          profile already has the onboarding gate above, and stacking both would
          put two modals on screen asking for overlapping things. */}
      {user && isApproved && isProfileComplete && profileReviewDue && (
        <ProfileEditModal
          open
          onClose={() => {}}
          verify
          dismissable={false}
        />
      )}
    </div>
    </HouseholdSwitcherProvider>
  )
}
