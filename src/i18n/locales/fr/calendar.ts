export default {
  title: 'Calendrier',

  // View options
  viewHall: 'Salle',
  viewWeek: 'Semaine',
  viewMonth: 'Calendrier',
  prevDays: 'Jours précédents',
  nextDays: 'Jours suivants',
  viewSchedule: 'Matchs',
  viewList: 'Liste',

  // Subtitles
  subtitleHall: 'Plan d\'occupation de la salle',

  // Filter modal
  clubWideHint: 'Afficher également les matchs de toutes les équipes du KSCW, ainsi que les événements organisés par le club',
  followTeams: "Suivre d'autres équipes",
  followTeamsHint: 'Ajoute leurs matchs à ton calendrier sur cet appareil',
  followTeamsAdd: 'Ajouter une équipe',
  filterTitle: 'Filtrer',
  filterCategories: 'Categories',
  showHiddenAbsences: 'Afficher les indisponibilités et absences non bloquantes',

  // Filter groups
  filterGroupGames: 'Matchs',
  filterGroupActivities: 'Activités',
  filterGroupVenue: 'Salle',
  filterGroupOther: 'Autre',

  // Source filters
  sourceGames: 'Matchs',
  sourceTrainings: 'Entrainements',
  sourceClosures: 'Fermetures',
  sourceEvents: 'Evenements',

  // Game type filters
  gameTypeHome: 'Matchs a domicile',
  gameTypeAway: 'Matchs a l\'exterieur',
  sourceHallHW: 'Halle HW',
  sourceAbsences: 'Absences',
  sourceBirthdays: 'Anniversaires',

  // Type labels
  typeGame: 'Match',
  typeTraining: 'Entrainement',
  typeClosure: 'Fermeture de salle',
  typeEvent: 'Evenement',
  typeHall: 'Reservation de salle',
  typeAbsence: 'Absence',
  typeBirthday: 'Anniversaire',
  turnsLabel: 'Fête ses',

  // Other
  noEntries: 'Aucune entree trouvee',
  weekLabel: 'SC {{week}} : {{start}} – {{end}}',
  exportICal: 'Exporter iCal',
  subscribeICal: 'S\'abonner',

  // iCal modal
  icalSubscribeTitle: 'S\'abonner au calendrier',
  icalDownloadTitle: 'Exporter le calendrier',
  icalFilterLabel: 'A quoi souhaitez-vous vous abonner ?',
  icalTeamFilter: 'Filtrer par equipe',
  icalTeamHint: 'Vide = toutes les equipes',
  icalScopeMine: 'Mon calendrier',
  icalScopeMineHint: 'Tes équipes, convocations et tâches',
  icalScopeTeams: 'Choisir des équipes',
  icalScopeTeamsHint: 'Seulement les équipes choisies',
  icalMinePrivacyHint: 'Lien personnel : ne le partage pas.',
  icalGenerateLink: 'Generer le lien d\'abonnement',
  icalLinkReadyLabel: 'Lien d\'abonnement (a copier dans votre app de calendrier) :',
  icalCopyLink: 'Copier',
  icalLinkCopied: 'Copie !',
  icalCopyFailed: 'Impossible de copier — selectionnez le lien et copiez-le manuellement',
  icalOpenInApp: 'Ou ouvrir directement dans votre app de calendrier',
  icalSubscribeHint:
    'Google : Autres agendas → À partir de l\'URL. Apple : Fichier → Nouvel abonnement à un calendrier.',

  // Engagements au marquage (personnels)
  sourceScorerDuty: 'Mes engagements',
  typeScorerDuty: 'Engagement au marquage',
  icalDutiesTitle: 'Vos engagements au marquage',
  icalDutiesGenerate: 'Generer mon lien d\'engagements',
  icalDutiesIncludedHint: 'Tes tâches sont toujours incluses.',
  icalDutiesPrivacyHint: 'Lien personnel : ne le partage pas.',
  icalDutiesError: 'Impossible de creer votre lien personnel.',

  // Modale de detail + superpositions
  coach: 'Entraineur',
  cancelled: 'Annulé',
  cancelledGameDay: 'Annulé — jour de match',
  moreCount: '+{{count}} de plus',
  absentCount: '{{count}} absent(s)',
  eventTypeClub: 'Club',
  eventTypeSocial: 'Social',
  eventTypeMeeting: 'Reunion',
  eventTypeTournament: 'Tournoi',
  eventTypeTrainingWeekend: "Week-end d'entraînement",
  eventTypeFriendly: 'Match amical',
  eventTypeOther: 'Autre',

  // ── Backfilled 2026-07-27 — fr/it catch-up (was rendering in English) ──
  colType: 'Type',
  colTitle: 'Titre',
  colTime: 'Heure',
  colLocation: 'Lieu',
  colTeams: 'Équipes',
} as const
