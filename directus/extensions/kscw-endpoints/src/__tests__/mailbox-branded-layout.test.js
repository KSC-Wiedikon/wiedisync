/**
 * The club mailbox's branded layout (buildMailboxEmail). Hermetic.
 */
import { describe, it, expect } from 'vitest'
import { buildMailboxEmail } from '../email-template.js'

describe('buildMailboxEmail', () => {
  const html = buildMailboxEmail('<p style="color:#1a1a1a">Hallo</p><blockquote>alt</blockquote>', '<table><tr><td>SIG</td></tr></table>')

  it('is a full document with the masthead, the body untouched and the signature last', () => {
    expect(html.startsWith('<!DOCTYPE html>')).toBe(true)
    expect(html).toContain('KSC Wiedikon')
    expect(html).toContain('<p style="color:#1a1a1a">Hallo</p><blockquote style="margin:0 0 0 12px;padding-left:12px;border-left:3px solid #e5e7eb;color:#4b5563">alt</blockquote>')
    expect(html.indexOf('Hallo')).toBeLessThan(html.indexOf('SIG'))
  })

  it('keeps the body on white and uses a PNG crest (Gmail drops SVG)', () => {
    expect(html).toContain('bgcolor="#ffffff"')
    expect(html).toMatch(/<img src="[^"]+\.png"/)
    expect(html).not.toMatch(/\.svg/)
  })

  it('leaves out the signature row when there is none', () => {
    expect(buildMailboxEmail('<p>x</p>')).not.toContain('border-top:1px solid #e2e8f0;padding-top')
  })
})
