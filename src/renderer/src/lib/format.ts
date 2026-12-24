// Display formatting only. No arithmetic on medical values beyond rounding for display;
// every figure shown comes from the main process (or src/core) already calculated.
import type { RangeStatus, RateResult, RefRange, ReportSummary } from '../../../shared/types'
import { decimalsOf, fmtNum, limitWords } from '../../../core/format'

export { decimalsOf, fmtNum, fmtValue, measureDecimals, rangeText, unitLabel } from '../../../core/format'

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

export function fmtSigned(n: number, dec?: number): string {
  const s = fmtNum(n, dec)
  if (Number(Math.abs(n).toFixed(dec ?? decimalsOf(n))) === 0) return s
  return n > 0 ? '+' + s : s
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
  const limit = limitWords(ref)
  return limit && `the lab range of ${limit}`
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

/** Page numbers in words, runs shortened: 3, 7, 101 to 140. */
export function pageList(pages: number[]): string {
  const runs: [number, number][] = []
  for (const p of [...pages].sort((a, b) => a - b)) {
    const run = runs[runs.length - 1]
    if (run && p === run[1] + 1) run[1] = p
    else runs.push([p, p])
  }
  return runs.map(([a, b]) => (a === b ? `${a}` : b === a + 1 ? `${a}, ${b}` : `${a} to ${b}`)).join(', ')
}

/** How many reports in a row, up to the newest result, had this status. Rows of one report count once (audit A46). */
export function reportsInARow(points: { collectedAt: string; labName: string; status: RangeStatus }[], status: RangeStatus): number {
  const seen = new Set<string>()
  for (let i = points.length - 1; i >= 0 && points[i].status === status; i--) seen.add(`${points[i].collectedAt} ${points[i].labName}`)
  return seen.size
}

/** A link opened an item this person doesn't have: it has gone, or it is another person's (audit V1). */
export function notHereText(what: 'entry' | 'document', name: string): string {
  return what === 'entry' ? `That entry is not on ${name}'s timeline.` : `That document is not in ${name}'s documents.`
}
