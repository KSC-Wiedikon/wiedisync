import { useEffect, useState, useCallback, useRef, type ReactNode } from 'react'
import { NavLink, useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useAuth } from '../hooks/useAuth'
import { useHouseholdSwitcher } from '../hooks/useHouseholdSwitcher'
import { useTheme } from '../hooks/useTheme'
import TeamChip from './TeamChip'
import { accentOf } from './householdAccents'
import { cn } from '@/lib/utils'
import { liveHref, useLiveNow } from '../modules/live/useLiveNow'
import SwitchToggle from '@/components/SwitchToggle'
import LanguageDropdown from '@/components/LanguageDropdown'
import { avatarUrl } from '../utils/fileUrl'
import AdminToggle from './AdminToggle'
import { Button } from '@/components/ui/button'
import { Bell, LayoutGrid, UserX, PenSquare, PartyPopper, CalendarClock, LogIn, User, Users, Settings, ChevronDown, ScrollText, MessageSquare, Activity, GraduationCap, Newspaper, Coffee, Radio, ArrowLeftRight, Trophy, Globe, ExternalLink, Video } from 'lucide-react'
import { memberDisplayName } from '../utils/relations'
import { SCHEDULING_ORIGIN, externalAccountingOrigin } from '../lib/api'
import { buildAdminGroups, buildSuperadminItems, type AdminNavEntry } from '../lib/adminNav'
import NewMailDot from './NewMailDot'
import { useNewMailCount } from '../hooks/useMailboxAccounts'
import { canOpenMailbox } from '../lib/mailboxAccess'
import { buildFinanceGroups, navItemActive, type FinanceNavEntry } from '../lib/financeNav'
import { handlePWAExternalClick } from '../utils/pwa'
// Not from ChangelogPage: that would pull all its release notes into the first load.
import { version as APP_VERSION } from '../../package.json'
import { CLUB_WEBSITE_URL } from '../lib/clubWebsite'
import HostedByInfomaniak from './HostedByInfomaniak'
import { useDonateVisible } from '../modules/support/donateConfig'
import { useShowTournaments } from '../modules/tournaments/tournamentsApi'
import FestiveToggleRow from './festive/FestiveToggleRow'


/** Animated close: plays exit animation, then calls onClose after it finishes */
function useAnimatedClose(onClose: () => void) {
  const [closing, setClosing] = useState(false)
  const startClose = useCallback(() => {
    setClosing(true)
  }, [])
  const onAnimEnd = useCallback(() => {
    if (closing) onClose()
  }, [closing, onClose])
  return { closing, startClose, onAnimEnd }
}

const iconClass = 'h-5 w-5'

interface SheetItem { to: string; labelKey: string; icon: ReactNode; external?: boolean; href?: string }
interface SheetGroup { labelKey: string; items: SheetItem[] }
interface NavItem { to: string; labelKey: string; icon: ReactNode }

// Admin + finance nav come from `../lib/adminNav` / `../lib/financeNav` — ONE
// definition each, shared with the desktop mega-menu (`TopNav` via `useNavItems`)
// and, for admin, the /admin hub table. Adding a page there lights it up on every
// surface; this file only maps the shared entry (i18n key + icon component) onto
// the sheet's NavItem shape.
const toSheetItem = (e: AdminNavEntry | FinanceNavEntry): SheetItem => ({
  to: e.to,
  labelKey: e.labelKey,
  icon: <e.icon className={iconClass} />,
  href: 'href' in e ? e.href : undefined,
  external: 'external' in e ? e.external : undefined,
})

