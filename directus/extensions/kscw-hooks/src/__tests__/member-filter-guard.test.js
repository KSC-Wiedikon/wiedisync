/**
 * Private member columns cannot be narrowed down through filter / sort.
 */
import { describe, it, expect } from 'vitest'
import { usesPrivateMemberField } from '../member-filter-guard.js'

const idx = new Map([
  ['participations.member', 'members'],
  ['teams.coach', 'teams_coaches'],
  ['teams_coaches.members_id', 'members'],
  ['members.member_teams', 'member_teams'],
  ['member_teams.member', 'members'],
])
const hits = (collection, query) => usesPrivateMemberField(idx, collection, query)

describe('usesPrivateMemberField', () => {
  it.each([
    ['root filter', 'members', { filter: { iban: { _starts_with: 'x' } } }],
    ['inside _and / _or', 'members', { filter: { _and: [{ id: { _eq: 1 } }, { _or: [{ ahv_number: { _nnull: true } }] }] } }],
    ['through a relation', 'participations', { filter: { member: { iban: { _starts_with: 'x' } } } }],
    ['through _some on a to-many', 'teams', { filter: { coach: { _some: { members_id: { phone: { _contains: '1' } } } } } }],
    ['there and back', 'members', { filter: { member_teams: { member: { email: { _eq: 'a' } } } } }],
    ['field function', 'members', { filter: { 'year(birthdate)': { _eq: 2010 } } }],
    ['$FOLLOW', 'teams', { filter: { '$FOLLOW(members, user)': { iban: { _eq: 'x' } } } }],
    ['many-to-any', 'teams', { filter: { 'item:members': { iban: { _eq: 'x' } } } }],
    ['dotted filter key', 'participations', { filter: { 'member.iban': { _eq: 'x' } } }],
    ['sort list', 'members', { sort: ['last_name', '-iban'] }],
    ['sort string', 'members', { sort: 'last_name,-birthdate' }],
    ['sort through a relation', 'participations', { sort: ['member.address'] }],
    ['sort by an alias', 'members', { alias: { x: 'iban' }, sort: ['x'] }],
    ['an alias hiding the real name', 'members', { alias: { iban: 'first_name' }, sort: ['iban'] }],
    ['deep filter', 'members', { deep: { member_teams: { _filter: { member: { iban: { _eq: 'x' } } } } } }],
    ['deep sort, two levels', 'teams', { deep: { coach: { members_id: { _sort: ['iban'] } } } }],
    ['deep under an alias', 'teams', { alias: { c: 'coach' }, deep: { c: { members_id: { _filter: { iban: { _eq: 'x' } } } } } }],
  ])('refuses: %s', (_name, collection, query) => {
    expect(hits(collection, query)).toBe(true)
  })

  it.each([
    ['no query', 'members', {}],
    ['club-wide fields', 'members', { filter: { wiedisync_active: { _eq: true }, user: { _eq: 'u' } }, sort: ['last_name'] }],
    ['only selecting it', 'members', { fields: ['iban'], filter: { user: { _eq: 'u' } } }],
    ['same name on another collection', 'finance_payouts', { filter: { iban: { _nnull: true } }, sort: ['iban'] }],
    ['scalar lists', 'members', { filter: { id: { _in: [1, 2] } } }],
    ['relation without private fields', 'participations', { filter: { member: { id: { _eq: 1 } } }, sort: ['member.last_name'] }],
  ])('allows: %s', (_name, collection, query) => {
    expect(hits(collection, query)).toBe(false)
  })
})
