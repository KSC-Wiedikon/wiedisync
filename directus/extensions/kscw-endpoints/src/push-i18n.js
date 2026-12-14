/**
 * Push notification i18n
 *
 * Buckets recipient member ids by their `members.language` and provides a
 * translation table for every push string the backend produces. Web push
 * payloads are baked at send time, so the recipient's in-app locale toggle
 * cannot localize them after delivery — strings must be picked per recipient
 * before fanout.
 *
 * `members.language` is a free-text DB column with values:
 *   german | swiss_german | english | french | italian | (null)
 * which we map to 5 short codes: de | gsw | en | fr | it.
 * Null / unknown falls back to `de` (canonical club language, same default
 * Postgres uses for new rows).
 */

// ── Member.language → short code ────────────────────────────────────
const LANG_TO_CODE = {
  german: 'de',
  swiss_german: 'gsw',
  english: 'en',
  french: 'fr',
  italian: 'it',
}

const LOCALES = ['de', 'gsw', 'en', 'fr', 'it']

export function memberLangToCode(lang) {
  return LANG_TO_CODE[lang] || 'de'
}

/**
 * Group `memberIds` into per-locale buckets keyed by short code.
 * Members without a `language` row (or with an unrecognised value) land in `de`.
 *
 * @param {object} db - knex instance
 * @param {Array<number|string>} memberIds
 * @returns {Promise<{de: number[], gsw: number[], en: number[], fr: number[], it: number[]}>}
 */
export async function bucketMembersByLocale(db, memberIds) {
  const buckets = { de: [], gsw: [], en: [], fr: [], it: [] }
  if (!Array.isArray(memberIds) || memberIds.length === 0) return buckets
  const ids = [...new Set(memberIds.filter(Boolean))]
  if (ids.length === 0) return buckets
  const rows = await db('members').whereIn('id', ids).select('id', 'language')
  const langMap = new Map()
  for (const r of rows) langMap.set(r.id, r.language)
  for (const id of ids) {
    const code = memberLangToCode(langMap.get(id))
    buckets[code].push(id)
  }
  return buckets
}

// ── Translation table ───────────────────────────────────────────────
// Keys mirror the call sites that previously hardcoded German strings.
// Variables are substituted via `{name}` / `{team}` placeholders.

