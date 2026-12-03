// Text for the error and stale-version screens. These render when i18n may not
// have loaded, so they carry their own small table instead of using t().
const TEXT = {
  de: { errorTitle: 'Etwas ist schiefgelaufen', errorBody: 'Ein unerwarteter Fehler ist aufgetreten.', reload: 'Seite neu laden', staleTitle: 'Eine neue Version ist verfügbar', staleBody: 'Bitte neu laden, um weiterzumachen.' },
  gsw: { errorTitle: 'Öppis isch schiefgloffe', errorBody: 'En unerwartete Fähler isch passiert.', reload: 'Siite neu lade', staleTitle: 'Es git e neui Version', staleBody: 'Bitte neu lade, zum wiitermache.' },
  en: { errorTitle: 'Something went wrong', errorBody: 'An unexpected error occurred.', reload: 'Reload page', staleTitle: 'A new version is available', staleBody: 'Reload to continue.' },
  fr: { errorTitle: 'Une erreur est survenue', errorBody: 'Une erreur inattendue s’est produite.', reload: 'Recharger la page', staleTitle: 'Une nouvelle version est disponible', staleBody: 'Recharge la page pour continuer.' },
  it: { errorTitle: 'Qualcosa è andato storto', errorBody: 'Si è verificato un errore imprevisto.', reload: 'Ricarica la pagina', staleTitle: 'È disponibile una nuova versione', staleBody: 'Ricarica la pagina per continuare.' },
}

type Lang = keyof typeof TEXT

/** Same choice as i18n's first language: saved app language, else browser, else English. */
export function fallbackText(saved?: string | null, browser?: string) {
  if (saved === undefined) {
    try { saved = localStorage.getItem('wiedisync-lang') } catch { saved = null }
  }
  if (browser === undefined) browser = typeof navigator !== 'undefined' ? navigator.language : ''
  const lang = saved && saved in TEXT ? saved : (browser ?? '').slice(0, 2)
  return TEXT[(lang in TEXT ? lang : 'en') as Lang]
}
