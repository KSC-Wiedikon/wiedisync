/**
 * Basketball officials' licences (OTR 1/2, OTN 1/2) checked against Basketplan.
 *
 * Basketplan issues these licences and shows them on each person's page as
 * "since" dates (regionalTableReferee1/2, nationalTableReferee1/2). Once a week
 * syncBpOfficials() reads that page for every basketball member and stages each
 * difference with members.otr1_bb/otr2_bb/otn1_bb/otn2_bb in
 * basketplan_official_proposals (migration 460). An admin accepts or refuses
 * them on Data health; nothing is written to `members` before that.
 *
 *   GET  /kscw/admin/bp-officials/proposals  → pending rows + upcoming duties + not found
 *   POST /kscw/admin/bp-officials/decide     → { ids, decision: 'accept' | 'refuse' }
 *   POST /kscw/admin/bp-officials/sync       → run the check now (202, prod only)
 *
 * Read-only on Basketplan: the client only allows the login pages, the person
 * search and the person page (bpClient allow-list).
 */
import { bpClient, READ_PATHS } from './bp-tournaments.js'
import { writeUserLog } from './activity-log.js'
import { logCronRun } from './error-log.js'
import { flagClubdeskPush } from './clubdesk-update.js'
import { parseRoles } from './sport-scope.js'
import { refuseExternalOnDev } from './external-accounts.js'

export const SYNC_SOURCE = 'bp_officials'
const SEARCH_PATH = '/searchPersonForClub.do'
const PERSON_PATH = '/findPersonById.do'
const CLUB = { clubId: '166', federationId: '10' }
/** members column → Basketplan form field holding the "since" date. */
export const FIELDS = {
  otr1_bb: 'regionalTableReferee1',
  otr2_bb: 'regionalTableReferee2',
  otn1_bb: 'nationalTableReferee1',
  otn2_bb: 'nationalTableReferee2',
}
/** Runaway guard: more removals than this in one run means the reading is wrong, not the club. */
export const MAX_REMOVALS = 20
const DELAY_MS = 250

const formValue = (html, name) => {
  const m = new RegExp(`name="${name}"[^>]*value="([^"]*)"`).exec(html)
  return m ? m[1] : null
}
const isoDate = (s) => {
  const m = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(String(s || '').trim())
  return m ? `${m[3]}-${m[2]}-${m[1]}` : null
}

/**
 * Basketplan person page → { since: { otr1_bb: iso|null, … }, lastScored, familyName, firstName },
 * or null for the short read-only view Basketplan shows for some people (no form, no
 * licence fields): their licences cannot be read, so they are skipped, never "no licence".
 */
export function parsePerson(html) {
  if (formValue(html, 'familyName') === null) return null
  const since = {}
  for (const [col, name] of Object.entries(FIELDS)) {
    const v = formValue(html, name)
    // A missing input is a changed page, not "no licence": refuse to read it as a removal.
    if (v === null) throw new Error(`bp-officials: person page has no ${name} field`)
    since[col] = isoDate(v)
  }
  const last = /Last Game Written[\s\S]{0,400}?(\d{2}\.\d{2}\.\d{4})|Letztes Spiel geschrieben[\s\S]{0,400}?(\d{2}\.\d{2}\.\d{4})/.exec(html)
  return {
    since,
    lastScored: last ? isoDate(last[1] || last[2]) : null,
    familyName: formValue(html, 'familyName') || '',
    firstName: formValue(html, 'firstName') || '',
  }
}

const nameTokens = (s) => String(s || '').toLowerCase()
  .replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ø/g, 'o').replace(/æ/g, 'ae').replace(/ß/g, 'ss')
  .normalize('NFD').replace(/[̀-ͯ]/g, '')
  .split(/[^a-z]+/).filter((t) => t.length >= 2)
const alsoPlain = (tokens) => tokens.flatMap((t) => [t, t.replace(/ae/g, 'a').replace(/oe/g, 'o').replace(/ue/g, 'u')])

