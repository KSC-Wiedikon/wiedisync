import { describe, expect, it } from 'vitest'
import { fallbackText } from './fallbackText'

describe('fallbackText', () => {
  it('uses the saved app language first', () => {
    expect(fallbackText('gsw', 'fr-CH').reload).toBe('Siite neu lade')
  })
  it('falls back to the browser language, then English', () => {
    expect(fallbackText(null, 'it-CH').reload).toBe('Ricarica la pagina')
    expect(fallbackText(null, 'es-ES').reload).toBe('Reload page')
    expect(fallbackText('xx', '').reload).toBe('Reload page')
  })
})
