export default {
  /** Migration 354: trainings_hall_slot_date_uq rejected a concurrent create. */
  duplicateSlotDate: 'There is already a training in this slot on that date. Please refresh.',
  title: 'Trainings',

  // Tabs
  tabTrainings: 'Trainings',
  tabCoachDashboard: 'Coach dashboard',

  // Training card
  attendance: 'Attendance',
  cancelled: 'Cancelled',

  // Attendance sheet
  attendanceTitle: 'Attendance: {{date}}',
  attendanceTitleShort: 'Attendance',
  noPlayers: 'No players',

  // Coach dashboard
  seasonLabel: 'Season',
  rangeFromLabel: 'From',
  rangeToLabel: 'To',
  resetRange: 'Reset to defaults',
  rangeInvalid: '"From" must be on or before "To"',
  noDataAvailable: 'No data available',
  noDataDescription: 'No attendance data to display.',

  // Table headers
  playerCol: 'Player',
  numberCol: '#',
  trainingsCol: 'Trainings',
  presentCol: 'Present',
  absentCol: 'Absent',
  rateCol: 'Rate',
  trendCol: 'Trend',

  // Filter
  showPast: 'Show older trainings',
  hidePast: 'Hide older trainings',

  // Empty states
  noTrainings: 'No trainings',
  noTrainingsDescription: 'No trainings found for the selected filters.',

  // CRUD
  newTraining: 'New training',
  newSingleTraining: 'Single training',
  newRecurringTraining: 'Recurring trainings',
  editTraining: 'Edit training',
  deleteTraining: 'Delete training',
  deleteConfirm: 'Delete this training?',
  cancelTraining: 'Cancel training',
  trainingCancelled: 'Training cancelled',
  cancelReason: 'Cancellation reason',

  // Recurring
  recurringTitle: 'Generate recurring trainings',
  selectSlot: 'Select hall slot',
  dateRange: 'Date range',
  generatePreview: 'Preview dates',
  generate: 'Generate',
  trainingsGenerated: '{{count}} trainings generated',
  trainingsSkipped: '{{count}} skipped (already existed)',
  respondBy: 'Respond by',
  respondByHint: 'Reminder 1 day before',
  respondByTime: 'Deadline time',
  respondByHours: 'hours',
  respondByDays: 'days',
  respondByWeeks: 'weeks',
  respondByMonths: 'months',
  respondByBefore: 'before',
  participation: 'Participation',
  minParticipants: 'Min. participants',
  maxParticipants: 'Max. participants',
  maxParticipantsHint: 'Then the waiting list starts.',
  untilSeasonEnd: 'Indefinitely',
  slotFrom: 'from',
  slotUntil: 'until',

  // Recurring edit
  editRecurringTitle: 'Edit recurring training',
  editRecurringDescription: 'What do you want to edit?',
  editThisOnly: 'This training only',
  editSameDay: 'All trainings on the same weekday',
  editAllRecurring: 'All recurring trainings',
  cancelEdit: 'Cancel',

  // Slot mode
  slotDetected: 'Hall slot detected',
  claimedSlot: 'Claimed slot',
  regularSlot: 'Regular slot',
  noSlotForDay: 'No hall slot for this day',
  useSlot: 'Use hall slot',
  enterManually: 'Enter manually',
  slotModeAuto: 'Auto hall slot',
  slotModeManual: 'Manual',
  autoCancelOnMin: 'Auto-cancel',
  autoCancelOnMinHint: 'At the deadline, if below the minimum',
  excludedGuestLevels: 'Excluded guests',
  excludedGuestLevelsHint: 'They can\'t sign up.',
  excludeAllGuests: 'All guests',
  guestExcluded: 'Your guest tier is excluded from this training',
  autoConfirmRsvp: 'Auto-confirm RSVP',
  autoConfirmRsvpHint: 'Team default: {{default}}',
  useTeamDefault: 'Use team default',
  on: 'On',
  off: 'Off',
  isTrialTraining: 'Trial training (Probetraining)',
  isTrialTrainingHint: 'Shown on the public team page',
  trialBadge: 'Probetraining',
  shortenedBadge: 'Shortened',
  shortenedHint: 'Ends earlier: home game in this hall afterwards',
  shortenedHallHint: 'Shorter than usual ({{usual}})',

  // Recurring — manual (no hall slot)
  weekday: 'Weekday',
  manualStartTime: 'Start time',
  manualEndTime: 'End time',
  manualHint: 'Not tied to a hall slot',
  manualEndAfterStart: 'The end time has to be after the start time.',
  noSlotsForTeam: 'No hall slots. Switch to manual entry.',
} as const
