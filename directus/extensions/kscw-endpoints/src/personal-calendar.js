/**
 * Personal calendar → automatic RSVP (migration 464; owner 14.12.2026).
 *
 * A member pastes the private iCal link of their own calendar (Google "secret
 * address in iCal format", an iCloud public calendar link, an Outlook published
 * calendar) in Profile. This file owns the link and what it says:
 *
 *   - normalizeFeedUrl / fetchIcs  — https only, no credentials in the URL, no
 *     private or local addresses (checked at connect time, so a DNS answer that
 *     changes between check and connect cannot reach the server's own network),
 *     at most 3 redirects, 5 MB, 15 s.
 *   - parseBusyBlocks             — recurring entries expanded (RRULE, EXDATE,
 *     moved occurrences) for the next HORIZON_DAYS. Dropped: cancelled entries,
 *     timed entries marked "free", zero-length reminders, and anything that looks
 *     like the club's own activity — a UID from our own feeds (@kscw.ch) or a club
 *     word / own team name in the title (owner 14.12: "I have a game on 12.12 and
 *     put 'Game' in my calendar — that's the same thing"). Only start, end and
 *     all-day are kept; titles never reach the database.
 *   - refreshMemberCalendar       — fetch + parse + replace the member's blocks.
 *   - /kscw/me/calendar routes     — connect, settings, sync now, disconnect, alerts.
 *
 * Deciding what to answer happens in kscw-hooks/src/calendar-rsvp.js (it needs
 * the roster SQL helpers that live in the hooks file).
 */
import https from 'node:https'
import dns from 'node:dns'
import net from 'node:net'
import ICAL from 'ical.js'
import { vaultKey, encryptSecret, decryptSecret } from './email-accounts.js'
import { writeUserLog } from './activity-log.js'

export const HORIZON_DAYS = 60
const MAX_BYTES = 5 * 1024 * 1024
const TIMEOUT_MS = 15000
const MAX_BLOCKS = 3000
const MAX_OCCURRENCES_PER_ENTRY = 500
const AFFECTS = ['trainings', 'games', 'events']
const STATUSES = ['tentative', 'declined']

// ── URL ─────────────────────────────────────────────────────────────────────

/** A usable https link, or null. webcal:// is the same link over https. */
export function normalizeFeedUrl(input) {
  let s = String(input ?? '').trim()
  if (!s || s.length > 2000) return null
  s = s.replace(/^webcals?:\/\//i, 'https://')
  let u
  try { u = new URL(s) } catch { return null }
  if (u.protocol !== 'https:' || u.username || u.password) return null
  if (net.isIP(u.hostname.replace(/^\[|\]$/g, ''))) return null
  // Our own feed holds exactly the activities it would be compared with.
  if (/(^|\.)kscw\.ch$/i.test(u.hostname)) return null
  return u.toString()
}

export function providerOf(url) {
  const host = (() => { try { return new URL(url).hostname.toLowerCase() } catch { return '' } })()
  if (host.endsWith('google.com')) return 'google'
  if (host.endsWith('icloud.com')) return 'icloud'
  if (host.startsWith('outlook.') || host.endsWith('office365.com') || host.endsWith('live.com')) return 'outlook'
  return 'other'
}

export function isPrivateIp(ip) {
  const v = String(ip).toLowerCase()
  if (v.startsWith('::ffff:')) return isPrivateIp(v.slice(7))
  if (net.isIPv4(v)) {
    const [a, b] = v.split('.').map(Number)
    return a === 0 || a === 10 || a === 127 || a >= 224
      || (a === 100 && b >= 64 && b <= 127)
      || (a === 169 && b === 254)
      || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 168)
      || (a === 198 && (b === 18 || b === 19))
  }
  return v === '::' || v === '::1' || v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe8')
    || v.startsWith('fe9') || v.startsWith('fea') || v.startsWith('feb') || v.startsWith('ff')
}

function fail(code) {
  const e = new Error(code)
  e.code = code
  return e
}

/** dns.lookup that refuses private answers — runs at connect time, after any redirect. */
function safeLookup(hostname, options, cb) {
  dns.lookup(hostname, { all: true }, (err, addrs) => {
    if (err) return cb(err)
    if (!addrs.length || addrs.some((a) => isPrivateIp(a.address))) return cb(fail('blocked'))
    if (options?.all) return cb(null, addrs)
    cb(null, addrs[0].address, addrs[0].family)
  })
}

