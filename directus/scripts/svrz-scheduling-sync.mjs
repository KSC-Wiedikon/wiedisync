/**
 * SVRZ game-scheduling sync — KSC Wiedikon's games of the season from the
 * public SVRZ Game Center (www.svrz.ch, no login) into Directus `svrz_games`.
 *
 * Readers: Terminplanung (game-scheduling.js: invites, fixtures, derbies,
 * svrz-status) and sv-sync (loadVmTeamNames, the booked-fixture guard). All of
 * them look at KSCW's own fixtures only, so the club feed is enough.
 *
 * Match key: `svrz_number` = the Game Center `gameId` (the official match
 * number, the same `vb_<n>` sv-sync keys `games` on). Bookings link to rows by
 * `svrz_persistence_id`, so an existing row is UPDATED IN PLACE and keeps its
 * id, raw payload and (unless the game has a result) its status; only games
 * with no row yet are created, with the synthetic id `gc:<gameId>`. Nothing is
 * ever deleted.
 *
 * `svrz_scheduler_contacts` has no public source: it is no longer written and
 * keeps what it had (Terminplanung still reads it).
 */

import { fetchClubSeasonGames } from '../extensions/kscw-endpoints/src/game-center.js';

export const KSCW_CLUB_NUMERIC = process.env.KSCW_SVRZ_CLUB_ID || '912530';

// Romandie / Ticino / bilingual associations (club number prefix). Twin of
// NON_GERMAN_ASSOCIATIONS in kscw-endpoints/src/sv-sync.js: the stored team
// name there is the club's region-language name, which the German Game Center
// caption must not overwrite.
const NON_GERMAN_CLUB = /^(90[1-6]|915)/;

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** "2026-09-15 20:00:00" (Zurich wall clock) → "15.09.2026 20:00". */
function localLabel(playDate) {
  const m = String(playDate || '').match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/);
  return m ? `${m[3]}.${m[2]}.${m[1]} ${m[4]}:${m[5]}` : '';
}

/**
 * A Game Center game → the full `svrz_games` row, in the shapes the VM sync
 * wrote (display names, league label "#id | season | caption | ♂/♀", season
 * as its start year). Used as-is for a new row; see patchForExisting.
 */
export function gameCenterToRow(g) {
  const home = g.teams?.home || {};
  const away = g.teams?.away || {};
  const league = g.league || {};
  const sex = g.gender === 'm' ? '♂' : g.gender === 'f' ? '♀' : '';
  const when = localLabel(g.playDate);
  const day = String(g.playDate || '').slice(0, 10);
  const matchup = `${home.caption || ''} — ${away.caption || ''}`;
  const detail = [league.caption, sex, g.phase?.caption, g.group?.caption].filter(Boolean).join(', ');
  return {
    svrz_persistence_id: `gc:${g.gameId}`,
    svrz_number: Number(g.gameId),
    // The Game Center lists published games only and has no workflow status;
    // a played game is past scheduling, anything else is still offered.
    status: g.resultSummary?.winner ? 'approved' : 'open',
    display_name: `#${g.gameId} | ${when} | ${matchup}${detail ? ` (${detail})` : ''}`,
    short_display_name: `#${g.gameId} | ${when} | ${matchup}`,
    starting_date_time: g.playDateUtc || null,
    playing_weekday: /^\d{4}-\d{2}-\d{2}$/.test(day) ? WEEKDAYS[new Date(`${day}T00:00:00Z`).getUTCDay()] : null,
    home_club_id: home.clubId == null ? '' : String(home.clubId),
    home_club_name: home.clubCaption || '',
    home_team_name: home.caption || '',
    away_club_id: away.clubId == null ? '' : String(away.clubId),
    away_club_name: away.clubCaption || '',
    away_team_name: away.caption || '',
    league_name: [`#${league.leagueId ?? ''}`, league.season, league.caption, sex].filter((x) => x != null && x !== '').join(' | '),
    league_short: league.translations?.shortD?.trim() || league.caption || '',
    gender: g.gender || '',
    season_name: league.season == null ? '' : String(league.season),
    raw: g,
  };
}

