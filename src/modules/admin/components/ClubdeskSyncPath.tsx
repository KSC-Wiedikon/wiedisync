/**
 * ClubdeskSyncPath — the ClubDesk sync order, as a thing you follow rather than
 * a thing you have to remember.
 *
 * The order is not a convention, it is forced by how the pieces read each other:
 *
 *   1. Sync down    refreshes `clubdesk_export` (TRUNCATE + reload) and stages
 *                   proposals — the SQL pass stages fill/overwrite/set_true/
 *                   create, and this runner then calls
 *                   /clubdesk-sync/proposals/detect to stage the `conflict`
 *                   rows, which are computed in JS off the same drift function
 *                   that renders them (migration 338). EVERYTHING downstream reads that table — the
 *                   sync-up preview computes drift against it and its stale-link
 *                   guard checks membership in it; the group checks read
 *                   `groups_bracketed` from it. Run anything on a stale export
 *                   and it acts on yesterday's register.
 *   2. Decide       accept/refuse. A refusal flags the member for push, so it has
 *                   to happen BEFORE the up or the refusal misses that push.
 *                   ⚠ The sync-down also SKIPS members with a pending push, so a
 *                   queued member raises no proposals until the push lands —
 *                   which is why decide-then-push is one unit, not two.
 *   3. Sync up      pushes wiedisync → ClubDesk and clears the pending flags.
 *   4. Sync down    REQUIRED again, and not just for freshness: a CREATE only
 *                   closes its loop here. The new contact gets a ClubDesk [Id],
 *                   and the linker reads the pushed Wiedisync ID back to set
 *                   members.clubdesk_id. Until then the member sits at
 *                   "pushed, awaiting link" and is deliberately excluded from the
 *                   create set so it cannot be duplicated. Since 20.10.2026 the
 *                   up dispatcher QUEUES this down itself after a committed
 *                   push, so it runs even if this tab is closed; the step then
 *                   adopts that run (see runSyncDown) instead of starting one.
 *   5. Fix groups   LAST. The scraper finds a contact by typing the wiedisync
 *                   UUID into ClubDesk's Filtern box, which needs the contact to
 *                   exist AND carry that ID — i.e. after the create was pushed
 *                   and linked. Earlier it fails with `uuid did not resolve`,
 *                   silently, every run.
 *
 * ⚠ Deliberately NOT a single automatic button. Step 2 is a human decision, and
 * steps 3 and 5 write into the club's legal register behind their own review and
 * preview→commit gates. This component runs what can be run and stops where a
 * person is actually required — it never advances past those on its own.
 *
 * It does, however, CHAIN: a step that finishes opens the next one itself, so
 * down → up → down → groups runs as one sequence and the operator only answers
 * the questions that are actually theirs (decide, push, commit). The advance is
 * taken on counts REFETCHED as the step lands, never on the props left over from
 * before it ran — see `GateCounts`. Advancing on stale counts is how a run that
 * had just created five contacts painted five green ticks and "Done" over the
 * sync-down that had yet to link a single one of them (09.09.2026).
 *
 * ⚠ The three jobs are mutually exclusive server-side (409 down_in_progress /
 * up_in_progress / grp_in_progress) — one ClubDesk login, one lock. The runner
 * therefore polls one step to completion before offering the next.
 *
 * ⚠ …and the lock is club-wide, not tab-wide: the nightly cron, a second admin,
 * or this admin's other tab can hold it. So the runner does not merely *react*
 * to a 409, it WATCHES the lock (GET /clubdesk-member-sync every 15s) and says
 * so before you click. When a 409 does land it is never re-thrown as
 * "API /clubdesk-member-sync: 409" — that string was the entire user-facing
 * explanation until 08.09.2026, on a page whose own second button was the thing
 * causing it (four such 409s on 07.09.2026, both doors fired within 12 seconds).
 * A down-busy 409 is now ADOPTED: the job the runner wanted is already running,
 * so it follows that run to completion instead of failing the step.
 *
 * ── One step, one shell (08.09.2026) ────────────────────────────────────────
 * Every step now opens the SAME dialog (ClubdeskStepDialog): the step's number,
 * a live progress bar and log fed by whichever job it runs, its own body, one
 * footer. It used to be three different experiences — the downs ran inline under
 * a bar filled by STEP INDEX, decide was a table elsewhere on the page, and the
 * up and the group fix each opened a dialog of their own — so "what is happening
 * right now" had a different answer, or no answer, depending on which step you
 * were on. This component owns all five and mounts the two that carry their own
 * review UI, rather than the page mounting them beside it.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import {
  AlertTriangle, ArrowDownToLine, ArrowUpFromLine, Check, ListChecks, Loader2, RotateCcw, Wrench,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { kscwApi } from '../../../lib/api'
import { formatDateTimeCompact } from '../../../utils/dateHelpers'
import { detectClubdeskConflicts } from '../utils/clubdeskConflicts'
import { classifySyncFailure, SYNC_FAILURE_KEY } from '../utils/syncFailure'
import type { FixClass } from '../utils/clubdeskFindings'
import {
  groupBacklogToShow, groupRowsNotWritten, MAX_READBACK_LOOPS, nothingLeft, outstandingWork, resolveStep,
  stepAfter, STEPS, type GateCounts, type GroupFixOutcome, type PathGates, type PathStep,
} from '../utils/syncPathSteps'
import ClubdeskStepDialog from './ClubdeskStepDialog'
import SyncJobProgress, { type JobProgress } from './SyncJobProgress'
import ClubdeskProposals from './ClubdeskProposals'
import ClubdeskSyncUpModal from './ClubdeskSyncUpModal'
import ClubdeskFixGroups from './ClubdeskFixGroups'

export type { PathStep }

const ICON: Record<PathStep, typeof Check> = {
  down1: ArrowDownToLine,
  decide: ListChecks,
  up: ArrowUpFromLine,
  down2: ArrowDownToLine,
  groups: Wrench,
  done: Check,
}

interface SyncStatus {
  state: string
  message: string | null
  /** ⚠ Last SUCCESS, never merely the last finish — see migration 336. */
  last_success_at?: string | null
  up_state?: string
  /** Live progress of the sync-down itself (migration 355) — advisory, may be null. */
  phase?: string | null
  progress?: number | null
  log?: string | null
  /** The group-fix job's state — the third holder of the ClubDesk lock. */
  grp_state?: string
  /**
   * Linked members missing an expected ClubDesk group (20.10.2026) — the rows
   * "Fix groups" would add, counted server-side with the group check's own
   * query. null while a job holds the lock or when the count failed; absent
   * from a backend that predates it. Neither may ever read as zero.
   */
  group_missing?: number | null
}