const T = {
  'tomorrow.title': {
    de: 'Morgen',
    gsw: 'Morn',
    en: 'Tomorrow',
    fr: 'Demain',
    it: 'Domani',
  },
  'tomorrow.body': {
    de: 'Du hast morgen eine Aktivität',
    gsw: 'Du häsch morn ä Aktivität',
    en: 'You have an activity tomorrow',
    fr: 'Tu as une activité demain',
    it: 'Hai un’attività domani',
  },
  'deadline.title': {
    de: 'RSVP-Erinnerung',
    gsw: 'RSVP-Erinnerig',
    en: 'RSVP reminder',
    fr: 'Rappel RSVP',
    it: 'Promemoria RSVP',
  },
  'deadline.body': {
    de: 'Anmeldefrist läuft morgen ab',
    gsw: 'Aamäldefrist lauft morn ab',
    en: 'Sign-up deadline is tomorrow',
    fr: 'La date limite d’inscription est demain',
    it: 'La scadenza per l’iscrizione è domani',
  },
  // Deadline sweep (migration 352) — the member never answered, so the daily
  // cron declined them for it and (where the team's late_signin rule is on)
  // fined them. ONE push covers both: the fine's own create-action push is
  // suppressed for auto-issued rows so this is the only buzz.
  // {date} = dd.mm.yyyy, {team} = team name, {amount} = "CHF 20.00".
  'autoDeclinedTraining.title': {
    de: 'Training: Frist verpasst',
    gsw: 'Training: Frist verpasst',
    en: 'Training: deadline missed',
    fr: 'Entraînement : délai dépassé',
    it: 'Allenamento: scadenza mancata',
  },
  'autoDeclinedGame.title': {
    de: 'Spiel: Frist verpasst',
    gsw: 'Spiel: Frist verpasst',
    en: 'Game: deadline missed',
    fr: 'Match : délai dépassé',
    it: 'Partita: scadenza mancata',
  },
  'autoDeclined.body': {
    de: '{date} – du bist als nicht dabei eingetragen',
    gsw: '{date} — du bisch als nöd debi iiträit',
    en: '{date}: you\'ve been marked as not coming',
    fr: '{date} — tu es inscrit comme absent',
    it: '{date} — sei registrato come assente',
  },
  // Personal calendar clash on an activity the calendar may not answer (migration 464).
  'calendarConflict.title': {
    de: 'Überschneidung mit deinem Kalender',
    gsw: 'Überschniidig mit dim Kaländer',
    en: 'Clash with your calendar',
    fr: 'Conflit avec ton calendrier',
    it: 'Conflitto con il tuo calendario',
  },
  'calendarConflict.training': {
    de: 'Training {what}, {date}: prüf deine Antwort',
    gsw: 'Training {what}, {date}: lueg dini Antwort aa',
    en: 'Training {what}, {date}: check your answer',
    fr: 'Entraînement {what}, {date} : vérifie ta réponse',
    it: 'Allenamento {what}, {date}: controlla la tua risposta',
  },
  'calendarConflict.game': {
    de: 'Spiel {what}, {date}: prüf deine Antwort',
    gsw: 'Spiel {what}, {date}: lueg dini Antwort aa',
    en: 'Game {what}, {date}: check your answer',
    fr: 'Match {what}, {date} : vérifie ta réponse',
    it: 'Partita {what}, {date}: controlla la tua risposta',
  },
  'calendarConflict.event': {
    de: '{what}, {date}: prüf deine Antwort',
    gsw: '{what}, {date}: lueg dini Antwort aa',
    en: '{what}, {date}: check your answer',
    fr: '{what}, {date} : vérifie ta réponse',
    it: '{what}, {date}: controlla la tua risposta',
  },
  'calendarConflict.many': {
    de: '{count} Aktivitäten überschneiden sich mit deinem Kalender',
    gsw: '{count} Aktivitäte überschniided sich mit dim Kaländer',
    en: '{count} activities clash with your calendar',
    fr: '{count} activités sont en conflit avec ton calendrier',
    it: '{count} attività sono in conflitto con il tuo calendario',
  },
  'autoDeclinedFined.body': {
    de: '{date} – als nicht dabei eingetragen, Busse {amount}',
    gsw: '{date} — als nöd debi iiträit, Bueß {amount}',
    en: '{date}: marked as not coming, fine {amount}',
    fr: '{date} — inscrit comme absent, amende {amount}',
    it: '{date} — registrato come assente, multa {amount}',
  },
  'joinRequest.title': {
    de: 'Neue Beitrittsanfrage: {name}',
    gsw: 'Neui Bytrittsaafrog: {name}',
    en: 'New join request: {name}',
    fr: 'Nouvelle demande d’adhésion : {name}',
    it: 'Nuova richiesta di adesione: {name}',
  },
  'joinRequest.body': {
    de: '{name} möchte {team} beitreten',
    gsw: '{name} möcht zu {team}',
    en: '{name} wants to join {team}',
    fr: '{name} souhaite rejoindre {team}',
    it: '{name} vuole unirsi a {team}',
  },
  'expense.paid.title': {
    de: 'Spesen bezahlt',
    gsw: 'Spese zahlt',
    en: 'Expense paid',
    fr: 'Note de frais payée',
    it: 'Spesa pagata',
  },
  'expense.paid.body': {
    de: 'Deine Spesen über {amount} wurden bezahlt',
    gsw: 'Dini Spese über {amount} sind zahlt worde',
    en: 'Your expense of {amount} has been paid',
    fr: 'Ta note de frais de {amount} a été payée',
    it: 'La tua spesa di {amount} è stata pagata',
  },
  'expense.rejected.title': {
    de: 'Spesen abgelehnt',
    gsw: 'Spese abglehnt',
    en: 'Expense rejected',
    fr: 'Note de frais refusée',
    it: 'Spesa respinta',
  },
  'expense.rejected.body': {
    de: 'Deine Spesen über {amount} wurden abgelehnt',
    gsw: 'Dini Spese über {amount} sind abglehnt worde',
    en: 'Your expense of {amount} was rejected',
    fr: 'Ta note de frais de {amount} a été refusée',
    it: 'La tua spesa di {amount} è stata respinta',
  },
  'dutyAssigned.title': {
    de: 'Neuer Einsatz am Kampfgericht',
    gsw: 'Neue Iisatz am Kampfgricht',
    en: 'New table duty',
    fr: 'Nouvelle tâche à la table de marque',
    it: 'Nuovo incarico al tavolo',
  },
  'dutyAssigned.body': {
    de: '{by} hat dich eingeteilt: {game} am {date}',
    gsw: '{by} het dich iiteilt: {game} am {date}',
    en: '{by} assigned you: {game} on {date}',
    fr: '{by} t\'a inscrit·e : {game} le {date}',
    it: '{by} ti ha assegnato: {game} il {date}',
  },
  'dutyUnassigned.title': {
    de: 'Einsatz am Kampfgericht gestrichen',
    gsw: 'Iisatz am Kampfgricht gstriche',
    en: 'Table duty removed',
    fr: 'Tâche à la table de marque retirée',
    it: 'Incarico al tavolo rimosso',
  },
  'dutyUnassigned.body': {
    de: '{by} hat dich ausgetragen: {game} am {date}',
    gsw: '{by} het dich usträit: {game} am {date}',
    en: '{by} took you off: {game} on {date}',
    fr: '{by} t\'a retiré·e : {game} le {date}',
    it: '{by} ti ha tolto: {game} il {date}',
  },
  // Duty official's emergency banner (duty-leader-contact.js). {note} is
  // pre-formatted as " · <text>" or empty.
  'dutyEmergency.help.title': {
    de: 'Notfall: {name} braucht Hilfe',
    gsw: 'Notfall: {name} bruucht Hilf',
    en: 'Emergency: {name} needs help',
    fr: 'Urgence : {name} a besoin d\'aide',
    it: 'Emergenza: {name} ha bisogno di aiuto',
  },
  'dutyEmergency.late.title': {
    de: '{name} kommt später zum Einsatz',
    gsw: '{name} chunnt spöter zum Iisatz',
    en: '{name} will be late for duty',
    fr: '{name} sera en retard pour son service',
    it: '{name} arriverà in ritardo al servizio',
  },
  'dutyEmergency.absent.title': {
    de: '{name} kann den Einsatz nicht machen',
    gsw: '{name} cha de Iisatz nöd mache',
    en: '{name} can\'t do the duty',
    fr: '{name} ne peut pas assurer son service',
    it: '{name} non può fare il servizio',
  },
  'dutyEmergency.body': {
    de: '{role}: {game}, {date}{note}',
    gsw: '{role}: {game}, {date}{note}',
    en: '{role}: {game}, {date}{note}',
    fr: '{role} : {game}, {date}{note}',
    it: '{role}: {game}, {date}{note}',
  },
  'dutyRecheck.ask.title': {
    de: 'Dein Einsatz wurde verschoben',
    gsw: 'Din Iisatz isch verschobe worde',
    en: 'Your duty moved',
    fr: 'Ton service a été déplacé',
    it: 'Il tuo servizio è stato spostato',
  },
  'dutyRecheck.ask.body': {
    de: '{game} ist neu am {when}, {hall}. Kannst du {role} noch machen? Bitte antworte in WiediSync.',
    gsw: '{game} isch neu am {when}, {hall}. Chasch du {role} no mache? Bitte antworte i WiediSync.',
    en: '{game} is now on {when}, {hall}. Can you still do {role}? Please answer in WiediSync.',
    fr: '{game} a maintenant lieu le {when}, {hall}. Peux-tu encore assurer {role} ? Réponds dans WiediSync.',
    it: '{game} ora si gioca il {when}, {hall}. Puoi ancora fare {role}? Rispondi in WiediSync.',
  },
  'dutyRecheck.remind.title': {
    de: 'Deine Antwort fehlt',
    gsw: 'Dini Antwort fählt',
    en: 'Your answer is missing',
    fr: 'Ta réponse manque',
    it: 'Manca la tua risposta',
  },
  'dutyRecheck.remind.body': {
    de: '{game} ist neu am {when}, {hall}. Kannst du {role} noch machen?',
    gsw: '{game} isch neu am {when}, {hall}. Chasch du {role} no mache?',
    en: '{game} is now on {when}, {hall}. Can you still do {role}?',
    fr: '{game} a maintenant lieu le {when}, {hall}. Peux-tu encore assurer {role} ?',
    it: '{game} ora si gioca il {when}, {hall}. Puoi ancora fare {role}?',
  },
  'dutyRecheck.invite.title': {
    de: 'Kannst du einen Einsatz übernehmen?',
    gsw: 'Chasch du en Iisatz übernäh?',
    en: 'Can you take a duty?',
    fr: 'Peux-tu assurer un service ?',
    it: 'Puoi prendere un servizio?',
  },
  'dutyRecheck.invite.body': {
    de: '{by} fragt, ob du {role} machen kannst: {game} am {when}, {hall}.',
    gsw: '{by} fragt, öb du {role} chasch mache: {game} am {when}, {hall}.',
    en: '{by} asks whether you can do {role}: {game} on {when}, {hall}.',
    fr: '{by} demande si tu peux assurer {role} : {game} le {when}, {hall}.',
    it: '{by} chiede se puoi fare {role}: {game} il {when}, {hall}.',
  },
  'dutyRecheck.released.title': {
    de: 'Dein Einsatz entfällt',
    gsw: 'Din Iisatz fallt us',
    en: 'Your duty is off',
    fr: 'Ton service est annulé',
    it: 'Il tuo servizio è annullato',
  },
  'dutyRecheck.released.body': {
    de: 'Dein Einsatz als {role} bei {game} am {date} entfällt: Das Spiel ist abgesagt oder kein Heimspiel mehr.',
    gsw: 'Din Iisatz als {role} bi {game} am {date} fallt us: S Spiel isch abgseit oder kei Heimspiel meh.',
    en: 'Your {role} duty for {game} on {date} is off: the game is cancelled or no longer a home game.',
    fr: 'Ton service de {role} pour {game} le {date} est annulé : le match est annulé ou ne se joue plus à domicile.',
    it: 'Il tuo servizio di {role} per {game} il {date} è annullato: la partita è annullata o non si gioca più in casa.',
  },
  'dutyRecheck.postponed.title': {
    de: 'Spiel verschoben',
    gsw: 'Spiel verschobe',
    en: 'Game postponed',
    fr: 'Match reporté',
    it: 'Partita rinviata',
  },
  'dutyRecheck.postponed.body': {
    de: '{game} vom {date} ist verschoben. Du wirst wieder gefragt, sobald es ein neues Datum gibt.',
    gsw: '{game} vom {date} isch verschobe. Du wirsch wieder gfrögt, sobald s es neus Datum git.',
    en: '{game} on {date} is postponed. You will be asked again once it has a new date.',
    fr: '{game} du {date} est reporté. On te redemandera dès qu\'il y aura une nouvelle date.',
    it: '{game} del {date} è rinviata. Ti verrà chiesto di nuovo appena ci sarà una nuova data.',
  },
  'dutyRecheck.hall.title': {
    de: 'Neue Halle für deinen Einsatz',
    gsw: 'Neui Halle für din Iisatz',
    en: 'New hall for your duty',
    fr: 'Nouvelle salle pour ton service',
    it: 'Nuova palestra per il tuo servizio',
  },
  'dutyRecheck.hall.body': {
    de: '{game} am {when} findet neu in {hall} statt. Dein Einsatz als {role} bleibt.',
    gsw: '{game} am {when} isch neu i {hall}. Din Iisatz als {role} blibt.',
    en: '{game} on {when} now plays in {hall}. Your {role} duty stays.',
    fr: '{game} le {when} se joue maintenant à {hall}. Ton service de {role} reste.',
    it: '{game} il {when} ora si gioca a {hall}. Il tuo servizio di {role} resta.',
  },
  'dutyRecheck.teamNotice.title': {
    de: 'Ein Einsatz wurde verschoben',
    gsw: 'En Iisatz isch verschobe worde',
    en: 'A duty game moved',
    fr: 'Un match de service a été déplacé',
    it: 'Una partita di servizio è stata spostata',
  },
  'dutyRecheck.teamNotice.body': {
    de: '{game}, für das dein Team Einsatz hat, ist neu am {when}, {hall}. Ein Platz ist noch offen.',
    gsw: '{game}, wo dis Team Iisatz het, isch neu am {when}, {hall}. En Platz isch no offe.',
    en: '{game}, which your team is on duty for, is now on {when}, {hall}. A seat is still open.',
    fr: '{game}, pour lequel ton équipe est de service, a maintenant lieu le {when}, {hall}. Une place est encore libre.',
    it: '{game}, per cui la tua squadra è di servizio, ora si gioca il {when}, {hall}. Un posto è ancora libero.',
  },
  'dutyRecheck.leaderRefused.title': {
    de: 'Einsatz braucht Ersatz',
    gsw: 'Iisatz bruucht Ersatz',
    en: 'Duty needs a replacement',
    fr: 'Service à remplacer',
    it: 'Servizio da sostituire',
  },
  'dutyRecheck.leaderRefused.body': {
    de: '{name} kann {role} bei {game} am {when} nicht machen. Der Platz ist jetzt für alle Mitglieder offen, und die Coaches und Teamverantwortlichen von {team} suchen jemanden.',
    gsw: '{name} cha {role} bi {game} am {when} nöd mache. De Platz isch jetzt für alli Mitglieder offe, und d Coaches und Teamverantwortliche vo {team} sueched öpper.',
    en: '{name} can\'t do {role} for {game} on {when}. The seat is now open to every member, and the coaches and team responsibles of {team} look for someone.',
    fr: '{name} ne peut pas assurer {role} pour {game} le {when}. La place est maintenant ouverte à tous les membres, et les coachs et responsables de {team} cherchent quelqu\'un.',
    it: '{name} non può fare {role} per {game} il {when}. Il posto è ora aperto a tutti i membri, e i coach e i responsabili di {team} cercano qualcuno.',
  },
  'dutyRecheck.leaderSilent.title': {
    de: 'Noch keine Antwort',
    gsw: 'No kei Antwort',
    en: 'No answer yet',
    fr: 'Pas encore de réponse',
    it: 'Ancora nessuna risposta',
  },
  'dutyRecheck.leaderSilent.body': {
    de: '{name} hat {role} bei {game} am {when} noch nicht bestätigt.',
    gsw: '{name} het {role} bi {game} am {when} no nöd bestätigt.',
    en: '{name} has not yet confirmed {role} for {game} on {when}.',
    fr: '{name} n\'a pas encore confirmé {role} pour {game} le {when}.',
    it: '{name} non ha ancora confermato {role} per {game} il {when}.',
  },
  'dutyRecheck.leaderOpen.title': {
    de: 'Einsatz noch offen',
    gsw: 'Iisatz no offe',
    en: 'Duty still open',
    fr: 'Service encore ouvert',
    it: 'Servizio ancora aperto',
  },
  'dutyRecheck.leaderOpen.body': {
    de: 'Für {role} bei {game} am {when} fehlt noch jemand. Alle Mitglieder können den Platz übernehmen.',
    gsw: 'Für {role} bi {game} am {when} fählt no öpper. Alli Mitglieder chönd de Platz übernäh.',
    en: 'Nobody has {role} for {game} on {when} yet. Any member can take the seat.',
    fr: 'Personne n\'assure encore {role} pour {game} le {when}. Tous les membres peuvent prendre la place.',
    it: 'Nessuno ha ancora {role} per {game} il {when}. Ogni membro può prendere il posto.',
  },
  'dutyRecheck.inviteRefused.title': {
    de: 'Anfrage abgelehnt',
    gsw: 'Aafrag abglehnt',
    en: 'Request declined',
    fr: 'Demande refusée',
    it: 'Richiesta rifiutata',
  },
  'dutyRecheck.inviteRefused.body': {
    de: '{name} kann {role} bei {game} am {when} nicht machen.',
    gsw: '{name} cha {role} bi {game} am {when} nöd mache.',
    en: '{name} can\'t do {role} for {game} on {when}.',
    fr: '{name} ne peut pas assurer {role} pour {game} le {when}.',
    it: '{name} non può fare {role} per {game} il {when}.',
  },
  'dutyRecheck.seatFilled.title': {
    de: 'Einsatz besetzt',
    gsw: 'Iisatz besetzt',
    en: 'Duty filled',
    fr: 'Service pourvu',
    it: 'Servizio coperto',
  },
  'dutyRecheck.seatFilled.body': {
    de: '{name} macht {role} bei {game} am {when}.',
    gsw: '{name} macht {role} bi {game} am {when}.',
    en: '{name} does {role} for {game} on {when}.',
    fr: '{name} assure {role} pour {game} le {when}.',
    it: '{name} fa {role} per {game} il {when}.',
  },
  'delegation.accepted.title': {
    de: 'Delegation angenommen',
    gsw: 'Delegation aagnoh',
    en: 'Delegation accepted',
    fr: 'Délégation acceptée',
    it: 'Delega accettata',
  },
  'delegation.accepted.body': {
    de: 'Deine Schreiber-Delegation wurde angenommen',
    gsw: 'Dini Schryber-Delegation isch aagnoh worde',
    en: 'Your scorer delegation was accepted',
    fr: 'Ta délégation de marqueur a été acceptée',
    it: 'La tua delega di segnapunti è stata accettata',
  },
  'delegation.declined.title': {
    de: 'Delegation abgelehnt',
    gsw: 'Delegation abglehnt',
    en: 'Delegation declined',
    fr: 'Délégation refusée',
    it: 'Delega rifiutata',
  },
  'delegation.declined.body': {
    de: 'Deine Schreiber-Delegation wurde abgelehnt',
    gsw: 'Dini Schryber-Delegation isch abglehnt worde',
    en: 'Your scorer delegation was declined',
    fr: 'Ta délégation de marqueur a été refusée',
    it: 'La tua delega di segnapunti è stata rifiutata',
  },
  'eventInvite.body': {
    de: 'Du wurdest eingeladen',
    gsw: 'Du bisch yyglade',
    en: 'You were invited',
    fr: 'Tu as été invité·e',
    it: 'Sei stato invitato',
  },
  'absence.created.title': {
    de: 'Absenz für dich eingetragen',
    gsw: 'Absenz für di iigtreit',
    en: 'Absence added for you',
    fr: 'Absence ajoutée pour toi',
    it: 'Assenza aggiunta per te',
  },
  'absence.created.body': {
    de: '{editor} hat eine Absenz für dich eingetragen (ab {start})',
    gsw: '{editor} het e Absenz für di iigtreit (ab {start})',
    en: '{editor} added an absence for you (from {start})',
    fr: '{editor} a ajouté une absence pour toi (à partir du {start})',
    it: '{editor} ha aggiunto un’assenza per te (dal {start})',
  },
  'absence.updated.title': {
    de: 'Absenz angepasst',
    gsw: 'Absenz aapasst',
    en: 'Absence updated',
    fr: 'Absence modifiée',
    it: 'Assenza modificata',
  },
  'absence.updated.body': {
    de: '{editor} hat deine Absenz angepasst (ab {start})',
    gsw: '{editor} het dini Absenz aapasst (ab {start})',
    en: '{editor} updated your absence (from {start})',
    fr: '{editor} a modifié ton absence (à partir du {start})',
    it: '{editor} ha modificato la tua assenza (dal {start})',
  },
  'absence.weekly.created.title': {
    de: 'Wöchentliche Verhinderung eingetragen',
    gsw: 'Wuchetlichi Verhinderig iigtreit',
    en: 'Weekly unavailability added',
    fr: 'Indisponibilité hebdomadaire ajoutée',
    it: 'Indisponibilità settimanale aggiunta',
  },
  'absence.weekly.created.body': {
    de: '{editor} hat eine wöchentliche Verhinderung für dich eingetragen',
    gsw: '{editor} het e wuchetlichi Verhinderig für di iigtreit',
    en: '{editor} added a weekly unavailability for you',
    fr: '{editor} a ajouté une indisponibilité hebdomadaire pour toi',
    it: '{editor} ha aggiunto un’indisponibilità settimanale per te',
  },
  'absence.weekly.updated.title': {
    de: 'Wöchentliche Verhinderung angepasst',
    gsw: 'Wuchetlichi Verhinderig aapasst',
    en: 'Weekly unavailability updated',
    fr: 'Indisponibilité hebdomadaire modifiée',
    it: 'Indisponibilità settimanale modificata',
  },
  'absence.weekly.updated.body': {
    de: '{editor} hat deine wöchentliche Verhinderung angepasst',
    gsw: '{editor} het dini wuchetlichi Verhinderig aapasst',
    en: '{editor} updated your weekly unavailability',
    fr: '{editor} a modifié ton indisponibilité hebdomadaire',
    it: '{editor} ha modificato la tua indisponibilità settimanale',
  },
  'message.generic': {
    de: 'Neue Nachricht in KSCW',
    gsw: 'Neui Nachricht i KSCW',
    en: 'New message in KSCW',
    fr: 'Nouveau message sur KSCW',
    it: 'Nuovo messaggio in KSCW',
  },
  'trainingCancelled.title': {
    de: 'Training abgesagt',
    gsw: 'Training abgseit',
    en: 'Training cancelled',
    fr: 'Entraînement annulé',
    it: 'Allenamento annullato',
  },
  'trainingCancelled.body': {
    de: '{team}-Training am {date} wurde abgesagt',
    gsw: '{team}-Training am {date} isch abgseit worde',
    en: '{team} training on {date} was cancelled',
    fr: 'L’entraînement {team} du {date} a été annulé',
    it: 'L’allenamento {team} del {date} è stato annullato',
  },
  // Waiting list (migration 437, kscw-hooks capacity-moves.js). Bumped = somebody
  // with priority took the seat or the cap went down; promoted = a seat freed up.
  // {team} for trainings, {title} for events.
  'waitlistBumped.title': {
    de: 'Auf der Warteliste',
    gsw: 'Uf de Warteliste',
    en: 'On the waiting list',
    fr: 'Sur la liste d’attente',
    it: 'In lista d’attesa',
  },
  'waitlistBumped.training': {
    de: '{team}-Training am {date} ist voll: Du bist auf der Warteliste und rückst automatisch nach, sobald ein Platz frei wird.',
    gsw: '{team}-Training am {date} isch voll: Du bisch uf de Warteliste und rutschisch automatisch nache, sobald en Platz frei wird.',
    en: '{team} training on {date} is full: you are on the waiting list and move up automatically when a spot opens.',
    fr: 'L’entraînement {team} du {date} est complet : tu es sur la liste d’attente et tu remontes automatiquement dès qu’une place se libère.',
    it: 'L’allenamento {team} del {date} è al completo: sei in lista d’attesa e passi avanti automaticamente appena si libera un posto.',
  },
  'waitlistBumped.event': {
    de: '{title} am {date} ist voll: Du bist auf der Warteliste und rückst automatisch nach, sobald ein Platz frei wird.',
    gsw: '{title} am {date} isch voll: Du bisch uf de Warteliste und rutschisch automatisch nache, sobald en Platz frei wird.',
    en: '{title} on {date} is full: you are on the waiting list and move up automatically when a spot opens.',
    fr: '{title} du {date} est complet : tu es sur la liste d’attente et tu remontes automatiquement dès qu’une place se libère.',
    it: '{title} del {date} è al completo: sei in lista d’attesa e passi avanti automaticamente appena si libera un posto.',
  },
  'waitlistPromoted.title': {
    de: 'Du hast einen Platz',
    gsw: 'Du häsch en Platz',
    en: 'You got a spot',
    fr: 'Tu as une place',
    it: 'Hai un posto',
  },
  'waitlistPromoted.training': {
    de: 'Beim {team}-Training am {date} ist ein Platz frei geworden: Du bist jetzt angemeldet.',
    gsw: 'Bim {team}-Training am {date} isch en Platz frei worde: Du bisch jetzt aagmäldet.',
    en: 'A spot opened up at {team} training on {date}: you are now signed up.',
    fr: 'Une place s’est libérée à l’entraînement {team} du {date} : tu es maintenant inscrit·e.',
    it: 'Si è liberato un posto all’allenamento {team} del {date}: ora sei iscritto/a.',
  },
  'waitlistPromoted.event': {
    de: 'Bei {title} am {date} ist ein Platz frei geworden: Du bist jetzt angemeldet.',
    gsw: 'Bi {title} am {date} isch en Platz frei worde: Du bisch jetzt aagmäldet.',
    en: 'A spot opened up at {title} on {date}: you are now signed up.',
    fr: 'Une place s’est libérée pour {title} du {date} : tu es maintenant inscrit·e.',
    it: 'Si è liberato un posto per {title} del {date}: ora sei iscritto/a.',
  },
  // Game guest invitation (migration 271) — a coach opened one of their games to
  // another team or to this player individually. {team} = the inviting team's name,
  // {matchup} = "Home - Away", {date} = dd.mm.yyyy.
  'gameInvite.title': {
    de: 'Für ein Spiel aufgeboten',
    gsw: 'Für es Spiel ufbotte',
    en: 'Called up for a game',
    fr: 'Convoqué pour un match',
    it: 'Convocato per una partita',
  },
  'gameInvite.body': {
    de: '{team} bittet dich um Aushilfe: {matchup} am {date}',
    gsw: '{team} bruucht di als Ushilf: {matchup} am {date}',
    en: '{team} would like you to fill in: {matchup} on {date}',
    fr: '{team} souhaite que tu dépannes : {matchup} le {date}',
    it: '{team} ti chiede di dare una mano: {matchup} il {date}',
  },
  // Same push for a coach / team responsible of a called-up team (migration 408):
  // they come along with their team rather than fill in.
  'gameInviteStaff.body': {
    de: '{team} hat dein Team aufgeboten: {matchup} am {date}',
    gsw: '{team} het dis Team ufbotte: {matchup} am {date}',
    en: '{team} called up your team: {matchup} on {date}',
    fr: '{team} a convoqué ton équipe : {matchup} le {date}',
    it: '{team} ha convocato la tua squadra: {matchup} il {date}',
  },
  // Fines (migration 069) — leader-issued by coach/TR, member is the recipient.
  // {team} = team name, {amount} = "CHF 5.00" (preformatted by caller),
  // {reason} = short freeform from the leader (already trimmed/escaped).
  'fineIssued.title': {
    de: 'Neue Busse',
    gsw: 'Neui Bueß',
    en: 'New fine',
    fr: 'Nouvelle amende',
    it: 'Nuova multa',
  },
  'fineIssued.body': {
    de: '{team} • {amount}: {reason}',
    gsw: '{team} • {amount}: {reason}',
    en: '{team} • {amount}: {reason}',
    fr: '{team} • {amount} : {reason}',
    it: '{team} • {amount}: {reason}',
  },
  'finePaid.title': {
    de: 'Busse bezahlt',
    gsw: 'Bueß zahlt',
    en: 'Fine paid',
    fr: 'Amende payée',
    it: 'Multa pagata',
  },
  'finePaid.body': {
    de: '{team}: {amount} als bezahlt markiert',
    gsw: '{team}: {amount} als zahlt markiert',
    en: '{team}: {amount} marked as paid',
    fr: '{team} : {amount} marqué comme payé',
    it: '{team}: {amount} segnato come pagato',
  },
  'fineWaived.title': {
    de: 'Busse erlassen',
    gsw: 'Bueß erlah',
    en: 'Fine waived',
    fr: 'Amende annulée',
    it: 'Multa annullata',
  },
  'fineWaived.body': {
    de: '{team}: {amount} wurde erlassen',
    gsw: '{team}: {amount} isch erlah worde',
    en: '{team}: {amount} was waived',
    fr: '{team} : {amount} a été annulée',
    it: '{team}: {amount} è stata annullata',
  },
  // Team-level fines (migration 350) — owed by the Teamkasse, so the whole team
  // (players AND staff) is the recipient. {team} = team name, {amount} =
  // preformatted, {reason} = short freeform from the leader.
  'teamFineIssued.title': {
    de: 'Neue Teambusse',
    gsw: 'Neui Teambueß',
    en: 'New team fine',
    fr: 'Nouvelle amende d\'équipe',
    it: 'Nuova multa di squadra',
  },
  'teamFineIssued.body': {
    de: '{team} • {amount}: {reason}',
    gsw: '{team} • {amount}: {reason}',
    en: '{team} • {amount}: {reason}',
    fr: '{team} • {amount} : {reason}',
    it: '{team} • {amount}: {reason}',
  },
  'teamFinePaid.title': {
    de: 'Teambusse bezahlt',
    gsw: 'Teambueß zahlt',
    en: 'Team fine paid',
    fr: 'Amende d\'équipe payée',
    it: 'Multa di squadra pagata',
  },
  'teamFinePaid.body': {
    de: '{team}: {amount} als bezahlt markiert',
    gsw: '{team}: {amount} als zahlt markiert',
    en: '{team}: {amount} marked as paid',
    fr: '{team} : {amount} marqué comme payé',
    it: '{team}: {amount} segnato come pagato',
  },
  'teamFineWaived.title': {
    de: 'Teambusse erlassen',
    gsw: 'Teambueß erlah',
    en: 'Team fine waived',
    fr: 'Amende d\'équipe annulée',
    it: 'Multa di squadra annullata',
  },
  'teamFineWaived.body': {
    de: '{team}: {amount} wurde erlassen',
    gsw: '{team}: {amount} isch erlah worde',
    en: '{team}: {amount} was waived',
    fr: '{team} : {amount} a été annulée',
    it: '{team}: {amount} è stata annullata',
  },
  'fineReminder.title': {
    de: 'Offene Busse(n)',
    gsw: 'Offeni Bueße',
    en: 'Open fine(s)',
    fr: 'Amende(s) ouverte(s)',
    it: 'Multa(e) aperta(e)',
  },
  'fineReminder.body': {
    de: 'Du hast {count} offene Busse(n) – total {amount}',
    gsw: 'Du häsch {count} offeni Bueße — total {amount}',
    en: 'You have {count} open fine(s), total {amount}',
    fr: 'Tu as {count} amende(s) ouverte(s) — total {amount}',
    it: 'Hai {count} multa(e) aperta(e) — totale {amount}',
  },
  // Forms (migrations 086/087) — fired once when a form transitions to open.
  // {title} = form title.
  'formPublished.title': {
    de: 'Neues Formular',
    gsw: 'Neus Formular',
    en: 'New form',
    fr: 'Nouveau formulaire',
    it: 'Nuovo modulo',
  },
  'formPublished.body': {
    de: '{title} – bitte ausfüllen',
    gsw: '{title} — bitte usfülle',
    en: '{title}: please fill in',
    fr: '{title} — merci de remplir',
    it: '{title} — si prega di compilare',
  },
  // Reminder nudge to members who haven't filled the form yet. {title} = form title.
  'formReminder.title': {
    de: 'Erinnerung',
    gsw: 'Erinnerig',
    en: 'Reminder',
    fr: 'Rappel',
    it: 'Promemoria',
  },
  'formReminder.body': {
    de: 'Bitte fülle «{title}» noch aus',
    gsw: 'Bitte füll «{title}» no us',
    en: 'Please still fill in "{title}"',
    fr: 'Merci de remplir ce formulaire : {title}',
    it: 'Si prega di compilare «{title}»',
  },
  // Sent to the form owner (+ co-managers) when a response arrives. {title} = form title.
  'formSubmission.title': {
    de: 'Neue Antwort',
    gsw: 'Neui Antwort',
    en: 'New response',
    fr: 'Nouvelle réponse',
    it: 'Nuova risposta',
  },
  'formSubmission.body': {
    de: 'Neue Antwort auf «{title}»',
    gsw: 'Neui Antwort uf «{title}»',
    en: 'New response to "{title}"',
    fr: 'Nouvelle réponse à « {title} »',
    it: 'Nuova risposta a «{title}»',
  },

  // Licence status (migration 301). {season} = "2026/27".
  //
  // One body per STATE rather than one body with a {status} variable: tPush
  // substitutes the same variable bag into every locale, so a status name
  // passed as a var would arrive in whichever language the sender happened to
  // resolve it in — German push text ending in "Ordered". Spelling the five
  // out is more lines and the only way each locale reads like itself.
  'licenceStatus.title': {
    de: 'Lizenzstatus',
    gsw: 'Lizenzstatus',
    en: 'Licence status',
    fr: 'Statut de licence',
    it: 'Stato della licenza',
  },
  'licenceStatus.body.none': {
    de: 'Für {season} ist keine Lizenz hinterlegt.',
    gsw: 'Für {season} isch kei Lizänz hinterleit.',
    en: 'No licence is on file for {season}.',
    fr: 'Aucune licence enregistrée pour {season}.',
    it: 'Nessuna licenza registrata per {season}.',
  },
  'licenceStatus.body.to_be_ordered': {
    de: 'Deine Lizenz für {season} muss noch bestellt werden.',
    gsw: 'Dini Lizänz für {season} mues no bstellt werde.',
    en: 'Your licence for {season} still has to be ordered.',
    fr: 'Ta licence pour {season} doit encore être commandée.',
    it: 'La tua licenza per {season} deve ancora essere ordinata.',
  },
  'licenceStatus.body.ordered': {
    de: 'Deine Lizenz für {season} ist bestellt.',
    gsw: 'Dini Lizänz für {season} isch bstellt.',
    en: 'Your licence for {season} has been ordered.',
    fr: 'Ta licence pour {season} a été commandée.',
    it: 'La tua licenza per {season} è stata ordinata.',
  },
  'licenceStatus.body.finalized': {
    de: 'Deine Lizenz für {season} ist abgeschlossen – wir warten auf die Bestätigung des Verbands.',
    gsw: 'Dini Lizänz für {season} isch fertig — mir warte uf d Bestätigung vom Verband.',
    en: 'Your licence for {season} is complete. The federation still has to confirm it.',
    fr: 'Ta licence pour {season} est finalisée — en attente de la confirmation de la fédération.',
    it: 'La tua licenza per {season} è completa — in attesa della conferma della federazione.',
  },
  'licenceStatus.body.licenced': {
    de: 'Deine Lizenz für {season} ist vom Verband bestätigt.',
    gsw: 'Dini Lizänz für {season} isch vom Verband bestätigt.',
    en: 'Your licence for {season} is confirmed by the federation.',
    fr: 'Ta licence pour {season} est confirmée par la fédération.',
    it: 'La tua licenza per {season} è confermata dalla federazione.',
  },
  // Car pooling (migration 378, carpools.js). {name} = the other person,
  // {activity} = "<label>, dd.mm.yyyy", {seats} = seat count.
  'carpool.title': {
    de: 'Fahrgemeinschaft',
    gsw: 'Mitfahrgleägeheit',
    en: 'Car pooling',
    fr: 'Covoiturage',
    it: 'Car pooling',
  },
  'carpool_joined.push': {
    de: '{name} fährt bei dir mit ({seats} Platz/Plätze), noch {free} frei: {activity}',
    gsw: '{name} fahrt bi dir mit ({seats} Platz/Plätz), no {free} frei: {activity}',
    en: '{name} took {seats} seat(s) in your car, {free} left: {activity}',
    fr: '{name} a pris {seats} place(s) dans ta voiture, encore {free} libre(s) : {activity}',
    it: '{name} ha preso {seats} posto/i nella tua auto, ne restano {free}: {activity}',
  },
  'carpool_joined_full.push': {
    de: '{name} hat den letzten Platz genommen, dein Auto ist voll: {activity}',
    gsw: '{name} hät de letscht Platz gno, dis Auto isch voll: {activity}',
    en: '{name} took the last seat, your car is full: {activity}',
    fr: '{name} a pris la dernière place, ta voiture est pleine : {activity}',
    it: '{name} ha preso l’ultimo posto, la tua auto è piena: {activity}',
  },
  'carpool_left.push': {
    de: '{name} fährt nicht mehr bei dir mit: {activity}',
    gsw: '{name} fahrt nümm bi dir mit: {activity}',
    en: '{name} left your car: {activity}',
    fr: '{name} ne monte plus dans ta voiture : {activity}',
    it: '{name} non viaggia più con te: {activity}',
  },
  'carpool_taken.push': {
    de: '{name} nimmt dich mit: {activity}',
    gsw: '{name} nimmt di mit: {activity}',
    en: '{name} is giving you a ride: {activity}',
    fr: '{name} t’emmène : {activity}',
    it: '{name} ti dà un passaggio: {activity}',
  },
  'carpool_removed.push': {
    de: '{name} hat dich aus der Fahrt entfernt: {activity}',
    gsw: '{name} hät di us de Fahrt usegnoh: {activity}',
    en: '{name} removed you from their car: {activity}',
    fr: '{name} t’a retiré·e de sa voiture : {activity}',
    it: '{name} ti ha tolto dal suo passaggio: {activity}',
  },
  'carpool_cancelled.push': {
    de: '{name} hat die Fahrt abgesagt – such dir eine neue: {activity}',
    gsw: '{name} hät d Fahrt abgseit — lueg für ä neui: {activity}',
    en: '{name} cancelled the ride. Find another one: {activity}',
    fr: '{name} a annulé le trajet — trouve une autre voiture : {activity}',
    it: '{name} ha annullato il passaggio — cercane un altro: {activity}',
  },
  'carpool_requested.push': {
    de: '{name} sucht eine Mitfahrgelegenheit ({seats} Platz/Plätze): {activity}',
    gsw: '{name} suecht ä Mitfahrgleägeheit ({seats} Platz/Plätz): {activity}',
    en: '{name} needs a ride ({seats} seat(s)): {activity}',
    fr: '{name} cherche un covoiturage ({seats} place(s)) : {activity}',
    it: '{name} cerca un passaggio ({seats} posto/i): {activity}',
  },
  // "Send test notification" in the notification panel (2026-11-02).
  'selftest.title': {
    de: 'Testbenachrichtigung',
    gsw: 'Test-Benachrichtigung',
    en: 'Test notification',
    fr: 'Notification de test',
    it: 'Notifica di prova',
  },
  'selftest.body': {
    de: 'Benachrichtigungen funktionieren auf diesem Gerät.',
    gsw: 'Benachrichtigige funktioniered uf dem Grät.',
    en: 'Notifications work on this device.',
    fr: 'Les notifications fonctionnent sur cet appareil.',
    it: 'Le notifiche funzionano su questo dispositivo.',
  },
  'carpool_offered.push': {
    de: '{name} bietet {seats} Platz/Plätze an: {activity}',
    gsw: '{name} bütet {seats} Platz/Plätz a: {activity}',
    en: '{name} is offering {seats} seat(s): {activity}',
    fr: '{name} propose {seats} place(s) : {activity}',
    it: '{name} offre {seats} posto/i: {activity}',
  },
}

