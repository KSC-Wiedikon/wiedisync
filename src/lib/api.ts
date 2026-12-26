/**
 * Directus API client — thin, typed wrapper around @directus/sdk + fetch.
 *
 * All data access goes through this module. No component should import
 * @directus/sdk or directus.ts directly — use the query hooks instead.
 */

import {
  createDirectus, rest, authentication, realtime,
  readItems, readItem, createItem, createItems, updateItem, updateItems, deleteItem, deleteItems,
  aggregate, readMe, withOptions,
} from '@directus/sdk'
import { toast } from 'sonner'
import i18n from '../i18n'
import { captureApiError, captureAuthError } from './sentry'
import { clearErrorLogQueue } from './errorLogQueue'
import {
  ACTING_HEADER, ACTING_DENIED_CODE, actingRefusalScope, sentActingId, isActingDeniedError, isActingEchoMismatch, resolveActingHeaders,
} from './acting'
// Pure predicate, kept in its own module so it is unit-testable without mocking
// this one. Re-exported so existing `from './api'` call sites keep working.
export { isSessionExpired } from './sessionError'
import { isRefreshRejected } from './sessionError'
import { clearAllCachedDocuments } from './e2eeStore'
import { hasNativeBridge, hasNativeFeature, nativeRequest, type NativePushState } from './nativeBridge'
import { hintRenewingStorage } from './authHintStorage'

// ── Config ──────────────────────────────────────────────────────────

// Cookie-session auth (2026-06-18; host-only since 2026-09-28): the access +
// refresh token live in an httpOnly cookie that is host-only on
// directus[-dev].kscw.ch (name `kscw_session` / `kscw_session_dev`), unreadable
// from JS. The member + scheduling apps are same-site with that host, so their
// credentialed fetches still carry it (SSO). We keep a NON-sensitive boolean
// "hint" in a readable cookie scoped to `.kscw.ch` so the app can
// (a) synchronously decide whether a session likely exists — gating the
// session-restore spinner, the 401-retry guard, realtime/activity-log gating —
// and (b) SHARE that knowledge across the member + scheduling subdomains
// (localStorage is per-origin and would break SSO). The session cookie remains
// the only actual credential; the hint carries no secret.
function authHintKey(): string {
  // Distinct per backend env so a dev login and a prod login can coexist in one
  // browser without the hint (or the real session cookie) colliding on .kscw.ch.
  // In dev-proxy mode API_URL is the relative '/directus', so the flag itself
  // says which backend is behind it.
  return (useDevProxy || API_URL.includes('directus-dev')) ? 'wiedisync_auth_dev' : 'wiedisync_auth'
}

export function setAuthHint(present: boolean): void {
  if (typeof document === 'undefined') return
  // domain=.kscw.ch → shared across subdomains (SSO with the scheduling app).
  // A localhost / pages.dev origin REJECTS a cookie scoped to a domain it isn't
  // on, so off *.kscw.ch the hint falls back to a plain host-only cookie — it
  // carries no secret, and without it a dev-proxy login (`npm run dev:login`)
  // would authenticate and then immediately look logged-out to the app.
  // `secure` only where the page itself is https: a Secure cookie set from an
  // http origin is silently discarded (localhost excepted, but plain is safe).
  const key = authHintKey()
  const onKscw = window.location.hostname.endsWith('.kscw.ch')
  const attrs = onKscw
    ? 'domain=.kscw.ch; path=/; secure; samesite=lax'
    : `path=/; samesite=lax${window.location.protocol === 'https:' ? '; secure' : ''}`
  document.cookie = present ? `${key}=1; ${attrs}; max-age=2592000` : `${key}=; ${attrs}; max-age=0`
}

const host = typeof window !== 'undefined' ? window.location.hostname : ''
// Every hostname that MUST talk to prod Directus, pinned by name rather than left
// to `VITE_DIRECTUS_URL`. The scheduling app (own CF Pages project) was missing
// here, so prod Spielplanung reached prod only because the Production env var
// happened to be set — an unset/typo'd var would have silently pointed the live
// planner at the dev database. Pinning the host makes that unrepresentable.
const isProd = host === 'wiedisync.kscw.ch' || host === 'spielplanung.wiedisync.kscw.ch' || host === 'accounting.wiedisync.kscw.ch'
const isLocalhost = host === 'localhost' || host === '127.0.0.1' || host.endsWith('.local')
// `npm run dev:prod` sets VITE_PROD_DATA=1 → vite.config.ts spins up a
// reverse proxy that forwards `/directus/*` (REST + WS) to prod Directus.
// In that mode we use a relative `/directus` prefix so all browser fetches
// stay same-origin (no CORS preflight) and the proxy does the heavy lift.
const useProdProxy = isLocalhost && import.meta.env.VITE_PROD_DATA === '1'
// `npm run dev:login` sets VITE_DEV_PROXY=1 → the same reverse-proxy trick aimed
// at DEV Directus, for a different reason: the dev session cookie is host-only
// on directus-dev.kscw.ch with SameSite=Lax, so no localhost/pages.dev origin
// (cross-site) ever gets it sent — a real browser login against dev only works
// when every request is same-origin through the vite proxy (which rewrites the
// cookie so it sticks to the vite origin). Guarded by import.meta.env.DEV: false in builds,
// so the flag can never leak into a deployed bundle. Use via http://localhost
// (SSH tunnel) — the E2EE screens need the secure-context crypto.subtle.
const useDevProxy = import.meta.env.DEV && import.meta.env.VITE_DEV_PROXY === '1'
// Localhost ALWAYS points at dev Directus by default, regardless of
// `VITE_DIRECTUS_URL` in `.env*` — prod Directus has a strict CORS allowlist
// that doesn't and shouldn't include localhost, so an env override that
// pointed there would just yield "blocked by CORS policy" on every fetch.
// Prod hostname always points at prod. Any other host (CF Pages preview,
// pages.dev, custom preview domains) honors the env or falls back to dev.
export const API_URL = isProd
  ? 'https://directus.kscw.ch'
  : (useProdProxy || useDevProxy)
    ? '/directus'
    : isLocalhost
      ? 'https://directus-dev.kscw.ch'
      : (import.meta.env.VITE_DIRECTUS_URL || 'https://directus-dev.kscw.ch')

// Loud red banner on every page load when proxying prod — writes from the
// dev server hit live data and that fact can otherwise drift out of mind.
if (useProdProxy && typeof window !== 'undefined') {
  console.warn(
    '%c⚠ DEV SERVER PROXYING PROD DIRECTUS — every write hits live data',
    'background:#dc2626;color:#fff;padding:4px 10px;font-weight:bold;font-size:13px;border-radius:3px;',
  )
}

// ── Scheduling app origin ───────────────────────────────────────────
// The game-scheduling feature lives on its own subdomain
// (spielplanung.wiedisync.kscw.ch). Opponent-invite links must point THERE,
// not at whatever origin the admin happens to be browsing from. Driven by
// `VITE_SCHEDULING_ORIGIN` (set per Cloudflare Pages project). Until that's set
// — i.e. before the subdomain is live — we fall back to the current origin so
// invite links keep working exactly as they do today (this is a no-op flip).
export const SCHEDULING_ORIGIN: string =
  (import.meta.env.VITE_SCHEDULING_ORIGIN as string | undefined) ||
  (typeof window !== 'undefined' ? window.location.origin : 'https://wiedisync.kscw.ch')

// The club's books (accounting.wiedisync.kscw.ch, dev accounting-dev.kscw.ch) and the
// member app, for the hops between them (same `.kscw.ch` session cookie = SSO). Set per
// branch in the Pages workflow; unset (local dev) both fall back to the current origin,
// so a link never leaves localhost.
export const ACCOUNTING_ORIGIN: string =
  (import.meta.env.VITE_ACCOUNTING_ORIGIN as string | undefined) ||
  (typeof window !== 'undefined' ? window.location.origin : 'https://accounting.wiedisync.kscw.ch')