function buildSecondaryItems(
  sched: {
    isAdmin: boolean; isVorstand: boolean; canAccessFinance: boolean; isVbAdmin: boolean; isBbAdmin: boolean; hasTeam: boolean
    is_spielplaner: boolean; spielplanerTeamIds: string[]; coachTeamIds: string[]; teamResponsibleIds: string[]; canManageForms: boolean; canUseLivestream: boolean
    showTournaments: boolean
  },
): { primary: SheetItem[]; memberTools: SheetItem[]; finance: SheetGroup[]; spielplaner: SheetItem[] } {
  // Primary = items NOT already on the bottom tab bar (Home/Calendar/Games/
  // Trainings live there); shown ungrouped at the top of the sheet.
  const primary: SheetItem[] = [
    { to: '/events', labelKey: 'events', icon: <PartyPopper className={iconClass} /> },
  ]
  // Member tools — grouped under one header. Forms is here (author-only; gated);
  // News (the read feed) lives here too.
  const memberTools: SheetItem[] = [
    { to: '/teams', labelKey: 'teams', icon: <Users className={iconClass} /> },
    { to: '/absences', labelKey: 'absences', icon: <UserX className={iconClass} /> },
    { to: '/scorer', labelKey: 'scorer', icon: <PenSquare className={iconClass} /> },
    ...(sched.canManageForms ? [{ to: '/forms', labelKey: 'forms', icon: <ScrollText className={iconClass} /> }] : []),
    // J+S export — coaches and above (same audience as Forms authoring).
    ...(sched.canManageForms ? [{ to: '/js-export', labelKey: 'jsExport', icon: <GraduationCap className={iconClass} /> }] : []),
    // Stream Pi control — volleyball staff only (canUseLivestream); same gate as LivestreamPage.
    ...(sched.canUseLivestream ? [{ to: '/livestream', labelKey: 'livestream', icon: <Video className={iconClass} /> }] : []),
    ...(sched.showTournaments ? [{ to: '/tournaments', labelKey: 'tournaments', icon: <Trophy className={iconClass} /> }] : []),
    { to: '/news', labelKey: 'news', icon: <Newspaper className={iconClass} /> },
  ]
  // Finance — three labelled groups (member / team / club) from
  // `../lib/financeNav`, the SAME builder the desktop dropdown reads, so the two
  // surfaces cannot drift again. isTk mirrors useNavItems: section TK or anyone
  // with finance access gets the expense confirmation queue.
  const isTk = sched.isVbAdmin || sched.isBbAdmin || sched.canAccessFinance
  const finance: SheetGroup[] = buildFinanceGroups({ hasTeam: sched.hasTeam, isTk, canAccessFinance: sched.canAccessFinance, accountingOrigin: externalAccountingOrigin() })
    .map((g) => ({ labelKey: g.labelKey, items: g.items.map(toSheetItem) }))
  // Spielplaner tools — the whole game-scheduling feature opens as ONE "Planning"
  // entry (mirrors `useNavItems` / the desktop top nav); it has its own in-app
  // nav once you're in it. Game scheduling lives on its own subdomain, so link
  // out when SCHEDULING_ORIGIN differs from the current origin (SSO makes it
  // seamless), else stay in-app. Full & club Spielplaner land on Match
  // scheduling; a per-team Spielplaner who can't reach it lands on the manual
  // game calendar — and so do coaches/TRs (read-only planner view in v1).
  const schedExternal = typeof window !== 'undefined' && SCHEDULING_ORIGIN.replace(/\/$/, '') !== window.location.origin
  const hasSchedulingAccess =
    sched.isAdmin || sched.is_spielplaner || sched.spielplanerTeamIds.length > 0 ||
    sched.coachTeamIds.length > 0 || sched.teamResponsibleIds.length > 0
  const schedTo = sched.isAdmin || sched.is_spielplaner ? '/admin/terminplanung' : '/admin/spielplanung'
  const spielplaner: SheetItem[] = hasSchedulingAccess
    ? [{ to: schedTo, href: `${SCHEDULING_ORIGIN}${schedTo}`, external: schedExternal, labelKey: 'spielplanung', icon: <CalendarClock className={iconClass} /> }]
    : []
  return { primary, memberTools, finance, spielplaner }
}

// Superadmin block — rendered under its own top-level header, so it stays out of
// the sections above. `true` because the caller already gates on isSuperAdmin.
const superAdminItems: NavItem[] = buildSuperadminItems(true).map(toSheetItem)