/** Same person? One shared last-name token (Haueter ↔ Haueter-Kühnlein, Rübsam ↔ Ruebsam) and one shared first-name token. */
export function sameName(member, page) {
  const share = (a, b) => {
    const x = new Set(alsoPlain(nameTokens(a)))
    return alsoPlain(nameTokens(b)).some((t) => x.has(t))
  }
  return share(member.last_name, page.familyName)
    && (share(member.first_name, page.firstName) || share(member.first_name, page.familyName))
}

/** Licences that differ: [{ field, proposed_value, since }]. */
export function diffLicences(member, since) {
  const out = []
  for (const col of Object.keys(FIELDS)) {
    const bp = since[col] != null
    if ((member[col] === true) !== bp) out.push({ field: col, proposed_value: bp, since: since[col] })
  }
  return out
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** Basketball members to check: any official licence, an active basketball roster, or a known person id. */
async function candidates(db) {
  return db('members as m')
    .where((q) => q
      .where('m.otr1_bb', true).orWhere('m.otr2_bb', true).orWhere('m.otn1_bb', true).orWhere('m.otn2_bb', true)
      .orWhereNotNull('m.basketplan_person_id')
      .orWhereExists(db('member_teams as mt').join('teams as t', 't.id', 'mt.team')
        .whereRaw('mt.member = m.id').where('t.sport', 'basketball').where('t.active', true)))
    .select('m.id', 'm.first_name', 'm.last_name', 'm.license_nr', 'm.basketplan_person_id',
      ...Object.keys(FIELDS).map((c) => `m.${c}`))
}

export async function syncBpOfficials(db, log, {
  fetchImpl = fetch,
  username = process.env.BASKETPLAN_USERNAME,
  password = process.env.BASKETPLAN_PASSWORD,
  delayMs = DELAY_MS,
} = {}) {
  if (!username || !password) {
    log.warn('[BP officials] BASKETPLAN_USERNAME/PASSWORD not set — skipped')
    return { skipped: 'no_credentials' }
  }
  const startedAt = Date.now()
  try {
    const client = bpClient(fetchImpl, { allow: [...READ_PATHS, SEARCH_PATH, PERSON_PATH] })
    await client.login(username, password)

    const search = async (q) => {
      const r = await client.request(SEARCH_PATH, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ ...CLUB, licenceNumber: '', familyName: '', firstName: '', ...q }),
      })
      await sleep(delayMs)
      // One hit redirects straight to the person; several render a list (ambiguous → none).
      const ids = new Set([...`${r.location || ''} ${r.status === 302 ? '' : r.html}`
        .matchAll(/(?:findPersonById|findClubFunctionaryById)\.do\?personId=(\d+)/g)].map((m) => m[1]))
      return ids.size === 1 ? Number([...ids][0]) : null
    }
    const readPerson = async (personId) => {
      const html = await client.getHtml(`${PERSON_PATH}?personId=${personId}`)
      await sleep(delayMs)
      return parsePerson(html)
    }

    const members = await candidates(db)
    const wanted = []
    const checked = []
    let notFound = 0
    for (const m of members) {
      let personId = m.basketplan_person_id
      let page = personId ? await readPerson(personId) : null
      if (personId && !page) { notFound++; continue }
      if (!page) {
        const nr = String(m.license_nr ?? '').trim()
        const tries = [
          nr ? { licenceNumber: nr } : null,
          // Basketplan prints six zero-padded digits ('038121'), ClubDesk does not ('38121').
          /^\d{1,5}$/.test(nr) ? { licenceNumber: nr.padStart(6, '0') } : null,
          { familyName: m.last_name || '', firstName: m.first_name || '' },
        ].filter(Boolean)
        for (const q of tries) {
          const id = await search(q)
          if (!id) continue
          const p = await readPerson(id)
          // A volleyball licence number can belong to somebody else in Basketplan.
          if (p && sameName(m, p)) { personId = id; page = p; break }
        }
        if (!page) { notFound++; continue }
        await db('members').where('id', m.id).update({ basketplan_person_id: personId })
      }
      checked.push(m.id)
      for (const d of diffLicences(m, page.since)) wanted.push({ member_id: m.id, ...d, last_scored_at: page.lastScored })
    }

    const removals = wanted.filter((w) => !w.proposed_value).length
    if (removals > MAX_REMOVALS) {
      throw new Error(`bp-officials: ${removals} licences would be removed (cap ${MAX_REMOVALS}) — staged nothing`)
    }
    const staged = await stage(db, wanted, checked)
    await logCronRun(db, SYNC_SOURCE, { status: 'ok', rowsChanged: staged, durationMs: Date.now() - startedAt })
    log.info(`[BP officials] checked ${checked.length}, not found ${notFound}, differences ${wanted.length}, new ${staged}`)
    return { checked: checked.length, notFound, differences: wanted.length, staged }
  } catch (err) {
    await logCronRun(db, SYNC_SOURCE, { status: 'error', durationMs: Date.now() - startedAt, errorMessage: err.message }).catch(() => {})
    throw err
  }
}

