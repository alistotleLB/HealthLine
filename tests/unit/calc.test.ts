import { describe, expect, it } from 'vitest'
import {
  ageOn,
  changeBetween,
  egfrCkdEpi2021,
  monthsBetween,
  parseRefRange,
  rangeStatus,
  robustTrend
} from '../../src/core/calc'
import type { RefRange } from '../../src/shared/types'

const r = (low: number | null, high: number | null, text = 'x'): RefRange => ({ text, low, high })

describe('changeBetween', () => {
  it('gives absolute and percentage change', () => {
    const c = changeBetween(120, 100)
    expect(c.abs).toBe(20)
    expect(c.pct).toBeCloseTo(20)
  })
  it('handles a fall', () => {
    const c = changeBetween(75, 100)
    expect(c.abs).toBe(-25)
    expect(c.pct).toBeCloseTo(-25)
  })
  it('pct is null when previous is zero', () => {
    expect(changeBetween(5, 0)).toEqual({ abs: 5, pct: null })
    expect(changeBetween(0, 0)).toEqual({ abs: 0, pct: null })
  })
  it('a rise from a negative previous is a positive percentage', () => {
    const c = changeBetween(-1, -2)
    expect(c.abs).toBe(1)
    expect(c.pct).toBeCloseTo(50)
  })
})

describe('monthsBetween', () => {
  it('counts whole months, floored by day of month', () => {
    expect(monthsBetween('2024-01-15', '2025-01-15')).toBe(12)
    expect(monthsBetween('2024-01-15', '2025-01-14')).toBe(11)
    expect(monthsBetween('2024-01-31', '2024-02-29')).toBe(0)
    expect(monthsBetween('2024-03-01', '2024-03-31')).toBe(0)
    expect(monthsBetween('2024-03-01', '2024-03-01')).toBe(0)
  })
  it('accepts datetimes', () => {
    expect(monthsBetween('2024-01-15T08:00:00Z', '2026-07-20T09:30:00Z')).toBe(30)
  })
  it('is negative when reversed', () => {
    expect(monthsBetween('2025-01-15', '2024-01-15')).toBe(-12)
  })
})

describe('ageOn', () => {
  it('counts whole years', () => {
    expect(ageOn('1980-06-15', '2026-06-14')).toBe(45)
    expect(ageOn('1980-06-15', '2026-06-15')).toBe(46)
    expect(ageOn('1980-06-15', '2026-12-01')).toBe(46)
    expect(ageOn('1980-06-15', '2026-01-01T10:00:00Z')).toBe(45)
  })
  it('handles 29 February birthdays', () => {
    expect(ageOn('2000-02-29', '2025-02-28')).toBe(24)
    expect(ageOn('2000-02-29', '2025-03-01')).toBe(25)
  })
})