export const MEMBER_APP_ORIGIN: string =
  (import.meta.env.VITE_MEMBER_APP_ORIGIN as string | undefined) ||
  (typeof window !== 'undefined' ? window.location.origin : 'https://wiedisync.kscw.ch')

// WiePlay, the club's video analysis app (wieplay.kscw.ch, dev wieplay-dev.kscw.ch). Its login
// goes through this Directus, so the two must match: set per branch in the Pages workflow, and
// unset (local dev, previews) it follows API_URL — prod Directus → prod WiePlay, else dev.
export const WIEPLAY_ORIGIN: string = (
  (import.meta.env.VITE_WIEPLAY_ORIGIN as string | undefined) ||
  (API_URL === 'https://directus.kscw.ch' ? 'https://wieplay.kscw.ch' : 'https://wieplay-dev.kscw.ch')
).replace(/\/$/, '')

/** WiePlay's page for a Wiedisync game: opens its video (after WiePlay's own login). */
export function wieplayGameUrl(gameId: string | number): string {
  return `${WIEPLAY_ORIGIN}/games/${encodeURIComponent(String(gameId))}`
}

/** ACCOUNTING_ORIGIN when it is another origin than this page's, else undefined. */
export function externalAccountingOrigin(): string | undefined {
  if (typeof window === 'undefined') return undefined
  const base = ACCOUNTING_ORIGIN.replace(/\/$/, '')
  return base !== window.location.origin ? base : undefined
}

// ── Client ──────────────────────────────────────────────────────────

// Cookie session mode (2026-06-18): the access + refresh token live in an
// httpOnly, Secure, SameSite=Lax cookie, host-only on directus[-dev].kscw.ch
// (`kscw_session` / `kscw_session_dev`, Directus SESSION_COOKIE_*). The member
// + scheduling subdomains are same-site with it (SSO), and it is unreadable
// from JS — this CLOSES the former localStorage-token accepted risk.
// Every request must carry the cookie → `credentials: 'include'` on both the
// auth composable (login/refresh) and rest (data). The browser persists the
// cookie per its TTL, so this also removes the old iOS-PWA sessionStorage hack.
// The SDK runs `new URL(base)` on this (since @directus/sdk 23), so the bare
// relative '/directus' of the proxy modes must be absolutized against the vite
// origin — still same-origin, the proxy still does the heavy lift. Passing the
// relative prefix directly crashes module init ("Failed to construct 'URL'")
// and white-screens the app.
const SDK_BASE = API_URL.startsWith('/') && typeof window !== 'undefined'
  ? `${window.location.origin}${API_URL}`
  : API_URL
export const client = createDirectus(SDK_BASE, { globals: { fetch: actingAwareFetch } })
  // The storage renews the auth hint on every login AND refresh (the SDK's own
  // autoRefresh too), so the hint expires with the sliding server session instead
  // of 7 days after login — see authHintStorage.ts.
  .with(authentication('session', { credentials: 'include', autoRefresh: true, storage: hintRenewingStorage(() => setAuthHint(true)) }))
  .with(rest({
    credentials: 'include',
    // Stamps the acting-member header on every SDK data request. Applied ONLY
    // by the rest composable — `authentication()` never runs it, so login and
    // refresh are structurally guaranteed to stay the real session owner's.
    //
    // A request built with `asOwner()` carries the NO_ACTING_MARKER instead: the
    // marker is stripped here and the request goes out as the session owner.
    // The command-level onRequest runs BEFORE this one, so the marker is always
    // visible by the time we get here.
    // A command built with `asMember()` already names its member (the family
    // view) and keeps it — see resolveActingHeaders for the precedence.
    //
    // `no-store`: authenticated `/items` JSON must not sit in the browser's disk cache,
    // where it outlives the logout (2026-10-11 audit) — and a 304 would replay the stored
    // headers, the same acting-echo trap kscwApi documents below.
    onRequest: (options) => ({
      ...options,
      cache: 'no-store',
      headers: resolveActingHeaders({ ...(options.headers as Record<string, string>) }, _actingMemberId, NO_ACTING_MARKER),
    }),
  }))
  .with(realtime({
    // The Directus SDK detects URL overrides with `'url' in config` — passing
    // `url: undefined` still hits that branch, then `new URL(undefined)`
    // throws "Invalid URL" and crashes the page (WIEDISYNC-3Q). Only include
    // the key when we genuinely want to override the derived URL. In proxy
    // mode (`npm run dev:prod`), API_URL is the relative `/directus` prefix
    // and the SDK would derive `/directus/websocket` which the browser
    // rejects (WebSocket needs absolute ws:// or wss://); we build the
    // absolute proxy URL explicitly and vite's `ws: true` entry forwards it.
    ...((useProdProxy || useDevProxy) && typeof window !== 'undefined'
      ? { url: `${window.location.origin.replace(/^http/, 'ws')}/directus/websocket` }
      : {}),
    authMode: 'handshake',
    heartbeat: false,
    reconnect: { delay: 5000, retries: 2 },
  }))

// Catch unhandled WebSocket auth errors from the Directus SDK.
// The SDK throws unhandled rejections when it tries to authenticate/re-authenticate
// the WebSocket without a valid token (e.g. on /login with stale tokens, or after
// token expiry). These are harmless — the app works fine without realtime.
if (typeof window !== 'undefined') {
  window.addEventListener('unhandledrejection', (e) => {
    const msg = e.reason?.message ?? ''
    if (
      msg.includes('No token for authenticating the websocket') ||
      msg.includes('No token for re-authenticating the websocket') ||
      (msg.includes('send') && e.reason?.stack?.includes('@directus/sdk'))
    ) {
      e.preventDefault()
    }
  })
}

// ── Auth helpers ────────────────────────────────────────────────────

export async function login(email: string, password: string) {
  try {
    const result = await client.login({ email, password })
    setAuthHint(true)
    return result
  } catch (err) {
    captureAuthError(err, { action: 'login', method: 'password' })
    throw err
  }
}

/**
 * Unbind THIS device's Web Push subscription before the session ends (audit
 * 2026-09-28 F37). Directus emits no logout hook, so without this a shared club
 * laptop / family phone kept receiving the previous member's pushes — names,
 * events, fines — after she logged out, and the next person's "Notifications on"
 * toggle painted a subscription that belonged to someone else.
 *
 * Best-effort and bounded: every failure is swallowed and the whole thing gives
 * up after LOGOUT_PUSH_TIMEOUT_MS, so it can never block logout. Raw fetch, not
 * kscwApi: no 401 retry, no Sentry noise, and no read-only-impersonation toast.
 * The server row is removed first (needs the session), then the browser side.
 * When acting for a household member, both the owner's and the acting member's
 * row are targeted — the subscription may have been registered as either.
 * Inside the Android app the device is a UnifiedPush registration held by the
 * app, not a PushManager one: same server POSTs, then the bridge drops it.
 */
const LOGOUT_PUSH_TIMEOUT_MS = 3000
/** Upper bound on the identity-document wipe at logout — see `logout()`. */
const LOGOUT_WIPE_TIMEOUT_MS = 2000

async function unbindPushDevice(actingId: number | null): Promise<void> {
  if (hasNativeBridge() && (await hasNativeFeature('push'))) {
    const { subscription } = await nativeRequest<NativePushState>('push.state')
    if (!subscription) return
    await unsubscribePushEndpoint(subscription.endpoint, actingId)
    await nativeRequest('push.unsubscribe').catch(() => undefined)
    return
  }
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return
  // getRegistration(), not `.ready`: `.ready` never settles when no worker is
  // registered (dev, Safari private mode) and would stall the timeout.
  const reg = await navigator.serviceWorker.getRegistration()
  const sub = await reg?.pushManager?.getSubscription()
  if (!sub) return
  await unsubscribePushEndpoint(sub.endpoint, actingId)
  await sub.unsubscribe().catch(() => false)
}

