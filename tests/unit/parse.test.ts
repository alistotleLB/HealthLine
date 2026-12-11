import { describe, expect, it } from 'vitest'
import { isFlagText, isQualitativeWord, parseDate, parseNumber, parseRange, splitLeadingNumber, stripRangeBrackets } from '../../src/core/parse'

describe('parseNumber', () => {
  it('reads decimal points and commas with printed decimals', () => {
    expect(parseNumber('4.3')).toEqual({ value: 4.3, comparator: null, decimals: 1 })
    expect(parseNumber('2.10')).toEqual({ value: 2.1, comparator: null, decimals: 2 })
    expect(parseNumber('5,6')).toEqual({ value: 5.6, comparator: null, decimals: 1 })
    expect(parseNumber('0,123')).toEqual({ value: 0.123, comparator: null, decimals: 3 })
    expect(parseNumber('98')).toEqual({ value: 98, comparator: null, decimals: 0 })
  })
  it('reads thousands separated by commas or spaces', () => {
    expect(parseNumber('6,800')?.value).toBe(6800)
    expect(parseNumber('248,000')?.value).toBe(248000)
    expect(parseNumber('1,234,567')?.value).toBe(1234567)
    expect(parseNumber('7 800')?.value).toBe(7800)
    expect(parseNumber('265 000')?.value).toBe(265000)
    expect(parseNumber('265 000')?.value).toBe(265000)
    expect(parseNumber('1,234.5')).toEqual({ value: 1234.5, comparator: null, decimals: 1 })
    expect(parseNumber('1.234,5')).toEqual({ value: 1234.5, comparator: null, decimals: 1 })
  })
  it('treats "1,234" as a decimal when the report uses decimal commas', () => {
    expect(parseNumber('1,234', { decimalComma: true })?.value).toBe(1.234)
    expect(parseNumber('1,234', { decimalComma: false })?.value).toBe(1234)
  })
  it('reads comparators', () => {
    expect(parseNumber('<0.01')).toEqual({ value: 0.01, comparator: '<', decimals: 2 })
    expect(parseNumber('< 0.01')?.comparator).toBe('<')
    expect(parseNumber('>= 60')?.comparator).toBe('>=')
    expect(parseNumber('≤5')?.comparator).toBe('<=')
    expect(parseNumber('≥ 90')?.comparator).toBe('>=')
    expect(parseNumber('>1000')).toEqual({ value: 1000, comparator: '>', decimals: 0 })
  })
  it('rejects text that is not one number', () => {
    for (const t of ['', 'Negative', '12/03/1984', '1.2.3x', '7 80', '4,52 HH', '12h58', '—']) expect(parseNumber(t)).toBeNull()
  })
  it('reads negative numbers', () => {
    expect(parseNumber('-2.5')?.value).toBe(-2.5)
  })
})

describe('splitLeadingNumber', () => {
  it('splits a value from trailing marks', () => {
    expect(splitLeadingNumber('4,52 HH')).toMatchObject({ numberText: '4,52', rest: 'HH' })
    expect(splitLeadingNumber('6.1 ▲ High')).toMatchObject({ numberText: '6.1', rest: '▲ High' })
    expect(splitLeadingNumber('8 300')).toMatchObject({ numberText: '8 300', rest: '' })
    expect(splitLeadingNumber('< 0.01')).toMatchObject({ numberText: '< 0.01', rest: '' })
    expect(splitLeadingNumber('98 mg/dL')).toMatchObject({ numberText: '98', rest: 'mg/dL' })
    expect(splitLeadingNumber('Negative')).toBeNull()
  })
})

describe('parseRange', () => {
  it('reads closed ranges in both decimal styles', () => {
    expect(parseRange('3.5 - 5.0')).toMatchObject({ low: 3.5, high: 5 })
    expect(parseRange('3,5 - 5,0')).toMatchObject({ low: 3.5, high: 5 })
    expect(parseRange('0.70-1.30')).toMatchObject({ low: 0.7, high: 1.3 })
    expect(parseRange('4 000 - 10 000')).toMatchObject({ low: 4000, high: 10000 })
    expect(parseRange('150,000 - 400,000')).toMatchObject({ low: 150000, high: 400000 })
    expect(parseRange('(0,70 - 1,40)')).toMatchObject({ low: 0.7, high: 1.4, text: '0,70 - 1,40' })
    expect(parseRange('70 – 100')).toMatchObject({ low: 70, high: 100 })
    expect(parseRange('10 to 20')).toMatchObject({ low: 10, high: 20 })
  })
  it('reads open ranges', () => {
    expect(parseRange('< 200')).toMatchObject({ low: null, high: 200 })
    expect(parseRange('> 60')).toMatchObject({ low: 60, high: null })
    expect(parseRange('<= 5')).toMatchObject({ low: null, high: 5 })
    expect(parseRange('(< 2,00)')).toMatchObject({ low: null, high: 2, text: '< 2,00' })
    expect(parseRange('up to 40')).toMatchObject({ low: null, high: 40 })
  })
  it('reads ranges written in words', () => {
    expect(parseRange('Up to 200')).toMatchObject({ low: null, high: 200, text: 'Up to 200' })
    expect(parseRange('Above 40')).toMatchObject({ low: 40, high: null })
    expect(parseRange('Below 5.7')).toMatchObject({ low: null, high: 5.7 })
    expect(parseRange('Greater than 60')).toMatchObject({ low: 60, high: null })
    expect(parseRange("Jusqu'à 1,40", { decimalComma: true })).toMatchObject({ low: null, high: 1.4 })
    expect(parseRange('حتى 150')).toMatchObject({ low: null, high: 150 })
    expect(parseRange('Above range')).toBeNull()
  })
  it('returns null for words and reversed ranges', () => {
    expect(parseRange('Negative')).toBeNull()
    expect(parseRange('5 - 3')).toBeNull()
    expect(parseRange('g/L (< 2,00)')).toBeNull()
  })
  it('strips decorative brackets only', () => {
    expect(stripRangeBrackets('[ (3.5 - 5.0) ]')).toBe('3.5 - 5.0')
    expect(stripRangeBrackets('< 200')).toBe('< 200')
  })
})

