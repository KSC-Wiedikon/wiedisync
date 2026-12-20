import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Member, Team, LicenceType } from '../../../types'
import { memberDisplayName } from '../../../utils/relations'
import SearchableSelect from '@/components/ui/SearchableSelect'
import { Phone, Mail, Hand, ArrowRightLeft, Clock, Check, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import IconButton from '@/components/IconButton'
import { RowChip } from '@/components/ActivityRow'
import TeamSelect from '../../../components/TeamSelect'
import { formatDateTimeCompact } from '../../../utils/dateHelpers'
import { cn } from '@/lib/utils'
import { useConfirm } from '../../../components/ConfirmProvider'

/** Read-only duty box. The min-height already fits a default Button (44px /
 *  sm 36px + py-1.5 + border), so a box with Delegate / Self-assign is exactly
 *  as tall as its neighbour without one. */
const SLOT_BOX = 'flex min-h-[3.625rem] items-center gap-2 rounded-xl border border-hairline bg-surface-sunken px-3 py-1.5 sm:min-h-[3.125rem]'

interface AssignmentEditorProps {
  label: string
  requiredLicence?: LicenceType | LicenceType[]
  teamValue: string
  personValue: string
  members: Member[]
  teams: Team[]
  teamMemberIds: Map<string, Set<string>>
  /** Sport of this duty — scopes person-first team derivation to this sport. */
  sport: 'volleyball' | 'basketball'
  onTeamChange: (teamId: string) => void
  onPersonChange: (memberId: string) => void
  disabled: boolean
  showContact?: boolean
  selfAssignButton?: boolean
  onSelfAssign?: () => void
  /** Set of member IDs who are guests on any team */
  guestMemberIds?: Set<string>
  /** Whether the editor should show admin controls (dropdowns) */
  canEdit: boolean
  /** Whether the current user is the assigned member for this role */
  isCurrentUserAssigned?: boolean
  /** Callback to open delegation modal */
  onDelegate?: () => void
  /** Pending outgoing delegation target name */
  pendingDelegationName?: string
  /** Whether the game's duty is confirmed */
  dutyConfirmed?: boolean
  /** Who confirmed this duty + when (migration 123) — shown only when showConfirmedBy. */
  confirmedByName?: string | null
  confirmedAt?: string | null
  /** Admins only: reveal the "Confirmed by …" line. */
  showConfirmedBy?: boolean
  /** Callback to hide/collapse this assignment row */
  onHide?: () => void
  /** Hide the team dropdown (person-only) — for extra roles that share a duty
   *  team already chosen by another role (e.g. BB timekeeper/24s under the same
   *  duty team as the scorer). Person-first still works (derives + sets the team). */
  hideTeam?: boolean
  /** Several teams share this duty (basketball, migration 371): the person list
   *  is the union of their members and `teamValue` is ignored. Empty/undefined =
   *  the single-team behaviour. */
  teamPool?: string[]
  /** A seat without a duty team (the eScorer): any listed member may be picked,
   *  and picking one derives no team. */
  noTeam?: boolean
}

export default function AssignmentEditor({
  label,
  requiredLicence,
  teamValue,
  personValue,
  members,
  teams,
  teamMemberIds,
  sport,
  onTeamChange,
  onPersonChange,
  disabled,
  showContact,
  selfAssignButton,
  onSelfAssign,
  guestMemberIds,
  canEdit,
  isCurrentUserAssigned,
  onDelegate,
  pendingDelegationName,
  dutyConfirmed,
  confirmedByName,
  confirmedAt,
  showConfirmedBy,
  onHide,
  hideTeam,
  teamPool,
  noTeam,
}: AssignmentEditorProps) {
  const { t, i18n } = useTranslation('scorer')
  const confirm = useConfirm()

  // Person-first support: teams of THIS sport, and each member's sport teams —
  // so picking a person can auto-derive their duty team (ask if in several).
  const sportTeamIds = useMemo(
    () => new Set(teams.filter((tm) => tm.sport === sport).map((tm) => tm.id)),
    [teams, sport],
  )
  const memberSportTeams = useMemo(() => {
    const m = new Map<string, string[]>()
    for (const [teamId, set] of teamMemberIds) {
      if (!sportTeamIds.has(teamId)) continue
      for (const mid of set) {
        const arr = m.get(mid)
        if (arr) arr.push(teamId)
        else m.set(mid, [teamId])
      }
    }
    return m
  }, [teamMemberIds, sportTeamIds])

  // Members of any pooled team. Keyed on the joined ids — the caller builds a
  // fresh array every render.
  const poolKey = teamPool?.join(',') ?? ''
  const pooledMembers = useMemo(() => {
    if (!poolKey) return null
    const set = new Set<string>()
    for (const tid of poolKey.split(',')) for (const mid of teamMemberIds.get(tid) ?? []) set.add(mid)
    return set
  }, [poolKey, teamMemberIds])

  const filteredMembers = useMemo(() => {
    let list = members.filter((m) => m.kscw_membership_active && !guestMemberIds?.has(m.id))
    if (requiredLicence) {
      const licences = Array.isArray(requiredLicence) ? requiredLicence : [requiredLicence]
      list = list.filter((m) => licences.some((l) => m[l]))
    }
    if (pooledMembers) {
      // Shared duty → members of any of the teams.
      list = list.filter((m) => pooledMembers.has(m.id))
    } else if (teamValue) {
      // Team chosen → only that team's members.
      const teamMembers = teamMemberIds.get(teamValue)
      if (teamMembers) {
        list = list.filter((m) => teamMembers.has(m.id))
      }
    } else if (!noTeam) {
      // Person-first → any licence-eligible member who is in a team of this sport
      // (so their duty team can be derived on pick).
      list = list.filter((m) => memberSportTeams.has(m.id))
    }
    // Ensure the currently assigned person is always in the list
    if (personValue && !list.some((m) => m.id === personValue)) {
      const assigned = members.find((m) => m.id === personValue)
      if (assigned) list.push(assigned)
    }
    return list.sort((a, b) =>
      `${a.last_name} ${a.first_name}`.localeCompare(`${b.last_name} ${b.first_name}`, i18n.language),
    )
  }, [members, requiredLicence, pooledMembers, teamValue, teamMemberIds, memberSportTeams, personValue, guestMemberIds, i18n.language, noTeam])

  // Picking a person with no duty team yet auto-fills their team; if they're in
  // more than one team of this sport, ask which one covers this duty.
  const [teamPrompt, setTeamPrompt] = useState<{ memberId: string; teamIds: string[] } | null>(null)
  function handlePersonPick(memberId: string) {
    if (noTeam || teamValue || teamPool?.length || !memberId) { onPersonChange(memberId); return }
    const tids = memberSportTeams.get(memberId) ?? []
    if (tids.length === 1) { onTeamChange(tids[0]); onPersonChange(memberId) }
    else if (tids.length > 1) { setTeamPrompt({ memberId, teamIds: tids }) }
    else { onPersonChange(memberId) }
  }
  function resolveTeamPrompt(teamId: string) {
    if (!teamPrompt) return
    onTeamChange(teamId)
    onPersonChange(teamPrompt.memberId)
    setTeamPrompt(null)
  }
  const promptName = teamPrompt
    ? (() => { const m = members.find((x) => x.id === teamPrompt.memberId); return m ? memberDisplayName(m) : '' })()
    : ''

  const assignedPerson = useMemo(() => {
    if (!personValue) return null
    return members.find((m) => m.id === personValue) ?? null
  }, [members, personValue])

  const assignedName = assignedPerson
    ? memberDisplayName(assignedPerson)
    : ''

  async function handleRemove() {
    if (!(await confirm({
      message: t('removeAssignmentConfirm', { name: assignedName || '?' }),
      confirmLabel: t('removeAssignment'),
      danger: true,
    }))) return
    onPersonChange('')
  }

  const teamNameOf = (id: string) => teams.find((tm) => tm.id === id)?.name ?? ''
  // A shared duty names the pool team the assignee plays in, else all of them.
  const personPoolTeam = personValue ? teamPool?.find((tid) => teamMemberIds.get(tid)?.has(personValue)) : undefined
  const teamName = teamPool?.length
    ? (personPoolTeam ? teamNameOf(personPoolTeam) : teamPool.map(teamNameOf).filter(Boolean).join(' / '))
    : teamValue ? teamNameOf(teamValue) : ''

  return (
    <div className="space-y-1.5">
      {(label || onHide) && (
      <div className="flex min-h-8 items-center gap-2">
        <span className="min-w-0 break-words text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">{label}</span>
        {onHide && (
          <IconButton
            size="sm"
            label={t('hide')}
            onClick={onHide}
            className="-my-1 ml-auto text-muted-foreground/80 hover:text-muted-foreground"
          >
            <X />
          </IconButton>
        )}
      </div>
      )}

      {/* Admin view: full dropdowns */}
      {canEdit ? (
        <>
          {/* Stacked: duty team on top, person beneath it (two rows) so the two
              fields never read as one — the person dropdown is searchable. */}
          <div className="space-y-2">
            {!hideTeam && (
            <TeamSelect
              value={teamValue}
              onChange={(v) => {
                onTeamChange(v)
                // Keep the assigned person only if they're also in the new team;
                // switching to a team that doesn't include them resets the person.
                if (personValue) {
                  const newMembers = v ? teamMemberIds.get(v) : undefined
                  if (!newMembers || !newMembers.has(personValue)) onPersonChange('')
                }
              }}
              teams={teams}
              disabled={disabled}
              aria-label={`${label} – ${t('selectTeam')}`}
              placeholder={t('selectTeam')}
            />
            )}
            {/* Person is always pickable: with a team it lists that team's members;
                without one, any licence-eligible member of this sport — picking
                then auto-fills their duty team (asking if they're in several). */}
            <div className="flex items-start gap-2">
              <div className="min-w-0 flex-1">
                <SearchableSelect
                  value={personValue}
                  onChange={handlePersonPick}
                  disabled={disabled}
                  options={filteredMembers.map((m) => ({ value: m.id, label: memberDisplayName(m) }))}
                  placeholder={t('selectPerson')}
                  triggerClassName={personValue ? 'border-green-400 bg-green-50 dark:border-green-700 dark:bg-green-900/25' : undefined}
                />
              </div>
              {/* Clear the seat. Without it a wrong pick could only be swapped
                  for another person, never undone (Leo, BB Herren 1, 08.11.2026). */}
              {personValue && !disabled && (
                <IconButton
                  variant="outline"
                  label={t('removeAssignment')}
                  onClick={() => { void handleRemove() }}
                  className="shrink-0 text-muted-foreground hover:text-red-600 dark:hover:text-red-400"
                >
                  <X />
                </IconButton>
              )}
              {personValue && onDelegate && !disabled && (
                <IconButton
                  variant="outline"
                  label={t('delegate')}
                  onClick={onDelegate}
                  className="shrink-0 border-brand-300 bg-brand-50 text-brand-700 hover:bg-brand-100 hover:text-brand-800 dark:border-brand-500 dark:bg-brand-900/40 dark:text-brand-200 dark:hover:bg-brand-800"
                >
                  <ArrowRightLeft />
                </IconButton>
              )}
            </div>
          </div>
        </>
      ) : (
        /* Regular user view: read-only with action buttons */
        <>
          {/* Person row: the name is the primary text and WRAPS; the team is a
              chip beside it; the one action (Delegate / Self-assign) is
              shrink-0 at the standard height, so a long name never pushes it
              off a phone. Only one of the two can show at a time. */}
          {personValue ? (
            <div className={SLOT_BOX}>
              <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
                {teamName && <RowChip wrap>{teamName}</RowChip>}
                <span className="inline-flex min-w-0 items-center gap-1.5 break-words text-sm font-medium leading-snug text-foreground">
                  <span className="min-w-0 break-words">{assignedName}</span>
                  {dutyConfirmed && (
                    <Check className="h-3.5 w-3.5 shrink-0 text-green-600 dark:text-green-400" aria-hidden />
                  )}
                </span>
              </div>
              {isCurrentUserAssigned && onDelegate && (
                <Button type="button" onClick={onDelegate} icon={<ArrowRightLeft aria-hidden />} className="shrink-0">
                  {t('delegate')}
                </Button>
              )}
            </div>
          ) : (
            <div className={cn(SLOT_BOX, 'text-sm')}>
              <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
                {teamName && <RowChip wrap>{teamName}</RowChip>}
                <span className="text-muted-foreground">{t('unassigned')}</span>
              </div>
              {selfAssignButton && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={onSelfAssign}
                  icon={<Hand aria-hidden />}
                  className="shrink-0 border-green-300 bg-green-50 text-green-700 hover:bg-green-100 hover:text-green-800 dark:border-green-800 dark:bg-green-900/20 dark:text-green-400 dark:hover:bg-green-900/40 dark:hover:text-green-300"
                >
                  {t('selfAssign')}
                </Button>
              )}
            </div>
          )}
        </>
      )}

      {/* Pending delegation indicator */}
      {pendingDelegationName && (
        <div className="flex items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-300">
          <Clock className="h-3.5 w-3.5" />
          {t('delegatePendingOutgoing', { name: pendingDelegationName })}
        </div>
      )}

      {/* Contact info */}
      {showContact && assignedPerson && ((!assignedPerson.hide_phone && assignedPerson.phone) || (!assignedPerson.hide_email && assignedPerson.email)) && (
        <div className="flex flex-wrap gap-x-4 gap-y-1 rounded-xl border border-hairline bg-surface-sunken px-3 py-2 text-xs text-muted-foreground">
          {!assignedPerson.hide_phone && assignedPerson.phone && (
            <a href={`tel:${assignedPerson.phone}`} className="flex items-center gap-1.5 transition-colors hover:text-primary dark:hover:text-brand-300">
              <Phone className="h-3 w-3" />
              {assignedPerson.phone}
            </a>
          )}
          {!assignedPerson.hide_email && assignedPerson.email && (
            <a href={`mailto:${assignedPerson.email}`} className="flex items-center gap-1.5 transition-colors hover:text-primary dark:hover:text-brand-300">
              <Mail className="h-3 w-3" />
              {assignedPerson.email}
            </a>
          )}
        </div>
      )}

      {/* Who took this duty + when — admins only (migration 123) */}
      {showConfirmedBy && assignedPerson && (confirmedByName || confirmedAt) && (
        <p className="text-xs text-muted-foreground/80">
          {t('confirmedBy')}: {[confirmedByName, confirmedAt ? formatDateTimeCompact(confirmedAt) : null].filter(Boolean).join(' · ')}
        </p>
      )}

      {/* Multi-team picker: the chosen person is in >1 team of this sport — ask
          which one is the duty team for this game. */}
      {teamPrompt && (
        <div role="dialog" aria-modal="true" aria-label={t('pickDutyTeamTitle')} className="fixed inset-0 z-50 flex items-center justify-center bg-stone-900/60 backdrop-blur-sm dark:bg-black/70" onClick={() => setTeamPrompt(null)}>
          <div className="mx-4 w-full max-w-sm rounded-xl border border-hairline bg-card p-5 shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-lg font-bold tracking-tight text-foreground">{t('pickDutyTeamTitle')}</h3>
            <p className="mt-1.5 text-sm text-muted-foreground">{t('pickDutyTeamBody', { name: promptName })}</p>
            <div className="mt-4 flex flex-wrap gap-2">
              {teamPrompt.teamIds.map((tid) => (
                <Button
                  key={tid}
                  type="button"
                  variant="outline"
                  onClick={() => resolveTeamPrompt(tid)}
                >
                  {teams.find((tm) => tm.id === tid)?.name ?? tid}
                </Button>
              ))}
            </div>
            <div className="mt-4 flex justify-end">
              <Button type="button" variant="ghost" onClick={() => setTeamPrompt(null)}>
                {t('cancelAction')}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