/** Remove the server rows for `endpoint` — the owner's and, when acting, the acting member's. */
async function unsubscribePushEndpoint(endpoint: string, actingId: number | null): Promise<void> {
  const body = JSON.stringify({ endpoint })
  const post = (headers: Record<string, string>) => fetch(`${API_URL}/kscw/web-push/unsubscribe`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', ...headers },
    body,
  })
  const calls = [post({})]
  if (actingId != null) calls.push(post({ [ACTING_HEADER]: String(actingId) }))
  await Promise.allSettled(calls)
}

/**
 * End the session. `unbindPush` is opt-in and must be set ONLY for a logout the
 * user asked for (AuthProvider.logout: TopNav, MoreSheet, SchedulingLayout,
 * PendingPage, DeleteAccountModal). The session-restore failure paths (refresh
 * rejected after a long idle, no linked member) and SetPasswordPage also call
 * this; there the unsubscribe POST would 401 and leave the server row, while
 * sub.unsubscribe() would still kill the browser subscription — the member would
 * silently lose push for good. Same device, same member: no F37 gain there.
 */
export async function logout(opts: { unbindPush?: boolean } = {}) {
  // Captured now: the caller tears the acting state down synchronously right
  // after this function yields at its first await.
  const actingAtLogout = _actingMemberId
  // Undelivered error reports go out under whatever session is there at delivery, so
  // on a shared device they would be logged as the next person's. At once, because the
  // awaits below can hang on a dead network and the tab may be closed meanwhile.
  clearErrorLogQueue()
  // Pre-loaded identity documents + match sheets (Show IDs), FIRST. Only the
  // logout button wiped them; the other ways a session ends all land here — a
  // member-less or rejected session restore, SetPasswordPage — and left a squad's
  // IDs on the device for whoever used the browser next (security audit 2026-10,
  // M4). Swallows its own errors; bounded because an IndexedDB open that never
  // settles (a wedged WebKit store) must not hold the session open. A wipe that
  // is merely slow keeps running past the bound and still completes.
  await Promise.race([
    clearAllCachedDocuments(),
    new Promise<void>((resolve) => setTimeout(resolve, LOGOUT_WIPE_TIMEOUT_MS)),
  ])
  if (opts.unbindPush) {
    try {
      await Promise.race([
        unbindPushDevice(actingAtLogout),
        new Promise<void>((resolve) => setTimeout(resolve, LOGOUT_PUSH_TIMEOUT_MS)),
      ])
    } catch { /* best-effort — never block logout */ }
  }
  try { await client.logout() } catch { /* ignore */ }
  setAuthHint(false)
  // And whatever failed while the session was ending (in-flight queries).
  clearErrorLogQueue()
  // Clean up legacy token storage from the pre-cookie era + local caches.
  localStorage.removeItem('directus_auth')
  sessionStorage.removeItem('directus_auth')
  // Household acting state — both the in-memory header and the per-session
  // "last used" hints, swept by prefix because the key carries the session
  // owner's id (a fixed removeItem would clear nothing and read as if it had —
  // the exact failure the SQL-workspace comment below records).
  _actingMemberId = null
  clearStoredActingHints()
  // ⚠ The key cleared here used to be 'wiedisync-sql-history', which NOTHING
  // writes — so the SQL workspace's real drafts and history survived logout on
  // a shared machine, while the cleanup read as if they did not (audit
  // 2026-08-08, finding 37). SqlWorkspacePage writes several keys (recent,
  // draft, ai-memory, …) under one prefix — swept by prefix below so a key added
  // later cannot be forgotten here again (ai-memory was, until 2026-09-28). A
  // raw SQL draft can embed member data pasted while debugging.

  // Scorer-assignment drafts. The key is BUILT from sport + season
  // (`kscw:scorer-assign-draft:${sport}:${season}`, ScorerAssignPage.tsx), so a fixed
  // removeItem() would clear nothing and read as if it did — the exact failure the
  // comment above records. Sweep by prefix instead. A draft holds who is assigned to
  // which duty, i.e. member names, and these are edited on shared club laptops.
  // Collect first: removing while iterating by index re-indexes the store and skips
  // entries.
  try {
    const stale: string[] = []
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i)
      if (key?.startsWith('kscw:scorer-assign-draft:') || key?.startsWith('kscw-sql-workspace-')) stale.push(key)
    }
    stale.forEach((key) => localStorage.removeItem(key))
  } catch { /* storage unavailable (private mode) — nothing to clear */ }
}

// Centralized refresh lock — prevents concurrent refreshes from consuming
// the one-time-use refresh token multiple times (race condition on page load
// when multiple requests fire simultaneously with an expired access token).
let _refreshPromise: Promise<unknown> | null = null

export async function refreshAuth() {
  if (_refreshPromise) return _refreshPromise
  _refreshPromise = client.refresh()
    .catch((err) => {
      // Directus said the session is gone (refresh cookie missing/expired —
      // e.g. every browser after the 2026-09-28 session-cookie rename). Drop the
      // hint NOW, before the caller rethrows: otherwise every in-flight query of
      // the ~350-request boot saw `isAuthenticated()` still true, re-ran this
      // refresh through withAuthRetry and logged its own denial as a real error
      // (prod 2026-09-28: 135 refresh + ~140 "no permission" entries from 7
      // browsers). With the hint gone those queries fall into the logged-out
      // carve-outs and AuthProvider/AuthRoute send the user to /login.
      // The session ended without logout(), so the error-report queue goes here too.
      if (isRefreshRejected(err)) {
        setAuthHint(false)
        clearErrorLogQueue()
      }
      captureAuthError(err, { action: 'token_refresh' })
      throw err
    })
    .finally(() => { _refreshPromise = null })
  return _refreshPromise
}

export function isAuthenticated(): boolean {
  // The session token is an httpOnly cookie (unreadable from JS); rely on the
  // readable `.kscw.ch` hint cookie set on login / cleared on logout + failed
  // restore. Shared across subdomains, so it reflects an SSO login on a sibling.
  if (typeof document === 'undefined') return false
  const key = authHintKey()
  return document.cookie.split('; ').some((c) => c === `${key}=1`)
}

// ── Current member ID (for activity logging outside React context) ──

let _currentMemberId: string | number | null = null

export function setCurrentMemberId(id: string | number | null): void { _currentMemberId = id }
export function getCurrentMemberId(): string | number | null { return _currentMemberId }

// ── Read-only impersonation guard ───────────────────────────────────
// Superadmin "View as member" is READ-ONLY: while active, every write path
// throws so nothing is mis-attributed to the impersonated member (the API
// calls still carry the superadmin's own session). AuthProvider flips this.
let _impersonating = false
export function setImpersonating(v: boolean): void { _impersonating = v }
export function isImpersonating(): boolean { return _impersonating }

export class ReadOnlyImpersonationError extends Error {
  readonly code = 'READ_ONLY_IMPERSONATION'
  constructor() {
    super('READ_ONLY_IMPERSONATION')
    this.name = 'ReadOnlyImpersonationError'
  }
}

/** Throw (and toast) if a write is attempted during read-only impersonation. */
function assertWritable(): void {
  if (!_impersonating) return
  try { toast.error(i18n.t('common:readOnlyImpersonation')) } catch { /* toast/i18n not ready — still block */ }
  throw new ReadOnlyImpersonationError()
}

