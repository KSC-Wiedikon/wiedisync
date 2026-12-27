/**
 * Limits on password sign-in, on top of Directus's own per-account attempt limit.
 *
 * 1. Too many failed sign-ins from one address (any accounts) block that address
 *    for a while: one leaked password tried on every member stops here.
 * 2. A password sign-in over the WebSocket is refused. Directus gives it no
 *    address, so (1) could not see it, and the app never uses it.
 * 3. ADMIN_PASSKEY_REQUIRED=on: people with an admin role sign in with a passkey
 *    only. Off by default, and to be switched on once each of them has one.
 *    Emergency off: remove the line and recreate the container.
 */
import { clientIp } from '../../kscw-endpoints/src/client-ip.js'
import { ipBucket } from '../../kscw-endpoints/src/public-upload.js'
import { passwordCheck } from '../../kscw-endpoints/src/password-check.js'

const LOGIN_PATHS = ['/auth/login', '/graphql/system']
const ADMIN_ROLES = ['admin', 'superuser', 'vb_admin', 'bb_admin']

function directusError(message, status, code) {
  return Object.assign(new Error(message), { name: 'DirectusError', status, code, extensions: { code } })
}

export function createFailedLoginLimiter({ max = 30, windowMs = 15 * 60 * 1000, now = Date.now } = {}) {
  const fails = new Map()
  const current = (key) => {
    const e = fails.get(key)
    return e && now() < e.resetAt ? e : null
  }
  return {
    failed(ip) {
      if (!ip) return
      const key = ipBucket(ip)
      const e = current(key)
      if (e) e.count += 1
      else fails.set(key, { count: 1, resetAt: now() + windowMs })
      if (fails.size > 2000) for (const [k, v] of fails) if (now() >= v.resetAt) fails.delete(k)
    },
    middleware(req, res, next) {
      const e = req.method === 'POST' ? current(ipBucket(clientIp(req))) : null
      if (!e || e.count < max) return next()
      res.set('Retry-After', String(Math.ceil((e.resetAt - now()) / 1000)))
      return res.status(429).json({
        errors: [{ message: 'Too many failed sign-ins. Please try again later.', extensions: { code: 'REQUESTS_EXCEEDED' } }],
      })
    },
  }
}

export function registerLoginGuard({ init, filter, action }, { env, log }) {
  const limiter = createFailedLoginLimiter()
  init('middlewares.after', ({ app }) => app.use(LOGIN_PATHS, limiter.middleware))
  action('auth.login', ({ status }, context) => {
    if (status === 'fail') limiter.failed(context?.accountability?.ip)
  })

  filter('auth.login', (payload, _meta, context) => {
    if (!context?.accountability && !passwordCheck.getStore()) {
      throw directusError('Invalid user credentials.', 401, 'INVALID_CREDENTIALS')
    }
    return payload
  })

  const passkeyRequired = String(env.ADMIN_PASSKEY_REQUIRED ?? '').toLowerCase() === 'on'
  log.info(`[login-guard] ADMIN_PASSKEY_REQUIRED=${passkeyRequired ? 'on' : 'off'}`)
  if (!passkeyRequired) return
  // auth.jwt runs after the password was right, so a guess never learns who is an admin.
  // Service accounts have no member row and keep their password.
  filter('auth.jwt', async (payload, meta, context) => {
    if (meta?.type !== 'login' || passwordCheck.getStore()) return payload
    const me = await context.database('members').where('user', meta.user).select('role').first()
    const roles = Array.isArray(me?.role) ? me.role : []
    if (me && (payload?.admin_access || roles.some((r) => ADMIN_ROLES.includes(r)))) {
      throw directusError('Please sign in with your passkey.', 403, 'PASSKEY_REQUIRED')
    }
    return payload
  })
}