function OptionsAccordion({ theme, toggleTheme, onClose }: { theme: string; toggleTheme: () => void; onClose?: () => void }) {
  const [open, setOpen] = useState(false)
  const { t } = useTranslation('nav')

  return (
    <div className="px-4 py-2">
      <button
        onClick={() => setOpen(!open)}
        className="flex w-full min-h-[44px] items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
      >
        <Settings className="h-5 w-5" />
        <span className="flex-1 text-left">{t('options', 'Options')}</span>
        <ChevronDown className={`h-4 w-4 transition-transform duration-200 ${open ? 'rotate-180' : ''}`} />
      </button>
      <div
        className={`grid transition-[grid-template-rows] duration-200 ${open ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'}`}
      >
        <div className="overflow-hidden">
          <div className="py-1">
            {/* Dark mode row */}
            <div className="flex min-h-12 items-center justify-between rounded-xl px-4 py-3">
              <span className="text-sm font-medium text-foreground/85">{t('darkMode', 'Dark mode')}</span>
              <SwitchToggle
                enabled={theme === 'dark'}
                onChange={toggleTheme}
                size="sm"
                ariaLabel={theme === 'dark' ? t('switchToLight') : t('switchToDark')}
                iconOff={
                  <svg viewBox="0 0 24 24" fill="currentColor">
                    <path d="M12 2.25a.75.75 0 01.75.75v2.25a.75.75 0 01-1.5 0V3a.75.75 0 01.75-.75zM7.5 12a4.5 4.5 0 119 0 4.5 4.5 0 01-9 0zM18.894 6.166a.75.75 0 00-1.06-1.06l-1.591 1.59a.75.75 0 101.06 1.061l1.591-1.59zM21.75 12a.75.75 0 01-.75.75h-2.25a.75.75 0 010-1.5H21a.75.75 0 01.75.75zM17.834 18.894a.75.75 0 001.06-1.06l-1.59-1.591a.75.75 0 10-1.061 1.06l1.59 1.591zM12 18a.75.75 0 01.75.75V21a.75.75 0 01-1.5 0v-2.25A.75.75 0 0112 18zM7.758 17.303a.75.75 0 00-1.061-1.06l-1.591 1.59a.75.75 0 001.06 1.061l1.591-1.59zM6 12a.75.75 0 01-.75.75H3a.75.75 0 010-1.5h2.25A.75.75 0 016 12zM6.697 7.757a.75.75 0 001.06-1.06l-1.59-1.591a.75.75 0 00-1.061 1.06l1.59 1.591z" />
                  </svg>
                }
                iconOn={
                  <svg viewBox="0 0 24 24" fill="currentColor">
                    <path fillRule="evenodd" d="M9.528 1.718a.75.75 0 01.162.819A8.97 8.97 0 009 6a9 9 0 009 9 8.97 8.97 0 003.463-.69.75.75 0 01.981.98 10.503 10.503 0 01-9.694 6.46c-5.799 0-10.5-4.701-10.5-10.5 0-4.368 2.667-8.112 6.46-9.694a.75.75 0 01.818.162z" clipRule="evenodd" />
                  </svg>
                }
              />
            </div>
            <FestiveToggleRow size="sm" className="flex min-h-12 items-center justify-between rounded-xl px-4 py-3 text-sm" />
            {/* Language row */}
            <div className="flex min-h-12 items-center justify-between rounded-xl px-4 py-3">
              <span className="text-sm font-medium text-foreground/85">{t('language', 'Language')}</span>
              <LanguageDropdown size="sm" />
            </div>
            {/* Admin toggle row */}
            <div className="flex min-h-12 items-center justify-between rounded-xl px-4 py-3">
              <span className="text-sm font-medium text-foreground/85">{t('adminMode', 'Admin mode')}</span>
              <AdminToggle size="sm" onAfterToggle={onClose} />
            </div>
            {/* Feedback row */}
            <NavLink
              to="/feedback"
              onClick={onClose}
              className={({ isActive }) =>
                `flex min-h-12 items-center gap-3 rounded-xl px-4 py-3 transition-colors ${
                  isActive
                    ? 'bg-selected text-selected-foreground'
                    : 'text-foreground/85 hover:bg-accent hover:text-foreground'
                }`
              }
            >
              <MessageSquare className="h-4 w-4" />
              <span className="text-sm font-medium">{t('feedback')}</span>
            </NavLink>
            {/* Status page row */}
            <NavLink
              to="/status"
              onClick={onClose}
              className={({ isActive }) =>
                `flex min-h-12 items-center gap-3 rounded-xl px-4 py-3 transition-colors ${
                  isActive
                    ? 'bg-selected text-selected-foreground'
                    : 'text-foreground/85 hover:bg-accent hover:text-foreground'
                }`
              }
            >
              <Activity className="h-4 w-4" />
              <span className="text-sm font-medium">{t('status', 'Status')}</span>
            </NavLink>
            {/* Version / Changelog row */}
            <NavLink
              to="/changelog"
              onClick={onClose}
              className="flex min-h-12 items-center justify-between rounded-xl px-4 py-3 transition-colors hover:bg-accent"
            >
              <span className="flex items-center gap-3 text-sm font-medium text-foreground/85">
                <ScrollText className="h-4 w-4" />
                {t('whatsNew', "What's New")}
              </span>
              <span className="font-mono text-xs font-semibold tabular-nums text-muted-foreground">v{APP_VERSION}</span>
            </NavLink>
            {/* Guide row */}
            <NavLink
              to="/guide"
              onClick={onClose}
              className={({ isActive }) => `flex min-h-12 items-center gap-3 rounded-xl px-4 py-3 transition-colors ${
                isActive ? 'bg-selected text-selected-foreground' : 'text-foreground/85 hover:bg-accent hover:text-foreground'
              }`}
            >
              <GraduationCap className="h-4 w-4" />
              <span className="text-sm font-medium">{t('guide')}</span>
            </NavLink>
          </div>
        </div>
      </div>
    </div>
  )
}