/**
 * Insert new differences, keep pending ones, drop pending ones that are gone for
 * the members read this run. A refused value is never asked again. → rows inserted.
 */
async function stage(db, wanted, checkedIds) {
  return db.transaction(async (trx) => {
    const seen = checkedIds.length
      ? await trx('basketplan_official_proposals').whereIn('member_id', checkedIds)
        .whereIn('status', ['pending', 'refused']).select('id', 'member_id', 'field', 'proposed_value', 'status')
      : []
    const key = (r) => `${r.member_id}|${r.field}|${r.proposed_value}`
    const want = new Set(wanted.map(key))
    const stale = seen.filter((r) => r.status === 'pending' && !want.has(key(r))).map((r) => r.id)
    if (stale.length) await trx('basketplan_official_proposals').whereIn('id', stale).del()
    const kept = new Set(seen.filter((r) => !stale.includes(r.id)).map(key))
    const pendingField = new Set(seen.filter((r) => r.status === 'pending' && !stale.includes(r.id)).map((r) => `${r.member_id}|${r.field}`))
    const fresh = wanted.filter((w) => !kept.has(key(w)) && !pendingField.has(`${w.member_id}|${w.field}`))
    if (fresh.length) await trx('basketplan_official_proposals').insert(fresh)
    return fresh.length
  })
}

