/**
 * E-mail report of the tournament registrations (migration 461).
 *
 * Once, at bb_tournament_worker.report_at, the per-minute register tick mails
 * report_to a table of every pick for an upcoming tournament and what became
 * of it. "Registered" is read from the tournament page (kscw_bp_team_ids), the
 * rest from the worker's own journal.
 */
import { buildEmailLayout, escHtml, formatDateCH } from './email-template.js'

export const STATUS = {
  registered: 'Registered',
  full: 'Full: ask the organiser for the waiting list',
  not_offered: 'Not offered on Basketplan: register by hand or pick another one',
  check: 'Unclear: check Basketplan',
  waiting: 'Not registered yet',
  not_open: 'Registration not open yet',
}

/** One pick row → STATUS key. */
export function reportStatus(r) {
  if (r.on_list) return 'registered'
  if (r.last_result === 'full') return 'full'
  if (r.last_result === 'not_offered') return 'not_offered'
  if (['unconfirmed', 'submitting'].includes(r.last_result)) return 'check'
  return r.registration_open ? 'waiting' : 'not_open'
}

/** Comma/space/semicolon separated list → valid addresses (others dropped). */
export function parseRecipients(s) {
  return [...new Set(String(s || '').split(/[\s,;]+/).map((x) => x.trim().toLowerCase())
    .filter((x) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x)))]
}

export function buildReport(rows, now = new Date()) {
  const items = rows.map((r) => ({ ...r, status: reportStatus(r) }))
  const count = (k) => items.filter((i) => i.status === k).length
  const summary = `${count('registered')} registered, ${count('full')} full, `
    + `${count('not_offered') + count('check')} to check, ${count('waiting') + count('not_open')} not registered yet`
  const date = (d) => formatDateCH(d)
  const text = [
    `Tournament registrations, ${now.toLocaleString('de-CH', { timeZone: 'Europe/Zurich', hour12: false })}`,
    summary, '',
    ...items.map((i) => `${date(i.date)}  ${i.host_club || '—'}  ${i.team_name}: ${STATUS[i.status]}`),
  ].join('\n')
  const color = { registered: '#4ade80', full: '#f87171', not_offered: '#fbbf24', check: '#fbbf24' }
  const cell = 'padding:6px 8px;border-bottom:1px solid #334155;font-size:13px;color:#e2e8f0;vertical-align:top'
  const body = `<p style="color:#cbd5e1;font-size:14px;margin:0 0 12px">${escHtml(summary)}</p>`
    + `<table width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse">`
    + `<tr><th align="left" style="${cell};color:#94a3b8">Date</th><th align="left" style="${cell};color:#94a3b8">Tournament</th>`
    + `<th align="left" style="${cell};color:#94a3b8">Team</th><th align="left" style="${cell};color:#94a3b8">Status</th></tr>`
    + items.map((i) => `<tr><td style="${cell};white-space:nowrap">${escHtml(date(i.date))}</td><td style="${cell}">${escHtml(i.host_club || '—')}</td>`
      + `<td style="${cell}">${escHtml(i.team_name)}</td><td style="${cell};color:${color[i.status] || '#e2e8f0'}">${escHtml(STATUS[i.status])}</td></tr>`).join('')
    + '</table>'
  return {
    subject: `Tournament registrations: ${summary}`,
    html: buildEmailLayout(body, { title: 'Tournament registrations', subtitle: 'Basketball · Basketplan', sport: 'basketball' }),
    text,
  }
}

/** Every pick for a tournament from today on, with what the tournament page and the journal say. */
export async function loadReportRows(database) {
  return (await database.raw(`
    SELECT tm.name AS team_name, t.date::text AS date, t.host_club, t.registration_open,
           (tm.bb_source_id IS NOT NULL AND tm.bb_source_id::text = ANY(t.kscw_bp_team_ids)) AS on_list,
           (SELECT r.result FROM bb_tournament_registrations r
             WHERE r.tournament = pk.tournament AND r.team = pk.team AND r.mode = 'live'
             ORDER BY r.attempted_at DESC LIMIT 1) AS last_result
      FROM bb_tournament_picks pk
      JOIN teams tm ON tm.id = pk.team
      JOIN bb_tournaments t ON t.id = pk.tournament
     WHERE t.date >= (now() AT TIME ZONE 'Europe/Zurich')::date
     ORDER BY t.date, t.host_club, tm.name`)).rows
}

/** True while a report is armed and due (the hooks cron ticks for it even outside the window). */
export function reportDue(s, now = new Date()) {
  if (!s?.report_to || !s?.report_at) return false
  const at = new Date(s.report_at)
  return at <= now && (!s.report_sent_at || new Date(s.report_sent_at) < at)
}

/** Send the report when due. Claimed with a conditional update first, so two ticks cannot both mail. */
export async function maybeSendReport({ database, services, getSchema, log, now = new Date() }) {
  const s = await database('bb_tournament_worker').where('id', 1).first()
  if (!reportDue(s, now)) return null
  const to = parseRecipients(s.report_to)
  const claimed = await database('bb_tournament_worker').where('id', 1)
    .where((q) => q.whereNull('report_sent_at').orWhere('report_sent_at', '<', s.report_at))
    .update({ report_sent_at: now })
  if (!claimed || !to.length) return null
  try {
    const { subject, html, text } = buildReport(await loadReportRows(database), now)
    const { MailService } = services
    await new MailService({ schema: await getSchema(), knex: database }).send({ to, subject, html, text })
    log.info(`[BB report] sent to ${to.length} recipient(s): ${subject}`)
    return { sent: to.length }
  } catch (e) {
    // Re-arm: the next tick tries again.
    await database('bb_tournament_worker').where('id', 1).update({ report_sent_at: null })
    throw e
  }
}
