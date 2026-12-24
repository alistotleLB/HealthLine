import { describe, expect, it } from 'vitest'
import { ambiguousTypedNumber, isFlagText, isQualitativeWord, parseDate, parseNumber, parseRange, readTypedLimit, readTypedNumber, readTypedRange, splitLeadingNumber, stripRangeBrackets } from '../../src/core/parse'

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
    // The lab's arrow stuck to the number, as a reader may join them: never part of it.
    expect(splitLeadingNumber('5,9↑')).toMatchObject({ numberText: '5,9', rest: '↑' })
    expect(splitLeadingNumber('5.9▼▼ mmol/L')).toMatchObject({ numberText: '5.9', rest: '▼▼ mmol/L' })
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

describe('typed numbers (audit A1, A21): a point is a decimal point, ambiguity is asked about', () => {
  it('reads a typed point as a decimal point, even on a decimal-comma report', () => {
    expect(parseNumber('0.125', { decimalComma: true, typed: true })).toEqual({ value: 0.125, comparator: null, decimals: 3 })
    expect(parseNumber('1.25', { decimalComma: true, typed: true })).toEqual({ value: 1.25, comparator: null, decimals: 2 })
    expect(parseNumber('1.234.567', { decimalComma: true, typed: true })).toEqual({ value: 1234567, comparator: null, decimals: 0 })
  })
  it('names the number that could be read two ways', () => {
    expect(ambiguousTypedNumber('1.250', true)).toEqual({ token: '1.250', thousands: 1250, decimal: 1.25 })
    expect(ambiguousTypedNumber('150.000 - 400.000', true)).toEqual({ token: '150.000', thousands: 150000, decimal: 150 })
    expect(ambiguousTypedNumber('1,200', null)).toEqual({ token: '1,200', thousands: 1200, decimal: 1.2 })
    expect(ambiguousTypedNumber('0.125', true)).toBeNull()
    expect(ambiguousTypedNumber('1.250', false)).toBeNull()
    expect(ambiguousTypedNumber('1.250', null)).toBeNull()
    expect(ambiguousTypedNumber('1,250', true)).toBeNull()
    expect(ambiguousTypedNumber('1,250', false)).toBeNull()
  })
  it('readTypedNumber gives a number, a plain question, or null', () => {
    expect(readTypedNumber('1,2', null)).toEqual({ value: 1.2, comparator: null, decimals: 1 })
    expect(readTypedNumber('1,200', null)).toEqual({ error: '"1,200" could mean 1200 or 1.2. Type it without the comma, or with a point.' })
    expect(readTypedNumber('1.250', true)).toEqual({ error: '"1.250" could mean 1250 or 1.25. Type it without the point, or with a comma.' })
    expect(readTypedNumber('<0.01', true)).toEqual({ value: 0.01, comparator: '<', decimals: 2 })
    expect(readTypedNumber('abc', null)).toBeNull()
    expect(readTypedNumber('', null)).toBeNull()
  })
  it('readTypedRange keeps the text as typed and asks about ambiguous numbers', () => {
    expect(readTypedRange(' 3,5 – 5,0 ', true)).toEqual({ text: '3,5 – 5,0', low: 3.5, high: 5 })
    expect(readTypedRange('0.125 - 0.500', true)).toEqual({ text: '0.125 - 0.500', low: 0.125, high: 0.5 })
    expect(readTypedRange('above 40', null)).toEqual({ text: 'above 40', low: 40, high: null })
    expect(readTypedRange('4,000 - 11,000', null)).toEqual({ error: '"4,000" could mean 4000 or 4. Type it without the comma, or with a point.' })
    expect(readTypedRange('5 - 3', null)).toBeNull()
  })
})

describe('parseRange: every spelling the app reads (one reader, audit A32)', () => {
  const cases: [string, number | null, number | null][] = [
    ['3.5 - 5.0', 3.5, 5],
    ['3,5 – 5,0', 3.5, 5],
    ['3.5-5.0', 3.5, 5],
    ['30 to 400', 30, 400],
    ['0.5—1.2', 0.5, 1.2],
    ['< 200', null, 200],
    ['<200', null, 200],
    ['> 40', 40, null],
    ['≤ 5.7', null, 5.7],
    ['⩽ 5.7', null, 5.7],
    ['=< 5.7', null, 5.7],
    ['≥ 60', 60, null],
    ['=> 60', 60, null],
    ['>= 60', 60, null],
    ['<= 1.0', null, 1],
    ['Up to 41', null, 41],
    ['inf. à 1,0', null, 1],
    ['inférieur à 5', null, 5],
    ['inférieure ou égal à 5', null, 5],
    ['sup. à 40', 40, null],
    ['supérieure à 40', 40, null],
    ['above 40', 40, null],
    ['1,234.5 - 2,000.5', 1234.5, 2000.5],
    ['150000 - 450000', 150000, 450000],
    ['1,000,000 - 2,000,000', 1000000, 2000000],
    ['0,125 - 0,500', 0.125, 0.5]
  ]
  it.each(cases)('%s', (text, low, high) => {
    expect(parseRange(text)).toMatchObject({ low, high })
  })
  it('returns null for anything else', () => {
    for (const t of ['', '   ', 'Negative', 'see comment', '5.0 - 3.5', '3.5 - ', '< ', 'abc 3.5 - 5.0', '3.5 - 5.0 - 7']) expect(parseRange(t)).toBeNull()
  })
})

describe('typed limits for personal targets (audit A21)', () => {
  it('asks about "1,200" instead of saving 1.2', () => {
    expect(readTypedLimit('1,200')).toEqual({ error: '"1,200" could mean 1200 or 1.2. Type it without the comma, or with a point.' })
    expect(readTypedLimit('1,2')).toBe(1.2)
    expect(readTypedLimit(' 4.5 ')).toBe(4.5)
    expect(readTypedLimit('1200')).toBe(1200)
    expect(readTypedLimit('')).toBeNull()
    expect(readTypedLimit('<5')).toEqual({ error: null })
    expect(readTypedLimit('abc')).toEqual({ error: null })
  })
})

describe('a range with two comparators (Codex review of 1.1.0)', () => {
  it('is refused, never read the opposite way', () => {
    for (const t of ['> <40', '< >40', '<= <5', 'up to <40', 'above >40', 'below >5']) expect(parseRange(t)).toBeNull()
    expect(parseRange('< 40')).toMatchObject({ low: null, high: 40 })
  })
})
