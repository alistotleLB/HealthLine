// Stage 5 "Review my history": the patterns HealthLine finds in one test's comparable confirmed results.
// Pure: the caller hands in the series (display unit, oldest first); every count, period and verdict is worked
// out here, so the AI only words findings it is given and never decides what the evidence shows.
import { monthsBetween, robustTrend } from './calc'
import { changeVerdict } from './variation'
import type { Comparator, RangeStatus } from '../shared/types'

export interface SeriesPoint {
  id: string
  reportId: string
  /** ISO date or datetime of collection. */
  date: string
  value: number
  /** The value before rounding for display, in the series unit; comparisons use it (audit A16). */
  exact?: number | null
  /** The value in Series.judgedIn, unrounded. */
  judged?: number | null
  comparator: Comparator | null
  status: RangeStatus
  /** Points in the same segment can be compared; a known method change starts a new one. */
  segment: number
}

export interface Series {
  testId: string
  /** The catalogue id used for published variation data (a calculated series passes its base test id). */
  variationId: string
  unit: string
  /** The unit changes are judged in (variation.ts judgeUnit). */
  judgedIn?: string
  /** A newer result exists that is not in points (words, or a unit no rule converts). */
  newerLeftOut?: boolean
  points: SeriesPoint[]
}

export type FindingKind = 'repeated_out_of_range' | 'sustained_change' | 'baseline_shift' | 'single_unusual'

export interface Finding {
  /** Stable for the same evidence: kind, test and the result ids. Used to link questions to findings. */
  key: string
  kind: FindingKind
  testId: string
  /** high/low for range findings; rising/falling for changes. */
  direction: 'high' | 'low' | 'rising' | 'falling'
  /** The results the finding rests on, oldest first. */
  resultIds: string[]
  /** How many results support it and over how many whole months (first to last of resultIds). */
  n: number
  months: number
  /** repeated_out_of_range, counted in reports: how many were outside the range, how many in a row up to the latest
   *  (0 when the latest is not outside on this side), and the total compared. latest = the latest result's own status;
   *  newerNotCounted = a newer result exists that has no clear status, so "the latest" needs a word more. */
  outOfRange?: { count: number; inARowToLatest: number; total: number; latest: RangeStatus; newerNotCounted: boolean }
  /** sustained_change / baseline_shift: true when every result in the evidence was inside the lab range. */
  allInRange?: boolean
  /** baseline_shift / sustained_change: first and last values compared, in `unit`, unrounded as stored. */
  from?: { id: string; value: number }
  to?: { id: string; value: number }
  unit: string
  /** single_unusual: how many earlier results were in range. */
  earlierInRange?: number
  /** single_unusual: how many results of the latest report are outside, when it is more than one. */
  onLatest?: number
}

const isOut = (s: RangeStatus): s is 'high' | 'low' => s === 'high' || s === 'low'
const day = (d: string): string => d.slice(0, 10)

function span(points: SeriesPoint[]): number {
  return points.length < 2 ? 0 : monthsBetween(day(points[0].date), day(points[points.length - 1].date))
}

function keyOf(kind: FindingKind, testId: string, ids: string[]): string {
  return `${kind}:${testId}:${ids.join(',')}`
}

/** The points of each report together, oldest report first. Two rows of one report are one report (audit A46). */
function byReport(points: SeriesPoint[]): SeriesPoint[][] {
  const groups = new Map<string, SeriesPoint[]>()
  for (const p of points) groups.set(p.reportId, [...(groups.get(p.reportId) ?? []), p])
  return [...groups.values()]
}

/** Repeated out-of-range: at least two reports with a result outside the range on the same side. */
function repeated(s: Series): Finding[] {
  const out: Finding[] = []
  const known = s.points.filter((p) => p.status !== 'unknown')
  const reports = byReport(known)
  for (const side of ['high', 'low'] as const) {
    const has = (r: SeriesPoint[]): boolean => r.some((p) => p.status === side)
    const count = reports.filter(has).length
    if (count < 2) continue
    const hits = known.filter((p) => p.status === side)
    let streak = 0
    for (let i = reports.length - 1; i >= 0 && has(reports[i]); i--) streak++
    // Evidence: every result outside on this side, plus the latest result when it is not one of them. That one can
    // be outside on the other side, so its status is passed on, never assumed (audit A13).
    const last = reports[reports.length - 1]
    const latest = last.findLast((p) => p.status === side) ?? last.findLast((p) => isOut(p.status)) ?? last[last.length - 1]
    const ev = latest.status === side ? hits : [...hits, latest]
    const ids = ev.map((p) => p.id)
    out.push({
      key: keyOf('repeated_out_of_range', s.testId, ids),
      kind: 'repeated_out_of_range',
      testId: s.testId,
      direction: side,
      resultIds: ids,
      n: ev.length,
      months: span(ev),
      outOfRange: { count, inARowToLatest: streak, total: reports.length, latest: latest.status, newerNotCounted: s.newerLeftOut === true || s.points[s.points.length - 1].status === 'unknown' },
      unit: s.unit
    })
  }
  return out
}

/** The last comparable segment's exact points, oldest first. */
function lastSegmentExact(s: Series): SeriesPoint[] {
  if (s.points.length === 0) return []
  const seg = s.points[s.points.length - 1].segment
  return s.points.filter((p) => p.segment === seg && p.comparator === null)
}