/** GET the calendar text. Rejects with an Error whose `code` the profile card translates. */
export function fetchIcs(url, redirectsLeft = 3) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, {
      lookup: safeLookup,
      timeout: TIMEOUT_MS,
      headers: { 'user-agent': 'Wiedisync-Calendar/1.0', accept: 'text/calendar, text/plain, */*' },
    }, (res) => {
      const status = res.statusCode || 0
      if (status >= 300 && status < 400 && res.headers.location) {
        res.resume()
        if (redirectsLeft <= 0) return reject(fail('too_many_redirects'))
        const next = normalizeFeedUrl(new URL(res.headers.location, url).toString())
        if (!next) return reject(fail('blocked'))
        return fetchIcs(next, redirectsLeft - 1).then(resolve, reject)
      }
      if (status !== 200) {
        res.resume()
        return reject(fail(status === 404 || status === 410 ? 'not_found' : status === 401 || status === 403 ? 'forbidden' : 'http_error'))
      }
      const chunks = []
      let size = 0
      res.on('data', (c) => {
        size += c.length
        if (size > MAX_BYTES) req.destroy(fail('too_large'))
        else chunks.push(c)
      })
      res.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
      res.on('error', reject)
    })
    req.on('timeout', () => req.destroy(fail('timeout')))
    req.on('error', (err) => reject(err.code && ['blocked', 'too_large', 'timeout'].includes(err.code) ? err : fail('network')))
  })
}

// ── Parsing ─────────────────────────────────────────────────────────────────

const ZURICH_PARTS = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Europe/Zurich', hourCycle: 'h23',
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
})
function zurichOffsetMs(t) {
  const p = Object.fromEntries(ZURICH_PARTS.formatToParts(new Date(t)).map((x) => [x.type, x.value]))
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - t
}
/** A Zurich wall-clock time → the instant. */
export function zurichWall(y, mo, d, h = 0, mi = 0, s = 0) {
  const guess = Date.UTC(y, mo - 1, d, h, mi, s)
  const first = guess - zurichOffsetMs(guess)
  return new Date(guess - zurichOffsetMs(first))
}

/** ICAL.Time → Date. Dates and floating times are read as Zurich wall time. */
function toInstant(time) {
  const zone = time.zone
  const floating = time.isDate || !zone || zone === ICAL.Timezone.localTimezone || zone.tzid === 'floating'
  if (!floating) return time.toJSDate()
  return zurichWall(time.year, time.month, time.day, time.isDate ? 0 : time.hour, time.isDate ? 0 : time.minute, time.isDate ? 0 : time.second)
}

const fold = (s) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
// Whole words only: "Spiel" is a game, "Schauspiel" is the theatre.
const CLUB_WORDS = new Set([
  'game', 'games', 'match', 'spiel', 'meisterschaftsspiel', 'partita', 'partie', 'heimspiel', 'auswartsspiel',
  'training', 'trainings', 'entrainement', 'allenamento', 'probetraining',
  'turnier', 'tournament', 'tournoi', 'torneo', 'cup', 'cupspiel',
])
// Stems that are the club wherever they appear ("Volleyballtraining").
const CLUB_STEMS = ['volley', 'basket', 'kscw', 'wiedikon', 'wiedisync', 'meisterschaft']

/** Does an entry's title look like a club activity (so it is not a clash with itself)? */
export function looksLikeClub(summary, teamNames = []) {
  const s = fold(summary)
  if (!s.trim()) return false
  if (CLUB_STEMS.some((w) => s.includes(w))) return true
  if (s.split(/[^a-z0-9]+/).some((w) => CLUB_WORDS.has(w))) return true
  return teamNames.some((name) => {
    const n = fold(name).trim()
    if (n.length < 2) return false
    const esc = n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s*')
    return new RegExp(`(^|[^a-z0-9])${esc}([^a-z0-9]|$)`).test(s)
  })
}

function skipEntry(item, teamNames) {
  const comp = item.component
  if (String(comp.getFirstPropertyValue('status') || '').toUpperCase() === 'CANCELLED') return true
  if (/@kscw\.ch$/i.test(String(item.uid || ''))) return true
  return looksLikeClub(item.summary, teamNames)
}

/**
 * Busy blocks between `from` and `from + HORIZON_DAYS`.
 * @returns {{ starts_at: Date, ends_at: Date, all_day: boolean }[]}
 */
