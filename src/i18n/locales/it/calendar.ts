export default {
  title: 'Calendario',

  // View options
  viewHall: 'Palestra',
  viewWeek: 'Settimana',
  viewMonth: 'Calendario',
  prevDays: 'Giorni precedenti',
  nextDays: 'Giorni successivi',
  viewSchedule: 'Partite',
  viewList: 'Lista',

  // Subtitles
  subtitleHall: 'Piano di occupazione della palestra',

  // Filter modal
  clubWideHint: 'Mostra anche le partite di tutte le squadre del KSCW e gli eventi del club',
  followTeams: 'Segui altre squadre',
  followTeamsHint: 'Aggiunge le loro partite al tuo calendario su questo dispositivo',
  followTeamsAdd: 'Aggiungi una squadra',
  filterTitle: 'Filtro',
  filterCategories: 'Categorie',
  showHiddenAbsences: 'Mostra indisponibilità e assenze non bloccanti',

  // Filter groups
  filterGroupGames: 'Partite',
  filterGroupActivities: 'Attività',
  filterGroupVenue: 'Palestra',
  filterGroupOther: 'Altro',

  // Source filters
  sourceGames: 'Partite',
  sourceTrainings: 'Allenamenti',
  sourceClosures: 'Chiusure',
  sourceEvents: 'Eventi',

  // Game type filters
  gameTypeHome: 'Partite in casa',
  gameTypeAway: 'Partite fuori casa',
  sourceHallHW: 'Halle HW',
  sourceAbsences: 'Assenze',
  sourceBirthdays: 'Compleanni',

  // Type labels
  typeGame: 'Partita',
  typeTraining: 'Allenamento',
  typeClosure: 'Chiusura palestra',
  typeEvent: 'Evento',
  typeHall: 'Prenotazione palestra',
  typeAbsence: 'Assenza',
  typeBirthday: 'Compleanno',
  turnsLabel: 'Compie',

  // Other
  noEntries: 'Nessun elemento trovato',
  weekLabel: 'SC {{week}}: {{start}} – {{end}}',
  exportICal: 'Esporta iCal',
  subscribeICal: 'Abbonati',

  // iCal modal
  icalSubscribeTitle: 'Abbonati al calendario',
  icalDownloadTitle: 'Esporta calendario',
  icalFilterLabel: 'A cosa vuoi abbonarti?',
  icalTeamFilter: 'Filtra per squadra',
  icalTeamHint: 'Vuoto = tutte le squadre',
  icalScopeMine: 'Il mio calendario',
  icalScopeMineHint: 'Le tue squadre, convocazioni e mansioni',
  icalScopeTeams: 'Scegli squadre',
  icalScopeTeamsHint: 'Solo le squadre scelte',
  icalMinePrivacyHint: 'Link personale: non condividerlo.',
  icalGenerateLink: 'Genera link di abbonamento',
  icalLinkReadyLabel: 'Link di abbonamento (copialo nella tua app calendario):',
  icalCopyLink: 'Copia',
  icalLinkCopied: 'Copiato!',
  icalCopyFailed: 'Impossibile copiare — seleziona il link e copialo manualmente',
  icalOpenInApp: 'Oppure apri direttamente nella tua app calendario',
  icalSubscribeHint:
    'Google: Altri calendari → Da URL. Apple: File → Nuova iscrizione calendario.',

  // Turni di segnapunti (personali)
  sourceScorerDuty: 'I miei turni',
  typeScorerDuty: 'Turno di segnapunti',
  icalDutiesTitle: 'I tuoi turni di segnapunti',
  icalDutiesGenerate: 'Genera il mio link dei turni',
  icalDutiesIncludedHint: 'Le tue mansioni sono sempre incluse.',
  icalDutiesPrivacyHint: 'Link personale: non condividerlo.',
  icalDutiesError: 'Impossibile creare il tuo link personale.',

  // Modale dettagli + sovrapposizioni
  coach: 'Allenatore',
  cancelled: 'Annullato',
  cancelledGameDay: 'Annullato — giorno di partita',
  moreCount: '+{{count}} altri',
  absentCount: '{{count}} assenti',
  eventTypeClub: 'Club',
  eventTypeSocial: 'Sociale',
  eventTypeMeeting: 'Riunione',
  eventTypeTournament: 'Torneo',
  eventTypeTrainingWeekend: 'Weekend di allenamento',
  eventTypeFriendly: 'Partita amichevole',
  eventTypeOther: 'Altro',

  // ── Backfilled 2026-07-27 — fr/it catch-up (was rendering in English) ──
  colType: 'Tipo',
  colTitle: 'Titolo',
  colTime: 'Ora',
  colLocation: 'Luogo',
  colTeams: 'Squadre',
} as const