describe('parseDate', () => {
  it('reads unambiguous day-first dates with times', () => {
    expect(parseDate('14/02/2025 08:10')).toEqual({ printed: '14/02/2025 08:10', iso: '2025-02-14T08:10', candidates: [] })
    expect(parseDate('Prélevé le 20/06/2025 à 07h55')?.iso).toBe('2025-06-20T07:55')
  })
  it('asks when both day/month readings are valid', () => {
    const d = parseDate('04/05/2025')
    expect(d?.iso).toBeNull()
    expect(d?.candidates).toEqual(['2025-05-04', '2025-04-05'])
    expect(parseDate('03/06/2025 à 11:40')?.candidates).toEqual(['2025-06-03T11:40', '2025-03-06T11:40'])
  })
  it('uses the layout memory when it knows the order', () => {
    expect(parseDate('04/05/2025', 'DMY')?.iso).toBe('2025-05-04')
    expect(parseDate('04/05/2025', 'MDY')?.iso).toBe('2025-04-05')
  })
  it('does not ask when the day and month are equal or only one reading is valid', () => {
    expect(parseDate('05/05/2025')?.iso).toBe('2025-05-05')
    expect(parseDate('12/31/2025')?.iso).toBe('2025-12-31')
  })
  it('reads ISO, month names and two-digit years', () => {
    expect(parseDate('2025-03-18')?.iso).toBe('2025-03-18')
    expect(parseDate('18-Mar-2025 09:20')?.iso).toBe('2025-03-18T09:20')
    expect(parseDate('4 mai 2025')?.iso).toBe('2025-05-04')
    expect(parseDate('14/02/25')?.iso).toBe('2025-02-14')
    expect(parseDate('03/04/2025 2:15 pm', 'DMY')?.iso).toBe('2025-04-03T14:15')
  })
  it('reads dates after a weekday, with dots, month first or with a two-digit year', () => {
    expect(parseDate('Tue 06 Oct 2026 07:55')?.iso).toBe('2026-10-06T07:55')
    expect(parseDate('Tuesday, 6th October 2026')?.iso).toBe('2026-10-06')
    expect(parseDate('14.10.2026 - 08:20')?.iso).toBe('2026-10-14T08:20')
    expect(parseDate('Oct 6, 2026 at 4:30 pm')?.iso).toBe('2026-10-06T16:30')
    expect(parseDate('06-Oct-26')?.iso).toBe('2026-10-06')
    expect(parseDate('12 févr. 2026')?.iso).toBe('2026-02-12')
    // Words that are not months are not dates.
    expect(parseDate('40 Above 75')).toBeNull()
  })
  it('returns no date for impossible or missing dates', () => {
    expect(parseDate('31/02/2025')?.iso ?? null).toBeNull()
    expect(parseDate('no date here')).toBeNull()
  })
})

describe('words', () => {
  it('recognises qualitative results in three languages', () => {
    for (const w of ['Negative', 'Trace', 'Négatif', 'Clear', 'Yellow', '2+', 'سلبي']) expect(isQualitativeWord(w)).toBe(true)
    expect(isQualitativeWord('Résultat communiqué')).toBe(false)
  })
  it('recognises flag marks', () => {
    for (const f of ['H', 'L', 'HH', '↓', '▲ High', 'B', 'A', 'مرتفع']) expect(isFlagText(f)).toBe(true)
    expect(isFlagText('mg/dL')).toBe(false)
  })
  it('recognises flags written as words in a comment column', () => {
    for (const f of ['Above range', 'Below range', 'Above normal', 'Out of range', '▲ Above range', 'Au-dessus', 'Elevated']) expect(isFlagText(f)).toBe(true)
    for (const f of ['Repeat advised', 'range', 'Haemolysed sample']) expect(isFlagText(f)).toBe(false)
  })
})

describe('dot thousands on a decimal-comma report', () => {
  it('reads "248.000" as 248000 only when the report uses decimal commas', () => {
    expect(parseNumber('248.000', { decimalComma: true })).toEqual({ value: 248000, comparator: null, decimals: 0 })
    expect(parseNumber('248.000', { decimalComma: false })).toEqual({ value: 248, comparator: null, decimals: 3 })
    expect(parseRange('150.000 - 400.000', { decimalComma: true })).toMatchObject({ low: 150000, high: 400000 })
    expect(parseNumber('5,6', { decimalComma: true })).toEqual({ value: 5.6, comparator: null, decimals: 1 })
  })
})