// ── Household acting-member (migration 348) ─────────────────────────
// A guardian (a parent) may act as a member she administers. Unlike the
// read-only impersonation above, this is WRITE-CAPABLE by design: the server
// genuinely resolves the request as the child, so the write really is hers.
//
// ⚠ These are two different modes with one flag each, deliberately kept apart.
// `assertWritable()` above is NOT reused here — folding guardian acting into
// the read-only impersonation guard would produce three-way logic in every
// write path, and the first mistake in that logic silently blocks or silently
// allows.
//
// ⚠ The header rides on `rest({ onRequest })` and on kscwApi's own headers. It
// is structurally impossible for it to reach /auth/login or /auth/refresh: the
// SDK applies `onRequest` only inside the `rest` composable, never in
// `authentication()`. So a switch can never change WHOSE SESSION this is.
export { ACTING_HEADER, isActingDeniedError }

let _actingMemberId: number | null = null

export function setActingMemberId(id: number | null): void { _actingMemberId = id }
export function getActingMemberId(): number | null { return _actingMemberId }

/**
 * Request-local "send this as the session owner" marker. A command wrapped in
 * `asOwner()` carries it; the rest composable's onRequest strips it and skips
 * the acting header. It is a per-REQUEST flag on purpose — nulling
 * `_actingMemberId` around an await would race every parallel query in flight.
 */
const NO_ACTING_MARKER = 'X-KSCW-No-Acting'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function asOwner<C extends () => any>(command: C): C {
  return withOptions(command, (opts: RequestInit) => ({
    ...opts,
    headers: { ...(opts.headers as Record<string, string>), [NO_ACTING_MARKER]: '1' },
  })) as C
}

/**
 * Send ONE command as a household member, whatever the app is currently acting
 * as. The server resolves it exactly like a switched request (grant check,
 * staff re-check, audit), so this narrows like the switch does and can never
 * reach a member the login may not act for. Used by the family view, which
 * answers for several children on one screen.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function asMember<C extends () => any>(memberId: number, command: C): C {
  return withOptions(command, (opts: RequestInit) => ({
    ...opts,
    headers: { ...(opts.headers as Record<string, string>), [ACTING_HEADER]: String(memberId) },
  })) as C
}

/** Per-call identity for the data helpers: `actAs` wins over `asOwner`. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function scoped<C extends () => any>(command: C, opts?: { asOwner?: boolean; actAs?: number }): C {
  if (opts?.actAs != null) return asMember(opts.actAs, command)
  if (opts?.asOwner) return asOwner(command)
  return command
}

/**
 * `readMe` for the SESSION OWNER, never the member being acted for.
 *
 * ⚠ The login belongs to the guardian. While acting, the server swaps the
 * accountability to the child, so a plain `readMe` would answer "the child" —
 * and `refreshUser()` would then overwrite `realUser` with her.
 */
export function readMeAsOwner(): Promise<{ id?: string } | null> {
  return client.request(asOwner(readMe({ fields: ['id'] }))) as Promise<{ id?: string } | null>
}

// ── Acting refusals (KSCW_ACTING_DENIED) ────────────────────────────
// The server refuses an acting request in two different ways under ONE code:
//   • grant refusal — this login may not act for that member (link revoked,
//     member has no usable login yet, member got her own login). The acting
//     state is dead: drop back to the session owner, say why, and do NOT take
//     the desync-reload path (a refusal is not a desync).
//   • path refusal — the member IS actable, but this one route (password,
//     account deletion, household admin …) is never available while acting.
//     Nothing is wrong with the acting state, so keep it and just say so.

const ACTING_TOAST_ID = 'kscw-acting-denied'

type ActingDeniedHandler = (deniedMemberId: number) => void
let _actingDeniedHandler: ActingDeniedHandler | null = null

/** AuthProvider registers here so a refusal can reset the React identity state. */
export function setActingDeniedHandler(fn: ActingDeniedHandler | null): void {
  _actingDeniedHandler = fn
}

function clearStoredActingHints(): void {
  try {
    const keys: string[] = []
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i)
      if (key?.startsWith('wiedisync-acting-member:')) keys.push(key)
    }
    keys.forEach((key) => localStorage.removeItem(key))
  } catch { /* storage unavailable */ }
}

function handleActingDenied(sentId: number, body: { error?: string; scope?: string } | null): void {
  if (actingRefusalScope(body) === 'path') {
    try { toast.error(i18n.t('common:householdNotWhileActing'), { id: `${ACTING_TOAST_ID}-path` }) } catch { /* i18n not ready */ }
    return
  }
  // Only the identity we are CURRENTLY acting as can be torn down. A burst of
  // parallel refusals all arrive here; the first one resets, the rest see a
  // different (null) current id and are no-ops.
  if (_actingMemberId == null || _actingMemberId !== sentId) return
  _actingMemberId = null
  clearStoredActingHints()
  try { toast.error(i18n.t('common:householdNotSetUp'), { id: ACTING_TOAST_ID }) } catch { /* i18n not ready */ }
  try { _actingDeniedHandler?.(sentId) } catch { /* never break the request path */ }
}

/**
 * Inspect a refused response that carried the acting header. Reads a CLONE so
 * the caller (SDK or kscwApi) still gets the untouched body.
 */
async function inspectActingRefusal(res: Response, sentId: number | null): Promise<boolean> {
  if (sentId == null || res.ok || (res.status !== 403 && res.status !== 400)) return false
  let body: { error?: string; code?: string; scope?: string } | null
  try { body = await res.clone().json() } catch { return false }
  if (body?.code !== ACTING_DENIED_CODE) return false
  handleActingDenied(sentId, body)
  return true
}

/**
 * The SDK's fetch. Identical to the global one except that a refused acting
 * request is recognised on its way back — the SDK error path otherwise
 * surfaces it as an anonymous RequestError that no caller understands.
 */
async function actingAwareFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const res = await globalThis.fetch(input, init)
  if (!res.ok) await inspectActingRefusal(res, sentActingId(init?.headers))
  return res
}

/**
 * The app's idea of who it is acting as, versus the server's.
 *
 * A desync is unreachable in theory — which is exactly why it must be loud if it
 * ever happens. The server echoes the identity it actually resolved; if it
 * disagrees with ours, every subsequent render is about the wrong child, so we
 * reload rather than paint one daughter's data under another's name.
 *
 * ⚠ Only meaningful on a 2xx. A refusal (403/400 KSCW_ACTING_DENIED) or any
 * other error response carries no echo by construction — treating that as a
 * desync reloaded the app on every "not set up yet" child.
 *
 * ⚠ Compared against the id the request was SENT with, not the current one: a
 * response still in flight across a switch echoes the previous identity, and
 * reloading on that turned every quick switch after page load into a reload.
 *
 * ⚠ Requires CORS_EXPOSED_HEADERS to include the header — without it a
 * cross-origin read returns null and this check silently passes.
 */
function assertActingEcho(res: Response, sentId: number | null): void {
  if (!isActingEchoMismatch(res.ok, res.headers.get(ACTING_HEADER), sentId)) return
  try { toast.error(i18n.t('common:householdSwitchDesync')) } catch { /* i18n not ready */ }
  setTimeout(() => { try { window.location.reload() } catch { /* ignore */ } }, 1200)
}

/** Detect Directus "no permission" errors (token refresh race). */
function isPermissionError(err: unknown): boolean {
  const msg = (err as { message?: string })?.message ?? ''
  return msg.includes("don't have permission") || msg.includes('does not exist')
}

/**
 * Run a Directus SDK request, transparently recovering from the token-refresh
 * race: the SDK can send an about-to-expire access token that Directus rejects
 * as the public role ("no permission" / "does not exist"). When that happens
 * and a session still exists, force one refresh and retry the request once. Any
 * failure of the refresh-or-retry rethrows the ORIGINAL error so the caller's
 * captureApiError sees the real cause. Shared by fetchItems + fetchItem so the
 * recovery logic lives in one place (kscwApi runs a status-based variant since
 * it inspects the Response rather than a thrown error).
 */
