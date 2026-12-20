// Overview tab of /admin/scorer-assign: one row per duty SPOT (game × role)
// showing the assigned duty team and the person who signed up for it.
//
// ⚠ This reads the SAVED games, not the planner's draft — "signed up" only ever
// exists in the database (members claim duties on /scorer after roll-out). A
// draft that hasn't been rolled out is deliberately invisible here.

import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Download } from 'lucide-react'
import type { Game, Member, Team } from '../../../types'
import { memberDisplayName } from '../../../utils/relations'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../../../components/ui/table'
import TeamChip from '../../../components/TeamChip'
import { formatDateCompact, formatTime, todayLocal } from '../../../utils/dateHelpers'
import { buildDutySpots, weekdayShort, type DutyRole, type DutySpot } from '../lib/dutySpots'
import { buildOverviewXlsx, buildTeamColors, downloadBytes, XLSX_MIME, type XlsxOverviewRow, type XlsxOverviewLabels } from '../lib/assignmentExport'
import { maybeReloadOnStaleChunk } from '../../../lib/chunkReload'

interface DutyOverviewProps {
  /** Season home games of the active sport (saved state, cancelled excluded). */
  games: Game[]
  teams: Team[]
  members: Member[]
  hallNameById: Map<string, string>
  sport: 'volleyball' | 'basketball'
  season: string
}

