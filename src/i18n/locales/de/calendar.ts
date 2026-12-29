export default {
  title: 'Kalender',

  // View options
  viewHall: 'Halle',
  viewWeek: 'Woche',
  viewMonth: 'Kalender',
  prevDays: 'Vorherige Tage',
  nextDays: 'Nächste Tage',
  viewSchedule: 'Spielplan',
  viewList: 'Liste',

  // Subtitles
  subtitleHall: 'Hallenbelegungsplan',
  subtitleWeek: 'Wochenübersicht aller Termine',
  subtitleMonth: 'Monatsübersicht aller Termine',
  subtitleSchedule: 'Geplante & bestätigte Spiele deiner Teams',
  subtitleList: 'Alle Termine in chronologischer Reihenfolge',

  // Filter modal
  clubWideHint: 'Zeige ausserdem die Spiele aller KSCW-Teams sowie deren Vereinsveranstaltungen an',
  followTeams: 'Anderen Teams folgen',
  followTeamsHint: 'Zeigt ihre Spiele in deinem Kalender auf diesem Gerät',
  followTeamsAdd: 'Team hinzufügen',
  filterTitle: 'Filter',
  filterCategories: 'Kategorien',
  showHiddenAbsences: 'Nicht-Verfügbarkeiten & nicht-blockierende Absenzen anzeigen',
  showHiddenAbsencesHint: 'Standardmässig aus, weil sie den Kalender überladen und das übrige Team nicht betreffen.',

  // Filter groups
  filterGroupGames: 'Spiele',
  filterGroupActivities: 'Aktivitäten',
  filterGroupVenue: 'Halle',
  filterGroupOther: 'Sonstiges',

  // Source filters
  sourceGames: 'Spiele',
  sourceTrainings: 'Trainings',
  sourceClosures: 'Sperrungen',
  sourceEvents: 'Events',

  // Game type filters
  gameTypeHome: 'Heimspiele',
  gameTypeAway: 'Auswärtsspiele',
  sourceHallHW: 'Halle HW',
  sourceAbsences: 'Absenzen',
  sourceBirthdays: 'Geburtstage',

  // Type labels
  typeGame: 'Spiel',
  typeTraining: 'Training',
  typeClosure: 'Hallensperrung',
  typeEvent: 'Event',
  typeHall: 'Hallenbelegung',
  typeAbsence: 'Absenz',
  typeBirthday: 'Geburtstag',
  turnsLabel: 'Wird',

  // Other
  noEntries: 'Keine Einträge gefunden',
  weekLabel: 'KW {{week}}: {{start}} – {{end}}',
  exportICal: 'iCal exportieren',
  subscribeICal: 'Abonnieren',

  // iCal modal
  icalSubscribeTitle: 'Kalender abonnieren',
  icalDownloadTitle: 'Kalender exportieren',
  icalFilterLabel: 'Was möchtest du abonnieren?',
  icalTeamFilter: 'Nach Team filtern',
  icalTeamHint: 'Leer = alle Teams',
  icalScopeMine: 'Mein Kalender',
  icalScopeMineHint: 'Deine Teams, Aufgebote und Einsätze. Er passt sich an, wenn sich deine Teams ändern – du brauchst nie einen neuen Link.',
  icalScopeTeams: 'Teams auswählen',
  icalScopeTeamsHint: 'Nur die Teams, die du auswählst. Der Link bleibt gleich, wenn sich deine Teams ändern.',
  icalMinePrivacyHint: 'Persönlicher Link – bitte privat halten. Er passt sich selbst an, wenn sich deine Teams ändern.',
  icalGenerateLink: 'Abo-Link erstellen',
  icalLinkReadyLabel: 'Abo-Link (in deine Kalender-App kopieren):',
  icalCopyLink: 'Kopieren',
  icalLinkCopied: 'Kopiert!',
  icalCopyFailed: 'Kopieren fehlgeschlagen – Link markieren und manuell kopieren',
  icalOpenInApp: 'Oder direkt in deiner Kalender-App öffnen',
  icalSubscribeHint:
    'Füge diesen Link in deine Kalender-App ein, um zu abonnieren. Er bleibt automatisch aktuell. Google Kalender: Weitere Kalender → Per URL. Apple Kalender: Ablage → Kalenderabo hinzufügen.',
  // Table columns
  colType: 'Typ',
  colTitle: 'Titel',
  colTime: 'Zeit',
  colLocation: 'Ort',
  colTeams: 'Teams',

  // Schreibereinsätze (persönlich)
  sourceScorerDuty: 'Meine Einsätze',
  typeScorerDuty: 'Schreibereinsatz',
  icalDutiesTitle: 'Deine Schreibereinsätze',
  icalDutiesHint: 'Abonniere einen persönlichen Kalender, der deine Schreiber- und Täfeler-Einsätze automatisch einträgt.',
  icalDutiesGenerate: 'Persönlichen Link erstellen',
  icalDutiesIncludedHint: 'Deine eigenen Schreiber-/Offiziellen-Einsätze sind in diesem Abo immer enthalten.',
  icalDutiesPrivacyHint: 'Persönlicher Link – bitte privat halten. Er zeigt nur deinen Einsatzplan (keine persönlichen Daten).',
  icalDutiesError: 'Persönlicher Link konnte nicht erstellt werden.',

  // Detailmodal + Rasterüberlagerungen
  coach: 'Trainer',
  cancelled: 'Abgesagt',
  cancelledGameDay: 'Abgesagt – Spieltag',
  moreCount: '+{{count}} weitere',
  absentCount: '{{count}} abwesend',
  eventTypeClub: 'Verein',
  eventTypeSocial: 'Social',
  eventTypeMeeting: 'Sitzung',
  eventTypeTournament: 'Turnier',
  eventTypeTrainingWeekend: 'Trainingsweekend',
  eventTypeFriendly: 'Freundschaftsspiel',
  eventTypeOther: 'Andere',
} as const