async function withAuthRetry<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (err) {
    if (isPermissionError(err) && isAuthenticated()) {
      try {
        await refreshAuth()
        return await fn()
      } catch { /* fall through — rethrow the original error */ }
    }
    throw err
  }
}

// ── Data helpers ────────────────────────────────────────────────────

/**
 * Numeric data fields that must stay as numbers (not foreign keys).
 * Every other integer field is assumed to be a FK/ID and gets stringified.
 */
const KEEP_AS_NUMBER = new Set([
  'home_score', 'away_score', 'min_participants', 'max_participants',
  'max_players', 'day_of_week', 'guest_level', 'amount', 'rank',
  'points', 'won', 'lost', 'played', 'draws', 'sets_won', 'sets_lost',
  'points_won', 'points_lost', 'point_diff',
  'wins_clear', 'wins_narrow', 'defeats_clear', 'defeats_narrow',
  'sort_order', 'number', 'courts', 'lat', 'lon',
  'game_min_participants', 'game_respond_by_days',
  'training_min_participants', 'training_respond_by_days',
  'guest_count', 'confirmed_proposal', 'seats_available',
  'respond_by_days', 'count',
  'rating_club', 'rating_board', 'rating_technical_committee',
  'rating_training', 'rating_communication',
  // Besammlung offset (migration 340). Stringified it would break the
  // `start - offset` arithmetic that derives the displayed clock time.
  'meeting_offset_minutes',
  // Provisional result (migration 395) — sets won, compared and summed in
  // gameResult.ts; a string would concatenate in the rankings delta.
  'provisional_home_score', 'provisional_away_score',
])

/** Coerce Directus integer IDs/FKs to strings for frontend compat. */
export function stringifyIds<T>(items: T[]): T[] {
  return items.map(item => stringifyId(item))
}

export function stringifyId<T>(item: T): T {
  if (item && typeof item === 'object') {
    const obj = { ...item } as Record<string, unknown>
    for (const key of Object.keys(obj)) {
      if (typeof obj[key] === 'number' && !KEEP_AS_NUMBER.has(key)) {
        obj[key] = String(obj[key])
      }
    }
    return obj as T
  }
  return item
}

/**
 * Convert M2M `teams` junction array to a flat `team` string[] on HallSlot items.
 * Directus returns M2M as [{teams_id: 5}, ...] or [57, ...] (junction row IDs).
 * The app uses slot.team as string[] of team IDs internally.
 */
export function flattenM2MTeams<T extends Record<string, unknown>>(items: T[]): T[] {
  return items.map(item => {
    const teams = item.teams as unknown[] | undefined
    if (!Array.isArray(teams)) return { ...item, team: [] }
    const teamIds = teams.map(t => {
      if (typeof t === 'object' && t !== null && 'teams_id' in t) return String((t as { teams_id: unknown }).teams_id)
      return String(t)
    }).filter(Boolean)
    return { ...item, team: teamIds }
  }) as T[]
}

/**
 * Build an M2M junction payload that survives an UPDATE.
 *
 * Directus treats a junction object without its own primary key as a CREATE,
 * and only deletes the rows that dropped out of the array *afterwards*. So
 * re-sending an already-linked pair as `{ teams_id: 5 }` INSERTs a second
 * `(parent, 5)` row while the original is still there. That used to pass
 * silently (and quietly accumulate duplicate junction rows); since migration
 * 245 every junction carries a composite unique index, so it now 400s with
 * `Value for field "events_id, teams_id" in collection "events_teams" has to
 * be unique.` — i.e. saving an unchanged team list broke every edit form.
 *
 * Passing the existing junction row's own `id` back turns those into no-op
 * updates, leaving only genuinely new links as inserts.
 *
 * `existing` is the junction array as fetched from Directus. Request the
 * junction PK explicitly (`teams.id`, `invited_members.id`, `coach.id`, …) —
 * a `teams.teams_id` expand alone does NOT include it, and without it this
 * degrades back to the duplicate-insert behaviour.
 */
export function m2mUpdatePayload(
  field: string,
  relatedIds: (string | number)[],
  existing?: unknown,
): Record<string, unknown>[] {
  const junctionIdByRelated = new Map<string, string | number>()
  if (Array.isArray(existing)) {
    for (const row of existing) {
      if (typeof row !== 'object' || row === null) continue
      const { id: junctionId, [field]: related } = row as Record<string, unknown>
      if (junctionId == null || related == null) continue
      const relatedId = typeof related === 'object' ? (related as { id?: unknown }).id : related
      if (relatedId == null) continue
      junctionIdByRelated.set(String(relatedId), junctionId as string | number)
    }
  }
  return relatedIds.map(id => {
    const junctionId = junctionIdByRelated.get(String(id))
    return junctionId == null ? { [field]: id } : { id: junctionId, [field]: id }
  })
}

/**
 * Convert a flat team string[] to M2M format for saving to Directus.
 * Strips the `team` field and adds `teams` in junction format.
 *
 * `existingTeams` is the record's current `teams` junction array (fetched with
 * `teams.id`) — required on UPDATE, see `m2mUpdatePayload`.
 */
export function teamToM2M(payload: Record<string, unknown>, existingTeams?: unknown): Record<string, unknown> {
  const { team, ...rest } = payload
  if (!Array.isArray(team)) return rest
  return { ...rest, teams: m2mUpdatePayload('teams_id', team as string[], existingTeams) }
}

/**
 * True for "you may not read this collection" answers, in both the shapes
 * Directus uses: a 401/403 status, and the FORBIDDEN body it returns for an
 * unreadable collection ("You don't have permission to access collection X").
 */
function isAccessDenied(err: unknown): boolean {
  const e = err as { status?: number; response?: { status?: number }; message?: string } | null
  const status = e?.status ?? e?.response?.status
  if (status === 401 || status === 403) return true
  return /don't have permission to access|no permission to access|FORBIDDEN/i.test(e?.message ?? '')
}

/**
 * Fetch a list of items. Returns the array directly.
 *
 * `optional: true` marks a fetch whose caller already treats "denied" as a
 * legitimate answer — a cross-sport read the viewer may simply not hold, behind
 * a `.catch(() => [])`. Those still THROW (the caller's catch drives the empty
 * state), they just stop reporting an access denial as an `api_error`: a page
 * that is working exactly as designed should not file a bug on every load. Real
 * failures on the same call (a 500, a network drop) report as before.
 */
export async function fetchItems<T = Record<string, unknown>>(
  collection: string,
  query?: {
    filter?: Record<string, unknown>
    sort?: string[]
    fields?: string[]
    limit?: number
    offset?: number
    deep?: Record<string, unknown>
    search?: string
    optional?: boolean
    /** Send as the session owner even while acting (see `asOwner`). */
    asOwner?: boolean
    /** Send as this household member (see `asMember`). */
    actAs?: number
  },
): Promise<T[]> {
  const q: Record<string, unknown> = {}
  if (query?.filter) q.filter = query.filter
  if (query?.sort) q.sort = query.sort
  if (query?.fields) q.fields = query.fields
  if (query?.limit !== undefined) q.limit = query.limit
  if (query?.offset !== undefined) q.offset = query.offset
  if (query?.deep) q.deep = query.deep
  if (query?.search) q.search = query.search
  try {
    return await withAuthRetry(() =>
      client.request<T[]>(scoped(readItems(collection, q as never), query)).then(stringifyIds),
    )
  } catch (err) {
    // A refused acting request was already handled (reset + toast) on its way
    // back through actingAwareFetch — it is a state, not a bug to file.
    if (isActingDeniedError(err)) throw err
    if (!(query?.optional && isAccessDenied(err))) {
      captureApiError(err, { operation: 'fetchItems', collection, payload: q as Record<string, unknown> })
    }
    throw err
  }
}

