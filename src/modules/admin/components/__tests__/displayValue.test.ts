import { describe, expect, it } from 'vitest'
import { displayValue } from '../explorerHelpers'

describe('displayValue', () => {
  it('capitalises booleans and bare codes, leaves the rest', () => {
    expect(displayValue(true)).toBe('True')
    expect(displayValue(false)).toBe('False')
    expect(displayValue('active')).toBe('Active')
    expect(displayValue('staff_only')).toBe('Staff only')
    expect(displayValue('nicola@gmx.ch')).toBe('nicola@gmx.ch')
    expect(displayValue('Zollinger')).toBe('Zollinger')
    expect(displayValue(42)).toBe('42')
  })
})
