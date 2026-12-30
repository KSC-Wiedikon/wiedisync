export default {
  title: 'Absences',

  // Tabs
  tabMyAbsences: 'My absences',
  tabTeamAbsences: 'Team absences',

  // Actions
  newAbsence: 'New absence',
  newAbsenceForMember: 'New absence for member',
  newWeeklyForMember: 'New weekly for member',

  // Form
  member: 'Member',
  startDate: 'From',
  endDate: 'To',
  reason: 'Reason',
  detailsOptional: 'Details (optional)',
  detailsPlaceholder: 'Additional information...',
  affects: 'Affects',

  // Reason options
  reasonInjury: 'Injury',
  reasonVacation: 'Vacation',
  reasonWork: 'Work',
  reasonPersonal: 'Personal',
  reasonOther: 'Other',
  weeklyUnavailability: 'Weekly unavailability',

  // Affects options
  affectsTrainings: 'Trainings',
  affectsGames: 'Games',
  affectsEvents: 'Events',
  affectsAll: 'All',

  // Validation
  startDateRequired: 'Start date is required',
  endDateRequired: 'End date is required',
  endAfterStart: 'End date must be after start date',
  reasonRequired: 'Please select a reason',
  memberRequired: 'Please select a member',
  pickerStaffCoach: 'Coach',
  pickerStaffTeamResponsible: 'Team responsible',
  errorSaving: 'Error saving absence',

  // Modal titles
  newAbsenceTitle: 'New absence',
  editAbsenceTitle: 'Edit absence',

  // Delete dialog
  deleteTitle: 'Delete absence',

  // Empty states
  noAbsences: 'No absences',
  noAbsencesDescription: 'No absences found.',
  noUpcomingAbsences: 'No upcoming absences.',
  showOlderAbsences: 'Show older absences ({{count}})',
  noTeamAbsences: 'No absences',

  // Team absence view
  fromTo: 'From',
  until: 'To',

  // Import
  importAbsences: 'Import',
  importTitle: 'Import absences',
  importDescription: 'CSV or Excel',
  importDownloadTemplate: 'Download template',
  importPreview: 'Preview',
  importValidRows: '{{valid}} valid of {{total}}',
  importButton: 'Import ({{count}})',
  importSuccess: '{{count}} absences imported',
  importPartialSuccess: '{{created}} imported, {{failed}} failed',
  importNoValidRows: 'No valid rows found',
  importInvalidReason: 'Invalid reason: "{{value}}"',
  importInvalidDate: 'Invalid date format',
  importParseError: 'Could not read file',

  // Indefinite
  indefinite: 'Indefinite',
  indefiniteHint: 'no end date',
  untilShort: 'until {{date}}',

  // Blocking (game-scheduling relevance)
  blocking: 'Blocks game scheduling',
  blockingHint: 'Off: games can still be scheduled on these dates',

  // Weekly unavailability
  tabWeeklyUnavailability: 'Weekly unavailability',
  newWeekly: 'New weekly',
  newWeeklyTitle: 'New weekly unavailability',
  editWeeklyTitle: 'Edit weekly unavailability',
  daysOfWeek: 'Days of week',
  noteOptional: 'Note (optional)',
  editedByStaffOn: 'Edited by team staff on {{at}}',
  editedByCoachOn: 'Edited by coach ({{name}}) on {{at}}',
  editedByTeamResponsibleOn: 'Edited by team responsible ({{name}}) on {{at}}',
  editedByAdminOn: 'Edited by admin ({{name}}) on {{at}}',
  detailsOnBehalfPlaceholder: 'Why are you logging this on behalf of the player?',
  noteOnBehalfHint: 'The player sees this note.',
  notePlaceholder: 'Additional information...',
  atLeastOneDay: 'Select at least one day',
  noWeeklyAbsences: 'No weekly unavailabilities',
  deleteWeeklyTitle: 'Delete weekly unavailability',

  // Day abbreviations
  dayMon: 'Mon',
  dayTue: 'Tue',
  dayWed: 'Wed',
  dayThu: 'Thu',
  dayFri: 'Fri',
  daySat: 'Sat',
  daySun: 'Sun',
  // Table columns
  colReason: 'Reason',
  colWhen: 'When',
  colAffects: 'Affects',
  colMember: 'Member',
  colDays: 'Days',
  // 2-axis toggle
  viewAbsences: 'Absences',
  viewUnavailabilities: 'Unavailabilities',
  scopeMine: 'Mine',
  scopeTeam: 'Team',
  noTeamWeeklies: 'No team weekly unavailabilities',
  // Member filter
  filterByMember: 'Filter by member',
  allMembers: 'All members',
  membersSelected: '{{count}} of {{total}} members',
  selectAllMembers: 'Select all',
  deselectAllMembers: 'Deselect all',
  noMembersMatchFilter: 'No members match the current filter.',
  // Calendar day-detail (overflow modal) status labels
  absent: 'Absent',
  unavailable: 'Unavailable',
  absentUnavailable: 'Absent / Unavailable',
  // Calendar filter toggles (flipping one ON hides that category)
  hideUnavailabilities: 'Hide unavailabilities',
  hideNonBlocking: 'Hide non-blocking absences',
  // Badge shown next to an absence whose blocking flag is off
  nonBlocking: 'Non-blocking',
  // Duration shown next to an absence's date range (inclusive of both ends)
  dayCount_one: '{{count}} day',
  dayCount_other: '{{count}} days',
  // Calendar closure label (generic "Halle geschlossen" closures)
  hallClosed: 'Hall closed',
  // Team blocking (migration 085) — coach/TR scheduling blackouts
  teamBlocks: 'Team blocks',
  addTeamBlock: 'Add team block',
  noTeamBlocks: 'No upcoming team blocks.',
  teamBlocking: 'Team blocking',
  teamBlockTitle: 'New team block',
  teamBlockHint: 'No home or away games on these dates',
  blockTeam: 'Team',
  blockTeamRequired: 'Please select a team',
  blockReason: 'Reason (optional)',
  blockReasonPlaceholder: 'e.g. Exam period, tournament prep',
  deleteTeamBlockTitle: 'Delete team block',
} as const
