import { describe, expect, it } from 'vitest'
import { splitQuestion } from './ConfirmProvider'

describe('splitQuestion', () => {
  it('makes the question the title and keeps the rest', () => {
    expect(splitQuestion('Delete this game?')).toEqual({ title: 'Delete this game?', message: '' })
    expect(splitQuestion('Retirer Anna ? Irréversible.')).toEqual({ title: 'Retirer Anna ?', message: 'Irréversible.' })
    expect(splitQuestion('Send to 2 teams?\n\nD1\nH1')).toEqual({ title: 'Send to 2 teams?', message: 'D1\nH1' })
  })
  it('leaves a text without a question alone', () => {
    expect(splitQuestion('D1 ↔ H1')).toEqual({ message: 'D1 ↔ H1' })
  })
})
