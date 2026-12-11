import type { Comparator, RangeStatus, RateResult, RefRange, Sex } from '../shared/types'

const MS_PER_DAY = 86_400_000
const DAYS_PER_YEAR = 365.25

/** Splits the date part of an ISO date or datetime ("2026-11-28" or "2026-11-28T08:15:00Z"). */
function dateParts(iso: string): { y: number; m: number; d: number } {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso.trim())
  if (!match) throw new Error(`core: not an ISO date: ${iso}`)
  return { y: Number(match[1]), m: Number(match[2]), d: Number(match[3]) }
}

function toTime(iso: string): number {
  const t = Date.parse(iso)
  if (Number.isNaN(t)) throw new Error(`core: not an ISO date: ${iso}`)
  return t
}

function median(sorted: number[]): number {
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

/** Absolute and percentage change from previous to current. pct is null when previous is 0. */
export function changeBetween(current: number, previous: number): { abs: number; pct: number | null } {
  const abs = current - previous
  // Divide by |previous| so a rise is always a positive percentage, even from a negative start.
  const pct = previous === 0 ? null : (abs / Math.abs(previous)) * 100
  return { abs, pct }
}

/**
 * Robust trend (Theil-Sen slope, per year) over comparable points.
 * Only when at least 4 points span at least 12 months; otherwise status 'too_thin'.
 * Points with a comparator (bounded values) are excluded from the slope and from n.
 */
export function robustTrend(points: { date: string; value: number; comparator?: Comparator | null }[]): RateResult {
  const usable = points
    .filter((p) => (p.comparator === null || p.comparator === undefined) && Number.isFinite(p.value))
    .map((p) => ({ t: toTime(p.date), date: p.date, value: p.value }))
    .sort((a, b) => a.t - b.t)

  const n = usable.length
  const months = n >= 2 ? monthsBetween(usable[0].date, usable[n - 1].date) : 0
  if (n < 4 || months < 12) return { status: 'too_thin', n, months }

  const slopes: number[] = []
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const years = (usable[j].t - usable[i].t) / MS_PER_DAY / DAYS_PER_YEAR
      if (years > 0) slopes.push((usable[j].value - usable[i].value) / years)
    }
  }
  slopes.sort((a, b) => a - b)
  return { status: 'ok', perYear: median(slopes), n, months }
}

/** Whole years of age on a given date. */
export function ageOn(dateOfBirth: string, onDate: string): number {
  const b = dateParts(dateOfBirth)
  const o = dateParts(onDate)
  let age = o.y - b.y
  if (o.m < b.m || (o.m === b.m && o.d < b.d)) age -= 1
  return age
}

/**
 * eGFR, CKD-EPI 2021 race-free equation. Creatinine in mg/dL. Result mL/min/1.73 m².
 *
 * eGFR = 142 × min(Scr/κ, 1)^α × max(Scr/κ, 1)^−1.200 × 0.9938^Age × 1.012 [if female]
 * κ = 0.7 (female) / 0.9 (male); α = −0.241 (female) / −0.302 (male).
 * Sources: Inker LA et al., N Engl J Med 2021;385:1737-49; coefficients as published by the
 * National Kidney Foundation, "CKD-EPI Creatinine Equation (2021)",
 * https://www.kidney.org/ckd-epi-creatinine-equation-2021-0 (checked 2026-12-11), and the NKF
 * "example IT ticket" test table used in tests/unit/calc.test.ts.
 * Unrounded; the lab convention is to report whole numbers. Intended for adults (18+).
 */
export function egfrCkdEpi2021(creatinineMgDl: number, ageYears: number, sex: Sex): number {
  const female = sex === 'female'
  const kappa = female ? 0.7 : 0.9
  const alpha = female ? -0.241 : -0.302
  const ratio = creatinineMgDl / kappa
  return (
    142 *
    Math.pow(Math.min(ratio, 1), alpha) *
    Math.pow(Math.max(ratio, 1), -1.2) *
    Math.pow(0.9938, ageYears) *
    (female ? 1.012 : 1)
  )
}

/**
 * Which bounds of a printed range are strict. "< 5.7" excludes 5.7 itself; "≤ 5.7", "up to 5.7" and "3.5 - 5.0" include it.
 * Read from the printed text so the RefRange contract stays {text, low, high}.
 */
export function refStrictness(ref: RefRange): { lowStrict: boolean; highStrict: boolean } {
  const s = (ref.text ?? '').trim().toLowerCase()
  const strictBelow = /^<(?!=)/.test(s) || /^inf(?:\.|érieure?|erieure?)?\s*(?:à|a)\s/.test(s)
  const strictAbove = /^>(?!=)/.test(s) || /^sup(?:\.|érieure?|erieure?)?\s*(?:à|a)\s/.test(s)
  return {
    lowStrict: ref.low !== null && ref.high === null && strictAbove,
    highStrict: ref.high !== null && ref.low === null && strictBelow
  }
}