describe('robustTrend', () => {
  it('reports a Theil-Sen slope per year when 4+ points span 12+ months', () => {
    const pts = [
      { date: '2022-01-01', value: 100 },
      { date: '2023-01-01', value: 110 },
      { date: '2024-01-01', value: 120 },
      { date: '2025-01-01', value: 130 }
    ]
    const t = robustTrend(pts)
    expect(t.status).toBe('ok')
    expect(t.n).toBe(4)
    expect(t.months).toBe(36)
    if (t.status === 'ok') expect(t.perYear).toBeCloseTo(10 * (365.25 / 365), 1)
  })

  it('resists an outlier (median of pairwise slopes)', () => {
    const pts = [
      { date: '2022-01-01', value: 100 },
      { date: '2022-07-02', value: 105 },
      { date: '2023-01-01', value: 500 }, // outlier
      { date: '2023-07-02', value: 115 },
      { date: '2024-01-01', value: 120 }
    ]
    const t = robustTrend(pts)
    expect(t.status).toBe('ok')
    if (t.status === 'ok') {
      expect(t.perYear).toBeGreaterThan(5)
      expect(t.perYear).toBeLessThan(20)
    }
  })

  it('is order-independent', () => {
    const pts = [
      { date: '2024-01-01', value: 4 },
      { date: '2022-01-01', value: 8 },
      { date: '2025-01-01', value: 2 },
      { date: '2023-01-01', value: 6 }
    ]
    const t = robustTrend(pts)
    expect(t.status).toBe('ok')
    if (t.status === 'ok') expect(t.perYear).toBeLessThan(0)
    expect(t.months).toBe(36)
  })

  it('is too thin with 3 points even over years', () => {
    const t = robustTrend([
      { date: '2020-01-01', value: 1 },
      { date: '2022-01-01', value: 2 },
      { date: '2024-01-01', value: 3 }
    ])
    expect(t).toEqual({ status: 'too_thin', n: 3, months: 48 })
  })

  it('is too thin with 4 points within one month', () => {
    const t = robustTrend([
      { date: '2024-03-01', value: 1 },
      { date: '2024-03-08', value: 2 },
      { date: '2024-03-15', value: 3 },
      { date: '2024-03-28', value: 4 }
    ])
    expect(t).toEqual({ status: 'too_thin', n: 4, months: 0 })
  })

  it('is too thin at 11 months, ok at 12', () => {
    const base = [
      { date: '2024-01-15', value: 1 },
      { date: '2024-04-15', value: 2 },
      { date: '2024-08-15', value: 3 }
    ]
    expect(robustTrend([...base, { date: '2024-12-15', value: 4 }]).status).toBe('too_thin')
    expect(robustTrend([...base, { date: '2025-01-15', value: 4 }]).status).toBe('ok')
  })

  it('excludes bounded points from the slope and from n', () => {
    const pts = [
      { date: '2022-01-01', value: 0.01, comparator: '<' as const },
      { date: '2022-06-01', value: 1 },
      { date: '2023-01-01', value: 2 },
      { date: '2023-06-01', value: 3 },
      { date: '2024-01-01', value: 4 },
      { date: '2025-01-01', value: 999, comparator: '>' as const }
    ]
    const t = robustTrend(pts)
    expect(t.n).toBe(4)
    expect(t.months).toBe(19)
    expect(t.status).toBe('ok')
    if (t.status === 'ok') expect(t.perYear).toBeGreaterThan(1.5)
    if (t.status === 'ok') expect(t.perYear).toBeLessThan(2.5)
  })

  it('is too thin when bounded points leave fewer than 4', () => {
    const t = robustTrend([
      { date: '2022-01-01', value: 1 },
      { date: '2023-01-01', value: 2 },
      { date: '2024-01-01', value: 3 },
      { date: '2025-01-01', value: 0.01, comparator: '<' }
    ])
    expect(t).toEqual({ status: 'too_thin', n: 3, months: 24 })
  })

  it('handles no and one point', () => {
    expect(robustTrend([])).toEqual({ status: 'too_thin', n: 0, months: 0 })
    expect(robustTrend([{ date: '2024-01-01', value: 3 }])).toEqual({ status: 'too_thin', n: 1, months: 0 })
  })

  it('treats comparator null like no comparator', () => {
    const t = robustTrend([
      { date: '2022-01-01', value: 1, comparator: null },
      { date: '2023-01-01', value: 1, comparator: null },
      { date: '2024-01-01', value: 1, comparator: null },
      { date: '2025-01-01', value: 1, comparator: null }
    ])
    expect(t).toEqual({ status: 'ok', perYear: 0, n: 4, months: 36 })
  })
})

describe('egfrCkdEpi2021', () => {
  // Published test table: National Kidney Foundation, "Example request or ticket to the IT team to
  // implement the CKD-EPI 2021 equation to calculate eGFR from creatinine" (kidney.org), page 2.
  const published: [number, 'male' | 'female', number, number][] = [
    [18, 'male', 0.9, 127],
    [18, 'male', 0.91, 125],
    [18, 'female', 0.7, 128],
    [18, 'female', 0.71, 126],
    [90, 'male', 0.5, 97],
    [90, 'male', 1.5, 44],
    [90, 'female', 0.5, 89],
    [90, 'female', 1.5, 33]
  ]
  it.each(published)('age %i %s creatinine %f -> %i', (age, sex, scr, expected) => {
    expect(Math.round(egfrCkdEpi2021(scr, age, sex))).toBe(expected)
  })
  it('falls as creatinine rises and with age', () => {
    expect(egfrCkdEpi2021(1.2, 50, 'male')).toBeLessThan(egfrCkdEpi2021(1.0, 50, 'male'))
    expect(egfrCkdEpi2021(1.0, 70, 'male')).toBeLessThan(egfrCkdEpi2021(1.0, 50, 'male'))
  })
})

