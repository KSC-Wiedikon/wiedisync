import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { initSentry } from './lib/sentry'
import { startErrorLogQueue } from './lib/errorLogQueue'
import { startNativeSystemBars } from './lib/nativeSystemBars'
import { fallbackText } from './lib/fallbackText'
import { forceReloadOnStaleChunk, isChunkLoadError, maybeReloadOnStaleChunk, reloadNow, stripCacheBustParam } from './lib/chunkReload'
// Pre-boot watchdog handshake — see public/boot-watchdog.js.
import { BootSignal } from './lib/BootSignal'
import { i18nReady } from './i18n'
import './index.css'

// A recovery reload (see chunkReload.ts) appends a cache-bust param to defeat
// stale-document caches. We got here, so the current bundle loaded fine — strip
// the param before React/the router mount so it never sees it or lets it pile up.
stripCacheBustParam()

// A deploy rotates the hashed lazy-chunk filenames; a tab still running an older
// bundle then fails to import a now-missing chunk (CF Pages serves index.html for
// the gone path → "Expected a JS module … got text/html"). This bit notably
// every Excel/PDF export, which lazy-loads exceljs/jspdf. Vite fires
// `vite:preloadError` for these — reload once (shared cooldown guard) to pick up
// the current bundle.
// Never when a caller cancelled the event (pdfRaster.ts handles its own lazy
// import failures) and never offline: a reload with no signal lands on the
// browser's offline page and takes the app away from a coach in the hall.
window.addEventListener('vite:preloadError', (e) => {
  if (e.defaultPrevented || navigator.onLine === false) return
  forceReloadOnStaleChunk()
})

initSentry()
// Error reports an earlier page load could not deliver.
startErrorLogQueue()
// Android app: status + navigation bars in the page's colours (no-op elsewhere).
void startNativeSystemBars()

const root = createRoot(document.getElementById('root')!)

// Three build targets share this single entry. `VITE_APP_TARGET` is statically
// replaced at build time, so the dynamic import in an untaken branch is
// dead-code-eliminated — the member build never bundles SchedulingApp /
// AccountingApp, the scheduling build (`npm run build:scheduling`) and the
// accounting build (`npm run build:accounting`) never bundle the member App.
async function bootstrap() {
  // The app chunk and the language chunk load side by side, and the first render waits
  // for both, so nobody sees a flash of English. A failed language falls back to English.
  const languageIn = i18nReady.catch(() => undefined)
  if (import.meta.env.VITE_APP_TARGET === 'accounting') {
    const [{ default: AccountingApp }] = await Promise.all([import('./AccountingApp'), languageIn])
    root.render(
      <StrictMode>
        <BootSignal />
        <AccountingApp />
      </StrictMode>,
    )
  } else if (import.meta.env.VITE_APP_TARGET === 'scheduling') {
    const [{ default: SchedulingApp }] = await Promise.all([import('./SchedulingApp'), languageIn])
    root.render(
      <StrictMode>
        <BootSignal />
        <SchedulingApp />
      </StrictMode>,
    )
  } else {
    const [{ default: App }] = await Promise.all([import('./App'), languageIn])
    root.render(
      <StrictMode>
        <BootSignal />
        <App />
      </StrictMode>,
    )
    // Identity-document PDFs render through lazy pdf.js; the app only runs
    // offline inside a page lifetime that started online, so warm it now if this
    // device holds a cached PDF ID (see pdfRaster.ts). Best effort, never blocks.
    // Expired documents are swept first, so a squad whose game is over neither
    // stays on the device nor makes this boot warm pdf.js for it (e2eeStore).
    void import('./lib/e2eeStore')
      .then((s) => s.sweepCachedDocuments())
      .then(() => import('./lib/pdfRaster'))
      .then((m) => m.armPdfRasterWarmup())
      .catch(() => {})
  }
}

// The entry import of `App` / `SchedulingApp` is itself a hashed chunk, so a
// stale tab can fail here — BEFORE App.tsx loads, meaning App's own chunk-reload
// handlers never get to register. Recover at the bootstrap level: reload once to
// pick up the fresh bundle, and if we've already reloaded (assets still
// propagating) render a minimal dependency-free fallback so the user never lands
// on a blank page. Non-chunk bootstrap failures are re-thrown to surface normally.
function renderStaleVersionFallback() {
  const el = document.getElementById('root')
  if (!el) return
  const dark = document.documentElement.classList.contains('dark')
  const bg = dark ? '#0b0f19' : '#ffffff'
  const fg = dark ? '#f3f4f6' : '#111827'
  const muted = dark ? '#9ca3af' : '#6b7280'
  const tx = fallbackText()
  el.innerHTML = `<div style="min-height:100vh;display:flex;align-items:center;justify-content:center;font-family:system-ui,-apple-system,sans-serif;background:${bg};color:${fg};padding:1.5rem">
    <div style="text-align:center;max-width:24rem">
      <h1 style="font-size:1.25rem;font-weight:700;margin:0 0 .5rem">${tx.staleTitle}</h1>
      <p style="color:${muted};margin:0 0 1.25rem;line-height:1.5">${tx.staleBody}</p>
      <button id="kscw-reload-btn" style="background:#3e4889;color:#fff;border:0;border-radius:.5rem;padding:.6rem 1.25rem;font-size:1rem;font-weight:600;cursor:pointer">${tx.reload}</button>
    </div>
  </div>`
  document.getElementById('kscw-reload-btn')?.addEventListener('click', () => reloadNow())
}

void bootstrap().catch((err) => {
  if (maybeReloadOnStaleChunk(err)) return // reloading to pick up the fresh bundle
  if (isChunkLoadError(err)) { renderStaleVersionFallback(); return } // already reloaded, still stale
  throw err // genuine bootstrap failure — let it surface to Sentry / the console
})