/**
 * Look up a translated push string for a locale, with `{name}` / `{team}`
 * variable substitution. Falls back to `de` if the locale is missing.
 */
export function tPush(locale, key, vars = {}) {
  const row = T[key]
  if (!row) return ''
  const code = LOCALES.includes(locale) ? locale : 'de'
  const tpl = row[code] || row.de || ''
  return tpl.replace(/\{(\w+)\}/g, (_, k) => (vars[k] != null ? String(vars[k]) : ''))
}

/**
 * Convenience helper: bucket recipients and dispatch one push per locale.
 *
 * `sendFn(memberIds, title, body)` is supplied by the caller so this module
 * stays decoupled from the (two) `sendPushToMembers` implementations
 * (kscw-endpoints + kscw-hooks have their own).
 *
 * @param {object} db - knex
 * @param {Array<number|string>} memberIds
 * @param {(ids: any[], title: string, body: string) => Promise<unknown>} sendFn
 * @param {string} titleKey - translation key for the title (or null to use a literal)
 * @param {string} bodyKey - translation key for the body
 * @param {object} vars - variables for both keys
 * @param {string} [literalTitle] - if set, used verbatim in every locale (e.g. user content like an event title or announcement title which is itself already localized)
 */
export async function sendLocalizedPush(db, memberIds, sendFn, titleKey, bodyKey, vars = {}, literalTitle = null) {
  const buckets = await bucketMembersByLocale(db, memberIds)
  for (const code of LOCALES) {
    const ids = buckets[code]
    if (!ids || ids.length === 0) continue
    const title = literalTitle != null ? literalTitle : tPush(code, titleKey, vars)
    const body = tPush(code, bodyKey, vars)
    await sendFn(ids, title, body)
  }
}