export function parseBusyBlocks(text, { from = new Date(), teamNames = [] } = {}) {
  let comp
  try {
    comp = new ICAL.Component(ICAL.parse(String(text)))
  } catch {
    throw fail('not_calendar')
  }
  if (comp.name !== 'vcalendar') throw fail('not_calendar')
  const to = new Date(from.getTime() + HORIZON_DAYS * 86400000)

  // VTIMEZONEs go into ical.js's shared registry for this parse only. Parsing is
  // synchronous, so no other member's calendar runs in between.
  const registered = []
  for (const tz of comp.getAllSubcomponents('vtimezone')) {
    const id = tz.getFirstPropertyValue('tzid')
    if (id && !ICAL.TimezoneService.has(id)) {
      ICAL.TimezoneService.register(tz)
      registered.push(id)
    }
  }
  try {
    const events = comp.getAllSubcomponents('vevent').map((v) => new ICAL.Event(v))
    const masters = new Map()
    const loose = []
    for (const ev of events) if (!ev.isRecurrenceException()) masters.set(ev.uid, ev)
    for (const ev of events) {
      if (!ev.isRecurrenceException()) continue
      const master = masters.get(ev.uid)
      if (master) master.relateException(ev)
      else loose.push(ev)
    }

    const blocks = []
    const add = (item, startTime, endTime) => {
      if (skipEntry(item, teamNames)) return
      const allDay = startTime.isDate
      const transp = String(item.component.getFirstPropertyValue('transp') || '').toUpperCase()
      // A timed entry marked "free" is the member saying it does not block them.
      // Not for all-day entries: Google marks every all-day entry "free" by default.
      if (!allDay && transp === 'TRANSPARENT') return
      const start = toInstant(startTime)
      let end = endTime ? toInstant(endTime) : null
      if (allDay && (!end || end <= start)) end = new Date(start.getTime() + 86400000)
      if (!end || end <= start) return // reminders and points in time block nothing
      if (end <= from || start >= to) return
      blocks.push({ starts_at: start, ends_at: end, all_day: allDay })
    }

    for (const ev of [...masters.values(), ...loose]) {
      if (blocks.length >= MAX_BLOCKS) break
      if (!ev.startDate) continue
      if (!ev.isRecurring()) {
        add(ev, ev.startDate, ev.endDate)
        continue
      }
      const it = ev.iterator()
      let next
      let n = 0
      while ((next = it.next()) && n++ < MAX_OCCURRENCES_PER_ENTRY) {
        const det = ev.getOccurrenceDetails(next)
        if (toInstant(det.startDate) >= to) break
        add(det.item, det.startDate, det.endDate)
        if (blocks.length >= MAX_BLOCKS) break
      }
    }
    return blocks
  } finally {
    for (const id of registered) ICAL.TimezoneService.remove(id)
  }
}

// ── Storage ─────────────────────────────────────────────────────────────────

async function teamNamesOf(db, memberId) {
  const rows = await db.raw(`
    SELECT DISTINCT t.name FROM teams t
    WHERE t.active = true AND t.id IN (
      SELECT team FROM member_teams WHERE member = ?
      UNION SELECT teams_id FROM teams_coaches WHERE members_id = ?
      UNION SELECT teams_id FROM teams_responsibles WHERE members_id = ?
    )`, [memberId, memberId, memberId])
  return (rows?.rows || []).map((r) => r.name).filter(Boolean)
}

async function storeBlocks(db, memberId, blocks) {
  await db.transaction(async (trx) => {
    await trx('member_busy_blocks').where('member', memberId).delete()
    for (let i = 0; i < blocks.length; i += 500) {
      await trx('member_busy_blocks').insert(blocks.slice(i, i + 500).map((b) => ({ member: memberId, ...b })))
    }
  })
}

/** Read `url` for this member and replace their busy blocks. Throws a coded Error. */
export async function readIntoBlocks(db, memberId, url) {
  const text = await fetchIcs(url)
  const blocks = parseBusyBlocks(text, { teamNames: await teamNamesOf(db, memberId) })
  await storeBlocks(db, memberId, blocks)
  return blocks.length
}

/**
 * Re-read a linked calendar (the hooks cron and "Sync now"). Records the outcome
 * on the row and asks the hooks for an apply pass. Never throws.
 * @returns {Promise<{ ok: boolean, error?: string, count?: number }>}
 */