const exact = (p: SeriesPoint): number => p.exact ?? p.value

function verdictOf(s: Series, a: SeriesPoint, b: SeriesPoint): ReturnType<typeof changeVerdict> {
  if (s.judgedIn && a.judged != null && b.judged != null) return changeVerdict(s.variationId, s.judgedIn, a.judged, b.judged)
  return changeVerdict(s.variationId, s.unit, exact(a), exact(b))
}

/** Is the move from a to b bigger than usual variation? Published limits when known, else at least 10%. */
function meaningful(s: Series, a: SeriesPoint, b: SeriesPoint): boolean | null {
  const v = verdictOf(s, a, b)
  if (v) return v.beyond
  if (exact(a) === 0) return null
  return Math.abs((exact(b) - exact(a)) / exact(a)) >= 0.1
}

/** Sustained change: at least 4 exact comparable results, each step the same way, and a real overall move. */
function sustained(s: Series): Finding | null {
  const pts = lastSegmentExact(s)
  if (pts.length < 4) return null
  let up = 0
  let down = 0
  for (let i = 1; i < pts.length; i++) {
    if (exact(pts[i]) > exact(pts[i - 1])) up++
    else if (exact(pts[i]) < exact(pts[i - 1])) down++
  }
  if ((up > 0) === (down > 0)) return null // mixed, or no movement at all
  const rate = robustTrend(pts.map((p) => ({ date: day(p.date), value: p.value, comparator: p.comparator })))
  if (rate.status !== 'ok') return null
  const first = pts[0]
  const last = pts[pts.length - 1]
  if (meaningful(s, first, last) !== true) return null
  const ids = pts.map((p) => p.id)
  return {
    key: keyOf('sustained_change', s.testId, ids),
    kind: 'sustained_change',
    testId: s.testId,
    direction: up > 0 ? 'rising' : 'falling',
    resultIds: ids,
    n: pts.length,
    months: span(pts),
    allInRange: pts.every((p) => p.status === 'normal'),
    from: { id: first.id, value: first.value },
    to: { id: last.id, value: last.value },
    unit: s.unit
  }
}

/** Shift from your own baseline: latest vs the earliest exact result of the same segment, beyond published
 *  day-to-day variation, while the latest is still inside the lab range (out-of-range is covered elsewhere). */
function baselineShift(s: Series): Finding | null {
  const pts = lastSegmentExact(s)
  if (pts.length < 2) return null
  const first = pts[0]
  const last = pts[pts.length - 1]
  if (last.status !== 'normal') return null
  const v = verdictOf(s, first, last)
  if (!v || !v.beyond) return null
  const ids = [first.id, last.id]
  return {
    key: keyOf('baseline_shift', s.testId, ids),
    kind: 'baseline_shift',
    testId: s.testId,
    direction: exact(last) > exact(first) ? 'rising' : 'falling',
    resultIds: ids,
    n: pts.length,
    months: span([first, last]),
    allInRange: pts.every((p) => p.status === 'normal'),
    from: { id: first.id, value: first.value },
    to: { id: last.id, value: last.value },
    unit: s.unit
  }
}

/** One unusual result: the latest report's is outside the range and those of at least two earlier reports were all inside.
 *  Two rows of one report count as one report (audit A46). */
function singleUnusual(s: Series): Finding | null {
  const reports = byReport(s.points.filter((p) => p.status !== 'unknown'))
  const outside = (reports.pop() ?? []).filter((p) => isOut(p.status))
  const last = outside[outside.length - 1]
  const earlier = reports.flat()
  if (!last || !isOut(last.status) || outside.some((p) => p.status !== last.status) || reports.length < 2 || !earlier.every((p) => p.status === 'normal')) return null
  const evidence = [...earlier, ...outside]
  const ids = evidence.map((p) => p.id)
  return {
    key: keyOf('single_unusual', s.testId, ids),
    kind: 'single_unusual',
    testId: s.testId,
    direction: last.status,
    resultIds: ids,
    n: evidence.length,
    months: span(evidence),
    earlierInRange: earlier.length,
    ...(outside.length > 1 ? { onLatest: outside.length } : {}),
    to: last.comparator === null ? { id: last.id, value: last.value } : undefined,
    unit: s.unit
  }
}

const ORDER: Record<FindingKind, number> = { repeated_out_of_range: 0, single_unusual: 1, sustained_change: 2, baseline_shift: 3 }

/** Every finding for one series. A sustained change makes a baseline shift of the same test redundant. */
export function findingsFor(s: Series): Finding[] {
  const pts = [...s.points].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
  const series = { ...s, points: pts }
  const out: Finding[] = [...repeated(series)]
  const one = singleUnusual(series)
  if (one) out.push(one)
  const sus = sustained(series)
  if (sus) out.push(sus)
  else {
    const b = baselineShift(series)
    if (b) out.push(b)
  }
  return out
}

/** Findings across many series, most pressing first: repeated out-of-range still current, then by kind,
 *  then more evidence first. */
export function findAll(series: Series[]): Finding[] {
  const all = series.flatMap(findingsFor)
  const current = (f: Finding): number => (f.kind === 'repeated_out_of_range' && (f.outOfRange?.inARowToLatest ?? 0) > 0 ? 0 : 1)
  return all.sort((a, b) => current(a) - current(b) || ORDER[a.kind] - ORDER[b.kind] || b.n - a.n || a.testId.localeCompare(b.testId))
}