/** The two states that hold the ClubDesk lock. */
const BUSY = ['queued', 'running']
const isBusy = (state?: string | null) => BUSY.includes(state || '')

/** How long a sync-down is given before the runner calls it stalled. */
const DOWN_TIMEOUT_MS = 300_000

/**
 * A 409 the server raised because the ClubDesk lock is held, told apart by
 * WHICH direction holds it.
 *
 * ⚠ Two shapes, deliberately both handled. The sync-up block carries
 * `code: 'up_in_progress'`; the sync-down block predates the code field and
 * answers with `state` alone (`{ error, state: 'running' }`). Reading only the
 * code would silently mis-file the commonest case of all as "unknown error".
 */
function lockConflict(e: unknown): 'down' | 'up' | null {
  const err = e as { status?: number; body?: { code?: string; state?: string } }
  if (err?.status !== 409) return null
  // `code` first: the down-block response also carries a state, and a bare state
  // check would name the wrong direction.
  if (err.body?.code === 'up_in_progress') return 'up'
  if (err.body?.code === 'down_in_progress') return 'down'
  if (isBusy(err.body?.state)) return 'down'
  return null
}

/** Readable text for any other failure — never the bare `API <path>: <status>`. */
function apiMessage(e: unknown): string {
  const err = e as { body?: { error?: string } }
  return err?.body?.error || (e instanceof Error ? e.message : String(e))
}

