// Cron jobs call our own endpoints with a token for the sync user. Each
// /auth/login hashes the password (CPU-heavy); on 02.12 three crons logged in
// at 06:00:00 together, logins took 4.5 s and Directus's pressure limiter
// answered the actual calls with 503 "Under pressure". So: one login, shared by
// every cron until shortly before the token expires.

const MARGIN_MS = 60_000
let cached = null // { promise, expiresAt }

export async function getCronAccessToken(log, contextName, fetchImpl = fetch) {
  const email = process.env.DIRECTUS_SYNC_EMAIL
  const password = process.env.DIRECTUS_SYNC_PASSWORD
  if (!email || !password) {
    log.warn(`${contextName} skipped: DIRECTUS_SYNC_EMAIL or DIRECTUS_SYNC_PASSWORD not set`)
    return null
  }
  if (cached && Date.now() < cached.expiresAt) return cached.promise

  const entry = { expiresAt: Infinity } // callers arriving mid-login share it
  entry.promise = (async () => {
    const r = await fetchImpl('http://localhost:8055/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    })
    if (!r.ok) {
      const body = await r.text().catch(() => '')
      throw new Error(`auth/login ${r.status}: ${body.slice(0, 200)}`)
    }
    const { data } = await r.json()
    if (!data?.access_token) throw new Error('auth/login returned no access_token')
    entry.expiresAt = Date.now() + Math.max(0, (Number(data.expires) || 0) - MARGIN_MS)
    return data.access_token
  })()
  entry.promise.catch(() => { if (cached === entry) cached = null })
  cached = entry
  return entry.promise
}

export function _resetCronTokenCache() { cached = null }
