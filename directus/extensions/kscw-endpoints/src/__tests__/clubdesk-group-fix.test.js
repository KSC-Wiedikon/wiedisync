/**
 * Pins the "Fix groups" OK status set (clubdesk-update.js) against its two twins
 * (dispatcher helper + UI), so the three layers cannot drift apart silently: a row
 * is judged by what the tool reports it did, and all three must agree on which
 * statuses mean "written". (The preview gate these tests also covered was retired
 * on 10.12.2026: a commit no longer needs a preview.)
 *
 * Hermetic — reads two repo files, no DB or network.
 */
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { GROUP_FIX_OK_STATUSES } from '../clubdesk-update.js'

describe('GROUP_FIX_OK_STATUSES', () => {
  it('is exactly assigned / previewed / removed', () => {
    expect([...GROUP_FIX_OK_STATUSES].sort()).toEqual(['assigned', 'previewed', 'removed'])
  })

  it('matches the dispatcher helper and the UI — one set, three layers', () => {
    const root = fileURLToPath(new URL('../../../../../', import.meta.url))
    const sh = readFileSync(`${root}directus/scripts/clubdesk-group-fix-outcome.sh`, 'utf8')
    const shSet = sh.match(/^GRP_OK_STATUSES="([^"]*)"/m)?.[1].split(/\s+/).filter(Boolean)
    const tsx = readFileSync(`${root}src/modules/admin/utils/groupFixOutcome.ts`, 'utf8')
    const tsxSet = tsx.match(/export const OK_STATUSES = new Set\(\[([^\]]*)\]\)/)?.[1]
      .split(',').map((s) => s.trim().replace(/^'|'$/g, '')).filter(Boolean)
    expect(shSet?.sort()).toEqual([...GROUP_FIX_OK_STATUSES].sort())
    expect(tsxSet?.sort()).toEqual([...GROUP_FIX_OK_STATUSES].sort())
  })
})
