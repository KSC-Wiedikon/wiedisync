import { describe, it, expect } from 'vitest'
import { matchesSearch } from './SearchableSelect'

describe('matchesSearch', () => {
  it('matches words in any order, ignoring case, accents and extra spaces', () => {
    expect(matchesSearch('Luca Canepa', 'Canepa luca')).toBe(true)
    expect(matchesSearch('Luca Canepa', '  luca  ')).toBe(true)
    expect(matchesSearch('Djibrill Stöckli', 'stockli')).toBe(true)
    expect(matchesSearch('Luca Canepa', 'Canepa marco')).toBe(false)
  })
})
