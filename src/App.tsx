import { lazy, Suspense, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom'
import { ACCOUNTING_ORIGIN, SCHEDULING_ORIGIN } from './lib/api'
import { legacyFinanceTarget } from './modules/finance/accounting/nav'
import { toast } from 'sonner'
import { fallbackText } from './lib/fallbackText'
import { Toaster } from './components/ui/sonner'
import { QueryProvider } from './lib/QueryProvider'
import { AuthProvider } from './hooks/AuthProvider'
import { ThemeProvider } from './hooks/ThemeProvider'
import { AdminModeProvider } from './hooks/AdminModeProvider'
import { ConfirmProvider } from './components/ConfirmDialogProvider'
import { PageReadyProvider } from './hooks/PageReadyProvider'
import Layout from './components/Layout'
import FestiveLayer from './components/festive/FestiveLayer'
import { NotificationsProvider } from './components/NotificationsStoreProvider'
import BootOverlay from './components/BootOverlay'
import AdminRoute from './components/AdminRoute'
import RoleGuard from './components/RoleGuard'
import GlobalAdminRoute from './components/GlobalAdminRoute'
import SuperAdminRoute from './components/SuperAdminRoute'
import GamesPage from './modules/games/GamesPage'
// Eager, not lazy(): both are opened at the hall, often with no signal (see ShowIdsPage).
import ShowIdsPage from './modules/games/ShowIdsPage'
import MatchRosterPage from './modules/games/MatchRosterPage'
import LivePage from './modules/live/LivePage'
import TrainingsPage from './modules/trainings/TrainingsPage'
import AbsencesPage from './modules/absences/AbsencesPage'
import FamilyPage from './modules/family/FamilyPage'
import ScorerPage from './modules/scorer/ScorerPage'
import CalendarPage from './modules/calendar/CalendarPage'
import HomePage from './modules/home/HomePage'
import CarpoolPage from './modules/carpool/CarpoolPage'
import TournamentsPage from './modules/tournaments/TournamentsPage'
import TeamsPage from './modules/teams/TeamsPage'
import TeamDetail from './modules/teams/TeamDetail'
import PlayerProfile from './modules/teams/PlayerProfile'
import RosterEditor from './modules/teams/RosterEditor'
import HallenplanPage from './modules/hallenplan/HallenplanPage'
import ClosuresPage from './modules/hallenplan/ClosuresPage'
import HallsPage from './modules/hallenplan/HallsPage'
import EmbedGamesPage from './modules/games/EmbedGamesPage'
import LoginPage from './modules/auth/LoginPage'
import SignUpPage from './modules/auth/SignUpPage'
import PendingPage from './modules/auth/PendingPage'
import ProfilePage from './modules/auth/ProfilePage'
import ProfileEditPage from './modules/auth/ProfileEditPage'
import EventsPage from './modules/events/EventsPage'
import FormsPage from './modules/forms/FormsPage'
import FormBuilderPage from './modules/forms/FormBuilderPage'
import PublicFormPage from './modules/forms/PublicFormPage'
import PublicEventSignupPage from './modules/events/PublicEventSignupPage'
import FinesPage from './modules/fines/FinesPage'
import FinanceDuesPage from './modules/finance/FinanceDuesPage'
import ExpenseUploadPage from './modules/finance/ExpenseUploadPage'
import DatenschutzPage from './modules/legal/DatenschutzPage'
import ImpressumPage from './modules/legal/ImpressumPage'
import AuthRoute from './components/AuthRoute'
import TkRoute from './components/TkRoute'
// On demand, not in the first load: most members never open these, and together with
// the code and rich-text editors they pull in they were about 1.5 MB of it. Only pages a
// member needs at the hall must stay eager: see the note above ShowIdsPage.
const InfraHealthPage = lazy(() => import('./modules/admin/InfraHealthPage'))
const LivestreamPage = lazy(() => import('./modules/livestream/LivestreamPage'))
const DataHealthPage = lazy(() => import('./modules/admin/DataHealthPage'))
const TransfersPage = lazy(() => import('./modules/admin/TransfersPage'))
const AuditLogPage = lazy(() => import('./modules/admin/AuditLogPage'))
const HouseholdsPage = lazy(() => import('./modules/admin/HouseholdsPage'))
const RefereeExpensesPage = lazy(() => import('./modules/admin/RefereeExpensesPage'))
const ClubStatsPage = lazy(() => import('./modules/admin/ClubStatsPage'))
const AdminHubPage = lazy(() => import('./modules/admin/AdminHubPage'))
const VolleyFeedbackPage = lazy(() => import('./modules/admin/VolleyFeedbackPage'))
const AnmeldungenPage = lazy(() => import('./modules/admin/AnmeldungenPage'))
const EmailTemplatesPage = lazy(() => import('./modules/admin/EmailTemplatesPage'))
const VolleyRefereesPage = lazy(() => import('./modules/admin/VolleyRefereesPage'))
const BugfixDashboardPage = lazy(() => import('./modules/admin/BugfixDashboardPage'))
const StatusPage = lazy(() => import('./modules/admin/StatusPage'))
const ExplorePage = lazy(() => import('./modules/admin/ExplorePage'))
const SqlWorkspacePage = lazy(() => import('./modules/admin/SqlWorkspacePage'))
const ErrorLogsPage = lazy(() => import('./modules/admin/ErrorLogsPage'))
const AnnouncementsPage = lazy(() => import('./modules/admin/AnnouncementsPage'))
const ChangelogPage = lazy(() => import('./modules/changelog/ChangelogPage'))
const TkExpensesPage = lazy(() => import('./modules/finance/TkExpensesPage'))
const TeamFinancePage = lazy(() => import('./modules/finance/TeamFinancePage'))
import ScorerAssignPage from './modules/scorer/ScorerAssignPage'
const AnimatedUIPage = lazy(() => import('./modules/admin/AnimatedUIPage'))
import NewsArchivePage from './modules/news/NewsArchivePage'

import SetPasswordPage from './modules/auth/SetPasswordPage'
import FeedbackPage from './modules/feedback/FeedbackPage'
import SupportPage from './modules/support/SupportPage'
import { SentryErrorBoundary } from './lib/sentry'
import { consumeChunkReloadNotice, maybeReloadOnStaleChunk, reloadNow } from './lib/chunkReload'
import NotFoundPage from '@/modules/common/NotFoundPage'

const GuidePage = lazy(() => import('./modules/guide/GuidePage'))
const ScorePage = lazy(() => import('./modules/live/ScorePage'))
const HallenfinderPage = lazy(() => import('./modules/hallenfinder/HallenfinderPage'))
const JsExportPage = lazy(() => import('./modules/jsexport/JsExportPage'))
const AdminMailboxPage = lazy(() => import('./modules/admin/AdminMailboxPage'))
const EmailsGaragePage = lazy(() => import('./modules/admin/EmailsGaragePage'))
const SeasonHealthPage = lazy(() => import('./modules/admin/SeasonHealthPage'))

// Stale lazy-import chunk recovery (deploy rotates hashed chunk names → a tab on
// an older bundle fails to import a now-missing chunk). Detection + one-time
// reload live in ./lib/chunkReload so the entry bootstrap (main.tsx) and these
// in-app handlers share one regex and one reload-loop cooldown.
if (typeof window !== 'undefined') {
  window.addEventListener('unhandledrejection', (event) => {
    if (maybeReloadOnStaleChunk(event.reason)) event.preventDefault()
  })
  window.addEventListener('error', (event) => {
    if (maybeReloadOnStaleChunk(event.error || event.message)) event.preventDefault()
  })
}

// After a stale-chunk recovery reload (chunkReload.ts), say so — the user's
// click (typically an Excel/PDF export, which lazy-loads its library) did not
// happen, and a silent full-page reload reads as a broken button. Rendered
// inside the providers so sonner's Toaster and i18n are mounted.
function ChunkReloadNotice() {
  const { t } = useTranslation('common')
  useEffect(() => {
    if (consumeChunkReloadNotice()) toast.info(t('appUpdatedRepeatAction'), { duration: 8000 })
  }, [t])
  return null
}

function SentryFallback({ error }: { error?: unknown } = {}) {
  const tx = fallbackText()
  if (typeof window !== 'undefined' && maybeReloadOnStaleChunk(error)) {
    return null
  }
  // Error boundary: i18n may not be loaded, so the text comes from fallbackText.
  return (
    <div className="flex min-h-screen items-center justify-center bg-background text-foreground">
      <div className="text-center space-y-4 p-8">
        <h1 className="text-2xl font-bold tracking-tight">{tx.errorTitle}</h1>
        <p className="text-muted-foreground">{tx.errorBody}</p>
        <button
          className="inline-flex h-11 items-center rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:h-9"
          onClick={() => reloadNow()}
        >
          {tx.reload}
        </button>
      </div>
    </div>
  )
}

// Game scheduling moved to its own subdomain (SCHEDULING_ORIGIN). These old
// member-app routes redirect there — seamless via the shared .kscw.ch session
// cookie (SSO), and old opponent invite links keep working. On localhost / when
// SCHEDULING_ORIGIN is unset it equals the current origin → show a notice rather
// than loop.
function SchedulingRedirect() {
  if (typeof window !== 'undefined') {
    const base = SCHEDULING_ORIGIN.replace(/\/$/, '')
    if (base !== window.location.origin) {
      window.location.replace(base + window.location.pathname + window.location.search)
      return null
    }
  }
  return (
    <div className="flex min-h-screen items-center justify-center bg-background p-8 text-center text-foreground">
      <p className="text-muted-foreground">Game scheduling has moved to its own app.</p>
    </div>
  )
}

// Club finances live on their own app (ACCOUNTING_ORIGIN = accounting.wiedisync.kscw.ch)
// since 14.10.2026 — same .kscw.ch session, so the login carries over. Old links
// (/admin/finance?tab=bank) land on the page that replaced the tab.
function AccountingRedirect() {
  if (typeof window !== 'undefined') {
    const base = ACCOUNTING_ORIGIN.replace(/\/$/, '')
    if (base !== window.location.origin) {
      window.location.replace(base + legacyFinanceTarget(window.location.search))
      return null
    }
  }
  return (
    <div className="flex min-h-screen items-center justify-center bg-background p-8 text-center text-foreground">
      <p className="text-muted-foreground">Club finances have moved to their own app (VITE_APP_TARGET=accounting).</p>
    </div>
  )
}

export default function App() {
  return (
    <SentryErrorBoundary fallback={({ error }) => <SentryFallback error={error} />}>
    <QueryProvider>
    <ThemeProvider>
    <AuthProvider>
      <AdminModeProvider>
      <ConfirmProvider>
      <BrowserRouter>
      <PageReadyProvider>
        <BootOverlay />
        <ChunkReloadNotice />
        <Routes>
          {/* Standalone routes — no layout wrapper */}
          <Route path="embed/games" element={<EmbedGamesPage />} />
          <Route path="login" element={<LoginPage />} />
          <Route path="signup" element={<SignUpPage />} />
          <Route path="pending" element={<PendingPage />} />

          <Route path="set-password" element={<SetPasswordPage />} />
          <Route path="terminplanung" element={<SchedulingRedirect />} />
          {/* `terminplanung/:token` matches exactly ONE segment, so the two-segment
              club-portal links (volleyball `/club/<token>`, basketball `/bb/<token>`)
              need their own entries — this app has no catch-all, so an unmatched
              path renders a blank page instead of redirecting. SchedulingRedirect
              itself is untouched: it already forwards the full pathname.
              ⚠ The one-segment volleyball OPPONENT link must stay listed too: it is
              the live flow, and dropping it turned a pasted opponent link into a
              blank page instead of a redirect. */}
          <Route path="terminplanung/:token" element={<SchedulingRedirect />} />
          <Route path="terminplanung/club/:token" element={<SchedulingRedirect />} />
          <Route path="terminplanung/bb/:token" element={<SchedulingRedirect />} />
          {/* Safety net for any future scheduling link shape. The three explicit routes
              above stay exactly as they are — this only catches depths nobody has
              enumerated yet, which is how each of those came to be added in the first
              place. SchedulingRedirect forwards the whole pathname, so depth is
              irrelevant to it. Must precede the catch-all below, or a pasted opponent
              link would get the 404 page instead of the redirect it needs. */}
          <Route path="terminplanung/*" element={<SchedulingRedirect />} />
          <Route path="f/:slug" element={<PublicFormPage />} />
          {/* Guests' door — no AuthRoute by design. The token IS the
              authorisation; the page sends anyone with a session to /events/:id
              instead, because an external signup writes no participation row. */}
          <Route path="e/:token" element={<PublicEventSignupPage />} />

          {/* One notification store for the whole authenticated shell. Layout (the
              bell), HomePage (the news feed) and NewsArchivePage all read it, and
              HomePage renders inside Layout's Outlet — so calling the hook in each
              meant two concurrent fetches AND, the part users saw, two separate
              states: marking a news item read did not decrement the bell badge.
              Provided here rather than inside Layout because Layout consumes it. */}
          <Route element={<NotificationsProvider><Layout /></NotificationsProvider>}>
            <Route index element={<AuthRoute><HomePage /></AuthRoute>} />
            <Route path="calendar" element={<AuthRoute><CalendarPage /></AuthRoute>} />
            <Route path="calendar/hall" element={<AuthRoute><CalendarPage /></AuthRoute>} />
            <Route path="games" element={<GamesPage />} />
            {/* Share links. Behind AuthRoute even for games, whose list is public:
                the detail modal carries the RSVP roster, so the link must not
                widen what an anonymous visitor can read. AuthRoute sends them
                through /login?next=… and back here. */}
            <Route path="games/:gameId" element={<AuthRoute><GamesPage /></AuthRoute>} />
            {/* A game's own pages — opened from the game modal; ← back returns to it. */}
            <Route path="games/:gameId/ids" element={<AuthRoute><ShowIdsPage /></AuthRoute>} />
            <Route path="games/:gameId/roster" element={<AuthRoute><MatchRosterPage /></AuthRoute>} />
            {/* Public spectator page — no AuthRoute. Most viewers in the hall are
                not logged in, and `live_scores` is granted to the Public policy. */}
            <Route path="live" element={<LivePage />} />
            {/* Phone live scoring for one game (migration 394) — the endpoint decides who may. */}
            <Route path="live/score/:gameId" element={<AuthRoute><Suspense fallback={null}><ScorePage /></Suspense></AuthRoute>} />
            <Route path="trainings" element={<AuthRoute><TrainingsPage /></AuthRoute>} />
            <Route path="trainings/:trainingId" element={<AuthRoute><TrainingsPage /></AuthRoute>} />
            <Route path="absences" element={<AuthRoute><AbsencesPage /></AuthRoute>} />
            <Route path="family" element={<AuthRoute><FamilyPage /></AuthRoute>} />
            <Route path="scorer" element={<AuthRoute><ScorerPage /></AuthRoute>} />
            <Route path="teams" element={<AuthRoute><TeamsPage /></AuthRoute>} />
            <Route path="teams/:teamSlug" element={<AuthRoute><TeamDetail /></AuthRoute>} />
            <Route path="teams/:teamSlug/roster/edit" element={<AuthRoute><RosterEditor /></AuthRoute>} />
            <Route path="teams/player/:memberId" element={<AuthRoute><PlayerProfile /></AuthRoute>} />
            <Route path="events" element={<AuthRoute><EventsPage /></AuthRoute>} />
            <Route path="events/:eventId" element={<AuthRoute><EventsPage /></AuthRoute>} />
            {/* Car pooling board (migration 378) — where its notifications and pushes land. */}
            <Route path="carpool/:type/:id" element={<AuthRoute><CarpoolPage /></AuthRoute>} />
            <Route path="tournaments" element={<AuthRoute><TournamentsPage /></AuthRoute>} />
            <Route path="forms" element={<AuthRoute><FormsPage /></AuthRoute>} />
            {/* Stream Pi control — admins, coaches, TRs; the page and /kscw/livestream gate it. */}
            <Route path="livestream" element={<AuthRoute><Suspense fallback={null}><LivestreamPage /></Suspense></AuthRoute>} />
            <Route path="js-export" element={<AuthRoute><Suspense fallback={null}><JsExportPage /></Suspense></AuthRoute>} />
            <Route path="forms/new" element={<AuthRoute><FormBuilderPage /></AuthRoute>} />
            <Route path="forms/:formId/edit" element={<AuthRoute><FormBuilderPage /></AuthRoute>} />
            <Route path="fines" element={<AuthRoute><FinesPage /></AuthRoute>} />
            <Route path="finance/dues" element={<AuthRoute><FinanceDuesPage /></AuthRoute>} />
            <Route path="finance/team" element={<AuthRoute><Suspense fallback={null}><TeamFinancePage /></Suspense></AuthRoute>} />
            <Route path="finance/expense" element={<AuthRoute><ExpenseUploadPage /></AuthRoute>} />
            <Route path="finance/tk-expenses" element={<TkRoute><Suspense fallback={null}><TkExpensesPage /></Suspense></TkRoute>} />
            <Route path="datenschutz" element={<DatenschutzPage />} />
            <Route path="impressum" element={<ImpressumPage />} />
            <Route path="feedback" element={<FeedbackPage />} />
            <Route path="changelog" element={<ChangelogPage />} />
            <Route path="support" element={<AuthRoute><SupportPage /></AuthRoute>} />
            <Route path="guide" element={<AuthRoute><Suspense fallback={null}><GuidePage /></Suspense></AuthRoute>} />
            <Route path="profile" element={<AuthRoute><ProfilePage /></AuthRoute>} />
            <Route path="profile/edit" element={<AuthRoute><ProfileEditPage /></AuthRoute>} />
            {/* Admin hub — every admin destination in one searchable table. AdminRoute
                (isAdmin) is the right gate: isGlobalAdmin ⊆ isAdmin, so anyone with
                a single admin entry passes it. */}
            <Route path="admin" element={<AdminRoute><AdminHubPage /></AdminRoute>} />
            <Route path="admin/spielplanung" element={<SchedulingRedirect />} />
            <Route path="admin/hallenplan" element={<AdminRoute><HallenplanPage /></AdminRoute>} />
            <Route path="admin/hallenplan/closures" element={<AdminRoute><ClosuresPage /></AdminRoute>} />
            <Route path="admin/hallenplan/halls" element={<AdminRoute><HallsPage /></AdminRoute>} />
            <Route path="admin/hallenfinder" element={<AuthRoute><Suspense fallback={null}><HallenfinderPage /></Suspense></AuthRoute>} />
            <Route path="admin/terminplanung" element={<SchedulingRedirect />} />
            <Route path="admin/terminplanung/settings" element={<SchedulingRedirect />} />
            <Route path="admin/terminplanung/dashboard" element={<SchedulingRedirect />} />
            <Route path="admin/scorer-assign" element={<AdminRoute><ScorerAssignPage /></AdminRoute>} />
            <Route path="admin/vb-referees" element={<AdminRoute><VolleyRefereesPage /></AdminRoute>} />
            <Route path="admin/referee-expenses" element={<AdminRoute><RefereeExpensesPage /></AdminRoute>} />
            <Route path="admin/finance" element={<AccountingRedirect />} />
            <Route path="admin/club-stats" element={<AdminRoute><ClubStatsPage /></AdminRoute>} />
            <Route path="admin/volley-feedback" element={<AdminRoute><VolleyFeedbackPage /></AdminRoute>} />
            <Route path="admin/anmeldungen" element={<AdminRoute><AnmeldungenPage /></AdminRoute>} />
            <Route path="admin/email-templates" element={<AdminRoute><EmailTemplatesPage /></AdminRoute>} />
            {/* Emails Garage — mailbox credential store. AdminRoute (isAdmin =
                admin | superuser | vb_admin | bb_admin) mirrors the server's READ
                gate; the endpoint additionally scopes rows by sport and refuses
                writes to anyone but a global admin. Widening one without the
                other shows links that bounce or 403s people on their own page. */}
            <Route path="admin/emails-garage" element={<AdminRoute><Suspense fallback={null}><EmailsGaragePage /></Suspense></AdminRoute>} />
            <Route path="admin/explore" element={<AdminRoute><ExplorePage /></AdminRoute>} />
            <Route path="admin/announcements" element={<AdminRoute><AnnouncementsPage /></AdminRoute>} />
            {/* Club mailbox. GlobalAdminRoute (admin || superuser) mirrors the
                server's authForAccount('admin') exactly — notably NOT vorstand,
                is_spielplaner, vb_admin or bb_admin, so neither AdminRoute nor
                VorstandRoute is correct here. Widen both sides together. */}
            <Route path="admin/mailbox" element={<GlobalAdminRoute><Suspense fallback={null}><AdminMailboxPage /></Suspense></GlobalAdminRoute>} />
            <Route path="news" element={<AuthRoute><NewsArchivePage /></AuthRoute>} />
            <Route path="admin/infra" element={<SuperAdminRoute><InfraHealthPage /></SuperAdminRoute>} />
            <Route path="admin/data-health" element={<SuperAdminRoute><DataHealthPage /></SuperAdminRoute>} />
            <Route path="admin/season-health" element={<SuperAdminRoute><Suspense fallback={null}><SeasonHealthPage /></Suspense></SuperAdminRoute>} />
            {/* International transfers. AdminRoute, NOT SuperAdminRoute like its
                neighbour: this is per-sport casework and the people who do it are
                the volleyball TK (vb_admin), whom SuperAdminRoute excludes. The
                page is volleyball-only, and since the 2026-10-11 audit M7 so is
                its data: the Swiss Volley licence mirror and the volleyball member
                register are granted to `KSCW Sport Admin VB` (and full admins), so
                a basketball-only admin is sent back to the hub rather than onto a
                page whose reads would 403. */}
            <Route path="admin/transfers" element={<AdminRoute><RoleGuard redirects={[{ when: (a) => !a.hasAdminAccessToSport('volleyball'), to: '/admin' }]}><TransfersPage /></RoleGuard></AdminRoute>} />
            {/* /admin/clubdesk-sync was merged into Data health on 2026-08-13 —
                the two pages were halves of one job (aggregate counts here,
                detail there). Kept as a redirect, not deleted: the old path is in
                bookmarks, in notification links and in the user guide PDFs.
                `replace` so Back doesn't bounce off it. */}
            <Route path="admin/clubdesk-sync" element={<Navigate to="/admin/data-health" replace />} />
            <Route path="admin/households" element={<SuperAdminRoute><HouseholdsPage /></SuperAdminRoute>} />
            <Route path="admin/audit-log" element={<SuperAdminRoute><AuditLogPage /></SuperAdminRoute>} />
            <Route path="admin/error-logs" element={<SuperAdminRoute><ErrorLogsPage /></SuperAdminRoute>} />
            <Route path="admin/sql" element={<SuperAdminRoute><SqlWorkspacePage /></SuperAdminRoute>} />
            <Route path="admin/animated-ui" element={<AdminRoute><Suspense fallback={null}><AnimatedUIPage /></Suspense></AdminRoute>} />
            <Route path="bugfixes" element={<SuperAdminRoute><BugfixDashboardPage /></SuperAdminRoute>} />
            <Route path="status" element={<AuthRoute><StatusPage /></AuthRoute>} />
            {/* Catch-all. Until this existed, an unmatched path rendered a literally
                BLANK page — which is why the terminplanung routes above had to be
                enumerated one by one, each after someone hit that blank screen. Inside
                <Layout> on purpose: the header and nav survive, so a mistyped URL is
                one click from recovery rather than a dead end.
                Last route in the tree — React Router ranks by specificity, but keeping
                it last makes the intent unmistakable to the next reader. */}
            <Route path="*" element={<NotFoundPage />} />
          </Route>
        </Routes>
      </PageReadyProvider>
      </BrowserRouter>
      <Toaster />
      <FestiveLayer />
      </ConfirmProvider>
      </AdminModeProvider>
    </AuthProvider>
    </ThemeProvider>
    </QueryProvider>
    </SentryErrorBoundary>
  )
}
