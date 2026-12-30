export default {
  /** Migration 354: trainings_hall_slot_date_uq rejected a concurrent create. */
  duplicateSlotDate: 'I dem Slot gits a dem Datum scho es Training. Bitte neu lade.',
  title: 'Trainings',

  // Tabs
  tabTrainings: 'Trainings',
  tabCoachDashboard: 'Coach-Dashboard',

  // Training card
  attendance: 'Aawäseheit',
  cancelled: 'Abgseit',

  // Attendance sheet
  attendanceTitle: 'Aawäseheit — {{date}}',
  attendanceTitleShort: 'Aawäseheit',
  noPlayers: 'Kei Spieler',

  // Coach dashboard
  seasonLabel: 'Saison',
  rangeFromLabel: 'Vo',
  rangeToLabel: 'Bis',
  resetRange: 'Zruggsetze',
  rangeInvalid: '«Vo» mues am oder vor «Bis» sii',
  noDataAvailable: 'Kei Date verfüegbar',
  noDataDescription: 'Kei Aawäseheitsdate vorhande.',

  // Table headers
  playerCol: 'Spieler',
  numberCol: '#',
  trainingsCol: 'Trainings',
  presentCol: 'Da',
  absentCol: 'Nöd da',
  rateCol: 'Quote',
  trendCol: 'Trend',

  // Filter
  showPast: 'Älteri Trainings aazeige',
  hidePast: 'Älteri Trainings usblände',

  // Empty states
  noTrainings: 'Kei Trainings',
  noTrainingsDescription: 'Kei Trainings für di usgwählte Filter gfunde.',

  // CRUD
  newTraining: 'Neus Training',
  newSingleTraining: 'Einzels Training',
  newRecurringTraining: 'Wiederkehrendi Trainings',
  editTraining: 'Training bearbeite',
  deleteTraining: 'Training lösche',
  deleteConfirm: 'Das Training lösche?',
  cancelTraining: 'Training absäge',
  trainingCancelled: 'Training abgseit',
  cancelReason: 'Grund für d Absag',

  // Recurring
  recurringTitle: 'Wiederkehrendi Trainings erstelle',
  selectSlot: 'Halleslot uswähle',
  dateRange: 'Ziitruum',
  generatePreview: 'Date-Vorschau',
  generate: 'Erstelle',
  trainingsGenerated: '{{count}} Trainings erstellt',
  trainingsSkipped: '{{count}} übersprunge (scho vorhande)',
  respondBy: 'Antwort bis',
  respondByHint: 'Erinnerig 1 Tag vorher',
  respondByTime: 'Uhrziit vo de Frischt',
  respondByHours: 'Stunde',
  respondByDays: 'Täg',
  respondByWeeks: 'Wuche',
  respondByMonths: 'Monet',
  respondByBefore: 'vorher',
  participation: 'Teilnahm',
  minParticipants: 'Min. Teilnehmer',
  maxParticipants: 'Max. Teilnehmer',
  maxParticipantsHint: 'Dänn fangt d Warteliste aa.',
  untilSeasonEnd: 'Unbefristet',
  slotFrom: 'ab',
  slotUntil: 'bis',

  // Recurring edit
  editRecurringTitle: 'Wiederkehrends Training bearbeite',
  editRecurringDescription: 'Was wotsch bearbeite?',
  editThisOnly: 'Nur das Training',
  editSameDay: 'Alli Trainings am gliiche Wuchetag',
  editAllRecurring: 'Alli wiederkehrende Trainings',
  cancelEdit: 'Abbräche',

  // Slot mode
  slotDetected: 'Halleslot erkennt',
  claimedSlot: 'Beanspruchte Slot',
  regularSlot: 'Reguläre Slot',
  noSlotForDay: 'Kei Halleslot a dem Tag',
  useSlot: 'Halleslot bruuche',
  enterManually: 'Manuell iigäh',
  slotModeAuto: 'Auto Halleslot',
  slotModeManual: 'Manuell',
  autoCancelOnMin: 'Automatisch absäge',
  autoCancelOnMinHint: 'Bi Ablauf vo de Frischt, wänn s Minimum fählt',
  excludedGuestLevels: 'Usgschlosseni Gäscht',
  excludedGuestLevelsHint: 'Si chönd sich nöd aamälde.',
  excludeAllGuests: 'Alli Gäscht',
  guestExcluded: 'Dini Gascht-Stufe isch vo dem Training usgschlosse',
  autoConfirmRsvp: 'Automatisch bestätige',
  autoConfirmRsvpHint: 'Team-Standard: {{default}}',
  useTeamDefault: 'Team-Standard',
  on: 'Aa',
  off: 'Us',
  isTrialTraining: 'Probetraining',
  isTrialTrainingHint: 'Uf de öffentliche Teamsiite sichtbar',
  trialBadge: 'Probetraining',
  shortenedBadge: 'Verchürzt',
  shortenedHint: 'Ändet früener — nachane isch es Heimspiel i de Halle',
  shortenedHallHint: 'Chürzer als susch ({{usual}})',

  // Serie — manuell (ohni Halleslot)
  weekday: 'Wuchetag',
  manualStartTime: 'Startziit',
  manualEndTime: 'Ändziit',
  manualHint: 'Nöd an en Halleslot bunde',
  manualEndAfterStart: 'D Ändziit mues nach de Startziit sii.',
  noSlotsForTeam: 'Kei Halleslots. Wächsle zur manuelle Iigab.',
} as const
