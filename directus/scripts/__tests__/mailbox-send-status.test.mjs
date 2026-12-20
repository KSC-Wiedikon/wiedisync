import test from 'node:test'
import assert from 'node:assert/strict'
import {
  DUPLICATE_WINDOW_MS,
  findDuplicateSend,
  interruptedStatus,
  sendStatus,
} from '../../extensions/kscw-endpoints/src/mailbox-send-status.js'

const base = { key: 'admin:abc', total: 294, sent: 0, failed: 0, started_at: '2026-12-20T12:43:16.000Z' }
const t0 = Date.parse(base.started_at)

test('sendStatus: a running send has no end time, a finished one has', () => {
  assert.equal(sendStatus('sending', base).finished_at, null)
  const done = sendStatus('done', base, { sent: 294 }, new Date(t0 + 63_000))
  assert.deepEqual([done.state, done.sent, done.finished_at], ['done', 294, '2026-12-20T12:44:19.000Z'])
})

test('interruptedStatus: only a running send is closed, and it keeps its progress', () => {
  const closed = interruptedStatus(sendStatus('sending', base, { sent: 120 }), new Date(t0 + 5000))
  assert.deepEqual([closed.state, closed.sent, closed.total], ['interrupted', 120, 294])
  assert.ok(closed.finished_at)
  const done = sendStatus('done', base, { sent: 294 })
  assert.equal(interruptedStatus(done), done)
  assert.equal(interruptedStatus(null), null)
})

test('findDuplicateSend: the same message to the same audience is refused inside the window', () => {
  // The 20.12.2026 case: the send finished, the page showed nothing, a second click follows.
  const rows = [{ id: 7, send_status: sendStatus('done', base, { sent: 294 }) }]
  assert.equal(findDuplicateSend(rows, 'admin:abc', t0 + 90_000)?.id, 7)
  // Also after a restart cut the first run short.
  const cut = [{ id: 8, send_status: interruptedStatus(sendStatus('sending', base, { sent: 120 })) }]
  assert.equal(findDuplicateSend(cut, 'admin:abc', t0 + 90_000)?.id, 8)
})

test('findDuplicateSend: another message, an old send and rows without status pass', () => {
  const rows = [{ id: 7, send_status: sendStatus('done', base) }, { id: 9, send_status: null }]
  assert.equal(findDuplicateSend(rows, 'admin:other', t0 + 1000), null)
  assert.equal(findDuplicateSend(rows, 'admin:abc', t0 + DUPLICATE_WINDOW_MS), null)
  assert.equal(findDuplicateSend([], 'admin:abc', t0), null)
})
