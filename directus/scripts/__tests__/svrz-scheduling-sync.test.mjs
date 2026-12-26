import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gameCenterToRow, patchForExisting, planUpsert, fetchGames, runSync } from '../svrz-scheduling-sync.mjs';

// Synthetic Game Center game (shape as served by www.svrz.ch/game-center).
const gcGame = (over = {}) => ({
  gameId: 400001,
  playDate: '2026-09-15 20:00:00',
  playDateUtc: '2026-09-15T18:00:00Z',
  gender: 'f',
  status: 2,
  teams: {
    home: { teamId: 2301, caption: 'KSC Wiedikon D9', clubId: '912530', clubCaption: 'KSC Wiedikon' },
    away: { teamId: 15001, caption: 'VBC Musterdorf D2', clubId: '912999', clubCaption: 'VBC Musterdorf' },
  },
  league: { leagueId: 7001, season: 2026, caption: '3L', translations: { d: '3L', shortD: '3L' } },
  phase: { caption: 'Vor- & Rückrunde' },
  group: { caption: 'Frauen 3. Liga Gruppe Z' },
  resultSummary: { wonSetsHomeTeam: 0, wonSetsAwayTeam: 0, winner: null },
  ...over,
});

test('gameCenterToRow: the columns readers use, in the VM sync shapes', () => {
  const row = gameCenterToRow(gcGame());
  assert.equal(row.svrz_persistence_id, 'gc:400001');
  assert.equal(row.svrz_number, 400001);
  assert.equal(row.status, 'open');
  assert.equal(row.starting_date_time, '2026-09-15T18:00:00Z');
  assert.equal(row.playing_weekday, 'Tue');
  assert.equal(row.home_club_id, '912530');
  assert.equal(row.home_team_name, 'KSC Wiedikon D9');
  assert.equal(row.away_club_id, '912999');
  assert.equal(row.away_club_name, 'VBC Musterdorf');
  assert.equal(row.away_team_name, 'VBC Musterdorf D2');
  assert.equal(row.league_short, '3L');
  assert.equal(row.league_name, '#7001 | 2026 | 3L | ♀');
  assert.equal(row.gender, 'f');
  // Terminplanung scopes by the season's start year.
  assert.equal(row.season_name, '2026');
  assert.equal(row.short_display_name, '#400001 | 15.09.2026 20:00 | KSC Wiedikon D9 — VBC Musterdorf D2');
  assert.match(row.display_name, /\(3L, ♀, Vor- & Rückrunde, Frauen 3\. Liga Gruppe Z\)$/);
  assert.equal(row.raw.teams.home.teamId, 2301);
});

test('gameCenterToRow: a played game is past scheduling; cup label reaches league_name', () => {
  const row = gameCenterToRow(gcGame({
    resultSummary: { winner: 'team_home' },
    league: { leagueId: 7002, season: 2026, caption: 'Musterland Cup' },
    gender: 'm',
  }));
  assert.equal(row.status, 'approved');
  // excludeCupFixtures matches league_name with (cup|pokal|coupe|coppa)
  assert.match(row.league_name, /cup/i);
  assert.equal(row.league_short, 'Musterland Cup');
});

test('patchForExisting keeps id, raw and status; status only moves once played', () => {
  const open = patchForExisting(gameCenterToRow(gcGame()));
  assert.ok(!('svrz_persistence_id' in open));
  assert.ok(!('raw' in open));
  assert.ok(!('status' in open));
  assert.equal(open.starting_date_time, '2026-09-15T18:00:00Z');
  const played = patchForExisting(gameCenterToRow(gcGame({ resultSummary: { winner: 'team_away' } })));
  assert.equal(played.status, 'approved');
});

test('patchForExisting leaves Romandie / Ticino team names alone', () => {
  const g = gcGame();
  g.teams.away = { teamId: 15002, caption: 'Club Exemple DE', clubId: '902001', clubCaption: 'Club Exemple' };
  const patch = patchForExisting(gameCenterToRow(g));
  assert.ok(!('away_team_name' in patch));
  assert.equal(patch.home_team_name, 'KSC Wiedikon D9');
  assert.equal(patch.away_club_id, '902001');
});

