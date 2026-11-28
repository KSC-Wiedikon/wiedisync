/**
 * The ONE switch that decides whether this Directus instance may use the club's
 * external sources: the SVRZ Game Center sync and the club's Basketplan login.
 *
 * WHY. The dev container (directus-kscw-dev) runs the same code against a nightly
 * clone of prod, at the same cron minutes, and holds the same credentials. A dev
 * run would double the traffic to the outside service and could log in to
 * Basketplan alongside prod.
 *
 * FAIL CLOSED. Enabled ONLY when PUBLIC_URL parses to exactly `directus.kscw.ch`
 * (prod), or when KSCW_ALLOW_EXTERNAL_ON_DEV=1 is set for a supervised dev test.
 * Unset, unparsable, the dev host, localhost, a look-alike host → disabled. The old
 * guards sniffed `DB_DATABASE` / `PUBLIC_URL` for "dev" and so failed OPEN when the
 * variable was missing or renamed.
 */

export const PROD_HOST = 'directus.kscw.ch'
export const DEV_OVERRIDE_ENV = 'KSCW_ALLOW_EXTERNAL_ON_DEV'
export const EXTERNAL_DISABLED_CODE = 'external_disabled_on_dev'

/** True only when PUBLIC_URL is an http(s) URL whose host is exactly directus.kscw.ch. */
export function isProdInstance(env = process.env) {
  const raw = String(env?.PUBLIC_URL ?? '').trim()
  if (!raw) return false
  try {
    const url = new URL(raw)
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return false
    return url.hostname.toLowerCase() === PROD_HOST
  } catch {
    return false
  }
}

/** May this instance run the external syncs (SVRZ Game Center, Basketplan) at all? */
export function externalAccountsEnabled(env = process.env) {
  return isProdInstance(env) || env?.[DEV_OVERRIDE_ENV] === '1'
}

// One info line per job per process start — a per-minute cron must not log every tick.
const announced = new Set()

/**
 * For crons and background jobs: true when the caller must skip because this is not
 * prod. Logs the skip once per job name per process.
 */
export function skipExternalJob(job, log, env = process.env) {
  if (externalAccountsEnabled(env)) return false
  if (!announced.has(job)) {
    announced.add(job)
    const msg = `[external-accounts] ${job} disabled: not the production instance (PUBLIC_URL host is not ${PROD_HOST}; set ${DEV_OVERRIDE_ENV}=1 for a supervised test)`
    if (typeof log?.info === 'function') log.info(msg)
    else console.log(msg)
  }
  return true
}

/**
 * For on-demand endpoints: answers 503 { code: 'external_disabled_on_dev' } and
 * returns true when the caller must stop.
 */
export function refuseExternalOnDev(res, env = process.env) {
  if (externalAccountsEnabled(env)) return false
  res.status(503).json({
    error: 'External syncs (SVRZ Game Center, Basketplan) only run on the production server',
    code: EXTERNAL_DISABLED_CODE,
  })
  return true
}

/** Test hook: forget which skips were already logged. */
export function _resetAnnouncedForTests() {
  announced.clear()
}
