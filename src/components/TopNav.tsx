import NewMailDot from './NewMailDot'
import { useState } from 'react'
import { NavLink, useLocation, useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import {
  ChevronDown, Settings, MessageSquare, Activity, ScrollText, GraduationCap, LogOut, User as UserIcon, Coffee, ArrowRight, LayoutGrid, ArrowLeftRight, Check, Globe,
} from 'lucide-react'
import { useAuth } from '../hooks/useAuth'
import { useHouseholdSwitcher } from '../hooks/useHouseholdSwitcher'
import { useDonateVisible } from '../modules/support/donateConfig'
import { useTheme } from '../hooks/useTheme'
import { useNavItems, type NavItem } from '../hooks/useNavItems'
import { navItemActive, navPathMatches } from '../lib/financeNav'
import { avatarUrl } from '../utils/fileUrl'
import { memberDisplayName, memberFirstName } from '../utils/relations'
import { openExternalApp, handlePWAExternalClick } from '../utils/pwa'
// Not from ChangelogPage: that would pull all its release notes into the first load.
import { version as APP_VERSION } from '../../package.json'
import { CLUB_WEBSITE_URL } from '../lib/clubWebsite'
import HostedByInfomaniak from './HostedByInfomaniak'
import NotificationBell from './NotificationBell'
import AdminToggle from './AdminToggle'
import SwitchToggle from '@/components/SwitchToggle'
import IconButton from '@/components/IconButton'
import { Button } from '@/components/ui/button'
import LanguageDropdown from '@/components/LanguageDropdown'
import TeamChip from './TeamChip'
import HouseholdAvatar from './HouseholdAvatar'
import { accentOf } from './householdAccents'
import { cn } from '@/lib/utils'
import {
  DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator,
} from '@/components/ui/dropdown-menu'
import { Popover, PopoverTrigger, PopoverContent } from '@/components/ui/popover'
import FestiveCrest from './festive/FestiveCrest'
import FestiveToggleRow from './festive/FestiveToggleRow'

interface TopNavProps {
  unreadCount: number
  onOpenNotifications: () => void
  /** Player teams then staff-only (coach / TR) teams, deduped — see Layout. */
  teamNames: string[]
}

const TRIGGER_ACTIVE = 'bg-selected text-selected-foreground'
const SECTION_LABEL = 'text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground'
const TRIGGER_IDLE = 'text-muted-foreground hover:bg-accent hover:text-foreground'

/** A grouped top-nav category that opens a dropdown of its items. */
function NavCategory({
  label, items, groups, extra, extraLabel, footerItem, wide,
}: {
  label: string
  /** Flat item list — mutually exclusive with `groups`. */
  items?: NavItem[]
  /** Labeled sections rendered with sub-headers (used by the Admin dropdown). */
  groups?: Array<{ label: string; items: NavItem[] }>
  extra?: NavItem[]
  extraLabel?: string
  /** Full-width link pinned to the bottom (the Admin dropdown's "/admin" hub). */
  footerItem?: NavItem
  /**
   * Mega-menu layout: sections flow into balanced CSS columns instead of one
   * scrolling stack. The Admin dropdown outgrew the single column (19 entries
   * across 6 sections needed a scrollbar on a 1080p screen).
   */
  wide?: boolean
}) {
  const location = useLocation()
  const navigate = useNavigate()
  const flat = groups ? groups.flatMap((g) => g.items) : (items ?? [])
  const all = [...flat, ...(extra ?? []), ...(footerItem ? [footerItem] : [])]
  // Trigger: pathname only, so `/fines` opens the section whichever `?scope`
  // is (or isn't) set. Items below use the stricter navItemActive.
  const isActive = all.some((i) => i.to && navPathMatches(location.pathname, i.to))

  const go = (item: NavItem) => {
    // External hops (e.g. the Spielplanung subdomain) break out of an installed
    // PWA into the system browser instead of getting trapped in the standalone
    // window; in a normal tab `openExternalApp` navigates in place.
    if (item.external && item.href) openExternalApp(item.href)
    else navigate(item.to)
  }

  const renderItem = (item: NavItem) => {
    // Query-carrying entries (`/fines?scope=mine` vs `?scope=team`) light up
    // only when the scope agrees — never both at once.
    const active = navItemActive(location, item.to)
    return (
      <DropdownMenuItem
        key={item.to}
        onSelect={() => go(item)}
        // Hover/keyboard focus stays NEUTRAL: the shadcn focus style is
        // `accent-foreground`, which is gold in dark mode, so the item under
        // the pointer would read as a second selected page. Current page =
        // the inverted-neutral `selected` fill (selection is never primary).
        className={cn(
          'relative min-h-10 cursor-pointer gap-2.5 rounded-md px-2.5',
          active
            ? 'bg-selected font-medium text-selected-foreground focus:bg-selected/90 focus:text-selected-foreground [&>svg]:text-selected-foreground/80'
            : 'text-foreground/85 focus:bg-accent focus:text-foreground',
        )}
      >
        {item.icon}
        <span className="flex-1">{item.label}</span>
        <NewMailDot count={item.newMail ?? 0} />
      </DropdownMenuItem>
    )
  }

  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <button
          className={`relative flex h-9 items-center gap-1 whitespace-nowrap rounded-xl px-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${isActive ? TRIGGER_ACTIVE : TRIGGER_IDLE}`}
        >
          {label}
          <NewMailDot count={flat.reduce((n, i) => n + (i.newMail ?? 0), 0)} />
          <ChevronDown className="h-3.5 w-3.5 opacity-60" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        className={wide ? 'w-[48rem] max-w-[calc(100vw-1.5rem)] p-2' : 'min-w-[14rem]'}
      >
        {groups ? (
          wide ? (
            /* Balanced CSS columns: sections keep their own header and never split
               across a column boundary (break-inside-avoid). Arrow-key/typeahead
               navigation still follows DOM order, so grouping stays intact. */
            <div className="columns-3 gap-2 [column-fill:balance]">
              {groups.map((g) => (
                <div key={g.label} className="mb-2 break-inside-avoid">
                  <DropdownMenuLabel className={SECTION_LABEL}>{g.label}</DropdownMenuLabel>
                  {g.items.map(renderItem)}
                </div>
              ))}
            </div>
          ) : (
            groups.map((g, gi) => (
              <div key={g.label}>
                {gi > 0 && <DropdownMenuSeparator />}
                <DropdownMenuLabel className={SECTION_LABEL}>{g.label}</DropdownMenuLabel>
                {g.items.map(renderItem)}
              </div>
            ))
          )
        ) : (
          (items ?? []).map(renderItem)
        )}
        {extra && extra.length > 0 && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuLabel className={SECTION_LABEL}>{extraLabel}</DropdownMenuLabel>
            {wide ? (
              <div className="columns-3 gap-2">
                {extra.map((item) => (
                  <div key={item.to} className="break-inside-avoid">{renderItem(item)}</div>
                ))}
              </div>
            ) : (
              extra.map(renderItem)
            )}
          </>
        )}
        {footerItem && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onSelect={() => go(footerItem)}
              className="cursor-pointer justify-center gap-2 text-sm font-medium text-primary focus:text-primary dark:text-gold-400 dark:focus:text-gold-300 [&>svg]:text-current"
            >
              {footerItem.icon}
              {footerItem.label}
              <ArrowRight className="h-4 w-4" />
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export default function TopNav({ unreadCount, onOpenNotifications, teamNames }: TopNavProps) {
  const { t } = useTranslation('nav')
  const { t: tSupport } = useTranslation('support')
  const donateVisible = useDonateVisible()
  const { user, isAdmin, isApproved, isSuperAdmin, logout, householdMembers, realUser, actingMember, switchTo } = useAuth()
  // While on a linked account the avatar wears that member's accent ring, so the
  // navbar alone says "this is not you".
  const actingAccent = actingMember
    ? accentOf(householdMembers.find((m) => Number(m.id) === Number(actingMember.id))?.accent)
    : null
  const { openSwitcher } = useHouseholdSwitcher()
  const { t: tCommon } = useTranslation('common')
  const { theme, toggleTheme } = useTheme()
  const navigate = useNavigate()
  const [optionsOpen, setOptionsOpen] = useState(false)
  const { navItems, memberToolsItems, financeGroups, schedulingItem, adminGroups, superadminItems } =
    useNavItems(!!user, isApproved)

  // navItems[0] is always Home — it stays a direct link; the rest (Calendar,
  // Games, Trainings, Events) live under the "Activities" dropdown.
  const activityItems = navItems.slice(1)

  const iconBtn = 'rounded-xl p-2 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
  const closeOptions = () => setOptionsOpen(false)

  const optLink = (to: string, icon: React.ReactNode, label: string) => (
    <NavLink
      to={to}
      onClick={closeOptions}
      className={({ isActive }) =>
        `flex min-h-10 items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
          isActive
            ? 'bg-selected text-selected-foreground'
            : 'text-muted-foreground hover:bg-accent hover:text-foreground'
        }`
      }
    >
      {icon}
      {label}
    </NavLink>
  )

  return (
    <header className="z-30 flex h-14 shrink-0 items-center gap-1 border-b border-hairline bg-card/95 px-3 backdrop-blur">
      {/* Logo → home */}
      <NavLink
        to="/"
        end
        className="mr-1 flex shrink-0 items-center rounded-xl p-1 transition-colors hover:bg-accent"
        aria-label="Wiedisync"
      >
        <FestiveCrest
          src={theme === 'light' ? '/wiedisync_blau.png' : '/wiedisync_weiss.png'}
          alt="Wiedisync"
          className="h-8 w-auto"
        />
      </NavLink>

      {/* Hosting partner — on every page, next to the logo. */}
      <div className="mx-1.5 h-7 w-px shrink-0 bg-border" aria-hidden="true" />
      <HostedByInfomaniak className="mr-3" />

      {/* Left: grouped categories */}
      <nav className="flex items-center gap-0.5">
        <NavLink
          to="/"
          end
          className={({ isActive }) =>
            `inline-flex h-9 items-center whitespace-nowrap rounded-xl px-3 text-sm font-medium transition-colors ${isActive ? TRIGGER_ACTIVE : TRIGGER_IDLE}`
          }
        >
          {t('home')}
        </NavLink>

        {activityItems.length > 0 && (
          <NavCategory label={t('activities')} items={activityItems} />
        )}
        {memberToolsItems.length > 0 && (
          <NavCategory label={t('memberTools')} items={memberToolsItems} />
        )}
        {/* Three labelled groups (member / team / club) from `../lib/financeNav`;
            empty groups are already dropped, so gate on the groups themselves. */}
        {financeGroups.length > 0 && (
          <NavCategory label={t('finance')} groups={financeGroups} />
        )}
        {/* Game scheduling: non-admin Spielplaner get a direct top-level button;
            admins get it inside the Admin dropdown (leadingItem) instead. */}
        {schedulingItem && !isAdmin && (
          schedulingItem.external && schedulingItem.href ? (
            <a
              href={schedulingItem.href}
              onClick={(e) => handlePWAExternalClick(e, schedulingItem.href!)}
              className={`inline-flex h-9 items-center whitespace-nowrap rounded-xl px-3 text-sm font-medium transition-colors ${TRIGGER_IDLE}`}
            >
              {schedulingItem.label}
            </a>
          ) : (
            <NavLink
              to={schedulingItem.to}
              className={({ isActive }) =>
                `inline-flex h-9 items-center whitespace-nowrap rounded-xl px-3 text-sm font-medium transition-colors ${isActive ? TRIGGER_ACTIVE : TRIGGER_IDLE}`
              }
            >
              {schedulingItem.label}
            </NavLink>
          )
        )}
        {/* Gate on the groups themselves, not isAdmin: useNavItems already gates
            each entry by role and drops empty groups, so a plain vorstand still
            gets the section for the club mailbox alone. */}
        {adminGroups.length > 0 && (
          <NavCategory
            label={t('admin')}
            groups={adminGroups}
            extra={isSuperAdmin ? superadminItems : undefined}
            extraLabel={t('superadmin')}
            footerItem={{ to: '/admin', label: t('allAdminTools'), icon: <LayoutGrid className="h-4 w-4" /> }}
            wide
          />
        )}
      </nav>

      {/* Spacer pushes the action cluster to the far right */}
      <div className="flex-1" />

      {/* Right: actions */}
      <div className="flex shrink-0 items-center gap-0.5">
        {user && isApproved && <NotificationBell unreadCount={unreadCount} onClick={onOpenNotifications} />}

        {/* Public club website — mirrors the gold "Wiedisync" button in kscw.ch's
            header. A new tab (in a PWA, the system browser). */}
        <a
          href={CLUB_WEBSITE_URL}
          target="_blank"
          rel="noopener noreferrer"
          title={`${t('clubWebsite')} (kscw.ch)`}
          className="mx-1 inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-lg px-3 text-sm bg-gold-400 font-semibold text-brand-900 hover:bg-gold-500 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Globe className="h-4 w-4" />
          kscw.ch
        </a>

        <NavLink
          to="/guide"
          aria-label={t('guide')}
          title={t('guide')}
          className={({ isActive }) => `${iconBtn} ${isActive ? 'bg-selected !text-selected-foreground hover:bg-selected/90' : ''}`}
        >
          <GraduationCap className="h-5 w-5" />
        </NavLink>

        {/* Options — a popover (not a menu) so the toggles + nested language
            dropdown work without auto-closing on interaction. */}
        <Popover open={optionsOpen} onOpenChange={setOptionsOpen}>
          <PopoverTrigger asChild>
            <IconButton label={t('options', 'Options')} className="rounded-xl">
              <Settings className="!size-5" />
            </IconButton>
          </PopoverTrigger>
          <PopoverContent align="end" className="w-72 p-1.5">
            <div className="flex items-center justify-between rounded-lg px-3 py-2 text-sm">
              <span className="font-medium text-foreground/85">{t('darkMode', 'Dark mode')}</span>
              <SwitchToggle
                enabled={theme === 'dark'}
                onChange={toggleTheme}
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
            <FestiveToggleRow className="flex items-center justify-between rounded-lg px-3 py-2 text-sm" />
            <div className="flex items-center justify-between rounded-lg px-3 py-2 text-sm">
              <span className="font-medium text-foreground/85">{t('language', 'Language')}</span>
              <LanguageDropdown />
            </div>
            {isAdmin && (
              <div className="flex items-center justify-between rounded-lg px-3 py-2 text-sm">
                <span className="font-medium text-foreground/85">{t('adminMode', 'Admin mode')}</span>
                <AdminToggle />
              </div>
            )}
            {householdMembers.length > 0 && (
              <button
                type="button"
                onClick={() => { closeOptions(); openSwitcher() }}
                className="flex min-h-11 w-full items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              >
                <ArrowLeftRight className="h-4 w-4" />
                {tCommon('switchAccount')}
              </button>
            )}
            <div className="-mx-1.5 my-1 h-px bg-border" />
            {optLink('/feedback', <MessageSquare className="h-4 w-4" />, t('feedback'))}
            {optLink('/status', <Activity className="h-4 w-4" />, t('status', 'Status'))}
            <NavLink
              to="/changelog"
              onClick={closeOptions}
              className="flex min-h-10 items-center justify-between rounded-lg px-3 py-2 text-sm font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            >
              <span className="flex items-center gap-3">
                <ScrollText className="h-4 w-4" />
                {t('whatsNew', "What's New")}
              </span>
              <span className="font-mono text-xs tabular-nums text-muted-foreground/80">v{APP_VERSION}</span>
            </NavLink>
          </PopoverContent>
        </Popover>

        {/* Profile / sign in */}
        {user ? (
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                className="gap-1 rounded-xl px-1"
                aria-label={t('myProfile')}
                title={t('myProfile')}
              >
                {user.photo ? (
                  <img src={avatarUrl(user.photo, 32)} alt=""
                    className={cn('h-8 w-8 shrink-0 rounded-full object-cover', actingAccent && ['ring-2 ring-offset-2 ring-offset-background', actingAccent.ring])} />
                ) : (
                  <div className={cn('flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-bold text-muted-foreground', actingAccent && ['ring-2 ring-offset-2 ring-offset-background', actingAccent.ring])}>
                    {`${memberFirstName(user)[0] ?? ''}${user.last_name?.[0] ?? ''}`.toUpperCase()}
                  </div>
                )}
                <ChevronDown className="h-4 w-4 text-muted-foreground/80" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-60">
              <div className="px-2 py-1.5">
                <div className="break-words text-sm font-semibold leading-snug text-foreground">
                  {memberDisplayName(user)}
                </div>
                {teamNames.length > 0 && (
                  <div className="mt-1 flex flex-wrap gap-1">
                    {teamNames.map((name) => (
                      <TeamChip key={name} team={name} size="sm" />
                    ))}
                  </div>
                )}
              </div>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => navigate('/profile')} className="cursor-pointer gap-2.5">
                <UserIcon className="h-4 w-4" />
                {t('myProfile')}
              </DropdownMenuItem>
              {/* Household identities, inline — one tap from the open menu to
                  any of them (the account bar is the primary control; this is
                  where people look for "switch account" out of habit). Only
                  for a login that administers other members. */}
              {householdMembers.length > 0 && realUser && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuLabel className={SECTION_LABEL}>{tCommon('switchAccount')}</DropdownMenuLabel>
                  <DropdownMenuItem onSelect={() => { void switchTo(null) }} className="min-h-11 cursor-pointer gap-2.5">
                    <HouseholdAvatar photo={realUser.photo} name={memberFirstName(realUser)} size="sm" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate" title={memberFirstName(realUser)}>{memberFirstName(realUser)}</span>
                      <span className="block truncate text-xs text-muted-foreground" title={tCommon('householdSelf')}>{tCommon('householdSelf')}</span>
                    </span>
                    {!actingMember && <Check className="h-4 w-4 shrink-0 text-primary" />}
                  </DropdownMenuItem>
                  {householdMembers.map((m) => {
                    const active = !!actingMember && Number(actingMember.id) === Number(m.id)
                    return (
                      <DropdownMenuItem key={m.id} onSelect={() => { void switchTo(Number(m.id)) }} className="min-h-11 cursor-pointer gap-2.5">
                        <HouseholdAvatar photo={m.photo} name={m.first_name || ''} accent={accentOf(m.accent)} size="sm" />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate" title={m.first_name || m.last_name || undefined}>{m.first_name || m.last_name}</span>
                          <span className="block truncate text-xs text-muted-foreground" title={m.teams.length ? m.teams.join(', ') : tCommon('householdLinkedAccount')}>
                            {m.teams.length ? m.teams.join(', ') : tCommon('householdLinkedAccount')}
                          </span>
                        </span>
                        {active && <Check className="h-4 w-4 shrink-0 text-primary" />}
                      </DropdownMenuItem>
                    )
                  })}
                  <DropdownMenuSeparator />
                </>
              )}
              {/* Personal support link — above Logout, which stays last.
                  Hidden for under-18s and while impersonating (useDonateVisible). */}
              {donateVisible && (
                <DropdownMenuItem onSelect={() => navigate('/support')} className="cursor-pointer gap-2.5">
                  <Coffee className="h-4 w-4" />
                  {tSupport('menuLabel')}
                </DropdownMenuItem>
              )}
              <DropdownMenuItem onSelect={() => logout()} className="cursor-pointer gap-2.5 text-foreground/85">
                <LogOut className="h-4 w-4" />
                {t('logout')}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : (
          <NavLink
            to="/login"
            className="inline-flex h-9 items-center rounded-xl px-3 text-sm font-medium text-primary transition-colors hover:bg-accent dark:text-gold-400"
          >
            {t('signIn')}
          </NavLink>
        )}
      </div>
    </header>
  )
}