/**
 * The PATCH for a row that already exists: never its id or raw (VM payload —
 * Terminplanung reads team ids from it), its status only once the game has a
 * result, and the team names of a Romandie / Ticino club never (the Game
 * Center has them in German only).
 */
export function patchForExisting(row) {
  const { svrz_persistence_id: _id, raw: _raw, status, ...patch } = row;
  if (status === 'approved') patch.status = status;
  if (NON_GERMAN_CLUB.test(patch.home_club_id)) delete patch.home_team_name;
  if (NON_GERMAN_CLUB.test(patch.away_club_id)) delete patch.away_team_name;
  return patch;
}

/** The columns a PATCH can touch, i.e. what planUpsert must be given to compare. */
const PATCH_FIELDS = Object.keys(gameCenterToRow({})).filter((f) => !['svrz_persistence_id', 'raw'].includes(f));

const sameValue = (field, a, b) => {
  if (a == null || b == null) return a == null && b == null;
  if (field === 'starting_date_time') return Date.parse(a) === Date.parse(b);
  return String(a) === String(b);
};

/**
 * Pure planning. `existing`: rows with id, svrz_number, last_synced_at and
 * PATCH_FIELDS. A number with several rows (a fixture VM once listed twice)
 * updates the most recently synced one. Games without a number are dropped.
 *
 * A game whose row already says the same is not written: each PATCH is a request
 * and a directus_activity row. Readers only take max(last_synced_at) per season
 * ("last synced" in Terminplanung), so a season with nothing to write gets ONE
 * row stamped (`stamp`).
 */
export function planUpsert(existing, games, now = new Date().toISOString()) {
  const byNumber = new Map();
  for (const r of existing) {
    const n = Number(r.svrz_number);
    const cur = byNumber.get(n);
    if (!cur || String(r.last_synced_at || '') > String(cur.last_synced_at || '')) byNumber.set(n, r);
  }
  const toCreate = [], toUpdate = [];
  const unchangedBySeason = new Map(), writtenSeasons = new Set();
  let unchanged = 0;
  const seen = new Set();
  for (const g of games) {
    const n = Number(g?.gameId);
    if (!Number.isInteger(n) || n <= 0 || seen.has(n)) continue;
    seen.add(n);
    const row = gameCenterToRow(g);
    const hit = byNumber.get(n);
    if (!hit) {
      toCreate.push({ ...row, last_synced_at: now });
    } else {
      const patch = patchForExisting(row);
      if (Object.keys(patch).every((f) => sameValue(f, patch[f], hit[f]))) {
        unchanged++;
        unchangedBySeason.set(row.season_name, hit.id);
        continue;
      }
      toUpdate.push({ id: hit.id, patch: { ...patch, last_synced_at: now } });
    }
    writtenSeasons.add(row.season_name);
  }
  const stamp = [...unchangedBySeason].filter(([season]) => !writtenSeasons.has(season))
    .map(([, id]) => ({ id, patch: { last_synced_at: now } }));
  return { toCreate, toUpdate, unchanged, stamp };
}

/** This season's games; in June and July also the coming season's (new fixtures appear then). */
export async function fetchGames({ now = new Date(), fetchGamesImpl = fetchClubSeasonGames } = {}) {
  const games = await fetchGamesImpl(KSCW_CLUB_NUMERIC, { now });
  const month = now.getUTCMonth();
  if (month === 5 || month === 6) {
    try {
      games.push(...await fetchGamesImpl(KSCW_CLUB_NUMERIC, { now: new Date(Date.UTC(now.getUTCFullYear(), 7, 1)) }));
    } catch (err) {
      console.warn(`[svrz-sync] next season not available yet: ${err.message}`);
    }
  }
  return games;
}

// ─── Directus integration ──────────────────────────────────────────────