interface MoreSheetProps {
  onClose: () => void
  unreadNotifications?: number
  onOpenNotifications?: () => void
  /** Player teams then staff-only (coach / TR) teams, deduped — see Layout. */
  teamNames?: string[]
}

export default function MoreSheet({ onClose, unreadNotifications = 0, onOpenNotifications, teamNames = [] }: MoreSheetProps) {
  const { user, isApproved, isAdmin, isGlobalAdmin, isSuperAdmin, isVorstand, isFinance, canAccessFinance, isVbAdmin, isBbAdmin, is_spielplaner, spielplanerTeamIds, coachTeamIds, teamResponsibleIds, memberTeamIds, captainTeamIds, canUseLivestream, logout, householdMembers, actingMember } = useAuth()
  // While on a linked account the avatar wears that member's accent ring.
  const actingAccent = actingMember
    ? accentOf(householdMembers.find((m) => Number(m.id) === Number(actingMember.id))?.accent)
    : null
  const { openSwitcher } = useHouseholdSwitcher()
  const { t: tCommon } = useTranslation('common')
  const canManageForms = isAdmin || isVorstand || coachTeamIds.length > 0 || teamResponsibleIds.length > 0
  const showTournaments = useShowTournaments(!!user, isApproved)
  // Same derivation as useNavItems: roster member, coach/TR or captain of an
  // active team unlocks the Team finance group.
  const hasTeam = memberTeamIds.length > 0 || coachTeamIds.length > 0 || captainTeamIds.length > 0
  // For the scope-aware active state of `/fines?scope=…` entries — NavLink's own
  // isActive ignores the query and would light both at once.
  const location = useLocation()
  // Live scoreboard entry only while a match is live (or you're on /live).
  const liveNow = useLiveNow()
  const showLive = liveNow.live || location.pathname.startsWith('/live')
  // scheduling: null — on mobile the Spielplanung entry keeps its own section
  // below (see buildSecondaryItems), it does not lead the Planning group.
  // isSuperAdmin: false — the superadmin block renders separately, below.
  const adminGroups = buildAdminGroups({ isAdmin, mailbox: canOpenMailbox({ isAdmin, isVorstand, isFinance }), isSuperAdmin: false, volleyballAdmin: isGlobalAdmin || isVbAdmin, scheduling: null })
    .map((g) => ({ labelKey: g.labelKey, items: g.items.map(toSheetItem) }))
  const { theme, toggleTheme } = useTheme()
  const { t } = useTranslation('nav')
  const { t: tn } = useTranslation('notifications')
  const { t: tSupport } = useTranslation('support')
  const donateVisible = useDonateVisible()
  const { closing, startClose, onAnimEnd } = useAnimatedClose(onClose)

  // Shared renderer for the internal admin/superadmin NavLinks — identical markup
  // per item, so drive both sections off their arrays instead of copy-pasting.
  const newMail = useNewMailCount()
  const renderNavItem = (item: NavItem) => (
    <NavLink
      key={item.to}
      to={item.to}
      onClick={startClose}
      className={({ isActive }) =>
        `flex min-h-12 items-center gap-3 rounded-xl px-4 py-3 text-sm font-medium transition-colors ${
          isActive
            ? 'bg-selected text-selected-foreground'
            : 'text-foreground/85 hover:bg-accent hover:text-foreground'
        }`
      }
    >
      {item.icon}
      {t(item.labelKey)}
      {item.to === '/admin/mailbox' && <NewMailDot count={newMail} className="ml-auto" />}
    </NavLink>
  )

  // Swipe-down-to-close: matches NotificationPanel + the Vaul-based detail
  // modals (Training/Game/Event). Drag is only consumed when the inner scroll
  // is at the top, so a downward swipe in the middle of a long admin nav
  // still scrolls the list normally.
  const scrollRef = useRef<HTMLDivElement>(null)
  const [dragY, setDragY] = useState(0)
  const touchStart = useRef<{ y: number; scrollTop: number } | null>(null)

  const onTouchStart = useCallback((e: React.TouchEvent) => {
    const el = scrollRef.current
    if (!el) return
    touchStart.current = { y: e.touches[0].clientY, scrollTop: el.scrollTop }
  }, [])

  const onTouchMove = useCallback((e: React.TouchEvent) => {
    if (!touchStart.current) return
    const dy = e.touches[0].clientY - touchStart.current.y
    if (touchStart.current.scrollTop <= 0 && dy > 0) {
      setDragY(dy)
      e.preventDefault()
    }
  }, [])

  const onTouchEnd = useCallback(() => {
    if (dragY > 100) {
      startClose()
    }
    setDragY(0)
    touchStart.current = null
  }, [dragY, startClose])

  // Prevent body scroll when sheet is open
  useEffect(() => {
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = ''
    }
  }, [])

  // Modal focus management (same as NotificationPanel): focus the dialog on open,
  // give focus back to the trigger on close, Escape closes.
  const dialogRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const previouslyFocused = document.activeElement as HTMLElement | null
    dialogRef.current?.focus()
    return () => previouslyFocused?.focus?.()
  }, [])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') startClose() }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [startClose])

  return (
    <div className="fixed inset-0 z-50" onClick={startClose}>
      {/* Backdrop */}
      <div className={`absolute inset-0 bg-stone-900/60 backdrop-blur-sm dark:bg-black/70 ${closing ? 'animate-fade-out' : 'animate-fade-in'}`} />

      {/* Sheet — animation lives on this wrapper; scrolling lives on the inner
          container so iOS Safari doesn't lose touch-scroll when the parent
          carries an active transform from the slide-up keyframes. */}
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={t('more')}
        tabIndex={-1}
        className={`outline-none absolute bottom-0 left-0 right-0 flex max-h-[85vh] flex-col rounded-t-2xl border border-b-0 border-border bg-card shadow-xl ${closing ? 'animate-sheet-down' : 'animate-sheet-up'}`}
        style={dragY > 0 ? { transform: `translateY(${dragY}px)`, transition: 'none' } : undefined}
        onClick={(e) => e.stopPropagation()}
        onAnimationEnd={(e) => { if (e.target === e.currentTarget) onAnimEnd() }}
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={onTouchEnd}
      >
        {/* Close row — the entire top strip is one big tap target. The visual
            handle bar in the middle is part of the same button so tapping it
            also dismisses (no more "is this thing interactive?" guessing). */}
        <button
          type="button"
          onClick={startClose}
          aria-label={t('close', { defaultValue: 'Close' })}
          className="relative flex shrink-0 items-center justify-center rounded-t-2xl bg-card pb-2 pt-3 transition-colors hover:bg-muted active:bg-accent"
        >
          <span className="h-1.5 w-12 rounded-full bg-border" />
          <span className="absolute right-3 top-1.5 inline-flex h-9 w-9 items-center justify-center rounded-full text-muted-foreground">
            <ChevronDown className="h-5 w-5" />
          </span>
        </button>

        {/* Scrollable body — ref drives the swipe-from-top scrollTop check */}
        <div ref={scrollRef} className="pb-safe flex-1 overflow-y-auto overscroll-contain">

        {/* Nav items */}
        <nav className="px-4 pb-2">
          {/* Hosting partner — first thing in the sheet. */}
          <div className="flex justify-center pb-1 pt-1.5">
            <HostedByInfomaniak layout="inline" logoClassName="h-6" />
          </div>
          {/* Public club website — for everyone, signed in or not. Near the top of
              the sheet since the home header's kscw.ch button gave its place to
              the hosting partner. Mirrors the full-width gold "Wiedisync" button in
              kscw.ch's phone menu. A new tab (in a PWA, the system browser). */}
          <a
            href={CLUB_WEBSITE_URL}
            target="_blank"
            rel="noopener noreferrer"
            onClick={startClose}
            className="mt-2 flex min-h-12 w-full items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm bg-gold-400 font-semibold text-brand-900 hover:bg-gold-500 transition-colors"
          >
            <Globe className={iconClass} />
            {t('clubWebsite')} · kscw.ch
            <ExternalLink className="h-4 w-4 opacity-70" />
          </a>
          <div className="my-2 border-t border-border" />
          {/* Notifications row */}
          {user && isApproved && onOpenNotifications && (
            <>
              <button
                onClick={onOpenNotifications}
                className="flex min-h-12 w-full items-center gap-3 rounded-xl px-4 py-3 text-sm font-medium text-foreground/85 transition-colors hover:bg-accent hover:text-foreground"
              >
                <div className="relative">
                  <Bell className={iconClass} />
                  {unreadNotifications > 0 && (
                    <span className="absolute -right-1 -top-1 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-red-500 px-0.5 text-[9px] font-bold tabular-nums text-white ring-2 ring-card">
                      <span aria-hidden="true">{unreadNotifications > 99 ? '99+' : unreadNotifications}</span>
                      <span className="sr-only">{tn('unreadBadge', { count: unreadNotifications })}</span>
                    </span>
                  )}
                </div>
                {t('notifications')}
              </button>
              <div className="my-2 border-t border-border" />
            </>
          )}
          {/* Live scoreboard — public like on desktop (spectators follow it
              without an account), so it sits outside the approved-member
              block below. The bottom tab bar has no room for it. */}
          {showLive && renderNavItem({ to: liveNow.live ? liveHref(liveNow.channel) : '/live', labelKey: 'live', icon: <Radio className={cn(iconClass, liveNow.live && 'text-red-500 motion-safe:animate-pulse')} /> })}
          {(!user || !isApproved) ? null : (() => {
            const groups = buildSecondaryItems({ isAdmin, isVorstand, canAccessFinance, isVbAdmin, isBbAdmin, hasTeam, is_spielplaner, spielplanerTeamIds, coachTeamIds, teamResponsibleIds, canManageForms, canUseLivestream, showTournaments })
            const renderItem = (item: SheetItem) => (
              item.external ? (
                <a
                  key={item.to}
                  href={item.href}
                  onClick={(e) => { handlePWAExternalClick(e, item.href!); startClose() }}
                  className="flex min-h-12 items-center gap-3 rounded-xl px-4 py-3 text-sm font-medium text-foreground/85 transition-colors hover:bg-accent hover:text-foreground"
                >
                  {item.icon}
                  {t(item.labelKey)}
                </a>
              ) : (
                <NavLink
                  key={item.to}
                  to={item.to}
                  onClick={startClose}
                  className={({ isActive }) =>
                    `flex min-h-12 items-center gap-3 rounded-xl px-4 py-3 text-sm font-medium transition-colors ${
                      (item.to.includes('?') ? navItemActive(location, item.to) : isActive)
                        ? 'bg-selected text-selected-foreground'
                        : 'text-foreground/85 hover:bg-accent hover:text-foreground'
                    }`
                  }
                >
                  {item.icon}
                  {t(item.labelKey)}
                </NavLink>
              )
            )
            return (
              <>
                {groups.primary.map(renderItem)}
                {groups.memberTools.length > 0 && (
                  <>
                    <div className="my-2 border-t border-border" />
                    <p className="mb-1 px-4 text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                      {t('memberTools')}
                    </p>
                    {groups.memberTools.map(renderItem)}
                  </>
                )}
                {groups.finance.length > 0 && (
                  <>
                    <div className="my-2 border-t border-border" />
                    <p className="mb-1 px-4 text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                      {t('finance')}
                    </p>
                    {/* Sub-headers use the same markup as the admin groups below. */}
                    {groups.finance.map((g) => (
                      <div key={g.labelKey}>
                        <p className="mb-0.5 mt-2 px-4 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground/80">
                          {t(g.labelKey)}
                        </p>
                        {g.items.map(renderItem)}
                      </div>
                    ))}
                  </>
                )}
                {groups.spielplaner.length > 0 && (
                  <>
                    {/* No section header — the single "Planning" item is already
                        self-describing (a "Planning" header would just repeat it). */}
                    <div className="my-2 border-t border-border" />
                    {groups.spielplaner.map(renderItem)}
                  </>
                )}
              </>
            )
          })()}

          {/* Admin/Superadmin nav gated on ROLE, not the toggle — the navbar is
              always complete for privileged users; the admin-mode toggle only
              changes data scope. Routes enforce the same raw-role gate.
              Gated on the built groups (not isAdmin) so a plain vorstand still
              gets the section for the club mailbox alone. */}
          {adminGroups.length > 0 && (
            <>
              <div className="my-2 border-t border-border" />
              <p className="mb-1 px-4 text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                {t('admin')}
              </p>
              {/* Hub first: the searchable /admin table is the fastest way to a
                  tool on a phone, where the sections below are a long scroll. */}
              {renderNavItem({ to: '/admin', labelKey: 'allAdminTools', icon: <LayoutGrid className={iconClass} /> })}
              {adminGroups.map((g) => (
                <div key={g.labelKey}>
                  <p className="mb-0.5 mt-2 px-4 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground/80">
                    {t(g.labelKey)}
                  </p>
                  {g.items.map(renderNavItem)}
                </div>
              ))}
            </>
          )}

          {isSuperAdmin && (
            <>
              <div className="my-2 border-t border-border" />
              <p className="mb-1 px-4 text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                {t('superadmin')}
              </p>
              {superAdminItems.map(renderNavItem)}
            </>
          )}
        </nav>

        {/* Divider */}
        <div className="mx-4 border-t border-border" />

        {/* User section */}
        {user ? (
          <>
            <div className="px-4 py-3">
              {/* Profile link + name + teams — whole row opens profile */}
              <div className="flex items-center gap-3">
                <NavLink
                  to="/profile"
                  onClick={startClose}
                  className="flex min-w-0 flex-1 items-center gap-3 rounded-xl -mx-2 px-2 py-1 hover:bg-accent"
                  aria-label={t('myProfile')}
                >
                  <div className={cn('flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full bg-muted text-muted-foreground', actingAccent && ['ring-2 ring-offset-2 ring-offset-background', actingAccent.ring])}>
                    {user.photo ? (
                      <img
                        src={avatarUrl(user.photo, 40)}
                        alt=""
                        className="h-10 w-10 rounded-full object-cover"
                      />
                    ) : (
                      <User className={iconClass} />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <span className="block break-words text-sm font-semibold leading-snug text-foreground">
                      {memberDisplayName(user)}
                    </span>
                    {teamNames.length > 0 && (
                      <div className="mt-0.5 flex flex-wrap gap-1">
                        {teamNames.map((name) => (
                          <TeamChip key={name} team={name} size="sm" />
                        ))}
                      </div>
                    )}
                  </div>
                </NavLink>
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => {
                    logout()
                    startClose()
                  }}
                  className="shrink-0 text-red-600 hover:bg-red-50 hover:text-red-700 dark:text-red-400 dark:hover:bg-red-950/40 dark:hover:text-red-300"
                >
                  {t('logout')}
                </Button>
              </div>
              {/* Household account chooser — shown only for a login that
                  administers other members. Opens the shell's single chooser. */}
              {householdMembers.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    startClose()
                    openSwitcher()
                  }}
                  className="mt-2 flex min-h-[44px] w-full items-center gap-3 rounded-xl -mx-2 px-2 text-left text-sm font-medium text-foreground/85 hover:bg-accent hover:text-foreground"
                >
                  <ArrowLeftRight className="h-5 w-5 shrink-0" />
                  {tCommon('switchAccount')}
                </button>
              )}
            </div>

            {/* Support-the-developer row — personal, not a club channel, so it
                sits with the profile rather than among the app's own settings.
                Hidden for under-18s and while impersonating (useDonateVisible). */}
            {donateVisible && (
              <>
                <div className="mx-4 border-t border-border" />
                <NavLink
                  to="/support"
                  onClick={startClose}
                  className={({ isActive }) =>
                    `mx-4 flex min-h-12 items-center gap-3 rounded-xl px-2 py-3 transition-colors ${
                      isActive
                        ? 'bg-selected text-selected-foreground'
                        : 'text-foreground/85 hover:bg-accent hover:text-foreground'
                    }`
                  }
                >
                  <Coffee className="h-5 w-5" />
                  <span className="text-sm font-medium">{tSupport('menuLabel')}</span>
                </NavLink>
              </>
            )}

            {/* Options section — expandable */}
            <div className="mx-4 border-t border-border" />
            <OptionsAccordion theme={theme} toggleTheme={toggleTheme} onClose={startClose} />
          </>
        ) : (
          <>
            <div className="px-4 py-3 space-y-3">
              {/* Sign in — own row */}
              <NavLink
                to="/login"
                onClick={startClose}
                className="flex min-h-[44px] items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium text-primary transition-colors hover:bg-accent dark:text-gold-400"
              >
                <LogIn className={iconClass} />
                {t('signIn')}
              </NavLink>

              {/* Toggles — expandable */}
              <OptionsAccordion theme={theme} toggleTheme={toggleTheme} onClose={startClose} />
            </div>
          </>
        )}

        {/* Legal links */}
        <div className="mx-4 border-t border-border" />
        <div className="flex items-center justify-center gap-3 px-4 py-3 text-xs text-muted-foreground/80">
          <NavLink to="/datenschutz" onClick={startClose} className="hover:text-foreground">
            {t('privacy')}
          </NavLink>
          <span>·</span>
          <NavLink to="/impressum" onClick={startClose} className="hover:text-foreground">
            {t('impressum')}
          </NavLink>
        </div>
        </div>
      </div>
    </div>
  )
}
