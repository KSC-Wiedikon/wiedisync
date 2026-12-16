import { describe, expect, it } from 'vitest'
import { matchesSearch } from './searchFold'

describe('matchesSearch', () => {
  it('ignores diacritics and word order', () => {
    expect(matchesSearch('Hans Müller hans@x.ch', 'muller hans')).toBe(true)
    expect(matchesSearch('Hans Müller', 'meier')).toBe(false)
    expect(matchesSearch('Hans Müller', '  ')).toBe(true)
  })
})