const DIRECTUS_URL = process.env.DIRECTUS_URL || 'https://directus-dev.kscw.ch';
const DIRECTUS_TOKEN = process.env.DIRECTUS_TOKEN;

async function directusFetch(pathQ, init = {}) {
  if (!DIRECTUS_TOKEN) throw new Error('DIRECTUS_TOKEN env var required');
  const r = await fetch(`${DIRECTUS_URL}${pathQ}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${DIRECTUS_TOKEN}`,
      ...(init.headers || {}),
    },
  });
  if (!r.ok) {
    const text = await r.text();
    throw new Error(`Directus ${pathQ}: HTTP ${r.status} — ${text.slice(0, 300)}`);
  }
  return r.status === 204 ? null : r.json();
}

/**
 * ONE audit row per run (the audit hook skips `svrz_games`, see
 * kscw-hooks/src/audit.js; svrz-sync-verify.mjs checks this row exists).
 * Never throws: the games are already written when it runs.
 */
export async function writeSyncSummary(result) {
  if (!DIRECTUS_TOKEN) return { logged: false, skipped: 'no_token' };
  try {
    await directusFetch('/items/user_logs', {
      method: 'POST',
      body: JSON.stringify({
        action: 'svrz_sync',
        collection_name: 'svrz_games',
        data: {
          source: 'game_center',
          games_created: result?.games?.created ?? 0,
          games_updated: result?.games?.updated ?? 0,
          games_fetched: result?.games?.total_fetched ?? 0,
        },
      }),
    });
    return { logged: true };
  } catch (err) {
    console.warn(`[svrz-sync] ⚠ summary audit row failed: ${err.message}`);
    return { logged: false, error: err.message };
  }
}

async function fetchExistingRows() {
  const rows = [];
  for (let page = 1; ; page++) {
    const resp = await directusFetch(`/items/svrz_games?fields=id,last_synced_at,${PATCH_FIELDS.join(',')}&limit=200&page=${page}`);
    const data = resp?.data || [];
    rows.push(...data);
    if (data.length < 200) break;
  }
  return rows;
}

export async function upsertGames(games) {
  const { toCreate, toUpdate, unchanged, stamp } = planUpsert(await fetchExistingRows(), games);
  // Creates in tens: each carries the full raw game.
  for (let i = 0; i < toCreate.length; i += 10) {
    await directusFetch('/items/svrz_games', { method: 'POST', body: JSON.stringify(toCreate.slice(i, i + 10)) });
  }
  for (const { id, patch } of [...toUpdate, ...stamp]) {
    await directusFetch(`/items/svrz_games/${id}`, { method: 'PATCH', body: JSON.stringify(patch) });
  }
  return { created: toCreate.length, updated: toUpdate.length, unchanged };
}

// ─── Main ──────────────────────────────────────────────────────────────

export async function runSync(io = {}) {
  // IO seam — tests inject fakes.
  const { getGames = fetchGames, upsert = upsertGames, logSummary = writeSyncSummary } = io;

  console.log('[svrz-sync] Fetching games from the SVRZ Game Center...');
  // Throws on a failed read, so a broken feed is never taken for an empty season.
  const games = await getGames();
  console.log(`[svrz-sync]   → ${games.length} games`);
  const up = await upsert(games);
  console.log(`[svrz-sync]   games upsert: created=${up.created} updated=${up.updated} unchanged=${up.unchanged ?? 0}`);

  const result = { games: { ...up, total_fetched: games.length } };
  try {
    await logSummary(result);
  } catch (err) {
    console.warn(`[svrz-sync] ⚠ summary audit row failed: ${err.message}`);
  }
  return result;
}

// ─── CLI ───────────────────────────────────────────────────────────────

if (import.meta.url === `file://${process.argv[1]}`) {
  runSync()
    .then((r) => { console.log('\n=== Result ==='); console.log(JSON.stringify(r, null, 2)); })
    .catch((e) => { console.error('[svrz-sync] FAILED:', e.message); console.error(e.stack); process.exit(1); });
}
