/**
 * Password rules that need more than the string itself.
 */
import { AsyncLocalStorage } from 'node:async_hooks'
import { createHash } from 'node:crypto'

/**
 * Set while an endpoint re-checks a signed-in user's own password through
 * Directus's login(). kscw-hooks/src/login-guard.js reads it to tell that check
 * from a real sign-in. On globalThis so both extensions share one instance.
 */
export const passwordCheck = (globalThis[Symbol.for('kscw.passwordCheck')] ??= new AsyncLocalStorage())

/**
 * True when the password is in the Have I Been Pwned list of leaked passwords.
 * Only the first 5 characters of its SHA-1 leave the server. An unreachable
 * service never blocks anybody from setting a password.
 */
export async function isLeakedPassword(password, fetchImpl = fetch) {
  const sha1 = createHash('sha1').update(password).digest('hex').toUpperCase()
  try {
    const res = await fetchImpl(`https://api.pwnedpasswords.com/range/${sha1.slice(0, 5)}`, {
      headers: { 'Add-Padding': 'true' },
      signal: AbortSignal.timeout(2500),
    })
    if (!res.ok) return false
    // Padding rows carry the count 0.
    return (await res.text()).split('\n').some((line) => {
      const [suffix, count] = line.trim().split(':')
      return suffix === sha1.slice(5) && Number(count) > 0
    })
  } catch {
    return false
  }
}