export async function refreshMemberCalendar(db, memberId, log) {
  const row = await db('member_calendars').where('member', memberId).first()
  if (!row || !row.url_enc || !row.enabled) return { ok: false, error: 'not_linked' }
  const key = vaultKey()
  if (!key) return { ok: false, error: 'vault_unavailable' }
  let url
  try {
    url = decryptSecret(row.url_enc, key)
  } catch {
    await db('member_calendars').where('member', memberId).update({ last_error: 'vault_unavailable', date_updated: db.fn.now() })
    return { ok: false, error: 'vault_unavailable' }
  }
  try {
    const count = await readIntoBlocks(db, memberId, url)
    await db('member_calendars').where('member', memberId).update({
      last_sync_at: db.fn.now(), last_error: null, block_count: count, apply_requested: true, date_updated: db.fn.now(),
    })
    return { ok: true, count }
  } catch (err) {
    const code = err?.code && typeof err.code === 'string' && /^[a-z_]+$/.test(err.code) ? err.code : 'network'
    // Old blocks stay: a calendar that is briefly unreachable must not undo answers.
    await db('member_calendars').where('member', memberId).update({ last_error: code, date_updated: db.fn.now() })
    log?.info?.({ msg: `[personal-calendar] member ${memberId} read failed: ${code}`, event: 'personal_calendar_read' })
    return { ok: false, error: code }
  }
}

// ── Routes ──────────────────────────────────────────────────────────────────

/** Settings sent by the card → column values, or null when invalid. */
export function parseSettings(body) {
  const out = {}
  if (body.all_day_status !== undefined) {
    if (!STATUSES.includes(body.all_day_status)) return null
    out.all_day_status = body.all_day_status
  }
  if (body.overlap_status !== undefined) {
    if (!STATUSES.includes(body.overlap_status)) return null
    out.overlap_status = body.overlap_status
  }
  if (body.buffer_minutes !== undefined) {
    const n = Number(body.buffer_minutes)
    if (!Number.isInteger(n) || n < 0 || n > 240) return null
    out.buffer_minutes = n
  }
  if (body.affects !== undefined) {
    if (!Array.isArray(body.affects) || body.affects.some((a) => !AFFECTS.includes(a))) return null
    out.affects = JSON.stringify([...new Set(body.affects)])
  }
  if (body.enabled !== undefined) {
    if (typeof body.enabled !== 'boolean') return null
    out.enabled = body.enabled
  }
  return out
}

function publicState(row) {
  if (!row || !row.url_enc) return { connected: false, vault: Boolean(vaultKey()) }
  return {
    connected: true,
    vault: Boolean(vaultKey()),
    provider: row.provider,
    enabled: row.enabled,
    all_day_status: row.all_day_status,
    overlap_status: row.overlap_status,
    buffer_minutes: row.buffer_minutes,
    affects: Array.isArray(row.affects) ? row.affects : JSON.parse(row.affects || '[]'),
    last_sync_at: row.last_sync_at,
    last_error: row.last_error,
    block_count: row.block_count,
  }
}

