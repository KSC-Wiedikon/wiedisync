export default {
  title: 'Calendar',

  // View options
  viewHall: 'Hall',
  viewWeek: 'Week',
  viewMonth: 'Calendar',
  prevDays: 'Previous days',
  nextDays: 'Next days',
  viewSchedule: 'Schedule',
  viewList: 'List',

  // Subtitles
  subtitleHall: 'Hall occupancy plan',

  // Filter modal
  clubWideHint: 'Also show the games of all KSCW teams, and their club events',
  followTeams: 'Follow other teams',
  followTeamsHint: 'Adds their games to your calendar on this device',
  followTeamsAdd: 'Add a team',
  filterTitle: 'Filter',
  filterCategories: 'Categories',
  showHiddenAbsences: 'Show unavailabilities & non-blocking absences',

  // Filter groups
  filterGroupGames: 'Games',
  filterGroupActivities: 'Activities',
  filterGroupVenue: 'Venue',
  filterGroupOther: 'Other',

  // Source filters
  sourceGames: 'Games',
  sourceTrainings: 'Trainings',
  sourceClosures: 'Closures',
  sourceEvents: 'Events',

  // Game type filters
  gameTypeHome: 'Home games',
  gameTypeAway: 'Away games',
  sourceHallHW: 'Halle HW',
  sourceAbsences: 'Absences',
  sourceBirthdays: 'Birthdays',

  // Type labels
  typeGame: 'Game',
  typeTraining: 'Training',
  typeClosure: 'Hall closure',
  typeEvent: 'Event',
  typeHall: 'Hall booking',
  typeAbsence: 'Absence',
  typeBirthday: 'Birthday',
  turnsLabel: 'Turns',

  // Other
  noEntries: 'No entries found',
  weekLabel: 'CW {{week}}: {{start}} – {{end}}',
  exportICal: 'Export iCal',
  subscribeICal: 'Subscribe',

  // iCal modal
  icalSubscribeTitle: 'Subscribe to calendar',
  icalDownloadTitle: 'Export calendar',
  icalFilterLabel: 'What do you want to subscribe to?',
  icalTeamFilter: 'Filter by team',
  icalTeamHint: 'Empty = all teams',
  icalScopeMine: 'My calendar',
  icalScopeMineHint: 'Your teams, call-ups and duties',
  icalScopeTeams: 'Choose teams',
  icalScopeTeamsHint: 'Only the teams you pick',
  icalMinePrivacyHint: 'Personal link: keep it private.',
  icalGenerateLink: 'Generate subscription link',
  icalLinkReadyLabel: 'Subscription link (copy into your calendar app):',
  icalCopyLink: 'Copy',
  icalLinkCopied: 'Copied!',
  icalCopyFailed: 'Could not copy. Select the link and copy it by hand',
  icalOpenInApp: 'Or open directly in your calendar app',
  icalSubscribeHint:
    'Google: Other calendars → From URL. Apple: File → New Calendar Subscription.',
  // Table columns
  colType: 'Type',
  colTitle: 'Title',
  colTime: 'Time',
  colLocation: 'Location',
  colTeams: 'Teams',

  // Scorer duties (personal)
  sourceScorerDuty: 'My duties',
  typeScorerDuty: 'Scoring duty',
  icalDutiesTitle: 'Your scoring duties',
  icalDutiesGenerate: 'Generate my duties link',
  icalDutiesIncludedHint: 'Your duties are always included.',
  icalDutiesPrivacyHint: 'Personal link: keep it private.',
  icalDutiesError: 'Could not create your personal link.',

  // Entry detail modal + grid overlays
  coach: 'Coach',
  cancelled: 'Cancelled',
  cancelledGameDay: 'Cancelled (game day)',
  moreCount: '+{{count}} more',
  absentCount: '{{count}} absent',
  eventTypeClub: 'Club',
  eventTypeSocial: 'Social',
  eventTypeMeeting: 'Meeting',
  eventTypeTournament: 'Tournament',
  eventTypeTrainingWeekend: 'Trainingsweekend',
  eventTypeFriendly: 'Friendly game',
  eventTypeOther: 'Other',
} as const