/**
 * Fetch all items (no pagination).
 *
 * Reporting lives entirely in `fetchItems` — this wrapper used to capture the
 * SAME failure a second time, so every denied read filed two log entries (7
 * blocked `basketball_team_rules` loads read as 14 errors on 2026-08-06).
 */
export async function fetchAllItems<T = Record<string, unknown>>(
  collection: string,
  query?: {
    filter?: Record<string, unknown>
    sort?: string[]
    fields?: string[]
    deep?: Record<string, unknown>
    optional?: boolean
  },
): Promise<T[]> {
  return fetchItems<T>(collection, { ...query, limit: -1 })
}

/** Fetch a single item by ID. */
export async function fetchItem<T = Record<string, unknown>>(
  collection: string,
  id: string | number,
  query?: { fields?: string[] },
): Promise<T> {
  try {
    return await withAuthRetry(() =>
      client.request<T>(readItem(collection, id, query as never)).then(stringifyId),
    )
  } catch (err) {
    captureApiError(err, { operation: 'fetchItem', collection, recordId: id })
    throw err
  }
}

/** Count items in a collection. */
export async function countItems(
  collection: string,
  filter?: Record<string, unknown>,
): Promise<number> {
  try {
    const result = await client.request(aggregate(collection, {
      aggregate: { count: '*' },
      query: filter ? { filter } as never : undefined,
    }))
    return Number(result[0]?.count ?? 0)
  } catch (err) {
    captureApiError(err, { operation: 'countItems', collection })
    throw err
  }
}

/**
 * Fetch the distinct, descending-sorted values of a season-scoped collection's
 * `season` field via Directus `groupBy`. Used by `useEffectiveSeason`.
 *
 * Directus rejects comparison operators (`_lte`/`_lt`) on `string`-typed fields
 * with a 400, so the season is selected client-side rather than server-side. A
 * `groupBy` aggregate returns one row per distinct season regardless of how many
 * games/rankings rows that season has, so the result set stays tiny.
 */
export async function fetchSeasons(collection: 'games' | 'rankings'): Promise<string[]> {
  try {
    const result = await client.request(aggregate(collection, {
      aggregate: { count: '*' },
      groupBy: ['season'],
      query: { sort: ['-season'] } as never,
    }))
    return (result as Array<{ season: string | null }>)
      .map(r => r.season)
      .filter((s): s is string => !!s)
  } catch (err) {
    captureApiError(err, { operation: 'fetchSeasons', collection })
    throw err
  }
}

/**
 * Run a Directus aggregate query (COUNT / SUM / AVG …) with optional `groupBy`.
 *
 * Generalises the pattern used by `countItems` + `fetchSeasons`: returns one row
 * per distinct group so callers can compute grouped totals (e.g. players vs
 * guests per team) WITHOUT over-fetching every underlying row. IDs in the result
 * are stringified to match the rest of the app (see `fetchItems` → `stringifyIds`);
 * aggregate values (`count`, `sum`, …) come back as strings from Directus — wrap
 * them in `Number(...)` at the call site. Permission filters apply exactly as they
 * do to a normal read, so counts reflect only rows the requester can see.
 */
export async function aggregateItems<R = Record<string, unknown>>(
  collection: string,
  opts: {
    aggregate: Record<string, string | string[]>
    groupBy?: string[]
    filter?: Record<string, unknown>
    sort?: string[]
  },
): Promise<R[]> {
  const query: Record<string, unknown> = {}
  if (opts.filter) query.filter = opts.filter
  if (opts.sort) query.sort = opts.sort
  try {
    const result = await withAuthRetry(() =>
      client.request(aggregate(collection, {
        aggregate: opts.aggregate,
        groupBy: opts.groupBy,
        query: Object.keys(query).length ? query : undefined,
      } as never)),
    )
    return stringifyIds(result as R[])
  } catch (err) {
    captureApiError(err, { operation: 'aggregateItems', collection })
    throw err
  }
}

/** Create a new item. */
export async function createRecord<T = Record<string, unknown>>(
  collection: string,
  data: Record<string, unknown>,
  opts: { silentOnUnique?: boolean; actAs?: number } = {},
): Promise<T> {
  assertWritable()
  try {
    const item = await client.request<T>(scoped(createItem(collection, data as never), opts))
    return stringifyId(item)
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    if (opts.silentOnUnique && /has to be unique/i.test(msg)) {
      // Pre-check raced or RLS hid an existing row; the (member, team) invariant
      // is satisfied either way. Caller will refetch.
      throw err
    }
    captureApiError(err, { operation: 'createRecord', collection, payload: data })
    throw err
  }
}

/**
 * Batch-create multiple items in a SINGLE request (`POST /items/:collection` with
 * an array body). Mirrors `createRecord` for arrays — use it instead of firing N
 * parallel `createRecord` calls (e.g. generating a season of recurring trainings).
 * Returns the created items with IDs stringified, in input order.
 */
export async function createRecords<T = Record<string, unknown>>(
  collection: string,
  data: Record<string, unknown>[],
): Promise<T[]> {
  assertWritable()
  try {
    const items = await client.request<T[]>(createItems(collection, data as never))
    return stringifyIds(items)
  } catch (err) {
    captureApiError(err, { operation: 'createRecords', collection, payload: { count: data.length } })
    throw err
  }
}

/**
 * Update an item. `query` shapes the returned record — pass `fields` when the
 * caller re-uses the response (e.g. to read back junction row IDs so the next
 * `m2mUpdatePayload` call still has them).
 */
export async function updateRecord<T = Record<string, unknown>>(
  collection: string,
  id: string | number,
  data: Record<string, unknown>,
  query?: { fields?: string[]; actAs?: number },
): Promise<T> {
  assertWritable()
  try {
    const q = query?.fields ? { fields: query.fields } : undefined
    const item = await client.request<T>(scoped(updateItem(collection, id, data as never, q as never), query))
    return stringifyId(item)
  } catch (err) {
    captureApiError(err, { operation: 'updateRecord', collection, recordId: id, payload: data })
    throw err
  }
}

/**
 * Update several items to the SAME values in ONE request (`PATCH /items/:collection`
 * with `keys`). All-or-nothing, so a failure leaves every row untouched.
 */
export async function updateRecords(
  collection: string,
  ids: (string | number)[],
  data: Record<string, unknown>,
): Promise<void> {
  if (ids.length === 0) return
  assertWritable()
  try {
    await client.request(updateItems(collection, ids as never, data as never))
  } catch (err) {
    captureApiError(err, { operation: 'updateRecords', collection, payload: { count: ids.length, ...data } })
    throw err
  }
}

/** Delete several items in ONE request (`DELETE /items/:collection` with `keys`). */
export async function deleteRecords(collection: string, ids: (string | number)[]): Promise<void> {
  if (ids.length === 0) return
  assertWritable()
  try {
    await client.request(deleteItems(collection, ids as never))
  } catch (err) {
    captureApiError(err, { operation: 'deleteRecords', collection, payload: { count: ids.length } })
    throw err
  }
}

/** Delete an item. */
export async function deleteRecord(
  collection: string,
  id: string | number,
): Promise<void> {
  assertWritable()
  try {
    await client.request(deleteItem(collection, id))
  } catch (err) {
    captureApiError(err, { operation: 'deleteRecord', collection, recordId: id })
    throw err
  }
}

/**
 * Upload a single file to Directus (`POST /files`) as the current user and
 * return its id + display name. Used by the `file` form-field type. Members
 * already hold `directus_files.create` (profile photos / feedback screenshots).
 */
