export default {
  /** Migration 354: trainings_hall_slot_date_uq rejected a concurrent create. */
  duplicateSlotDate: 'In diesem Slot gibt es an diesem Datum schon ein Training. Bitte neu laden.',
  title: 'Trainings',

  // Tabs
  tabTrainings: 'Trainings',
  tabCoachDashboard: 'Trainer Dashboard',

  // Training card
  attendance: 'Anwesenheit',
  cancelled: 'Abgesagt',

  // Attendance sheet
  attendanceTitle: 'Anwesenheit – {{date}}',
  attendanceTitleShort: 'Anwesenheit',
  noPlayers: 'Keine Spieler',

  // Coach dashboard
  seasonLabel: 'Saison',
  rangeFromLabel: 'Von',
  rangeToLabel: 'Bis',
  resetRange: 'Auf Standard zurücksetzen',
  rangeInvalid: '"Von" muss vor oder gleich "Bis" sein',
  noDataAvailable: 'Keine Daten verfügbar',
  noDataDescription: 'Keine Anwesenheitsdaten vorhanden.',

  // Table headers
  playerCol: 'Spieler',
  numberCol: '#',
  trainingsCol: 'Trainings',
  presentCol: 'Anwesend',
  absentCol: 'Abwesend',
  rateCol: 'Quote',
  trendCol: 'Trend',

  // Filter
  showPast: 'Ältere Trainings anzeigen',
  hidePast: 'Ältere Trainings ausblenden',

  // Empty states
  noTrainings: 'Keine Trainings',
  noTrainingsDescription: 'Keine Trainings für die ausgewählten Filter gefunden.',

  // CRUD
  newTraining: 'Neues Training',
  newSingleTraining: 'Einzelnes Training',
  newRecurringTraining: 'Wiederkehrende Trainings',
  editTraining: 'Training bearbeiten',
  deleteTraining: 'Training löschen',
  deleteConfirm: 'Dieses Training löschen?',
  cancelTraining: 'Training absagen',
  trainingCancelled: 'Training abgesagt',
  cancelReason: 'Grund der Absage',

  // Recurring
  recurringTitle: 'Wiederkehrende Trainings erstellen',
  selectSlot: 'Hallenslot wählen',
  dateRange: 'Zeitraum',
  generatePreview: 'Vorschau Daten',
  generate: 'Erstellen',
  trainingsGenerated: '{{count}} Trainings erstellt',
  trainingsSkipped: '{{count}} übersprungen (bereits vorhanden)',
  respondBy: 'Antwort bis',
  respondByHint: 'Erinnerung 1 Tag vorher',
  respondByTime: 'Anmeldefrist Uhrzeit',
  respondByHours: 'Stunden',
  respondByDays: 'Tage',
  respondByWeeks: 'Wochen',
  respondByMonths: 'Monate',
  respondByBefore: 'vorher',
  participation: 'Teilnahme',
  minParticipants: 'Min. Teilnehmer',
  maxParticipants: 'Max. Teilnehmer',
  maxParticipantsHint: 'Danach beginnt die Warteliste.',
  untilSeasonEnd: 'Unbefristet',
  slotFrom: 'ab',
  slotUntil: 'bis',

  // Recurring edit
  editRecurringTitle: 'Wiederkehrendes Training bearbeiten',
  editRecurringDescription: 'Was möchtest du bearbeiten?',
  editThisOnly: 'Nur dieses Training',
  editSameDay: 'Alle Trainings am gleichen Wochentag',
  editAllRecurring: 'Alle wiederkehrenden Trainings',
  cancelEdit: 'Abbrechen',

  // Slot mode
  slotDetected: 'Hallenslot erkannt',
  claimedSlot: 'Beanspruchter Slot',
  regularSlot: 'Regulärer Slot',
  noSlotForDay: 'Kein Hallenslot an diesem Tag',
  useSlot: 'Hallenslot verwenden',
  enterManually: 'Manuell eingeben',
  slotModeAuto: 'Auto Hallenslot',
  slotModeManual: 'Manuell',
  autoCancelOnMin: 'Automatisch absagen',
  autoCancelOnMinHint: 'Bei Ablauf der Frist, wenn das Minimum fehlt',
  excludedGuestLevels: 'Ausgeschlossene Gäste',
  excludedGuestLevelsHint: 'Sie können sich nicht anmelden.',
  excludeAllGuests: 'Alle Gäste',
  guestExcluded: 'Deine Gaststufe ist von diesem Training ausgeschlossen',
  autoConfirmRsvp: 'Automatisch bestätigen',
  autoConfirmRsvpHint: 'Team-Standard: {{default}}',
  useTeamDefault: 'Team-Standard',
  on: 'An',
  off: 'Aus',
  isTrialTraining: 'Probetraining',
  isTrialTrainingHint: 'Auf der öffentlichen Teamseite sichtbar',
  trialBadge: 'Probetraining',
  shortenedBadge: 'Verkürzt',
  shortenedHint: 'Endet früher – anschliessend Heimspiel in der Halle',
  shortenedHallHint: 'Kürzer als sonst ({{usual}})',

  // Serie — manuell (ohne Hallenslot)
  weekday: 'Wochentag',
  manualStartTime: 'Startzeit',
  manualEndTime: 'Endzeit',
  manualHint: 'Nicht an einen Hallenslot gebunden',
  manualEndAfterStart: 'Die Endzeit muss nach der Startzeit liegen.',
  noSlotsForTeam: 'Keine Hallenslots. Wechsle zur manuellen Eingabe.',
} as const