export function registerPersonalCalendar(router, { database, logger }) {
  const log = logger.child({ endpoint: 'personal-calendar' })
  // Each read makes the server fetch a link the member chose: 10 per 10 minutes.
  const reads = new Map()
  const takeRead = (memberId) => {
    const now = Date.now()
    const list = (reads.get(memberId) || []).filter((t) => now - t < 600000)
    if (list.length >= 10) return false
    list.push(now)
    reads.set(memberId, list)
    return true
  }

  async function me(req, res) {
    const userId = req.accountability?.user
    if (!userId) {
      res.status(401).json({ error: 'Authentication required' })
      return null
    }
    const m = await database('members').where('user', userId).first('id')
    if (!m) {
      res.status(403).json({ error: 'Members only' })
      return null
    }
    return m.id
  }

  router.get('/me/calendar', async (req, res) => {
    try {
      const memberId = await me(req, res)
      if (!memberId) return
      res.json({ data: publicState(await database('member_calendars').where('member', memberId).first()) })
    } catch (err) {
      log.error({ msg: `get: ${err.message}`, stack: err.stack })
      res.status(500).json({ error: 'Internal error' })
    }
  })

  router.patch('/me/calendar', async (req, res) => {
    try {
      const memberId = await me(req, res)
      if (!memberId) return
      const body = req.body || {}
      const settings = parseSettings(body)
      if (!settings) return res.status(400).json({ error: 'invalid_settings' })
      const existing = await database('member_calendars').where('member', memberId).first()

      if (body.url !== undefined) {
        const url = normalizeFeedUrl(body.url)
        if (!url) return res.status(400).json({ error: 'invalid_url' })
        const key = vaultKey()
        if (!key) return res.status(503).json({ error: 'vault_unavailable' })
        if (!takeRead(memberId)) return res.status(429).json({ error: 'too_many' })
        // Read it once now: a wrong link is reported while the member is still here.
        let count
        try {
          const text = await fetchIcs(url)
          const blocks = parseBusyBlocks(text, { teamNames: await teamNamesOf(database, memberId) })
          count = blocks.length
          const row = {
            url_enc: encryptSecret(url, key), provider: providerOf(url), enabled: true,
            last_sync_at: database.fn.now(), last_error: null, block_count: count,
            apply_requested: true, date_updated: database.fn.now(), ...settings,
          }
          await database('member_calendars').insert({ member: memberId, ...row }).onConflict('member').merge(row)
          await storeBlocks(database, memberId, blocks)
        } catch (err) {
          const code = typeof err?.code === 'string' && /^[a-z_]+$/.test(err.code) ? err.code : 'network'
          return res.status(422).json({ error: code })
        }
        await writeUserLog(database, log, {
          accountability: req.accountability, action: existing?.url_enc ? 'update' : 'create',
          collection: 'member_calendars', recordId: String(memberId),
          data: { what: 'personal_calendar_linked', provider: providerOf(url), entries: count },
        })
      } else {
        if (!existing?.url_enc) return res.status(404).json({ error: 'not_linked' })
        if (Object.keys(settings).length) {
          await database('member_calendars').where('member', memberId)
            .update({ ...settings, apply_requested: true, date_updated: database.fn.now() })
          await writeUserLog(database, log, {
            accountability: req.accountability, action: 'update', collection: 'member_calendars',
            recordId: String(memberId), data: { what: 'personal_calendar_settings', ...settings },
          })
        }
      }
      res.json({ data: publicState(await database('member_calendars').where('member', memberId).first()) })
    } catch (err) {
      log.error({ msg: `patch: ${err.message}`, stack: err.stack })
      res.status(500).json({ error: 'Internal error' })
    }
  })

  router.post('/me/calendar/sync', async (req, res) => {
    try {
      const memberId = await me(req, res)
      if (!memberId) return
      if (!takeRead(memberId)) return res.status(429).json({ error: 'too_many' })
      const out = await refreshMemberCalendar(database, memberId, log)
      if (!out.ok && out.error === 'not_linked') return res.status(404).json({ error: 'not_linked' })
      res.json({ data: publicState(await database('member_calendars').where('member', memberId).first()) })
    } catch (err) {
      log.error({ msg: `sync: ${err.message}`, stack: err.stack })
      res.status(500).json({ error: 'Internal error' })
    }
  })

  // Disconnect: the link is wiped at once; the hooks pass then takes back the
  // answers the calendar gave (open deadlines only) and removes the row.
  router.delete('/me/calendar', async (req, res) => {
    try {
      const memberId = await me(req, res)
      if (!memberId) return
      const n = await database('member_calendars').where('member', memberId)
        .update({ url_enc: '', enabled: false, apply_requested: true, last_error: null, date_updated: database.fn.now() })
      await database('member_busy_blocks').where('member', memberId).delete()
      if (n) {
        await writeUserLog(database, log, {
          accountability: req.accountability, action: 'delete', collection: 'member_calendars',
          recordId: String(memberId), data: { what: 'personal_calendar_unlinked' },
        })
      }
      res.json({ data: { connected: false, vault: Boolean(vaultKey()) } })
    } catch (err) {
      log.error({ msg: `delete: ${err.message}`, stack: err.stack })
      res.status(500).json({ error: 'Internal error' })
    }
  })

  router.get('/me/calendar/conflicts', async (req, res) => {
    try {
      const memberId = await me(req, res)
      if (!memberId) return
      const rows = await database('calendar_conflicts')
        .where({ member: memberId }).whereNull('dismissed_at')
        .select('id', 'activity_type', 'activity_id', 'wanted_status', 'reason', 'created_at')
      res.json({ data: rows })
    } catch (err) {
      log.error({ msg: `conflicts: ${err.message}`, stack: err.stack })
      res.status(500).json({ error: 'Internal error' })
    }
  })

  router.post('/me/calendar/conflicts/:id/dismiss', async (req, res) => {
    try {
      const memberId = await me(req, res)
      if (!memberId) return
      const id = Number(req.params.id)
      if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid id' })
      const n = await database('calendar_conflicts').where({ id, member: memberId }).whereNull('dismissed_at')
        .update({ dismissed_at: database.fn.now() })
      if (!n) return res.status(404).json({ error: 'Not found' })
      res.json({ data: { id } })
    } catch (err) {
      log.error({ msg: `dismiss: ${err.message}`, stack: err.stack })
      res.status(500).json({ error: 'Internal error' })
    }
  })
}