export async function uploadFile(file: File, folder?: string): Promise<{ id: string; name: string }> {
  assertWritable()
  const fd = new FormData()
  // Non-file fields must precede the file part for Directus to apply them as
  // metadata — `folder` drops the upload straight into a (private) folder.
  if (folder) fd.append('folder', folder)
  fd.append('file', file)
  // While acting, the upload must be owned by the child like every other write —
  // a header-less POST ran as the guardian, and the child's next updateRecord
  // then pointed her row at a file the guardian owns. No Content-Type: the
  // browser sets the multipart boundary itself.
  const sentId = _actingMemberId
  let res: Response
  try {
    res = await fetch(`${API_URL}/files`, {
      method: 'POST',
      credentials: 'include', // session cookie carries auth (no Bearer header)
      body: fd,
      ...(sentId != null ? { headers: { [ACTING_HEADER]: String(sentId) } } : {}),
    })
  } catch (err) {
    // Network error (offline, DNS, CORS) — captureApiError downgrades transient
    // fetch failures to a warn log and skips Sentry.
    captureApiError(err, { operation: 'uploadFile', collection: 'directus_files' })
    throw err
  }
  if (!res.ok) {
    const actingRefused = await inspectActingRefusal(res, sentId)
    const responseBody = await res.text().catch(() => '')
    const err = new Error(`Upload failed (${res.status})`)
    // A refused acting upload is expected state (link revoked / not set up),
    // already toasted and torn down by handleActingDenied — not an app error.
    if (!actingRefused) captureApiError(err, { operation: 'uploadFile', collection: 'directus_files', status: res.status, responseBody })
    throw err
  }
  assertActingEcho(res, sentId)
  // Directus answers a create it cannot read back (file landed in a folder the
  // uploader has no read on) with 204 + empty body. The file WAS stored but we
  // have no id to reference, so fail loudly instead of a JSON SyntaxError.
  const text = res.status === 204 ? '' : await res.text()
  const data = text ? (JSON.parse(text) as { data?: { id?: unknown; filename_download?: string } }).data : undefined
  if (data?.id == null) {
    const err = new Error(`Upload failed (${res.status}: no file id returned)`)
    captureApiError(err, { operation: 'uploadFile', collection: 'directus_files', status: res.status })
    throw err
  }
  return { id: String(data.id), name: data.filename_download || file.name }
}

/** Get a Directus asset URL (images, files). */
export function assetUrl(fileId: string | null | undefined, transforms?: string): string {
  if (!fileId) return ''
  return transforms ? `${API_URL}/assets/${fileId}?${transforms}` : `${API_URL}/assets/${fileId}`
}

// Auth-flow endpoints whose 4xx responses are ALWAYS user-input validation
// failures (wrong/expired OTP, weak password, unknown email, already-registered)
// that the calling UI already surfaces inline. Their sub-500 responses are pure
// noise in Sentry + the JSONL error log — every fat-fingered OTP code or
// unregistered-email attempt otherwise reads as an `api_error`. kscwApi still
// THROWS them (so the caller's catch drives the UX), just without capture. Any
// 5xx from these endpoints is a real bug and still reports. Mirrors the
// network-failure / unauthenticated / token-expired carve-outs in sentry.ts.
const EXPECTED_VALIDATION_ENDPOINTS = new Set([
  // A wrong or unreachable calendar link — shown inline in PersonalCalendarCard.
  '/me/calendar',
  '/me/calendar/sync',
  '/me/calendar/conflicts',
  '/verify-email',
  '/verify-email/confirm',
  '/set-password',
  // Wrong current password, a refused new one, unchanged — all inline in
  // ChangePasswordModal. Was missing, so every typo filed an `api_error`.
  '/change-password',
  '/register',
  // Passkeys (lib/passkeys.ts): a removed key, a wrong password, an authenticator code
  // needed, a timed-out ceremony — each shown inline. lib/passkeys.ts reports the
  // refusals that ARE a fault (origin, signature) itself, never a cancel.
  '/passkey/login-options',
  '/passkey/login',
  '/passkey/register-options',
  '/passkey/register',
  '/passkey/list',
])

// Endpoints whose request body IS a credential or key material: passwords
// (/change-password carries the current AND the new one), the E2EE private key
// and its salt (/identity/keys, and the re-wrap riding on /change-password), the
// e-mail OTP, the SQL workspace's write PIN, a mailbox password, a push
// subscription's keys. kscwApi attached the raw body to every error report it
// filed, and the key scrubber only knew `password` exactly — so a 5xx on
// /change-password put both plaintext passwords into Sentry and the 30-day JSONL
// log (security audit 2026-10, H2). No scrubber is trusted with these: the body
// is simply never attached. A 5xx still reports, without it.
//
// Prefix match — `/signup` covers `/signup-invites/redeem` (the invitee's
// password), `/identity/` every identity route, `/admin/sql` `/admin/sql/ask`.
const CREDENTIAL_ENDPOINT_PREFIXES = [
  '/change-password',
  '/set-password',
  '/password-request',
  '/verify-email',
  '/check-email',
  '/signup',
  '/identity/',
  '/admin/sql',
  '/email-accounts',
  '/web-push/',
  // The password (register-options) and the device's signed WebAuthn answer
  // (clientDataJSON, authenticatorData, signature, userHandle, attestationObject).
  '/passkey/',
  // The private link of the member's own calendar (lib/personalCalendar.ts).
  '/me/calendar',
]

/** True when a kscwApi path's body must never be attached to an error report. Exported for the unit test. */
export function isCredentialEndpoint(path: string): boolean {
  const p = path.split('?')[0]
  return CREDENTIAL_ENDPOINT_PREFIXES.some((prefix) => p.startsWith(prefix))
}

// Same carve-out, matched on the response's `code` instead of the path, for
// endpoints whose URL carries a record id (`/identity/document/:id`) and so can
// never match an exact-path Set.
//
// These are "asked a question, answer is none" responses, not failures. The
// identity-document check runs for every member opening /profile/edit, and most
// members have no document on file — so a normal empty state was generating a
// Sentry event and a console.error per profile visit, which is both misleading
// (it reads as `api_error` on a page that is working correctly) and self-
// defeating: that volume helps trip the sentry-tunnel worker's 60/min per-IP
// cap, and the 429s it causes drop REAL errors that happen in the same burst.
const EXPECTED_ERROR_CODES = new Set([
  'no_document',
  // /admin/vis-player-check 409s: a run is already in flight, or VIS_USER/
  // VIS_PASS are not set on this environment. Both are states the Transfers
  // page renders inline — neither is a bug to file.
  'vis_check_running',
  'vis_credentials_missing',
  // Identity documents. `outside_window` is the designed refusal outside the
  // pre-load window, and `no_envelope` means the caller is entitled staff who
  // was never wrapped a key (they set their identity key up after the upload) —
  // both are inline states with their own copy, not bugs. Left uncarved they
  // fire one Sentry event PER PLAYER on a Show-IDs pre-load: nine per team for
  // one coach, which is exactly the burst that trips the tunnel's rate cap.
  'no_envelope',
  'outside_window',
  // Nothing left to re-grant — a repair that raced another device, or a stale
  // banner. The UI just re-reads; there is no failure to report.
  'nothing_to_add',
  // Same shape on the ClubDesk decision table: every id in the click was already
  // decided — by a second admin, or by this admin's own tab left open across a
  // sync-down. The list is what is stale, so the UI re-reads it. Not a failure.
  'already_decided',
  // Car pooling (carpools.js). The capacity trigger's refusals (someone took the
  // last seat first, an offer shrunk below its riders) and the board's closed/
  // off/duplicate states are all designed 409s the panel renders as a toast.
  // Phone live scoring (live-scoring.js): another phone published first — the page
  // adopts the current score and says so. Designed, not a bug.
  'stale',
  'carpool_full',
  'carpool_seats_below_taken',
  'carpool_duplicate',
  'carpool_already_passenger',
  'carpool_no_offer',
  'carpool_disabled',
  'carpool_closed',
  'carpool_driver_is_passenger',
  'carpool_not_in_scope',
  'carpool_offer_other_teams',
  'carpool_invalid_teams',
  'missing_location',
  // Game result entry (game-result.js): the official result landed first, the
  // sets fail the rules, or the member is not on the sheet (`outside_window` is
  // already listed above). Each is an inline panel state.
  'conflict',
  'already_official',
  'invalid_sets',
  'not_participant',
  // Scorer duty self-claim (scorer-claim.js): already on a clashing seat.
  'duty_clash',
  // Password flows (change-password.js, validatePassword in index.js): a rule the
  // new password breaks, the same password again, a wrong current one, a client
  // that did not send the re-wrapped key, an account that already has a password.
  // Each has its own inline message — /signup-invites/redeem returns them too.
  'password_too_short',
  'password_too_common',
  'password_weak',
  'password_already_set',
  'unchanged',
  'bad_password',
  'rewrap_required',
])