test('planUpsert matches on svrz_number, updates in place, creates the rest', () => {
  const existing = [
    { id: 'row-a', svrz_number: 400001, last_synced_at: '2026-11-20T04:30:00Z' },
    // Same number twice: the most recently synced row is the one updated.
    { id: 'row-b-old', svrz_number: 400002, last_synced_at: '2025-01-01T00:00:00Z' },
    { id: 'row-b', svrz_number: '400002', last_synced_at: '2026-11-24T04:30:00Z' },
    // Not in the feed: untouched, never deleted.
    { id: 'row-c', svrz_number: 399999, last_synced_at: '2026-11-24T04:30:00Z' },
  ];
  const games = [gcGame(), gcGame({ gameId: 400002 }), gcGame({ gameId: 400003 }), gcGame({ gameId: 400003 }), gcGame({ gameId: null })];
  const now = '2026-11-28T04:30:00.000Z';
  const { toCreate, toUpdate } = planUpsert(existing, games, now);
  assert.deepEqual(toUpdate.map((u) => u.id), ['row-a', 'row-b']);
  assert.ok(toUpdate.every((u) => u.patch.last_synced_at === now && !('svrz_persistence_id' in u.patch)));
  assert.equal(toCreate.length, 1);
  assert.equal(toCreate[0].svrz_persistence_id, 'gc:400003');
  assert.equal(toCreate[0].last_synced_at, now);
});

test('planUpsert writes only what differs, and stamps one row of a season with nothing to write', () => {
  const now = '2026-11-28T04:30:00.000Z';
  const stored = (g, over = {}) => ({
    id: `row-${g.gameId}`, last_synced_at: '2026-11-27T04:30:00Z', ...gameCenterToRow(g),
    // The items API's timestamp spelling, and a status the sync does not own.
    starting_date_time: '2026-09-15T18:00:00.000Z', status: 'proposed', ...over,
  });
  const games = [1, 2, 3].map((n) => gcGame({ gameId: 400000 + n }));

  const same = planUpsert(games.map((g) => stored(g)), games, now);
  assert.deepEqual([same.toCreate.length, same.toUpdate.length, same.unchanged], [0, 0, 3]);
  assert.deepEqual(same.stamp, [{ id: 'row-400003', patch: { last_synced_at: now } }]);

  // One moved game, one column that is NULL in the row: both written, no stamp needed.
  const moved = planUpsert([
    stored(games[0], { starting_date_time: '2026-09-16T18:00:00.000Z' }),
    stored(games[1], { league_short: null }),
    stored(games[2]),
  ], games, now);
  assert.deepEqual(moved.toUpdate.map((u) => u.id), ['row-400001', 'row-400002']);
  assert.ok(moved.toUpdate.every((u) => u.patch.last_synced_at === now));
  assert.deepEqual([moved.unchanged, moved.stamp], [1, []]);

  // Played: the status now differs, so the row is written.
  const played = gcGame({ gameId: 400001, resultSummary: { winner: 'team_home' } });
  assert.equal(planUpsert([stored(games[0])], [played], now).toUpdate[0].patch.status, 'approved');
});

test('fetchGames: next season too in June/July only, and a missing one is not fatal', async () => {
  const calls = [];
  const impl = async (clubId, { now }) => {
    calls.push([clubId, now.toISOString().slice(0, 10)]);
    if (now.getUTCMonth() === 7) throw new Error('not published');
    return [gcGame()];
  };
  assert.equal((await fetchGames({ now: new Date('2026-11-28T00:00:00Z'), fetchGamesImpl: impl })).length, 1);
  assert.deepEqual(calls, [['912530', '2026-11-28']]);
  calls.length = 0;
  assert.equal((await fetchGames({ now: new Date('2027-06-10T00:00:00Z'), fetchGamesImpl: impl })).length, 1);
  assert.deepEqual(calls, [['912530', '2027-06-10'], ['912530', '2027-08-01']]);
});

test('runSync: feed failure throws (never an empty success); summary failure never fails the run', async () => {
  await assert.rejects(runSync({ getGames: async () => { throw new Error('feed down'); }, upsert: async () => assert.fail('no upsert') }), /feed down/);
  const seen = [];
  const r = await runSync({
    getGames: async () => [gcGame()],
    upsert: async (games) => { seen.push(games.length); return { created: 0, updated: 1 }; },
    logSummary: async () => { throw new Error('audit down'); },
  });
  assert.deepEqual(seen, [1]);
  assert.deepEqual(r, { games: { created: 0, updated: 1, total_fetched: 1 } });
});
