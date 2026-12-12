// Display formatting only. No arithmetic on medical values beyond rounding for display;
// every figure shown comes from the main process (or src/core) already calculated.
import type { Comparator, Measure, RangeStatus, RateResult, RefRange, ReportSummary } from '../../../shared/types'

const MINUS = '−'
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** Decimal places a number carries (2.25 -> 2, 38 -> 0), ignoring float noise. */
export function decimalsOf(n: number): number {
  const s = String(Number(n.toPrecision(12)))
  if (s.includes('e')) return 0
  const dot = s.indexOf('.')
  return dot === -1 ? 0 : s.length - dot - 1
}

/** A plain number with a true minus sign. dec = fixed decimals, or the number's own. */
export function fmtNum(n: number, dec?: number): string {
  const d = dec ?? decimalsOf(n)
  const s = Math.abs(n).toFixed(d)
  const isZero = Number(s) === 0
  return (n < 0 && !isZero ? MINUS : '') + s
}

export function fmtSigned(n: number, dec?: number): string {
  const s = fmtNum(n, dec)
  if (Number(Math.abs(n).toFixed(dec ?? decimalsOf(n))) === 0) return s
  return n > 0 ? '+' + s : s
}

const COMPARATOR_TEXT: Record<Comparator, string> = { '<': '<', '<=': '≤', '>': '>', '>=': '≥' }

/** "38", "<0.01", "≥ 90": the value as reported, without unit. */
export function fmtValue(m: Pick<Measure, 'value' | 'comparator' | 'decimals'>): string {
  return (m.comparator ? COMPARATOR_TEXT[m.comparator] : '') + fmtNum(m.value, measureDecimals(m))
}

/** Printed decimal places when known, never fewer than the number itself needs. */
export function measureDecimals(m: Pick<Measure, 'value' | 'decimals'>): number {
  return Math.max(m.decimals ?? 0, decimalsOf(m.value))
}

export function fmtPct(pct: number | null): string | null {
  if (pct === null || !Number.isFinite(pct)) return null
  const dec = Math.abs(pct) < 1 && pct !== 0 ? 1 : 0
  return fmtSigned(pct, dec) + '%'
}

/** Rate per year, rounded to a sensible precision for the test's own values. */
export function fmtRate(perYear: number, valueDecimals: number): string {
  const abs = Math.abs(perYear)
  let dec: number
  if (abs >= 10) dec = 0
  else if (abs === 0) dec = valueDecimals
  // Two significant figures, but never finer than the test's own values (at least one decimal below 10).
  else dec = Math.min(Math.max(valueDecimals, 1), Math.max(0, 1 - Math.floor(Math.log10(abs))))
  return fmtSigned(perYear, dec)
}

export function rateBasis(rate: RateResult): string {
  const results = `${rate.n} ${rate.n === 1 ? 'result' : 'results'}`
  return rate.n >= 2 ? `${results} · ${rate.months} mo` : results
}

/** Date parts straight from the ISO text, so no time-zone shift can move a blood draw to another day. */
export function isoParts(iso: string): { y: number; m: number; d: number; time: string | null } {
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/.exec(iso)
  if (!match) return { y: 0, m: 1, d: 1, time: null }
  return {
    y: Number(match[1]),
    m: Number(match[2]),
    d: Number(match[3]),
    time: match[4] ? `${match[4]}:${match[5]}` : null
  }
}

export function monthShort(iso: string): string {
  return MONTHS[isoParts(iso).m - 1] ?? ''
}

/** "12 May 2026" */
export function fmtDate(iso: string): string {
  const p = isoParts(iso)
  return `${p.d} ${MONTHS[p.m - 1]} ${p.y}`
}

/** "12 May", or "12 May 2025" when the year differs from the reference date's year. */
export function fmtShortDate(iso: string, referenceIso?: string): string {
  const p = isoParts(iso)
  const sameYear = referenceIso ? isoParts(referenceIso).y === p.y : false
  return sameYear ? `${p.d} ${MONTHS[p.m - 1]}` : `${p.d} ${MONTHS[p.m - 1]} ${p.y}`
}

export function isoTime(iso: string): number {
  const p = isoParts(iso)
  return Date.UTC(p.y, p.m - 1, p.d)
}

export function statusWords(status: RangeStatus): string {
  switch (status) {
    case 'high':
      return 'High'
    case 'low':
      return 'Low'
    case 'normal':
      return 'In range'
    default:
      return 'No lab range'
  }
}

/** "the lab range of 30 to 400", "the lab range of below 130" */
export function rangePhrase(ref: RefRange | null): string | null {
  if (!ref) return null
  if (ref.low !== null && ref.high !== null) return `the lab range of ${fmtNum(ref.low)} to ${fmtNum(ref.high)}`
  if (ref.high !== null) return `the lab range of below ${fmtNum(ref.high)}`
  if (ref.low !== null) return `the lab range of above ${fmtNum(ref.low)}`
  return null
}

const SOURCE_WORDS: Record<ReportSummary['sourceKind'], string> = {
  pdf: 'PDF',
  scan: 'Scan',
  photo: 'Phone photo',
  manual: 'Typed in',
  csv: 'Spreadsheet'
}

export function sourceWords(kind: ReportSummary['sourceKind']): string {
  return SOURCE_WORDS[kind] ?? 'File'
}

export function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`
}

// Unit codes are stored UCUM-style (10*3/uL, m[IU]/L, umol/L); people read them as printed on reports.
const UNIT_LABELS: [RegExp, string][] = [
  [/10\*(\d+)/g, '10^$1'],
  [/\[([^\]]+)\]/g, '$1'],
  [/(^|[^a-z])u(?=(mol|g|L|IU|U)\b)/g, '$1µ']
]
const SUPERSCRIPT: Record<string, string> = { '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴', '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹' }

/** "10*3/uL" -> "10³/µL", "m[IU]/L" -> "mIU/L", "umol/L" -> "µmol/L". Display only; the stored code is unchanged. */
export function unitLabel(code: string | null | undefined): string {
  // Ratios and scores (TG/HDL ratio, HOMA-IR) have no unit to show.
  if (!code || code === '{ratio}' || code === '1') return ''
  let out = code
  for (const [re, to] of UNIT_LABELS) out = out.replace(re, to)
  return out.replace(/\^(\d+)/g, (_m, d: string) => [...d].map((c) => SUPERSCRIPT[c]).join(''))
}

/** The range as printed, but with decimal points like the values beside it ("0,27 - 4,20" -> "0.27 - 4.20").
 *  Commas are only swapped when doing so gives exactly the lab's parsed limits, so "1,200" thousands stay as printed. */
export function rangeText(ref: RefRange): string {
  if (!/\d,\d/.test(ref.text)) return ref.text
  const swapped = ref.text.replace(/(\d),(\d)/g, '$1.$2')
  const nums = (swapped.match(/\d+(?:\.\d+)?/g) ?? []).map(Number)
  const limits = [ref.low, ref.high].filter((n): n is number => n !== null)
  const same = nums.length === limits.length && nums.every((n, i) => Math.abs(n - limits[i]) < 1e-9)
  return same ? swapped : ref.text
}
