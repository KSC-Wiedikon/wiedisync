/**
 * referee_expenses guard: a coach records a fee for their team's game (or a game their
 * team is a guest on), and the payer
 * may be any active club member (owner 29.11.2026: on a shared cup game a player
 * called up from another team often pays the referees).
 */
import { describe, it, expect, vi } from 'vitest'

vi.mock('@directus/api/permissions/lib/fetch-roles-tree', () => ({ fetchRolesTree: vi.fn() }))
vi.mock('@directus/api/permissions/modules/fetch-global-access/fetch-global-access', () => ({ fetchGlobalAccess: vi.fn() }))
vi.mock('@directus/api/permissions/utils/create-default-accountability', () => ({ createDefaultAccountability: vi.fn() }))

import registerHooks from '../index.js'

const TABLES = {
  members: [
    { id: 1, user: 'u-coach', role: ['user'], kscw_membership_active: true },
    { id: 2, user: 'u-other', role: ['user'], kscw_membership_active: true }, // other team
    { id: 3, user: 'u-left', role: ['user'], kscw_membership_active: false },
  ],
  teams_coaches: [{ id: 1, teams_id: 95, members_id: 1 }, { id: 2, teams_id: 96, members_id: 2 }],
  teams_responsibles: [],
  teams: [{ id: 95, sport: 'volleyball', active: true }, { id: 96, sport: 'volleyball', active: true }],
  game_guest_teams: [{ game: 799, team: 96 }],
  games: [{ id: 799, kscw_team: 95 }],
}

/** Just enough knex: where(col, val) / where({..}), first(), select(); missing tables are empty. */
function db(table) {
  let rows = TABLES[table] ?? []
  const q = {
    where(col, val) {
      const f = typeof col === 'object' ? col : { [col]: val }
      rows = rows.filter((r) => Object.entries(f).every(([k, v]) => String(r[k]) === String(v)))
      return q
    },
    whereIn(col, vals) { rows = rows.filter((r) => vals.map(String).includes(String(r[col]))); return q },
    select() { return q },
    first: async () => rows[0],
    then: (res, rej) => Promise.resolve(rows).then(res, rej),
  }
  return q
}

const filters = {}
const noop = () => {}
const logger = { child: () => logger, info: noop, warn: noop, error: noop, debug: noop }
registerHooks(
  { action: noop, init: noop, schedule: noop, filter: (name, fn) => { (filters[name] ??= []).push(fn) } },
  { services: {}, database: db, logger, getSchema: async () => ({}), env: {} },
)

const create = async (payload, user = 'u-coach') => {
  let p = payload
  for (const fn of filters['referee_expenses.items.create']) {
    p = await fn(p, {}, { database: db, accountability: { user } })
  }
  return p
}
const row = (paid_by_member) => ({ game: 799, team: 95, paid_by_member, amount: 100 })

describe('referee expense payer', () => {
  it('accepts an active member of another team', async () => {
    await expect(create(row(2))).resolves.toMatchObject({ paid_by_member: 2, recorded_by: 1 })
  })

  it('refuses a member who left the club', async () => {
    await expect(create(row(3))).rejects.toThrow(/active club member/)
  })

  it('lets the coach of a guest team on that game record it, on the host team', async () => {
    await expect(create(row(1), 'u-other')).resolves.toMatchObject({ team: 95, recorded_by: 2 })
  })

  it('refuses someone who leads neither team', async () => {
    await expect(create(row(2), 'u-left')).rejects.toThrow(/coach or are responsible/)
  })

  it('still refuses a team the caller does not lead', async () => {
    await expect(create({ ...row(2), team: 80 })).rejects.toThrow(/coach or are responsible/)
  })
})