export default function DutyOverview({ games, teams, members, hallNameById, sport, season }: DutyOverviewProps) {
  const { t, i18n } = useTranslation('scorerAssign')
  // Exports are ALWAYS English, whatever the UI language (app-wide convention).
  const tEn = useMemo(() => i18n.getFixedT('en', 'scorerAssign'), [i18n])

  const [onlyEmpty, setOnlyEmpty] = useState(false)
  const [showPast, setShowPast] = useState(false)
  const [downloading, setDownloading] = useState(false)

  const today = useMemo(() => todayLocal(), [])

  const teamNameById = useMemo(() => {
    const m = new Map<string, string>()
    for (const tm of teams) m.set(String(tm.id), tm.name)
    return m
  }, [teams])
  const memberNameById = useMemo(() => {
    const m = new Map<string, string>()
    for (const mb of members) m.set(String(mb.id), memberDisplayName(mb))
    return m
  }, [members])

  // All spots in scope (date filter applied) — the denominator of the counts.
  const spots = useMemo(() => {
    const inScope = showPast ? games : games.filter((g) => g.date >= today)
    return buildDutySpots(inScope, sport, teamNameById, memberNameById)
  }, [games, showPast, today, sport, teamNameById, memberNameById])

  // The ONE open-gap test. A cup on-call slot has no member either, but it is a
  // free slot by design — counting it would report a duty nobody owes as unfilled.
  const isOpenSpot = (s: DutySpot) => !s.onCall && !s.memberId

  const openCount = useMemo(() => spots.filter(isOpenSpot).length, [spots])
  const visible = useMemo(() => (onlyEmpty ? spots.filter(isOpenSpot) : spots), [spots, onlyEmpty])

  // An e-scored game says so on its scorer spot.
  const eScored = (s: DutySpot) => !!s.game.escoring && !!s.memberId && (s.role === 'scorer' || s.role === 'scorer_scoreboard')
  const roleLabel = (tr: typeof t, role: DutyRole): string => {
    switch (role) {
      case 'scorer': return tr('autoScorer')
      case 'scoreboard': return tr('autoTaefeler')
      case 'scorer_scoreboard': return tr('combinedCount')
      case 'referee': return tr('refereeCount')
      case 'cup_on_call': return tr('cupOnCall')
      case 'bb_scorer': return tr('bbScorer')
      case 'bb_timekeeper': return tr('bbTimekeeper')
      default: return tr('bb24sOfficial')
    }
  }

  // The person cell: their name, "Unknown member" when the id no longer resolves
  // (they left the club — still FILLED), or the open-slot marker.
  const personLabel = (tr: typeof t, s: DutySpot): string =>
    s.memberId ? (s.memberName ?? tr('overviewUnknownMember'))
      : s.onCall ? tr('overviewNobodySummoned')
        : tr('overviewOpen')

  async function handleDownload() {
    setDownloading(true)
    try {
      const rows: XlsxOverviewRow[] = visible.map((s) => ({
        gameNo: s.game.game_id ?? '',
        weekday: weekdayShort(s.game.date),
        date: formatDateCompact(s.game.date),
        time: s.game.time ? formatTime(s.game.time) : '',
        hall: hallNameById.get(String(s.game.hall)) ?? '',
        home: s.game.home_team ?? '',
        away: s.game.away_team ?? '',
        league: s.game.league ?? '',
        role: roleLabel(tEn, s.role) + (eScored(s) ? ' (eScoresheet)' : ''),
        dutyTeam: s.teamName,
        person: personLabel(tEn, s),
        status: s.onCall ? tEn('cupOnCall') : s.memberId ? tEn('overviewFilled') : tEn('overviewOpen'),
        open: isOpenSpot(s),
      }))
      const L: XlsxOverviewLabels = {
        sheet: tEn('overviewSheet'),
        gameNo: tEn('gameNo'), weekday: tEn('weekday'), date: tEn('date'), time: tEn('time'),
        hall: tEn('hall'), home: tEn('home'), away: tEn('away'), league: tEn('league'),
        role: tEn('overviewRole'), dutyTeam: tEn('autoDutyTeam'), person: tEn('overviewPerson'),
        status: tEn('overviewStatus'),
      }
      const bytes = await buildOverviewXlsx(rows, buildTeamColors(teams.map((tm) => tm.name)), L)
      const scope = onlyEmpty ? '_open' : ''
      downloadBytes(bytes, XLSX_MIME, `kscw_duty_overview_${sport === 'volleyball' ? 'vb' : 'bb'}${scope}_${season.replace('/', '-')}.xlsx`)
    } catch (err) {
      // exceljs is a lazy chunk — after a deploy its hash rotates and a stale tab
      // imports a file that no longer exists. Reload once instead of showing a
      // bogus "export failed" (same recovery as every other lazy export).
      if (maybeReloadOnStaleChunk(err)) return
      toast.error(t('overviewDownloadError'))
    } finally {
      setDownloading(false)
    }
  }

  return (
    <div className="mt-4">
      <div className="flex flex-wrap items-center gap-4">
        <label className="flex min-h-9 cursor-pointer sm:min-h-8 items-center gap-2 text-sm text-foreground/85">
          <Checkbox checked={onlyEmpty} onCheckedChange={(v) => setOnlyEmpty(v === true)} />
          {t('overviewOnlyEmpty')}
        </label>
        <label className="flex min-h-9 cursor-pointer sm:min-h-8 items-center gap-2 text-sm text-foreground/85">
          <Checkbox checked={showPast} onCheckedChange={(v) => setShowPast(v === true)} />
          {t('overviewShowPast')}
        </label>
        <Button
          size="sm"
          variant="outline"
          onClick={handleDownload}
          loading={downloading}
          disabled={visible.length === 0}
          icon={<Download className="h-4 w-4" />}
        >
          {t('downloadXlsx')}
        </Button>
        <span className={`text-sm ${openCount ? 'font-medium text-amber-600 dark:text-amber-400' : 'text-green-600 dark:text-green-400'}`}>
          {t('overviewCounts', { open: openCount, total: spots.length })}
        </span>
      </div>

      {visible.length === 0 ? (
        <div className="mt-8 py-12 text-center text-muted-foreground">
          <p>{spots.length === 0 ? t('overviewEmpty') : t('overviewAllFilled')}</p>
        </div>
      ) : (
        <div className="mt-4 overflow-x-auto rounded-2xl border border-hairline bg-card shadow-card">
          <Table className="w-full text-left text-sm">
            <TableHeader>
              <TableRow className="border-b border-border text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                <TableHead className="px-2 py-2">{t('date')}</TableHead>
                {/* Phones fold the matchup into the date cell — three columns
                    (when · what · who) is all that fits without side-scrolling
                    the two that matter. */}
                <TableHead className="hidden px-2 py-2 sm:table-cell">{t('overviewGame')}</TableHead>
                <TableHead className="hidden px-2 py-2 lg:table-cell">{t('league')}</TableHead>
                <TableHead className="hidden px-2 py-2 md:table-cell">{t('hall')}</TableHead>
                <TableHead className="px-2 py-2">{t('overviewRole')}</TableHead>
                {/* On a phone the team chip rides along in the Duty cell — the two
                    columns that must never scroll out of view are the duty and
                    who is on it. */}
                <TableHead className="hidden px-2 py-2 sm:table-cell">{t('autoDutyTeam')}</TableHead>
                <TableHead className="px-2 py-2">{t('overviewPerson')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {visible.map((s) => {
                const isOpen = isOpenSpot(s)
                return (
                  <TableRow
                    key={`${s.game.id}-${s.role}`}
                    // Blue, not red — same signal the plan tab gives a cup row.
                    className={`border-b border-border/60 ${
                      s.onCall ? 'bg-blue-50/50 dark:bg-blue-900/10' : isOpen ? 'bg-red-50 dark:bg-red-900/10' : ''
                    }`}
                  >
                    <TableCell className="px-2 py-2 align-top text-foreground/85 whitespace-normal">
                      <div className="whitespace-nowrap tabular-nums"><span className="text-muted-foreground/80">{weekdayShort(s.game.date)}</span> {formatDateCompact(s.game.date)}</div>
                      <div className="text-xs text-muted-foreground">{s.game.time ? formatTime(s.game.time) : ''}</div>
                      <div className="mt-1 break-words text-xs text-muted-foreground sm:hidden">
                        <div className="font-medium text-foreground">{s.game.home_team}</div>
                        <div>{s.game.away_team}</div>
                      </div>
                    </TableCell>
                    <TableCell className="hidden px-2 py-2 align-top whitespace-normal break-words sm:table-cell">
                      <div className="font-medium text-foreground">{s.game.home_team}</div>
                      <div className="text-xs text-muted-foreground">{s.game.away_team}</div>
                    </TableCell>
                    <TableCell className="hidden px-2 py-2 align-top text-muted-foreground lg:table-cell">
                      <span className="rounded bg-muted px-1.5 py-0.5 text-xs">{s.game.league}</span>
                    </TableCell>
                    <TableCell className="hidden whitespace-normal break-words px-2 py-2 align-top text-muted-foreground md:table-cell">
                      {hallNameById.get(String(s.game.hall)) ?? ''}
                    </TableCell>
                    <TableCell className="whitespace-normal break-words px-2 py-2 align-top text-muted-foreground">
                      {roleLabel(t, s.role)}{eScored(s) && ' (eScoresheet)'}
                      {s.teamName && <div className="mt-1 sm:hidden"><TeamChip team={s.teamName} size="sm" /></div>}
                    </TableCell>
                    <TableCell className="hidden px-2 py-2 align-top sm:table-cell">
                      {s.teamName ? <TeamChip team={s.teamName} size="sm" /> : <span className="text-muted-foreground/80">—</span>}
                    </TableCell>
                    <TableCell className={`whitespace-normal break-words px-2 py-2 align-top ${
                      s.onCall ? 'text-muted-foreground'
                        : isOpen ? 'font-medium text-red-600 dark:text-red-400'
                          : 'text-foreground'
                    }`}>
                      {personLabel(t, s)}
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  )
}
