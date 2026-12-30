export default {
  /** Migration 354: trainings_hall_slot_date_uq rejected a concurrent create. */
  duplicateSlotDate: 'C\'è già un allenamento in questo slot in quella data. Ricarica la pagina.',
  title: 'Allenamenti',

  // Tabs
  tabTrainings: 'Allenamenti',
  tabCoachDashboard: 'Dashboard allenatore',

  // Training card
  attendance: 'Presenze',
  cancelled: 'Annullato',

  // Attendance sheet
  attendanceTitle: 'Presenze — {{date}}',
  attendanceTitleShort: 'Presenze',
  noPlayers: 'Nessun giocatore',

  // Coach dashboard
  seasonLabel: 'Stagione',
  rangeFromLabel: 'Da',
  rangeToLabel: 'A',
  resetRange: 'Reimposta predefiniti',
  rangeInvalid: '"Da" deve essere prima o uguale a "A"',
  noDataAvailable: 'Nessun dato disponibile',
  noDataDescription: 'Nessun dato di presenze da visualizzare.',

  // Table headers
  playerCol: 'Giocatore',
  numberCol: '#',
  trainingsCol: 'Allenamenti',
  presentCol: 'Presente',
  absentCol: 'Assente',
  rateCol: 'Tasso',
  trendCol: 'Tendenza',

  // Filter
  showPast: 'Mostra allenamenti precedenti',
  hidePast: 'Nascondi allenamenti precedenti',

  // Empty states
  noTrainings: 'Nessun allenamento',
  noTrainingsDescription: 'Nessun allenamento trovato per i filtri selezionati.',

  // CRUD
  newTraining: 'Nuovo allenamento',
  newSingleTraining: 'Allenamento singolo',
  newRecurringTraining: 'Allenamenti ricorrenti',
  editTraining: 'Modifica allenamento',
  deleteTraining: 'Elimina allenamento',
  deleteConfirm: 'Eliminare questo allenamento?',
  cancelTraining: 'Annulla allenamento',
  trainingCancelled: 'Allenamento annullato',
  cancelReason: 'Motivo annullamento',

  // Recurring
  recurringTitle: 'Genera allenamenti ricorrenti',
  selectSlot: 'Seleziona fascia palestra',
  dateRange: 'Intervallo date',
  generatePreview: 'Anteprima date',
  generate: 'Genera',
  trainingsGenerated: '{{count}} allenamenti generati',
  trainingsSkipped: '{{count}} saltati (già esistenti)',
  respondBy: 'Rispondi entro',
  respondByHint: 'Promemoria 1 giorno prima',
  respondByTime: 'Ora limite di iscrizione',
  respondByHours: 'ore',
  respondByDays: 'giorni',
  respondByWeeks: 'settimane',
  respondByMonths: 'mesi',
  respondByBefore: 'prima',
  participation: 'Partecipazione',
  minParticipants: 'Min. partecipanti',
  maxParticipants: 'Max. partecipanti',
  maxParticipantsHint: 'Poi parte la lista d\'attesa.',
  untilSeasonEnd: 'A tempo indeterminato',
  slotFrom: 'da',
  slotUntil: 'fino a',

  // Recurring edit
  editRecurringTitle: 'Modifica allenamento ricorrente',
  editRecurringDescription: 'Cosa vuoi modificare?',
  editThisOnly: 'Solo questo allenamento',
  editSameDay: 'Tutti gli allenamenti dello stesso giorno della settimana',
  editAllRecurring: 'Tutti gli allenamenti ricorrenti',
  cancelEdit: 'Annulla',

  // Slot mode
  slotDetected: 'Fascia palestra rilevata',
  claimedSlot: 'Fascia richiesta',
  regularSlot: 'Fascia regolare',
  noSlotForDay: 'Nessuna fascia palestra per questo giorno',
  useSlot: 'Usa fascia palestra',
  enterManually: 'Inserisci manualmente',
  slotModeAuto: 'Fascia auto',
  slotModeManual: 'Manuale',
  autoCancelOnMin: 'Cancellazione automatica',
  autoCancelOnMinHint: 'Alla scadenza, se sotto il minimo',
  excludedGuestLevels: 'Ospiti esclusi',
  excludedGuestLevelsHint: 'Non possono iscriversi.',
  excludeAllGuests: 'Tutti gli ospiti',
  guestExcluded: 'Il tuo livello di ospite è escluso da questo allenamento',
  autoConfirmRsvp: 'Conferma automatica',
  autoConfirmRsvpHint: 'Impostazione squadra: {{default}}',
  useTeamDefault: 'Valore predefinito della squadra',
  on: 'On',
  off: 'Off',
  isTrialTraining: 'Allenamento di prova',
  isTrialTrainingHint: 'Visibile sulla pagina pubblica della squadra',
  trialBadge: 'Prova',
  shortenedBadge: 'Accorciato',
  shortenedHint: 'Termina prima — dopo si gioca una partita in casa in palestra',
  shortenedHallHint: 'Più corto del solito ({{usual}})',

  // Serie — manuale (senza fascia palestra)
  weekday: 'Giorno della settimana',
  manualStartTime: 'Ora di inizio',
  manualEndTime: 'Ora di fine',
  manualHint: 'Non legato a uno slot palestra',
  manualEndAfterStart: 'L\'ora di fine deve essere successiva a quella di inizio.',
  noSlotsForTeam: 'Nessuno slot palestra. Passa all\'inserimento manuale.',
} as const