describe('rangeStatus', () => {
  it('plain values against a closed range', () => {
    expect(rangeStatus(3.4, null, r(3.5, 5))).toBe('low')
    expect(rangeStatus(3.5, null, r(3.5, 5))).toBe('normal')
    expect(rangeStatus(5, null, r(3.5, 5))).toBe('normal')
    expect(rangeStatus(5.1, null, r(3.5, 5))).toBe('high')
  })
  it('plain values against open ranges', () => {
    expect(rangeStatus(142, null, r(null, 130))).toBe('high')
    expect(rangeStatus(-5, null, r(null, 130))).toBe('normal')
    expect(rangeStatus(38, null, r(40, null))).toBe('low')
    expect(rangeStatus(1000, null, r(40, null))).toBe('normal')
  })
  it('unknown without a usable range', () => {
    expect(rangeStatus(5, null, null)).toBe('unknown')
    expect(rangeStatus(5, null, r(null, null))).toBe('unknown')
    expect(rangeStatus(Number.NaN, null, r(1, 2))).toBe('unknown')
  })
  it('"<" values', () => {
    expect(rangeStatus(0.01, '<', r(0.05, 1))).toBe('low')
    expect(rangeStatus(0.05, '<', r(0.05, 1))).toBe('low')
    expect(rangeStatus(5, '<', r(null, 10))).toBe('normal')
    expect(rangeStatus(10, '<', r(null, 10))).toBe('normal')
    expect(rangeStatus(5, '<', r(3, 10))).toBe('unknown')
    expect(rangeStatus(20, '<', r(null, 10))).toBe('unknown')
  })
  it('"<=" values', () => {
    expect(rangeStatus(0.05, '<=', r(0.05, 1))).toBe('unknown')
    expect(rangeStatus(0.04, '<=', r(0.05, 1))).toBe('low')
    expect(rangeStatus(10, '<=', r(null, 10))).toBe('normal')
  })
  it('">" values', () => {
    expect(rangeStatus(200, '>', r(null, 150))).toBe('high')
    expect(rangeStatus(150, '>', r(null, 150))).toBe('high')
    expect(rangeStatus(90, '>', r(60, null))).toBe('normal')
    expect(rangeStatus(100, '>', r(60, 150))).toBe('unknown')
    expect(rangeStatus(30, '>', r(60, null))).toBe('unknown')
  })
  it('">=" values', () => {
    expect(rangeStatus(150, '>=', r(null, 150))).toBe('unknown')
    expect(rangeStatus(151, '>=', r(null, 150))).toBe('high')
    expect(rangeStatus(60, '>=', r(60, null))).toBe('normal')
  })
})

describe('strict bounds in the printed range', () => {
  it('"< 5.7" excludes 5.7; "≤ 5.7" includes it', () => {
    expect(rangeStatus(5.7, null, r(null, 5.7, '< 5.7'))).toBe('high')
    expect(rangeStatus(5.6, null, r(null, 5.7, '< 5.7'))).toBe('normal')
    expect(rangeStatus(5.7, null, r(null, 5.7, '≤ 5.7'))).toBe('normal')
    expect(rangeStatus(5.7, null, r(null, 5.7, '<= 5.7'))).toBe('normal')
    expect(rangeStatus(5, null, r(null, 5, 'up to 5'))).toBe('normal')
    expect(rangeStatus(5, null, r(null, 5, 'inférieur à 5'))).toBe('high')
  })
  it('"> 40" excludes 40; "≥ 40" includes it', () => {
    expect(rangeStatus(40, null, r(40, null, '> 40'))).toBe('low')
    expect(rangeStatus(40, null, r(40, null, '≥ 40'))).toBe('normal')
    expect(rangeStatus(40, null, r(40, null, 'sup. à 40'))).toBe('low')
  })
  it('bounded values against strict bounds', () => {
    expect(rangeStatus(5.7, '<', r(null, 5.7, '< 5.7'))).toBe('normal')
    expect(rangeStatus(5.7, '<=', r(null, 5.7, '< 5.7'))).toBe('unknown')
    expect(rangeStatus(5.7, '>=', r(null, 5.7, '< 5.7'))).toBe('high')
    expect(rangeStatus(40, '<=', r(40, null, '> 40'))).toBe('low')
    expect(rangeStatus(40, '>', r(40, null, '> 40'))).toBe('normal')
    expect(rangeStatus(40, '>=', r(40, null, '> 40'))).toBe('unknown')
  })
  it('a parsed thousands range classifies platelets correctly', () => {
    expect(rangeStatus(250000, null, parseRefRange('150,000 - 450,000', { decimalSeparator: '.' }))).toBe('normal')
  })
})

