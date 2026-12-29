export default {
  title: 'Kaländer',

  // View options
  viewHall: 'Halle',
  viewWeek: 'Wuche',
  viewMonth: 'Kaländer',
  prevDays: 'Vorderi Täg',
  nextDays: 'Nächschti Täg',
  viewSchedule: 'Spielplan',
  viewList: 'Lischte',

  // Subtitles
  subtitleHall: 'Hallebelegigsplan',

  // Filter modal
  clubWideHint: 'Zeig au d Spiel vo allne KSCW-Teams und ihri Vereinsaaläss',
  followTeams: 'Andere Teams folge',
  followTeamsHint: 'Zeigt ihri Spiel i dim Kaländer uf dem Grät',
  followTeamsAdd: 'Team dezuetue',
  filterTitle: 'Filter',
  filterCategories: 'Kategorie',
  showHiddenAbsences: 'Verhinderige & nöd-blockierendi Absänze aazeige',

  // Filter groups
  filterGroupGames: 'Spiel',
  filterGroupActivities: 'Aktivitäte',
  filterGroupVenue: 'Halle',
  filterGroupOther: 'Anders',

  // Source filters
  sourceGames: 'Spiel',
  sourceTrainings: 'Trainings',
  sourceClosures: 'Sperrige',
  sourceEvents: 'Aaläss',

  // Game type filters
  gameTypeHome: 'Heimspiel',
  gameTypeAway: 'Uswärtsspiel',
  sourceHallHW: 'Halle HW',
  sourceAbsences: 'Absänze',
  sourceBirthdays: 'Geburtstäg',

  // Type labels
  typeGame: 'Spiel',
  typeTraining: 'Training',
  typeClosure: 'Hallesperrig',
  typeEvent: 'Aalass',
  typeHall: 'Hallebelegig',
  typeAbsence: 'Absänz',
  typeBirthday: 'Geburtstag',
  turnsLabel: 'Wird',

  // Other
  noEntries: 'Kei Iiträg gfunde',
  weekLabel: 'KW {{week}}: {{start}} – {{end}}',
  exportICal: 'iCal exportiere',
  subscribeICal: 'Abonniere',

  // iCal modal
  icalSubscribeTitle: 'Kaländer abonniere',
  icalDownloadTitle: 'Kaländer exportiere',
  icalFilterLabel: 'Was wotsch abonniere?',
  icalTeamFilter: 'Nach Team filtere',
  icalTeamHint: 'Leer = alli Teams',
  icalScopeMine: 'Min Kaländer',
  icalScopeMineHint: 'Dini Teams, Ufgebot und Iisätz',
  icalScopeTeams: 'Teams uswähle',
  icalScopeTeamsHint: 'Nur d Teams, wo du uswählsch',
  icalMinePrivacyHint: 'Persönliche Link: nöd wiitergäh.',
  icalGenerateLink: 'Abo-Link erstelle',
  icalLinkReadyLabel: 'Abo-Link (i dini Kaländer-App kopiere):',
  icalCopyLink: 'Kopiere',
  icalLinkCopied: 'Kopiert!',
  icalCopyFailed: 'Kopiere hät nöd klappt — Link markiere und vo Hand kopiere',
  icalOpenInApp: 'Oder direkt i dinere Kaländer-App ufmache',
  icalSubscribeHint:
    'Google: Weiteri Kaländer → Per URL. Apple: Ablage → Neus Kaländerabo.',
  colType: 'Typ',
  colTitle: 'Titel',
  colTime: 'Ziit',
  colLocation: 'Ort',
  colTeams: 'Teams',
  sourceScorerDuty: 'Mini Iisätz',
  typeScorerDuty: 'Schriiberiisatz',
  icalDutiesTitle: 'Dini Schriiberiisätz',
  icalDutiesGenerate: 'Persönliche Link erstelle',
  icalDutiesIncludedHint: 'Dini Iisätz sind immer debii.',
  icalDutiesPrivacyHint: 'Persönliche Link: nöd wiitergäh.',
  icalDutiesError: 'Din persönliche Link hät nöd chöne erstellt werde.',

  // Detailmodal + Raster
  coach: 'Coach',
  cancelled: 'Abgseit',
  cancelledGameDay: 'Abgseit — Spieltag',
  moreCount: '+{{count}} meh',
  absentCount: '{{count}} abwäsend',
  eventTypeClub: 'Verein',
  eventTypeSocial: 'Social',
  eventTypeMeeting: 'Sitzig',
  eventTypeTournament: 'Turnier',
  eventTypeTrainingWeekend: 'Trainingsweekend',
  eventTypeFriendly: 'Fründschaftsspiel',
  eventTypeOther: 'Anderi',
} as const
