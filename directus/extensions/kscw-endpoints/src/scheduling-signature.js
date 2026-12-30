/**
 * Shared KSCW Spielplanung email signature.
 *
 * Two flavours, because the two email families look completely different:
 *  - LIGHT  — mail a person writes in a mailbox (scheduling-mailbox.js). It sits in
 *    the branded layout (buildMailboxEmail), whose masthead carries the crest, so
 *    the card itself has none.
 *  - DARK   — the automated opponent-facing emails (invites, reminders, proposal
 *    receipts, confirmations) use the dark `buildEmailLayout` template, so the
 *    same contact info is folded into a dark-themed footer block instead of the
 *    white card, to avoid a jarring light-on-dark clash.
 */

import { escHtml } from './email-template.js'

const SIG_EMAIL = 'spielplanung@volleyball.kscw.ch'
const SIG_EMAIL_BB = 'spielplanung@basketball.kscw.ch'
const SIG_WA_HREF = 'https://wa.me/41797891817'

/** Emergency line of the volleyball scheduling box: opponents call it on match days. */
export const SCHEDULING_WHATSAPP = { label: 'WhatsApp (Notfall, Luca)', href: SIG_WA_HREF, display: '+41 79 789 18 17' }

/**
 * The signature of a mailbox: the same card everywhere, with the box's own role and
 * address and the first name of whoever sends. Returns `(name) => ({ html, text })`.
 * German only (formal correspondence is High German, like the email copy).
 */
export function boxSignature(role, email, whatsapp = null) {
  return (name = '') => ({
    html:
      `<table cellpadding="0" cellspacing="0" border="0" style="font-family: Arial, Helvetica, sans-serif; color: #1a1a1a; font-size: 14px; line-height: 1.5;">` +
      `<tr>` +
      `<td style="padding-left: 12px; border-left: 3px solid #FCDC29; vertical-align: middle;">` +
      (name ? `<div style="font-weight: bold; margin-bottom: 4px;">${escHtml(name)}</div>` : '') +
      `<div style="font-size: 16px; font-weight: bold; color: #3D4A99; letter-spacing: 0.3px;">KSC Wiedikon</div>` +
      `<div style="font-size: 13px; color: #555555; margin-top: 1px;">${role}</div>` +
      `<div style="margin-top: 4px; font-size: 13px;"><a href="mailto:${email}" style="color: #3D4A99; text-decoration: none;">${email}</a></div>` +
      (whatsapp
        ? `<div style="margin-top: 2px; font-size: 13px; color: #555555;">${whatsapp.label}: <a href="${whatsapp.href}" style="color: #3D4A99; text-decoration: none;">${whatsapp.display}</a></div>`
        : '') +
      `</td></tr></table>`,
    text: ['--', name, `KSC Wiedikon · ${role}`, email, whatsapp && `${whatsapp.label}: ${whatsapp.display}`].filter(Boolean).join('\n'),
  })
}

// Localised role + WhatsApp label for the dark automated footer (gsw → de).
const DARK_I18N = {
  de: { role: 'Spielplanung Volleyball', wa: 'WhatsApp (Notfall, Luca)' },
  en: { role: 'Volleyball scheduling', wa: 'WhatsApp (urgency, Luca)' },
  fr: { role: 'Planification volleyball', wa: 'WhatsApp (urgence, Luca)' },
  it: { role: 'Pianificazione pallavolo', wa: 'WhatsApp (urgenza, Luca)' },
}

// Basketball variant of the same footer. PLACEHOLDER, exactly like the light
// card above: the basketball operators have not supplied scheduler names or a
// WhatsApp number, so those two rows are omitted rather than inheriting the
// VOLLEYBALL ones — "Luca · Martin · Hella" plus a volleyball WhatsApp line on a
// basketball email would send an opponent club to the wrong people. Fill
// `people` / `wa` here once the names are known.
const DARK_I18N_BB = {
  de: { role: 'Spielplanung Basketball' },
  en: { role: 'Basketball scheduling' },
  fr: { role: 'Planification basketball' },
  it: { role: 'Pianificazione pallacanestro' },
}

/**
 * Dark-themed signature rows for the automated opponent emails. Returns a
 * `<tr>…</tr>` block injected into `buildEmailLayout` (via its `signatureHtml`
 * opt) just above the system footer bar — matching the dark card palette.
 *
 * @param {string} lang  opponent language (de/gsw/en/fr/it), falls back to de
 * @param {'vb'|'bb'} [sport='vb']  which Spielplanung identity signs the mail.
 *   'vb' is the default so every existing caller stays byte-identical.
 */
export function buildSchedSignatureRows(lang, sport = 'vb') {
  const bb = sport === 'bb' || sport === 'basketball'
  const t = (bb ? DARK_I18N_BB : DARK_I18N)[lang] || (bb ? DARK_I18N_BB : DARK_I18N).de
  const email = bb ? SIG_EMAIL_BB : SIG_EMAIL
  const peopleRow = bb
    ? ''
    : `<div style="font-size:13px;font-weight:600;color:#e2e8f0;margin-top:8px">Luca &middot; Martin &middot; Hella</div>`
  const waRow = bb || !t.wa
    ? ''
    : `<div style="font-size:13px;color:#94a3b8;margin-top:2px">${escHtml(t.wa)}: <a href="${SIG_WA_HREF}" style="color:#FFC832;text-decoration:none">+41 79 789 18 17</a></div>`
  return (
    `<tr><td style="padding:0 28px 22px">` +
    `<table width="100%" cellpadding="0" cellspacing="0"><tr><td style="border-top:1px solid #334155;padding-top:16px">` +
    `<div style="font-size:15px;font-weight:700;color:#ffffff">KSC Wiedikon</div>` +
    `<div style="font-size:13px;color:#94a3b8;margin-top:1px">${escHtml(t.role)}</div>` +
    peopleRow +
    `<div style="font-size:13px;margin-top:6px"><a href="mailto:${email}" style="color:#FFC832;text-decoration:none">${email}</a></div>` +
    waRow +
    `</td></tr></table>` +
    `</td></tr>`
  )
}