describe('parseRefRange', () => {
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
    ['≥ 60', 60, null],
    ['>= 60', 60, null],
    ['<= 1.0', null, 1],
    ['Up to 41', null, 41],
    ['up to 41', null, 41],
    ['inf. à 1,0', null, 1],
    ['inférieur à 5', null, 5],
    ['sup. à 40', 40, null],
    ['supérieure à 40', 40, null],
    ['  3.5 - 5.0  ', 3.5, 5],
    ['1,234.5 - 2,000.5', 1234.5, 2000.5],
    ['150000 - 450000', 150000, 450000],
    ['1,000,000 - 2,000,000', 1000000, 2000000],
    ['0,125 - 0,500', 0.125, 0.5]
  ]
  it.each(cases)('%s', (text, low, high) => {
    expect(parseRefRange(text)).toEqual({ text, low, high })
  })
  it('keeps the text exactly as given', () => {
    expect(parseRefRange(' 3,5 – 5,0 ')?.text).toBe(' 3,5 – 5,0 ')
  })
  it('a comma before exactly three digits is ambiguous without a hint, so the range goes to review', () => {
    for (const t of ['1,200 - 2,400', '150,000 - 450,000', '1,000 - 4,500', '< 1,000', '> 1,500', '3,5 - 1,200'])
      expect(parseRefRange(t)).toBeNull()
  })
  it("decimalSeparator ',' reads every comma as a decimal comma", () => {
    const o = { decimalSeparator: ',' } as const
    expect(parseRefRange('1,200 - 2,400', o)).toEqual({ text: '1,200 - 2,400', low: 1.2, high: 2.4 })
    expect(parseRefRange('3,5 - 5,0', o)).toEqual({ text: '3,5 - 5,0', low: 3.5, high: 5 })
    expect(parseRefRange('< 0,125', o)).toEqual({ text: '< 0,125', low: null, high: 0.125 })
    expect(parseRefRange('3.5 - 5.0', o)).toEqual({ text: '3.5 - 5.0', low: 3.5, high: 5 })
    expect(parseRefRange('1,234.5 - 2,000.5', o)).toBeNull()
    expect(parseRefRange('1,000,000 - 2,000,000', o)).toBeNull()
  })
  it("decimalSeparator '.' reads a comma as a thousands separator", () => {
    const o = { decimalSeparator: '.' } as const
    expect(parseRefRange('1,200 - 2,400', o)).toEqual({ text: '1,200 - 2,400', low: 1200, high: 2400 })
    expect(parseRefRange('150,000 - 450,000', o)).toEqual({ text: '150,000 - 450,000', low: 150000, high: 450000 })
    expect(parseRefRange('1,000 - 4,500', o)).toEqual({ text: '1,000 - 4,500', low: 1000, high: 4500 })
    expect(parseRefRange('< 1,000', o)).toEqual({ text: '< 1,000', low: null, high: 1000 })
    expect(parseRefRange('1,234.5 - 2,000.5', o)).toEqual({ text: '1,234.5 - 2,000.5', low: 1234.5, high: 2000.5 })
    expect(parseRefRange('3.5 - 5.0', o)).toEqual({ text: '3.5 - 5.0', low: 3.5, high: 5 })
    expect(parseRefRange('3,5 - 5,0', o)).toBeNull()
  })
  it('returns null for anything else', () => {
    for (const t of ['', '   ', 'Negative', 'see comment', '5.0 - 3.5', '3.5 - ', '< ', 'abc 3.5 - 5.0', '3.5 - 5.0 - 7']) {
      expect(parseRefRange(t)).toBeNull()
    }
  })
})
