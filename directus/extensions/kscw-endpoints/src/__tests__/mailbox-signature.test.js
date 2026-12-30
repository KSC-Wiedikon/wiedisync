import { describe, expect, it } from 'vitest'
import { ACCOUNTS } from '../scheduling-mailbox.js'
import { buildSchedSignatureRows } from '../scheduling-signature.js'

describe('mailbox signatures', () => {
  it('sign every mailbox with its own address and the sender', () => {
    for (const acct of Object.values(ACCOUNTS)) {
      const { html, text } = acct.signature('Mia')
      expect(html).toContain(`mailto:${acct.fromAddress}`)
      expect(html).toContain('Mia')
      expect(text).toContain(acct.fromAddress)
      expect(text).toContain('\nMia\n')
    }
  })
  it('leaves the name out when there is none, and escapes it', () => {
    expect(ACCOUNTS.board.signature().text).toBe('--\nKSC Wiedikon · Vorstand\nboard@mail.kscw.ch')
    expect(ACCOUNTS.board.signature('<b>x').html).toContain('&lt;b&gt;x')
  })
  it('keeps the automated scheduling footer as it was', () => {
    expect(buildSchedSignatureRows('de')).toContain('+41 79 789 18 17')
  })
})
