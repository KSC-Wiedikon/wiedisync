import { Outlet, NavLink, useNavigate, useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useAuth } from '../hooks/useAuth'
import { useTheme } from '../hooks/useTheme'
import { isAuthenticated } from '../lib/api'
import LanguageDropdown from '@/components/LanguageDropdown'
import IconButton from '@/components/IconButton'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import VolleyballIcon from '@/components/VolleyballIcon'
import BasketballIcon from '@/components/BasketballIcon'
import { CalendarCheck, CalendarClock, Check, ChevronDown, ClipboardList, ExternalLink, LayoutDashboard, LogOut, Mail, Moon, Settings, Sun } from 'lucide-react'
import FestiveCrest from './festive/FestiveCrest'

const WIEDISYNC_URL = 'https://wiedisync.kscw.ch'

/**
 * Minimal shell for the Spielplanung subdomain's admin pages — logo, the two
 * scheduling sections (role-gated), language + dark-mode + logout. Deliberately
 * NOT the member-app `Layout`: its navigation targets member-only routes that
 * don't exist here. Opponent pages render bare (no shell), as on the member app.
 */
export default function SchedulingLayout() {
  const {
    user, isLoading, teamsLoading, logout,
    hasAdminAccessToSport, is_spielplaner, isAdmin, spielplanerTeamIds,
    coachTeamIds, teamResponsibleIds,
  } = useAuth()
  const { theme, toggleTheme } = useTheme()
  const { t } = useTranslation('nav')
  const { t: tb } = useTranslation('basketballScheduling')
  const navigate = useNavigate()
  const { pathname, search } = useLocation()

  // Don't render the shell with incomplete role context; the app-level
  // <BootOverlay/> (in SchedulingApp) shows the single boot spinner meanwhile.
  if ((isLoading || teamsLoading) && isAuthenticated()) return null

  const canTerminplanung = hasAdminAccessToSport('volleyball') || is_spielplaner
  // Coaches/TRs reach the planner calendar only (read-only in v1) — never the
  // Terminplanung dashboard (its reads need the club-wide Directus policy).
  const canPlanner =
    isAdmin || is_spielplaner || spielplanerTeamIds.length > 0 ||
    coachTeamIds.length > 0 || teamResponsibleIds.length > 0
  // Basketball scheduling (planner / calendar / settings) — same shape as
  // volleyball's canTerminplanung: basketball sport admins OR club-wide
  // Spielplaner. Must agree with BasketballAdminRoute and SchedulingHome or the
  // tab shows a link the route guard bounces.
  const canBasketball = hasAdminAccessToSport('basketball') || is_spielplaner
  // ⚠ The basketball MAILBOX stays sport-admin-only on purpose: the mailbox
  // route split is a security boundary (CLAUDE.md) and scheduling-mailbox.js
  // requires bb_admin server-side, so widening it here would only produce a 403.
  const canBasketballMailbox = hasAdminAccessToSport('basketball')
  // The mailbox tab is reachable by either sport's admins (basketball-only
  // bb_admins included), wider than the terminplanung dashboard.
  const canMailbox = canTerminplanung || canBasketballMailbox

  // Sport split: the URL carries the sport — /admin/terminplanung/volleyball* vs
  // /admin/terminplanung/basketball*. Each sport has its own tab set.
  //
  // ⚠ /admin/spielplanung is SHARED by both sports, so it carries `?sport=` instead:
  // without it, a basketball planner who opens the game calendar is thrown back into
  // the volleyball tab set and has to find his way home again.
  const activeSport: 'volleyball' | 'basketball' =
    pathname.startsWith('/admin/terminplanung/basketball') ||
    new URLSearchParams(search).get('sport') === 'basketball'
      ? 'basketball'
      : 'volleyball'

  type NavItem = { to: string; label: string; Icon: typeof CalendarClock; end?: boolean }
  const volleyballNav: NavItem[] = [
    ...(canTerminplanung ? [{ to: '/admin/terminplanung/volleyball', label: t('dashboard'), Icon: LayoutDashboard }] : []),
    ...(canMailbox ? [{ to: '/admin/terminplanung/mailbox', label: t('mailbox'), Icon: Mail }] : []),
    ...(canTerminplanung ? [{ to: '/admin/terminplanung/settings', label: t('settings'), Icon: Settings }] : []),
    ...(canPlanner ? [{ to: '/admin/spielplanung', label: t('gameplan'), Icon: ClipboardList }] : []),
  ]
  const basketballNav: NavItem[] = [
    // Dashboard first, mirroring the volleyball tab order.
    ...(canBasketball ? [{ to: '/admin/terminplanung/basketball/dashboard', label: t('dashboard'), Icon: LayoutDashboard }] : []),
    ...(canBasketball ? [{ to: '/admin/terminplanung/basketball', label: tb('tab'), Icon: CalendarCheck, end: true }] : []),
    ...(canBasketball ? [{ to: '/admin/terminplanung/basketball/calendar', label: tb('tabCalendar'), Icon: CalendarClock }] : []),
    ...(canBasketball ? [{ to: '/admin/terminplanung/basketball/settings', label: tb('tabSettings'), Icon: Settings }] : []),
    // The manual game calendar — the ONLY place a fixture can be corrected (side,
    // date, time, hall). It was volleyball-only until 03.09.2026, which is why a
    // basketball planner who put a game on the wrong side could not find any way to
    // fix it. `?sport=basketball` both seeds the page's filter and keeps this tab set.
    ...(canPlanner ? [{ to: '/admin/spielplanung?sport=basketball', label: t('gameplan'), Icon: ClipboardList }] : []),
    // Sport-admin-only (see canBasketballMailbox) — a Spielplaner planning
    // basketball still has no basketball mailbox.
    ...(canBasketballMailbox ? [{ to: '/admin/terminplanung/basketball/mailbox', label: t('mailbox'), Icon: Mail }] : []),
  ]
  const navItems: NavItem[] = activeSport === 'basketball' ? basketballNav : volleyballNav

  // Sport-toggle landing targets.
  const volleyballHome = volleyballNav[0]?.to ?? '/admin/terminplanung/volleyball'
  const basketballHome = '/admin/terminplanung/basketball'

  // Most-specific match wins so /settings doesn't light up the exact-match dashboard tab.
  // Compared on the path alone — a tab may carry a `?sport=` hint (see activeSport).
  const itemPath = (to: string) => to.split('?')[0]!
  const activeItem =
    navItems
      .filter((item) => (item.end ? pathname === itemPath(item.to) : pathname.startsWith(itemPath(item.to))))
      .sort((a, b) => itemPath(b.to).length - itemPath(a.to).length)[0] ?? navItems[0]

  const linkClass = ({ isActive }: { isActive: boolean }) =>
    `flex h-9 items-center gap-2 rounded-xl px-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
      isActive
        ? 'bg-selected text-selected-foreground'
        : 'text-muted-foreground hover:bg-accent hover:text-foreground'
    }`

  const sportPillClass = (active: boolean) =>
    `flex h-full items-center gap-1.5 rounded-md px-2.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
      active
        ? 'bg-selected text-selected-foreground'
        : 'text-muted-foreground hover:text-foreground'
    }`

  async function handleLogout() {
    await logout()
    navigate('/login', { replace: true })
  }

  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="sticky top-0 z-30 border-b border-hairline bg-card/95 backdrop-blur supports-[backdrop-filter]:bg-card/80">
        <div className="mx-auto flex h-14 max-w-7xl items-center gap-2 px-3 sm:gap-3 sm:px-6">
          <NavLink to="/admin/terminplanung" className="flex shrink-0 items-center gap-2">
            <FestiveCrest
              src={theme === 'light' ? '/wiedisync_blau.png' : '/wiedisync_weiss.png'}
              alt="KSC Wiedikon"
              className="h-7 w-auto"
            />
            <span className="hidden text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground sm:inline">Spielplanung</span>
          </NavLink>

          {/* Sport toggle — Volleyball ↔ Basketball. Only shown to users with
              basketball access; volleyball-only admins see the app unchanged. */}
          {canBasketball && (
            <div className="inline-flex h-11 shrink-0 items-center gap-0.5 rounded-lg border border-border bg-card p-0.5 sm:h-8">
              <button
                type="button"
                onClick={() => navigate(volleyballHome)}
                aria-label={tb('volleyball')}
                aria-pressed={activeSport === 'volleyball'}
                className={sportPillClass(activeSport === 'volleyball')}
              >
                <VolleyballIcon className="h-4 w-4" />
                <span className="hidden md:inline">{tb('volleyball')}</span>
              </button>
              <button
                type="button"
                onClick={() => navigate(basketballHome)}
                aria-label={tb('basketball')}
                aria-pressed={activeSport === 'basketball'}
                className={sportPillClass(activeSport === 'basketball')}
              >
                <BasketballIcon className="h-4 w-4" />
                <span className="hidden md:inline">{tb('basketball')}</span>
              </button>
            </div>
          )}

          {/* Desktop: inline tabs. Mobile: a dropdown so long labels never scroll horizontally. */}
          <nav className="hidden min-w-0 flex-1 items-center gap-1 sm:flex">
            {navItems.map((item) => (
              <NavLink key={item.to} to={item.to} end={item.end} className={linkClass} title={item.label} aria-label={item.label}>
                <item.Icon className="h-4 w-4 shrink-0" />
                {/* Inactive tabs collapse to icon-only until there is room (7 basketball tabs need 2xl). */}
                <span className={`whitespace-nowrap ${item === activeItem ? 'hidden md:inline' : navItems.length > 5 ? 'hidden 2xl:inline' : 'hidden xl:inline'}`}>{item.label}</span>
              </NavLink>
            ))}
            <a
              href={WIEDISYNC_URL}
              title="Wiedisync"
              className="ml-auto flex h-9 shrink-0 items-center gap-2 rounded-xl px-3 text-sm font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            >
              <ExternalLink className="h-4 w-4" />
              <span className="hidden whitespace-nowrap xl:inline">Wiedisync</span>
            </a>
          </nav>

          {navItems.length > 0 && activeItem && (
            <div className="flex shrink-0 sm:hidden">
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" aria-label={activeItem.label} title={activeItem.label} className="gap-1.5 rounded-xl px-2 sm:px-2.5">
                    <activeItem.Icon className="!size-5" />
                    <ChevronDown className="!size-3.5 text-muted-foreground/80" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="min-w-[200px]">
                  {navItems.map((item) => (
                    <DropdownMenuItem
                      key={item.to}
                      onClick={() => navigate(item.to)}
                      className="flex cursor-pointer items-center gap-2.5"
                    >
                      <item.Icon className="h-4 w-4" />
                      <span className="flex-1">{item.label}</span>
                      {activeItem.to === item.to && (
                        <Check className="h-4 w-4 text-primary dark:text-gold-400" />
                      )}
                    </DropdownMenuItem>
                  ))}
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    onClick={() => { window.location.href = WIEDISYNC_URL }}
                    className="flex cursor-pointer items-center gap-2.5"
                  >
                    <ExternalLink className="h-4 w-4" />
                    <span className="flex-1">Wiedisync</span>
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          )}

          <div className="ml-auto flex shrink-0 items-center gap-1 sm:ml-0">
            {/* Flag only on phones: the full language name pushed the page menu out of reach. */}
            <div className="max-sm:[&_button>span]:hidden"><LanguageDropdown /></div>
            <IconButton
              onClick={toggleTheme}
              label={theme === 'dark' ? t('switchToLight') : t('switchToDark')}
              className="rounded-xl"
            >
              {theme === 'dark' ? <Sun /> : <Moon />}
            </IconButton>
            {user && (
              <IconButton
                onClick={handleLogout}
                label={t('logout')}
                className="rounded-xl"
              >
                <LogOut />
              </IconButton>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl p-4 sm:p-6 lg:p-8">
        <Outlet />
      </main>
    </div>
  )
}