export function registerBpOfficials(router, { database, logger }) {
  const log = logger.child({ endpoint: 'bp-officials' })
  let running = false

  async function gate(req) {
    if (req.accountability?.admin) return true
    const userId = req.accountability?.user
    if (!userId) return false
    const m = await database('members').where('user', userId).first('role')
    return !!m && ['superuser', 'admin', 'bb_admin'].some((r) => parseRoles(m.role).includes(r))
  }

  router.get('/admin/bp-officials/proposals', async (req, res) => {
    try {
      if (!(await gate(req))) return res.status(403).json({ error: 'Forbidden' })
      const rows = await database('basketplan_official_proposals as p')
        .join('members as m', 'm.id', 'p.member_id')
        .where('p.status', 'pending')
        .select('p.id', 'p.member_id', 'p.field', 'p.proposed_value', 'p.since', 'p.last_scored_at',
          'p.detected_at', 'm.first_name', 'm.last_name')
        .orderBy([{ column: 'm.last_name' }, { column: 'p.field' }])
      // Who would lose a licence while holding a scorer seat: their upcoming duties.
      const losing = [...new Set(rows.filter((r) => !r.proposed_value).map((r) => r.member_id))]
      const duties = losing.length ? (await database.raw(`
        SELECT r.mid AS member_id, g.date::text AS date, to_char(g.time, 'HH24:MI') AS time, r.role, g.home_team, g.away_team
          FROM games g
          CROSS JOIN LATERAL (VALUES ('bb_scorer', g.bb_scorer_member), ('bb_timekeeper', g.bb_timekeeper_member),
                                     ('bb_24s_official', g.bb_24s_official)) r(role, mid)
         WHERE g.date >= (now() AT TIME ZONE 'Europe/Zurich')::date AND r.mid = ANY(?)
         ORDER BY g.date, g.time`, [losing])).rows : []
      const notFound = await database('members')
        .whereNull('basketplan_person_id')
        .where((q) => q.where('otr1_bb', true).orWhere('otr2_bb', true).orWhere('otn1_bb', true).orWhere('otn2_bb', true))
        .select('id', 'first_name', 'last_name').orderBy('last_name')
      const run = await database('sync_runs').where('source', SYNC_SOURCE).first().catch(() => null)
      res.json({
        proposals: rows.map((r) => ({
          id: Number(r.id),
          member_id: r.member_id,
          member_name: `${r.first_name || ''} ${r.last_name || ''}`.trim(),
          field: r.field,
          proposed_value: r.proposed_value,
          since: r.since ? new Date(r.since).toISOString().slice(0, 10) : null,
          last_scored_at: r.last_scored_at ? new Date(r.last_scored_at).toISOString().slice(0, 10) : null,
          duties: duties.filter((d) => d.member_id === r.member_id),
        })),
        not_found: notFound.map((m) => ({ id: m.id, name: `${m.first_name || ''} ${m.last_name || ''}`.trim() })),
        last_run: run ? { at: run.last_run_at, status: run.status, error: run.error_message ?? null } : null,
        running,
      })
    } catch (err) {
      log.error({ msg: `bp-officials proposals: ${err.message}`, stack: err.stack })
      res.status(500).json({ error: 'Internal error' })
    }
  })

  router.post('/admin/bp-officials/decide', async (req, res) => {
    try {
      if (!(await gate(req))) return res.status(403).json({ error: 'Forbidden' })
      const decision = String(req.body?.decision || '')
      if (decision !== 'accept' && decision !== 'refuse') return res.status(400).json({ error: 'decision must be accept or refuse' })
      const ids = (Array.isArray(req.body?.ids) ? req.body.ids : []).map(Number).filter(Number.isInteger)
      if (!ids.length) return res.status(400).json({ error: 'ids required' })
      const rows = await database('basketplan_official_proposals').whereIn('id', ids).where('status', 'pending').select('*')
      if (!rows.length) return res.status(409).json({ error: 'Nothing left to decide', code: 'already_decided' })

      const userId = req.accountability?.user
      const me = userId ? await database('members').where('user', userId).first('first_name', 'last_name', 'email') : null
      const stamp = {
        status: decision === 'accept' ? 'accepted' : 'refused',
        decided_at: new Date(),
        decided_by_name: me ? [me.first_name, me.last_name].filter(Boolean).join(' ') || null : null,
        decided_by_email: me?.email || null,
      }
      for (const p of rows) {
        // `field` is checked by the table's CHECK and again here before it becomes a column name.
        if (!(p.field in FIELDS)) continue
        await database.transaction(async (trx) => {
          if (decision === 'accept') {
            await trx('members').where('id', p.member_id).update({ [p.field]: p.proposed_value })
            await flagClubdeskPush(trx, [p.member_id], [p.field], { source: 'basketplan_officials', accountability: req.accountability, log })
          }
          await trx('basketplan_official_proposals').where('id', p.id).update(stamp)
        })
        await writeUserLog(database, log, {
          accountability: req.accountability, action: 'update', collection: 'members', recordId: p.member_id,
          data: { kind: `basketplan_official_${decision}`, field: p.field, value: p.proposed_value },
        })
      }
      res.json({ decided: rows.length })
    } catch (err) {
      log.error({ msg: `bp-officials decide: ${err.message}`, stack: err.stack })
      res.status(500).json({ error: 'Internal error' })
    }
  })

  router.post('/admin/bp-officials/sync', async (req, res) => {
    try {
      if (!(await gate(req))) return res.status(403).json({ error: 'Forbidden' })
      if (refuseExternalOnDev(res)) return
      if (running) return res.status(409).json({ error: 'Already running', code: 'running' })
      running = true
      await writeUserLog(database, log, {
        accountability: req.accountability, action: 'create', collection: 'basketplan_official_proposals',
        recordId: null, data: { kind: 'basketplan_officials_sync' },
      })
      // A few minutes for ~300 people: answer now, the page re-reads later.
      syncBpOfficials(database, log)
        .catch((err) => log.error({ msg: `bp-officials sync: ${err.message}`, stack: err.stack }))
        .finally(() => { running = false })
      res.status(202).json({ started: true })
    } catch (err) {
      running = false
      log.error({ msg: `bp-officials sync start: ${err.message}`, stack: err.stack })
      res.status(500).json({ error: 'Internal error' })
    }
  })
}