/**
 * Call a custom KSCW endpoint.
 *
 * `anonymous: true` sends NO Authorization header even when a member is logged
 * in. Use it for genuinely public endpoints (token-in-URL is the auth), e.g. the
 * Terminplanung opponent flow: attaching a logged-in member's Bearer there only
 * hurt — a stale/expired access token makes Directus' global auth middleware
 * reject the request with 401 *before* the public endpoint runs, which surfaced
 * as a spurious "Invalid link" on first load (WIEDISYNC first-load bug).
 *
 * `noAuthRetry: true` skips the refresh-and-resend on a 401/403. For a request that
 * must reach the server exactly once: a password check (a resend counts a second
 * failed attempt toward the account's lockout) or a single-use passkey challenge (the
 * resend is refused as used, hiding the real answer).
 */
export async function kscwApi<T = unknown>(
  path: string,
  options?: { method?: string; body?: unknown; headers?: Record<string, string>; anonymous?: boolean; actAs?: number; asOwner?: boolean; noAuthRetry?: boolean },
): Promise<T> {
  const method = options?.method || 'GET'
  const anonymous = options?.anonymous === true
  // What an error report may carry of the request — see CREDENTIAL_ENDPOINT_PREFIXES.
  const reportPayload = isCredentialEndpoint(path) ? undefined : options?.body as Record<string, unknown> | undefined
  // `asOwner`: the session owner's own view even while acting (e.g. her
  // household list — as the child it would be empty).
  const asOwnerCall = options?.asOwner === true
  const actingId = anonymous || asOwnerCall ? null : (options?.actAs ?? _actingMemberId)

  // Block state-changing endpoint calls during read-only impersonation.
  if (method !== 'GET' && !anonymous) assertWritable()

  const doFetch = async (): Promise<Response> => {
    return fetch(`${API_URL}/kscw${path}`, {
      method,
      // ⚠ Never from the HTTP cache. Directus answers `no-cache` + an ETag, and many of these
      // URLs are the same for every identity (/finance/my-invoices, /carpools/upcoming). A 304
      // hands back the STORED response with its stored headers — including an X-KSCW-Acting-Member
      // echo from when the guardian was acting for a child — so assertActingEcho saw a desync
      // and reloaded, on every boot: a guardian's app looped every ~3 s (Familie Bolgé, 03.10.).
      cache: 'no-store',
      // Authenticated calls send the `.kscw.ch` session cookie. Anonymous calls
      // (token-in-URL opponent flow) MUST omit it — a logged-in admin's cookie
      // hitting a public endpoint trips Directus' global auth middleware (401
      // "Invalid link") before the public handler runs, the same first-load bug
      // the Bearer-omitting `anonymous` flag originally guarded against.
      credentials: anonymous ? 'omit' : 'include',
      headers: {
        'Content-Type': 'application/json',
        // Household acting-member. `actAs` is a per-call override for the rare
        // case of acting on one member's behalf while the app is showing
        // another (the RSVP undo toast re-issues against the id captured at
        // press time, not whoever is current by the time it fires).
        // Never on anonymous calls — those are token-in-URL public endpoints
        // with no session to narrow.
        ...(actingId != null ? { [ACTING_HEADER]: String(actingId) } : {}),
        ...options?.headers,
      },
      ...(options?.body ? { body: JSON.stringify(options.body) } : {}),
    })
  }

  let res: Response
  try {
    res = await doFetch()
    // Against the id THIS request carried (actAs included) — see assertActingEcho.
    if (!anonymous) assertActingEcho(res, actingId)
  } catch (err) {
    // Network error (offline, DNS, CORS)
    captureApiError(err, {
      operation: 'kscwApi',
      endpoint: path,
      method,
      payload: reportPayload,
    })
    throw err
  }

  // A refused acting request (KSCW_ACTING_DENIED) is handled here — reset or
  // path toast — and never enters the refresh-retry below: refreshing the
  // session cannot change the answer, and the retry would re-send the header.
  const actingRefused = await inspectActingRefusal(res, actingId)

  // Token refresh race: retry once after refreshing if we got 401/403.
  // Skipped for anonymous calls — there's no auth to refresh, and a public
  // endpoint's own 401 ("Invalid or expired link") must surface unchanged.
  if (!actingRefused && !anonymous && !options?.noAuthRetry && (res.status === 401 || res.status === 403) && isAuthenticated()) {
    try {
      await refreshAuth()
      res = await doFetch()
    } catch { /* fall through to original error handling */ }
  }

  if (!res.ok) {
    const responseBody = await res.text().catch(() => '')
    const err = new Error(`API ${path}: ${res.status}`) as Error & { code?: string; body?: unknown; status?: number }
    // The HTTP status, carried as a field rather than only inside the message.
    // Callers that need to tell one failure from another were parsing the string
    // — and the one case that really needs it is a 404 during a deploy window,
    // where the frontend has shipped ahead of an endpoint that does not exist
    // yet and must stay quiet instead of alarming the operator.
    err.status = res.status
    // Parse response body and attach error code + full body if present (callers
    // like the Terminplanung opponent flow map on body.error / body.teams).
    try { const parsed = JSON.parse(responseBody); if (parsed?.code) err.code = parsed.code; err.body = parsed } catch { /* ignore */ }
    // Benign: an unauthenticated session hitting a protected endpoint (e.g. iOS
    // Safari evicted the stored token while backgrounded). The throw still drives
    // the login redirect; reporting it to Sentry/JSONL is just noise. Mirrors the
    // no-token auth-error suppression in sentry.ts. Real auth bugs (401/403 while
    // authenticated, refresh failed) still fall through to captureApiError below.
    if (res.status === 401 && !isAuthenticated()) throw err
    // Acting refusal: already handled above (reset + translated toast).
    if (actingRefused) throw err
    // Expected, caller-handled validation failures on the auth flows (wrong or
    // expired OTP, weak password, unknown email). The UI shows each inline, so
    // reporting the sub-500 to Sentry/JSONL is just noise. `err.code`/`err.body`
    // were already parsed above, so the caller's catch keeps its control flow.
    if (res.status < 500 && EXPECTED_VALIDATION_ENDPOINTS.has(path.split('?')[0])) throw err
    // Same rationale, keyed on the parsed response code for id-bearing paths.
    if (res.status < 500 && err.code && EXPECTED_ERROR_CODES.has(err.code)) throw err
    captureApiError(err, {
      operation: 'kscwApi',
      endpoint: path,
      method,
      status: res.status,
      responseBody,
      payload: reportPayload,
    })
    throw err
  }
  // 204 No Content carries an empty body, so res.json() throws SyntaxError and
  // the caller's catch reports a success as a failure. /password-request 204s by
  // design (it must never reveal whether an address exists) — which is why the
  // profile page's "Reset password" button showed an error on every click even
  // though the mail had already gone out.
  if (res.status === 204) return undefined as T
  return res.json()
}
