/** Lowercase and strip diacritics so "muller" finds "Müller". */
export const fold = (s: string): string => s.toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, '')

/** Forgiving match: every space-separated word of the query appears somewhere in the haystack, in any order. */
export function matchesSearch(haystack: string, query: string): boolean {
  const h = fold(haystack)
  return fold(query).split(/\s+/).filter(Boolean).every((w) => h.includes(w))
}