/** Where a value sits against a lab range, honouring comparators (e.g. "<0.01" vs low 0.05 is low) and strict bounds ("< 5.7"). */
export function rangeStatus(value: number, comparator: Comparator | null, ref: RefRange | null): RangeStatus {
  if (!ref || !Number.isFinite(value)) return 'unknown'
  const { low, high } = ref
  if (low === null && high === null) return 'unknown'
  const { lowStrict, highStrict } = refStrictness(ref)
  // "Outside" tests for a known value x.
  const belowLow = (x: number): boolean => low !== null && (lowStrict ? x <= low : x < low)
  const aboveHigh = (x: number): boolean => high !== null && (highStrict ? x >= high : x > high)

  if (comparator === null) {
    if (belowLow(value)) return 'low'
    if (aboveHigh(value)) return 'high'
    return 'normal'
  }

  if (comparator === '<' || comparator === '<=') {
    // True value lies below (or at, for <=) `value`.
    const couldBeHigh = high !== null && (comparator === '<' ? value > high : aboveHigh(value))
    if (couldBeHigh) return 'unknown' // could be normal or high
    if (low === null) return 'normal'
    // Surely low when even the largest possible true value is outside the low bound.
    const surelyLow = comparator === '<' ? value <= low : belowLow(value)
    return surelyLow ? 'low' : 'unknown'
  }

  // '>' or '>=': true value lies above (or at, for >=) `value`.
  const couldBeLow = low !== null && (comparator === '>' ? value < low : belowLow(value))
  if (couldBeLow) return 'unknown' // could be low or normal
  if (high === null) return 'normal'
  const surelyHigh = comparator === '>' ? value >= high : aboveHigh(value)
  return surelyHigh ? 'high' : 'unknown'
}

// Comma-grouped numbers ("150,000", "1,234.5") come first so the whole number is captured; toNumber decides what the comma means.
const NUM = String.raw`([+-]?[1-9]\d{0,2}(?:,\d{3})+(?:\.\d+)?|[+-]?\d+(?:[.,]\d+)?|[+-]?[.,]\d+)`

const THOUSANDS = /^[+-]?[1-9]\d{0,2}(?:,\d{3})+(?:\.\d+)?$/
// One comma followed by exactly three digits and nothing else ("1,200", "150,000"): thousands on one report,
// a decimal comma (1.2, 150.0) on another. Only the report's own convention can settle it.
const AMBIGUOUS_COMMA = /^[+-]?[1-9]\d{0,2},\d{3}$/

export interface RefRangeOptions {
  /** The report's decimal separator. ',' = a comma is always decimal; '.' = a comma is a thousands separator. */
  decimalSeparator?: ',' | '.'
}

/**
 * Converts one printed number. NaN when it cannot be read safely:
 * - decimalSeparator ',': "3,5" = 3.5, "1,200" = 1.2; a dot or a second comma is malformed.
 * - decimalSeparator '.': "1,200" = 1200, "1,234.5" = 1234.5; a comma that is not a thousands group is malformed.
 * - no hint: "3,5" and "0,125" are decimal commas, "1,234.5" and "1,000,000" are thousands,
 *   and a lone comma before exactly three digits ("1,200") is ambiguous.
 */
function toNumber(raw: string, sep: RefRangeOptions['decimalSeparator']): number {
  if (!raw.includes(',')) return Number(raw)
  if (sep === ',') return raw.includes('.') || raw.indexOf(',') !== raw.lastIndexOf(',') ? NaN : Number(raw.replace(',', '.'))
  if (sep === '.') return THOUSANDS.test(raw) ? Number(raw.replace(/,/g, '')) : NaN
  if (AMBIGUOUS_COMMA.test(raw)) return NaN
  if (THOUSANDS.test(raw)) return Number(raw.replace(/,/g, ''))
  return Number(raw.replace(',', '.'))
}

const RANGE_PATTERNS: { re: RegExp; kind: 'between' | 'below' | 'above' }[] = [
  { re: new RegExp(String.raw`^${NUM}\s*(?:-|–|—|to|à)\s*${NUM}$`, 'i'), kind: 'between' },
  { re: new RegExp(String.raw`^(?:<|<=|=<|≤|⩽)\s*${NUM}$`), kind: 'below' },
  { re: new RegExp(String.raw`^(?:>|>=|=>|≥|⩾)\s*${NUM}$`), kind: 'above' },
  { re: new RegExp(String.raw`^up\s*to\s*${NUM}$`, 'i'), kind: 'below' },
  { re: new RegExp(String.raw`^inf(?:\.|érieure?|erieure?)?\s*(?:à|a|ou\s+égal\s+à)\s*${NUM}$`, 'i'), kind: 'below' },
  { re: new RegExp(String.raw`^sup(?:\.|érieure?|erieure?)?\s*(?:à|a|ou\s+égal\s+à)\s*${NUM}$`, 'i'), kind: 'above' }
]

/**
 * Parse a printed range such as "3.5 - 5.0", "3,5 – 5,0", "< 200", "> 40", "≤ 5.7". Returns null if unparseable
 * or ambiguous: without opts.decimalSeparator, "1,200 - 2,400" could be thousands or decimal commas, so it goes to review.
 */
export function parseRefRange(text: string, opts?: RefRangeOptions): RefRange | null {
  const sep = opts?.decimalSeparator
  if (typeof text !== 'string') return null
  const s = text.trim().replace(/\s+/g, ' ')
  if (!s) return null
  for (const { re, kind } of RANGE_PATTERNS) {
    const m = re.exec(s)
    if (!m) continue
    if (kind === 'between') {
      const low = toNumber(m[1], sep)
      const high = toNumber(m[2], sep)
      if (!Number.isFinite(low) || !Number.isFinite(high) || low > high) return null
      return { text, low, high }
    }
    const bound = toNumber(m[1], sep)
    if (!Number.isFinite(bound)) return null
    return kind === 'below' ? { text, low: null, high: bound } : { text, low: bound, high: null }
  }
  return null
}

/** Whole months between two ISO dates (floor). */
export function monthsBetween(from: string, to: string): number {
  const a = dateParts(from)
  const b = dateParts(to)
  if (b.y * 10000 + b.m * 100 + b.d < a.y * 10000 + a.m * 100 + a.d) return -monthsBetween(to, from)
  let months = (b.y - a.y) * 12 + (b.m - a.m)
  if (b.d < a.d) months -= 1
  return months
}
