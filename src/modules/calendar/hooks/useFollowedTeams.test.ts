import { describe, expect, it } from 'vitest'
import { parseFollowedTeams } from './useFollowedTeams'

describe('parseFollowedTeams', () => {
  it('reads stored team ids', () => {
    expect(parseFollowedTeams('["3","9"]')).toEqual(['3', '9'])
  })
  it('falls back to none on missing or broken data', () => {
    expect(parseFollowedTeams(null)).toEqual([])
    expect(parseFollowedTeams('{oops')).toEqual([])
    expect(parseFollowedTeams('{"a":1}')).toEqual([])
    expect(parseFollowedTeams('["3",7,null]')).toEqual(['3'])
  })
})