export default function ClubdeskSyncPath({
  pendingProposals, fixAvailable, pendingPush, manualFix = 0, proposalsReload,
  onProposalCountChange, onDone, onRefresh, decisions,
}: {
  /** Open proposals plus board decisions — step 2 cannot pass while this is non-zero. */
  pendingProposals: number
  /** Group findings the fix can act on, per class — step 5 is skipped when all zero. */
  fixAvailable: Record<FixClass, number>
  /**
   * Members the sync-up would actually carry and step 3 offers ticked: flagged
   * for push, plus unlinked ones the CREATE set would build — minus what /up
   * holds back (stale link, blank risk, would-duplicate). Zero means step 3 has
   * nothing to do.
   *
   * ⚠ Without this the path DEAD-ENDS. Steps 3 and 5 open a review body, and a
   * step that opens on "Nothing to push — everything is in sync" gives the runner
   * nothing to advance on: you close it and the marker is still on step 3,
   * forever. Knowing the step is a no-op BEFORE offering it is what keeps the
   * chain moving.
   *
   * ⚠⚠ It must therefore come from the SAME predicate the push previews
   * (`pending_push` off /clubdesk-needs-sync), never from the worklist statuses.
   * Counting `not_linked` rows looked equivalent and was not: a member already
   * created in ClubDesk and awaiting link-back still reads `not_linked` while
   * being deliberately excluded from the CREATE set, so the runner parked here
   * with an empty review body — and step 4, the sync down that clears exactly
   * that state, was the unreachable step behind it (25.08.2026, three members).
   */
  pendingPush: number
  /**
   * Board rows no step clears (`manual_fix` off /clubdesk-needs-sync). Not a
   * gate: only keeps the Done card from reading "Nothing left to do" over them.
   */
  manualFix?: number
  /** Bumped by the page when a job may have rewritten the proposal queue. */
  proposalsReload: number
  /** The proposals table owns the count; the decision gate reads it. */
  onProposalCountChange: (n: number) => void
  /**
   * Re-run the page's checks AND the proposal queue after a sync job settles.
   *
   * ⚠ Resolves to the REFETCHED gate counts, and the chain advances on those
   * rather than on `pendingProposals` / `pendingPush` / `fixAvailable`. Those are
   * props: they arrive a render after the refresh, which is one render too late
   * for a step that hands straight over to the next. A page that cannot supply
   * them may still resolve void — the runner then falls back to the props, which
   * is what a human-paced click always read anyway.
   */
  onDone?: () => void | Promise<GateCounts | void>
  /**
   * Re-run the page's checks only. ⚠ Deciding a proposal must NOT go through
   * `onDone`: that bumps `proposalsReload`, and the table asking for a reload from
   * inside its own callback makes the two refetch each other.
   */
  onRefresh?: () => void | Promise<void>
  /** Board rows step 2 must answer, shown above the proposals; already counted in pendingProposals by the page. */
  decisions?: ReactNode
}) {
  const { t } = useTranslation('admin')
  const [step, setStep] = useState<PathStep>('down1')
  /** Which step's dialog is open — null when the card alone is showing. */
  const [openStep, setOpenStep] = useState<PathStep | null>(null)
  const [running, setRunning] = useState(false)
  const [active, setActive] = useState(false)
  /** The last sync-down this runner drove finished cleanly — drives the footer. */
  const [downDone, setDownDone] = useState(false)
  /**
   * A group-fix COMMIT has landed in this session.
   *
   * ⚠⚠ Step 5 cannot be gated on its findings going away, because they cannot: the
   * group checks read `clubdesk_export.groups_bracketed`, which is written by the
   * sync DOWN, and the commit writes to ClubDesk. Our copy of the register is one
   * sync behind until the next down — so a run that did exactly what was asked
   * (08.09.2026: 7 assigned, 2 removed, no skips) left the path reading
   * "5. Fix groups (9)" with no way to finish. The commit itself is the signal.
   */
  const [groupsCommitted, setGroupsCommitted] = useState(false)
  /**
   * A sync-up landed in THIS run — what earns step 4 its two minutes.
   *
   * ⚠ Not derivable from `pendingPush`: a landed push has already emptied that
   * queue, so the count says "nothing to push" for both the run that just pushed
   * five creates (step 4 is mandatory — it reads their [Id] back) and the run
   * that had nothing to push at all (step 4 would re-scrape the export step 1
   * already loaded). Same number, opposite answers.
   */
  const [pushed, setPushed] = useState(false)
  /** Rows the operator left out of this run's last push (see PathGates.pushLeftOut). */
  const [leftOut, setLeftOut] = useState<number[]>([])
  /**
   * How many times this run went back from the read-back down (to 'decide' or 'up').
   *
   * ⚠ A ref, because only `advanceFrom` reads it and it must count the lap it is
   * deciding on, not one render later. The render reads `readbackCapped` and
   * `decideAfterPush` instead — a ref read during render is the impure read the
   * React lint rules reject.
   */
  const readbackLoops = useRef(0)
  /** The loop hit MAX_READBACK_LOOPS and the runner stopped going round. */
  const [readbackCapped, setReadbackCapped] = useState(false)
  /** Step 2 was reopened by the read-back — its label says why. */
  const [decideAfterPush, setDecideAfterPush] = useState(false)
  /**
   * Group rows the last commit of this run did NOT write, off the job row's
   * per-row result; null = no commit this run, or the row cannot tell.
   *
   * ⚠⚠ Not `groupsCommitted` alone: a commit that skipped 17 of 17 rows still
   * finished, and the path painted "Done" over it (20.10.2026).
   */
  const [groupsUnwritten, setGroupsUnwritten] = useState<number | null>(null)
  /** Wall-clock start of the step this runner is polling — drives the elapsed read-out. */
  const [startedAt, setStartedAt] = useState<number | null>(null)
  /** Ticks only while a step is in flight — `elapsed` is derived from it below. */
  const [now, setNow] = useState(() => Date.now())
  /**
   * The server-side lock, as last seen. Held by the nightly cron, another admin,
   * or this admin's other tab just as easily as by this runner — which is why it
   * is watched rather than merely reacted to. Carries the sync-down's live phase,
   * percentage and log tail (migration 355) so the bar shows the JOB's progress.
   */
  const [lock, setLock] = useState<{
    down: string; up: string; grp: string; message: string | null; lastSuccess: string | null
    phase: string | null; progress: number | null; log: string | null
    groupMissing: number | null
  }>({
    down: 'idle', up: 'idle', grp: 'idle', message: null, lastSuccess: null,
    phase: null, progress: null, log: null, groupMissing: null,
  })
  const alive = useRef(true)
  useEffect(() => () => { alive.current = false }, [])

  const readStatus = useCallback((s: SyncStatus) => {
    setLock((l) => ({
      ...l,
      down: s.state || 'idle',
      up: s.up_state || 'idle',
      // Carried, not toasted: the failure an operator most needs to read is
      // the one they navigated away from and came back to.
      message: s.state === 'failed' ? (s.message || null) : null,
      lastSuccess: s.last_success_at ?? l.lastSuccess,
      phase: s.phase ?? null,
      progress: s.progress ?? null,
      log: s.log ?? null,
      grp: s.grp_state || 'idle',
      groupMissing: typeof s.group_missing === 'number' ? s.group_missing : null,
    }))
  }, [])

  // ⚠ Best-effort and silent on failure: a non-superadmin, or a backend that
  // predates the fields, must not paint an error onto a page that is fine. The
  // 15s cadence matches how long a queued run takes to be claimed by the host
  // dispatcher cron, so "someone else is syncing" appears within one tick — but
  // it drops to 4s while anything is actually moving, because that is when the
  // phase and the log are worth reading.
  const watching = running || isBusy(lock.down) || isBusy(lock.up) || openStep !== null
  useEffect(() => {
    let on = true
    const poll = () => {
      kscwApi<SyncStatus>('/clubdesk-member-sync')
        .then((s) => { if (on) readStatus(s) })
        .catch(() => { /* not a superadmin, or transient — leave the panel blank */ })
    }
    poll()
    const id = setInterval(poll, watching ? 4000 : 15_000)
    return () => { on = false; clearInterval(id) }
  }, [readStatus, watching])

  // Elapsed seconds while a step is in flight. Ticks only then, so an idle page
  // holds no timer. ⚠ The clock is a ticking `now` and the elapsed value is
  // DERIVED, never written back from the effect — a setElapsed(0) in the effect
  // body is the cascading-render write react-hooks/set-state-in-effect rejects.
  useEffect(() => {
    if (startedAt === null) return
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [startedAt])
  // Clamped: `now` is one tick stale at the instant a run starts.
  const elapsed = startedAt === null ? 0 : Math.max(0, Math.round((now - startedAt) / 1000))

  /**
   * The decide step is re-reading the counts before it hands over.
   *
   * ⚠ Its own flag rather than `running`: deciding a proposal REFUSES a ClubDesk
   * value, and a refusal flags that member for push — so the count that decides
   * whether step 3 happens at all changes as a side effect of step 2, and the
   * table's own refresh reports it a round-trip later. Advancing on the props as
   * they stand at the click can therefore step over a push the operator has just
   * created, which is the whole failure this path keeps being fixed for.
   */
  const [advancing, setAdvancing] = useState(false)

  /** A ClubDesk job is running that this runner did not start. */
  const foreignDown = !running && isBusy(lock.down)
  const upHolding = isBusy(lock.up)

  // Poll a job to completion. The server refuses concurrent jobs, so the runner
  // must not offer the next step until this settles.
  const runSyncDown = useCallback(async (which: 'down1' | 'down2' = 'down1'): Promise<boolean> => {
    setRunning(true)
    setDownDone(false)
    setStartedAt(Date.now())
    try {
      try {
        await kscwApi('/clubdesk-member-sync', { method: 'POST' })
      } catch (e) {
        const held = lockConflict(e)
        // The sync-up holds the lock, and a down run landing between the push's
        // dry-run preview and its commit would swap the ClubDesk snapshot out
        // from under a set that already passed review. Nothing to adopt — the
        // wrong job is running. Say which one, and stop.
        if (held === 'up') { toast.info(t('clubdeskSyncBlockedByUp')); return false }
        // ADOPTED, not failed. A sync-down is already queued or running — the
        // nightly cron, another admin, or this admin's other tab — and it is the
        // very job this step wanted. Refusing here would leave the runner parked
        // on step 1 while the thing it asked for completes in the background.
        // Fall through to the same poll loop and follow that run home.
        // ⚠ Step 4 adopts as a MATTER OF COURSE since 20.10.2026: the up
        // dispatcher queues the read-back down itself the moment a push
        // commits (so it happens even when this tab is closed), and by the time
        // the path asks for step 4 that down is usually already queued. Same
        // poll, same outcome — but "a sync down was already running" read as if
        // someone else had got in the way, so step 4 says what it actually is.
        if (held === 'down') toast.info(t(which === 'down2' ? 'dhPathReadbackAdopted' : 'dhPathAdoptedRun'))
        // ⚠ Anything else is a real failure and must carry the server's own
        // sentence, never `API /clubdesk-member-sync: 409`.
        else { toast.error(apiMessage(e)); return false }
      }
      const deadline = Date.now() + DOWN_TIMEOUT_MS
      for (;;) {
        // 3s: the dialog is showing this job's own phase and log now, and a
        // five-second gap between lines reads as a stall in a live log.
        await new Promise((r) => setTimeout(r, 3000))
        if (!alive.current) return false
        const s = await kscwApi<SyncStatus>('/clubdesk-member-sync')
        // Keep the panel, the bar and the log live off the same poll — no second timer.
        readStatus(s)
        if (s.state === 'done') return true
        // ⚠ The raw line, classified — 'Sync failed' alone cannot tell "ClubDesk
        // is down, try later" from "our scraper is broken", which is the whole
        // difference between waiting and calling for help.
        if (s.state === 'failed') {
          toast.error(t(SYNC_FAILURE_KEY[classifySyncFailure(s.message)]))
          return false
        }
        if (Date.now() > deadline) { toast.error(t('dhPathTimeout')); return false }
      }
    } catch (e) {
      toast.error(apiMessage(e))
      return false
    } finally {
      if (alive.current) { setRunning(false); setStartedAt(null) }
    }
  }, [t, readStatus])

  // ⚠ DERIVED, not corrected in an effect. The decision gate opens the moment
  // nothing is pending, and writing that back through setState inside an effect
  // is the cascading-render bug react-hooks/set-state-in-effect exists to catch
  // (the same trap ClubdeskProposals hit). `step` stores how far the user has
  // got; `resolve` says what that means given live counts.
  // Chained so a run with nothing to do in the middle still reaches the end:
  // decide with no proposals falls through to the push, a push with nothing
  // queued falls through to the second down, and no group findings means done.
  const fixableCount = useMemo(
    () => Object.values(fixAvailable).reduce((a, b) => a + b, 0), [fixAvailable])
  const gates = useMemo<PathGates>(
    () => ({ pendingProposals, pendingPush, fixable: fixableCount, groupsCommitted, pushed, pushLeftOut: leftOut.length }),
    [pendingProposals, pendingPush, fixableCount, groupsCommitted, pushed, leftOut])
  const current = resolveStep(step, gates)

  /**
   * Run the sync-down for a step and, if it worked, move the marker on.
   *
   * ⚠ Conflicts are staged HERE rather than by the sync-down's SQL pass: the
   * comparison is JS (accents, phone shapes, country aliases, AHV digits-only,
   * either-address email), and a second implementation in SQL would disagree
   * with the one that draws the finding. ⚠ Never fatal — a failed staging must
   * not undo a sync-down that already succeeded, so it reports and the path
   * carries on; the next down re-detects.
   */
  const runDownStep = useCallback(async (which: 'down1' | 'down2') => {
    const ok = await runSyncDown(which)
    if (!ok) return
    try {
      const r = await detectClubdeskConflicts()
      // ⚠ `capped` first: it also reports staged 0, and reporting that as
      // "nothing to decide" turns the loudest data fault into silence.
      if (r?.capped) toast.warning(t('dhPathConflictsCapped', { count: r.considered, cap: r.cap }))
      else if (r && r.staged > 0) toast.info(t('dhPathConflictsStaged', { count: r.staged }))
    } catch (e) {
      toast.warning(e instanceof Error ? e.message : String(e))
    }
    setDownDone(true)
    // ⚠ The refetch's OWN answer, handed straight to the advance. Reading the
    // props here would decide the next step on the counts as they stood before
    // this very down ran — and the second down is the job that creates the group
    // findings step 5 exists for, so the path would finish green over them.
    try {
      const fresh = await onDone?.()
      advanceRef.current(which, fresh || undefined)
    } catch (e) {
      // ⚠ A failed refresh does NOT advance. The next step would then be chosen
      // on the counts as they stood before this down ran — which is how a path
      // finishes green over work it has not done. It stops here instead, says so,
      // and leaves the step's own "Next step" as the way on.
      toast.error(apiMessage(e))
    }
  }, [runSyncDown, onDone, t])

  /** Open a step, starting its job when the step IS a job. */
  const openAt = useCallback((s: PathStep) => {
    setActive(true)
    setOpenStep(s)
    // ⚠ Started from the click, never from an effect on `openStep`. A run kicked
    // off by an effect is a synchronous setState during render-commit — the
    // cascading-render write react-hooks/set-state-in-effect rejects — and it also
    // re-fires on every re-open. The user asked for this step; this is the ask.
    if (s === 'down1' || s === 'down2') void runDownStep(s)
  }, [runDownStep])

  /**
   * Footer "next step": the step `from` is finished — move the marker to
   * whatever comes after IT and open that.
   *
   * ⚠⚠ `from` is the calling dialog's own step, never `current`. A finished
   * sync-down has already moved the marker on by itself, and `resolveStep` then
   * slides it over an empty decide — so advancing from `current` advanced TWICE
   * and stepped over the push, silently, on every run with nothing to decide
   * (09.09.2026: two prod runs finished green with six members unpushed). Same
   * arithmetic at the far end skipped the group fix after the second down.
   */
  const advanceFrom = useCallback((from: PathStep, fresh?: GateCounts) => {
    // Finishing step 3 IS the push landing — the flag has to be true for this
    // decision, not one render later, or step 4 reads as unearned and is skipped.
    const justPushed = pushed || from === 'up'
    if (from === 'up') setPushed(true)
    const g: PathGates = { ...gates, ...fresh, pushed: justPushed }
    let nx = stepAfter(from, g)
    // The read-back down staged new decisions, or left a push it can carry, so
    // the path goes round again: decide → push → read-back → groups.
    if (from === 'down2' && (nx === 'decide' || nx === 'up')) {
      if (readbackLoops.current >= MAX_READBACK_LOOPS) {
        // Stop instead of a fourth lap — something is editing one side while the
        // path runs, and going round again will not out-run it. The open
        // decisions stay on the "Done" card with their own button.
        setReadbackCapped(true)
        nx = resolveStep('groups', g)
      } else {
        readbackLoops.current += 1
        // ⚠ The push this read-back answered for is now read back. Left true, a
        // decide that only ACCEPTS would still earn a second scrape of an export
        // that has not changed; a refusal re-earns it through step 3.
        setPushed(false)
        if (nx === 'decide') setDecideAfterPush(true)
      }
    }
    setStep(nx)
    if (nx === 'done') { setOpenStep(null); return }
    openAt(nx)
  }, [gates, openAt, pushed])

  /**
   * Step 3 with every offered row left out: no push, so no read-back is owed
   * by it — the path moves on as if the push were empty.
   */
  const skipPush = useCallback((ids: number[]) => {
    setLeftOut(ids)
    const nx = resolveStep('down2', { ...gates, pushLeftOut: ids.length })
    setStep(nx)
    if (nx === 'done') { setOpenStep(null); return }
    openAt(nx)
  }, [gates, openAt])

  /**
   * Re-read what the last group-fix commit actually wrote.
   *
   * ⚠ Read off GET /clubdesk-group-fix rather than handed over by the dialog:
   * the dialog's own "committed" signal is about the job finishing, and this
   * card has to say how many rows did NOT go through. Best-effort — a failed
   * read leaves the count unknown (null), which lists nothing rather than zero.
   */
  const loadGroupOutcome = useCallback(async () => {
    try {
      const s = await kscwApi<GroupFixOutcome>('/clubdesk-group-fix')
      if (alive.current) setGroupsUnwritten(groupRowsNotWritten(s))
    } catch {
      if (alive.current) setGroupsUnwritten(null)
    }
  }, [])

  /**
   * Open one step straight from the "Done" card, without "Run again".
   *
   * ⚠ "Run again" starts from a fresh sync down — two minutes of scraping a
   * register that step 1 or 4 loaded minutes ago — and that cost is what turned
   * 7 open decisions into a second full run on 20.10.2026. The step's own body
   * carries its own checks (the push previews before it commits, the group fix
   * previews before it writes), so opening it directly skips nothing.
   */
  const reopen = useCallback((s: 'decide' | 'up' | 'groups') => {
    // The operator chose to go round again — not the loop the cap guards.
    readbackLoops.current = 0
    setReadbackCapped(false)
    // ⚠ Any push of this run has already been read back by the time the Done card
    // shows (a push always earns step 4 before 'done'). Left true, a reopened
    // decide that only ACCEPTS resolved up → down2 and started another ~2-minute
    // ClubDesk scrape that could find nothing new — the same reason the read-back
    // loop in advanceFrom resets it. A refusal re-earns step 4 through step 3.
    setPushed(false)
    if (s === 'groups') { setGroupsCommitted(false); setGroupsUnwritten(null) }
    setStep(s)
    openAt(s)
  }, [openAt])

  /**
   * ⚠ A ref, and only for `runDownStep` → `advanceFrom`. The two call each other
   * (a finished down opens the next step; opening a down step runs it), and
   * naming `advanceFrom` in `runDownStep`'s deps would close that loop through
   * `useCallback` — every count change would rebuild both mid-run. The ref keeps
   * the hand-over pointed at the latest closure without the cycle.
   */
  const advanceRef = useRef(advanceFrom)
  // Written in an effect, never in the render body — a ref mutated during render
  // is the impure write the React lint rules reject.
  useEffect(() => { advanceRef.current = advanceFrom })

  const label = useMemo(() => ({
    down1: t('dhPathStep1'),
    // Says why step 2 reopened after the push — without it a path that walks
    // backwards reads as a path that broke.
    decide: decideAfterPush
      ? t('dhPathStep2AfterPush', { count: pendingProposals })
      : t('dhPathStep2', { count: pendingProposals }),
    up: pendingPush === 0 ? t('dhPathStep3Empty') : t('dhPathStep3'),
    // ⚠ Says WHY it is being stepped over rather than quietly ticking green: the
    // read-back down is mandatory after a push and pointless without one, and a
    // step that is skipped for a reason has to give the reason (the same shape
    // steps 3 and 5 already use).
    down2: pendingPush === 0 && !pushed ? t('dhPathStep4Empty') : t('dhPathStep4'),
    groups: fixableCount === 0 ? t('dhPathStep5Empty') : t('dhPathStep5', { count: fixableCount }),
    done: t('dhPathDone'),
  }), [t, pendingProposals, fixableCount, pendingPush, pushed, decideAfterPush])

  /** The step's one-line "what this does", shown under its title in the dialog. */
  const stepHint: Record<PathStep, string> = useMemo(() => ({
    down1: t('dhStepHintDown1'),
    decide: t('dhStepHintDecide'),
    up: t('dhStepHintUp'),
    down2: t('dhStepHintDown2'),
    groups: t('dhStepHintGroups'),
    done: '',
  }), [t])

  // ⚠ 'done' is deliberately not in STEPS, so indexOf would give -1 and render
  // every step as still-pending at the exact moment they are all complete.
  const stepIndex = current === 'done' ? STEPS.length : STEPS.indexOf(current)
  const blocked = current === 'decide' && pendingProposals > 0

  /**
   * What is still open — the "Done" card's lines, and what keeps a finished
   * step's tick from turning green.
   *
   * ⚠ Only counts that come back LIVE: pendingProposals from the server on every
   * refresh (not only while the decide dialog is mounted), pendingPush off the
   * push's own predicate, and the group rows off the last commit's result.
   * ⓘ The push count is only what /up carries; held-back rows (a would-be
   * duplicate, a blank risk, a deleted contact) stay in step 3's preview with
   * their reason. What the operator unticked is said as such.
   */
  const openWork = outstandingWork(
    { pendingProposals, pendingPush }, groupsCommitted ? groupsUnwritten : null, manualFix)
  // Both backward edges ran (stepAfter), so at Done anything open arrived after
  // the last hand-over, or was left out on purpose — unless the lap cap or the
  // group commit stopped short. Only those keep the old "still open" heading.
  // Rows no step clears are not "changed since", so they keep the "still open" heading.
  const doneSince = openWork.groups === 0 && openWork.manual === 0 && !readbackCapped
  const pushIsLeftOut = openWork.push > 0 && openWork.push <= leftOut.length
  const allClear = nothingLeft(openWork)
  // A commit landed but its rows could not be read back (yet, or at all): not
  // claimed as clear, not listed as open either — the plain "Done" it used to say.
  const groupsUnknown = groupsCommitted && groupsUnwritten === null
  // ⚠ A sync that FAILED since (the up dispatcher queues its own read-back down
  // after every committed push, registration auto-sync included) is not "nothing
  // left": the card stays neutral and shows the failure line below the summary,
  // never a green "Done" over it.
  const plainDone = allClear && (groupsUnknown || !!lock.message)
  const lastSyncSuffix = lock.lastSuccess
    ? ` · ${t('clubdeskLastSync', { time: formatDateTimeCompact(lock.lastSuccess) })}`
    : ''
  // The lock's own line — another job holding it, or the last sync failing. Shown
  // in BOTH branches of the card: dropping it from the Done card hid a background
  // read-back that failed while the page sat at "Done — nothing left to do".
  const lockLine = upHolding ? (
    <span className="text-amber-700 dark:text-amber-300">{t('clubdeskSyncBlockedByUp')}</span>
  ) : lock.message ? (
    // Explanation AND the raw line: a classifier that swallowed the
    // original would be a prettier version of the problem it exists to fix.
    <span className="text-red-600 dark:text-red-400">
      {t(SYNC_FAILURE_KEY[classifySyncFailure(lock.message)])}
      <span className="ml-1 break-words text-[11px] text-muted-foreground" title={lock.message}>
        {lock.message}
      </span>
    </span>
  ) : null
  const stepOpenCount: Partial<Record<PathStep, number>> = {
    decide: openWork.decisions, up: openWork.push, groups: openWork.groups,
  }

  // Path progress — where you are in the FIVE STEPS. Deliberately not the same
  // number as the running job's own percentage: when a job is running the card
  // shows that instead (below), because "the sync is 40% through" and "you are on
  // step 1 of 5" are different questions and only one of them was ever answered.
  const slice = 100 / STEPS.length
  const pathPct = Math.min(100, Math.round(stepIndex * slice + (running ? slice / 2 : 0)))

  // ⚠ "Step 5 of 5" is wrong at the end — the fifth step is finished, not open.
  const progressText = current === 'done'
    ? t('dhPathDone')
    : t('dhPathProgress', { step: stepIndex + 1, total: STEPS.length })

  // The "Do the next step" button must not fire into a held lock — that is the
  // 409 this whole panel exists to stop producing. Only the two sync-down steps
  // touch it directly; step 3 and step 5 open a review body that carries its own
  // block, so they stay clickable.
  const stepUsesLock = current === 'down1' || current === 'down2'
  const lockHeld = stepUsesLock && (foreignDown || upHolding)

  /** The sync-down job, in the shape every step dialog and the card render. */
  const downJob: JobProgress = {
    running: running || foreignDown,
    progress: lock.progress,
    // ⚠ A queued job has not STARTED — the host dispatcher is a once-a-minute cron,
    // so for up to 60 seconds there is nothing to report and the bar showed a
    // wordless "Starting…" that looked like a hang (asked as "so where do i see the
    // progress?", 08.09.2026). Waiting for a cron tick is a fact worth saying.
    phase: lock.phase || (lock.down === 'queued' ? t('dhJobQueued') : null),
    log: lock.log,
    error: lock.message
      ? `${t(SYNC_FAILURE_KEY[classifySyncFailure(lock.message)])} — ${lock.message}`
      : null,
    done: downDone && !running,
    elapsed: running ? elapsed : undefined,
  }
  /** Live in the card while THIS runner drives a down, or while any run holds the lock. */
  const cardJob = running || foreignDown ? downJob : null

  const isDownStep = openStep === 'down1' || openStep === 'down2'

  /**
   * The group backlog, shown while the path is idle (20.10.2026).
   *
   * Registrations that auto-sync to ClubDesk are created and linked with NO
   * group, and between 02.10 and 20.10.2026 that backlog reached 16 adds while
   * every Fix groups run skipped all of them — visible only inside step 5, which
   * nobody reaches without a reason to sync. Saying it on the card IS the reason.
   *
   * ⚠ Idle only: while a job runs the card shows that job, and the count is not
   * sent then anyway (the snapshot it reads is about to change). Hidden after a
   * group commit in this session, because the count reads the register as of the
   * last sync down and still holds what the commit just wrote — the Done card
   * reads the commit's own rows (`groupRowsNotWritten`) instead.
   */
  const groupBacklog = groupBacklogToShow({
    idle: !running && !foreignDown && !upHolding && !isBusy(lock.grp) && openStep === null,
    groupsCommitted,
    groupMissing: lock.groupMissing,
  })

  return (
    <div className="rounded-2xl border border-hairline bg-card shadow-card px-4 py-3">
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <h3 className="text-sm font-medium text-foreground">{t('dhPathTitle')}</h3>
          <p className="mt-0.5 text-xs text-muted-foreground">{t('dhPathHint')}</p>
        </div>
        {current === 'done' ? (
          <Button
            type="button" size="sm" variant="outline"
            onClick={() => {
              setStep('down1'); setActive(false); setDownDone(false)
              setGroupsCommitted(false); setPushed(false); setLeftOut([])
              readbackLoops.current = 0
              setReadbackCapped(false); setDecideAfterPush(false); setGroupsUnwritten(null)
            }}
            className="gap-1.5"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            {t('dhPathRestart')}
          </Button>
        ) : (
          <Button
            type="button" size="sm"
            variant={active ? 'default' : 'outline'}
            // ⚠ NOT disabled while `blocked` (20.10.2026): the decisions live in
            // the step dialog this button opens, so a disabled "Your turn" left
            // no way back to them once that dialog was closed — and the
            // read-back loop now lands on decide far more often.
            disabled={running || lockHeld}
            aria-busy={running}
            onClick={() => openAt(current)}
            className="gap-1.5"
          >
            {running || lockHeld
              ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              : <Check className="h-3.5 w-3.5" aria-hidden="true" />}
            {running
              ? t('dhPathRunning')
              : lockHeld
                ? t('dhPathLocked')
                : blocked ? t('dhPathWaiting') : t('dhPathNext')}
          </Button>
        )}
      </div>

      <ol className="mt-3 flex flex-col gap-1.5 sm:flex-row sm:flex-wrap sm:items-center sm:gap-3">
        {STEPS.map((s, i) => {
          const Icon = ICON[s]
          const done = i < stepIndex
          const isCurrent = i === stepIndex
          // ⚠ Passed is not the same as clear: a decide step behind the marker
          // with proposals still open is not green (20.10.2026 — the tick stayed
          // green over 7 new decisions the read-back had just staged).
          const passedOpen = done && (stepOpenCount[s] ?? 0) > 0
          return (
            <li
              key={s}
              aria-current={isCurrent ? 'step' : undefined}
              className={`flex min-h-11 items-center gap-1.5 text-xs sm:min-h-0 ${
                isCurrent
                  ? 'font-medium text-foreground'
                  : passedOpen
                    ? 'text-amber-700 dark:text-amber-300'
                    : done
                      ? 'text-green-600 dark:text-green-400'
                      : 'text-muted-foreground/80'
              }`}
            >
              {passedOpen
                ? <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                : done
                  ? <Check className="h-3.5 w-3.5" aria-hidden="true" />
                  : <Icon className="h-3.5 w-3.5" aria-hidden="true" />}
              <span>{label[s]}</span>
              {isCurrent && blocked && (
                <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-800 dark:bg-amber-950 dark:text-amber-300">
                  {t('dhPathYourTurn')}
                </span>
              )}
            </li>
          )
        })}
      </ol>

      {/* One bar, two jobs to answer for: while a ClubDesk run holds the lock the
          card shows THAT run's own progress and log (the same component the step
          dialog uses); otherwise it shows where you are in the path. */}
      <div className="mt-3">
        {cardJob ? (
          <SyncJobProgress {...cardJob} />
        ) : (
          <>
            <div
              className="h-1.5 overflow-hidden rounded-full bg-stone-200/80 dark:bg-muted"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={STEPS.length}
              aria-valuenow={stepIndex}
              aria-valuetext={progressText}
            >
              <div
                className={`h-full rounded-full transition-[width] duration-500 ${
                  current !== 'done' || plainDone
                    ? 'bg-stone-400 dark:bg-gray-500'
                    : allClear ? 'bg-green-500' : 'bg-amber-500'
                }`}
                style={{ width: `${pathPct}%` }}
              />
            </div>
            {readbackCapped && (
              <p className="mt-1.5 text-xs text-amber-700 dark:text-amber-300">
                {t('dhPathReadbackCapped', { count: MAX_READBACK_LOOPS })}
              </p>
            )}
            {/* ⚠⚠ The end of the path is a SUMMARY, not a word. A bare green
                "Done" stood over 7 open decisions and a group fix that wrote 0 of
                17 rows on 20.10.2026, and the only way back to either was "Run
                again" — a fresh ClubDesk scrape first. Green only when nothing is
                left; otherwise each open item opens its own step. */}
            {current === 'done' ? (
              <div className="mt-1.5 text-xs" aria-live="polite">
                {plainDone ? (
                  <p className="text-muted-foreground">{t('dhPathDone')}{lastSyncSuffix}</p>
                ) : allClear ? (
                  <p className="text-green-700 dark:text-green-400">
                    {t('dhPathDoneClear')}
                    <span className="text-muted-foreground">{lastSyncSuffix}</span>
                  </p>
                ) : (
                  <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 dark:border-amber-900 dark:bg-amber-950/40">
                    <p className="font-medium text-amber-900 dark:text-amber-200">{t(doneSince ? 'dhPathDoneSince' : 'dhPathDoneOpen')}</p>
                    <ul className="mt-1.5 flex flex-col gap-2">
                      {openWork.decisions > 0 && (
                        <li className="flex flex-col gap-1.5 sm:flex-row sm:items-center">
                          <span className="min-w-0 flex-1 text-amber-900 dark:text-amber-200">
                            {t('dhPathOpenDecisions', { count: openWork.decisions })}
                          </span>
                          <Button
                            type="button" size="sm" variant="outline" className="shrink-0 self-start gap-1.5 sm:self-auto"
                            disabled={running} onClick={() => reopen('decide')}
                          >
                            <ListChecks className="h-3.5 w-3.5" aria-hidden="true" />
                            {t('dhPathOpenDecide')}
                          </Button>
                        </li>
                      )}
                      {openWork.push > 0 && (
                        <li className="flex flex-col gap-1.5 sm:flex-row sm:items-center">
                          <span className="min-w-0 flex-1 text-amber-900 dark:text-amber-200">
                            {t(pushIsLeftOut ? 'dhPathOpenPushLeftOut' : 'dhPathOpenPush', { count: openWork.push })}
                          </span>
                          <Button
                            type="button" size="sm" variant="outline" className="shrink-0 self-start gap-1.5 sm:self-auto"
                            disabled={running} onClick={() => reopen('up')}
                          >
                            <ArrowUpFromLine className="h-3.5 w-3.5" aria-hidden="true" />
                            {t('dhPathOpenUp')}
                          </Button>
                        </li>
                      )}
                      {openWork.manual > 0 && (
                        <li className="text-amber-900 dark:text-amber-200">
                          {t('dhPathOpenManual', { count: openWork.manual })}
                        </li>
                      )}
                      {openWork.groups > 0 && (
                        <li className="flex flex-col gap-1.5 sm:flex-row sm:items-center">
                          <span className="min-w-0 flex-1 text-amber-900 dark:text-amber-200">
                            {t('dhPathOpenGroups', { count: openWork.groups })}
                          </span>
                          <Button
                            type="button" size="sm" variant="outline" className="shrink-0 self-start gap-1.5 sm:self-auto"
                            disabled={running} onClick={() => reopen('groups')}
                          >
                            <Wrench className="h-3.5 w-3.5" aria-hidden="true" />
                            {t('dhPathOpenGroupsAction')}
                          </Button>
                        </li>
                      )}
                    </ul>
                  </div>
                )}
                {lockLine && <p className="mt-1.5">{lockLine}</p>}
              </div>
            ) : (
              <p className="mt-1.5 text-xs" aria-live="polite">
                {lockLine ?? (
                  <span className="text-muted-foreground">
                    {progressText}
                    {lastSyncSuffix}
                  </span>
                )}
              </p>
            )}
            {groupBacklog > 0 && (
              <p className="mt-1 text-xs text-amber-700 dark:text-amber-300">
                {t('dhPathGroupBacklog', { count: groupBacklog })}
              </p>
            )}
          </>
        )}
      </div>

      {/* ── Step 1 / 4: the sync down, watched live ─────────────────────────── */}
      <ClubdeskStepDialog
        open={isDownStep}
        onOpenChange={(v) => { if (!v) setOpenStep(null) }}
        step={openStep === 'down2' ? 4 : 1}
        total={STEPS.length}
        title={openStep === 'down2' ? label.down2 : label.down1}
        description={openStep === 'down2' ? stepHint.down2 : stepHint.down1}
        icon={ArrowDownToLine}
        job={downJob}
      >
        <p className="text-xs text-muted-foreground">{t('dhStepCloseHint')}</p>
        <div className="flex flex-col gap-2 sm:flex-row sm:justify-end">
          <Button type="button" variant="outline" onClick={() => setOpenStep(null)}>
            {t('dhStepClose')}
          </Button>
          {!running && !downDone && (
            <Button
              type="button" variant="outline"
              onClick={() => { if (openStep === 'down1' || openStep === 'down2') void runDownStep(openStep) }}
              disabled={foreignDown || upHolding}
            >
              {t('dhPathRestart')}
            </Button>
          )}
          <Button
            type="button"
            onClick={() => { if (openStep === 'down1' || openStep === 'down2') advanceFrom(openStep) }}
            disabled={running || !downDone}
            className="gap-1.5"
          >
            <Check className="h-4 w-4" aria-hidden="true" />
            {t('dhStepNext')}
          </Button>
        </div>
      </ClubdeskStepDialog>

      {/* ── Step 2: the decision, which is a person reading a table ─────────── */}
      <ClubdeskStepDialog
        open={openStep === 'decide'}
        onOpenChange={(v) => { if (!v) setOpenStep(null) }}
        step={2}
        total={STEPS.length}
        title={label.decide}
        description={stepHint.decide}
        icon={ListChecks}
      >
        {decisions}
        <ClubdeskProposals
          embedded
          onDone={onRefresh}
          onCountChange={onProposalCountChange}
          reloadKey={proposalsReload}
        />
        <div className="flex flex-col gap-2 sm:flex-row sm:justify-end">
          <Button type="button" variant="outline" onClick={() => setOpenStep(null)}>
            {t('dhStepClose')}
          </Button>
          <Button
            type="button"
            onClick={async () => {
              setAdvancing(true)
              try {
                advanceFrom('decide', (await onDone?.()) || undefined)
              } catch (e) {
                toast.error(apiMessage(e))
              } finally {
                if (alive.current) setAdvancing(false)
              }
            }}
            disabled={pendingProposals > 0 || advancing}
            aria-busy={advancing}
            title={pendingProposals > 0 ? t('dhStepDecideFirst') : undefined}
            className="gap-1.5"
          >
            {advancing
              ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              : <Check className="h-4 w-4" aria-hidden="true" />}
            {t('dhStepNext')}
          </Button>
        </div>
      </ClubdeskStepDialog>

      {/* ── Steps 3 and 5: their own review bodies, this shell ──────────────── */}
      <ClubdeskSyncUpModal
        open={openStep === 'up'}
        onOpenChange={(v) => { if (!v) setOpenStep(null) }}
        step={3}
        total={STEPS.length}
        title={label.up}
        description={stepHint.up}
        // The push has landed; the counts it changed come back with it, so the
        // second sync-down starts on THIS run's numbers rather than the ones the
        // review was drawn from.
        onNext={(fresh) => advanceFrom('up', fresh)}
        // ⚠ Fires on the push itself, not on the hand-over: closing the receipt
        // instead of continuing must still leave step 4 owed.
        onPushed={(ids) => { setPushed(true); setLeftOut(ids) }}
        keepUnticked={leftOut}
        onSkip={skipPush}
        onDone={onDone}
      />
      <ClubdeskFixGroups
        open={openStep === 'groups'}
        onOpenChange={(v) => { if (!v) setOpenStep(null) }}
        step={5}
        total={STEPS.length}
        title={label.groups}
        description={stepHint.groups}
        available={fixAvailable}
        // The commit landed — and how many of its rows did NOT go through is
        // read straight back, so the "Done" card cannot round 0-of-17 up to done.
        onCommitted={() => { setGroupsCommitted(true); void loadGroupOutcome() }}
        onDone={onDone}
      />
    </div>
  )
}
