import { describe, it, expect } from 'vitest'
import { easterSunday, holidayFor } from './holidays'

const on = (y: number, m: number, d: number) => holidayFor(new Date(y, m - 1, d))

describe('holidayFor', () => {
  it('runs Christmas from 1 to 25 December and greets on the 25th', () => {
    expect(on(2026, 11, 30).theme).toBeNull()
    expect(on(2026, 12, 1)).toEqual({ theme: 'xmas', greeting: null })
    expect(on(2026, 12, 24)).toEqual({ theme: 'xmas', greeting: null })
    expect(on(2026, 12, 25)).toEqual({ theme: 'xmas', greeting: 'xmas' })
    expect(on(2026, 12, 26).theme).toBeNull()
    expect(on(2026, 12, 30).theme).toBeNull()
  })

  it('has fireworks on 31 December and 1 January only', () => {
    expect(on(2026, 12, 31)).toEqual({ theme: 'nye', greeting: 'nye' })
    expect(on(2027, 1, 1)).toEqual({ theme: 'nye', greeting: 'newYear' })
    expect(on(2027, 1, 2).theme).toBeNull()
  })

  it('marks 1 August and Halloween on the day only', () => {
    expect(on(2027, 7, 31).theme).toBeNull()
    expect(on(2027, 8, 1)).toEqual({ theme: 'aug1', greeting: 'aug1' })
    expect(on(2027, 8, 2).theme).toBeNull()
    expect(on(2027, 10, 31)).toEqual({ theme: 'halloween', greeting: 'halloween' })
    expect(on(2027, 11, 1).theme).toBeNull()
  })

  it('finds Easter and runs Good Friday to Easter Monday', () => {
    expect(easterSunday(2026)).toEqual(new Date(2026, 3, 5))
    expect(easterSunday(2027)).toEqual(new Date(2027, 2, 28))
    expect(easterSunday(2028)).toEqual(new Date(2028, 3, 16))
    expect(on(2027, 3, 25).theme).toBeNull()
    expect(on(2027, 3, 26)).toEqual({ theme: 'easter', greeting: null })
    expect(on(2027, 3, 28)).toEqual({ theme: 'easter', greeting: 'easter' })
    expect(on(2027, 3, 29)).toEqual({ theme: 'easter', greeting: null })
    expect(on(2027, 3, 30).theme).toBeNull()
  })
})
