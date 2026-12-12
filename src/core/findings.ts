// Stage 5 "Review my history": the patterns HealthLine finds in one test's comparable confirmed results.
// Pure: the caller hands in the series (display unit, oldest first); every count, period and verdict is worked
// out here, so the AI only words findings it is given and never decides what the evidence shows.
import { monthsBetween, robustTrend } from './calc'
import { changeVerdict } from './variation'
import type { Comparator, RangeStatus } from '../shared/types'

export interface SeriesPoint {
  id: string
  /** ISO date or datetime of collection. */
  date: string
  value: number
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
  /** repeated_out_of_range: how many results were outside the range, how many in a row up to the latest
   *  (0 when the latest is back inside), and the total compared. */
  outOfRange?: { count: number; inARowToLatest: number; total: number }
  /** sustained_change / baseline_shift: true when every result in the evidence was inside the lab range. */
  allInRange?: boolean
  /** baseline_shift / sustained_change: first and last values compared, in `unit`, unrounded as stored. */
  from?: { id: string; value: number }
  to?: { id: string; value: number }
  unit: string
  /** single_unusual: how many earlier results were in range. */
  earlierInRange?: number
}

const isOut = (s: RangeStatus): s is 'high' | 'low' => s === 'high' || s === 'low'
const day = (d: string): string => d.slice(0, 10)

function span(points: SeriesPoint[]): number {
  return points.length < 2 ? 0 : monthsBetween(day(points[0].date), day(points[points.length - 1].date))
}

function keyOf(kind: FindingKind, testId: string, ids: string[]): string {
  return `${kind}:${testId}:${ids.join(',')}`
}

/** Repeated out-of-range: at least two results outside the range on the same side. */
function repeated(s: Series): Finding[] {
  const out: Finding[] = []
  const known = s.points.filter((p) => p.status !== 'unknown')
  for (const side of ['high', 'low'] as const) {
    const hits = known.filter((p) => p.status === side)
    if (hits.length < 2) continue
    let streak = 0
    for (let i = known.length - 1; i >= 0 && known[i].status === side; i--) streak++
    // Evidence: every result outside on this side, plus the latest result when it is back inside the range.
    const latest = known[known.length - 1]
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
      outOfRange: { count: hits.length, inARowToLatest: streak, total: known.length },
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

/** Is the move from a to b bigger than usual variation? Published limits when known, else at least 10%. */
function meaningful(s: Series, a: number, b: number): boolean | null {
  const v = changeVerdict(s.variationId, s.unit, a, b)
  if (v) return v.beyond
  if (a === 0) return null
  return Math.abs((b - a) / a) >= 0.1
}

/** Sustained change: at least 4 exact comparable results, each step the same way, and a real overall move. */
function sustained(s: Series): Finding | null {
  const pts = lastSegmentExact(s)
  if (pts.length < 4) return null
  let up = 0
  let down = 0
  for (let i = 1; i < pts.length; i++) {
    if (pts[i].value > pts[i - 1].value) up++
    else if (pts[i].value < pts[i - 1].value) down++
  }
  if ((up > 0) === (down > 0)) return null // mixed, or no movement at all
  const rate = robustTrend(pts.map((p) => ({ date: day(p.date), value: p.value, comparator: p.comparator })))
  if (rate.status !== 'ok') return null
  const first = pts[0]
  const last = pts[pts.length - 1]
  if (meaningful(s, first.value, last.value) !== true) return null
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
  const v = changeVerdict(s.variationId, s.unit, first.value, last.value)
  if (!v || !v.beyond) return null
  const ids = [first.id, last.id]
  return {
    key: keyOf('baseline_shift', s.testId, ids),
    kind: 'baseline_shift',
    testId: s.testId,
    direction: last.value > first.value ? 'rising' : 'falling',
    resultIds: ids,
    n: pts.length,
    months: span([first, last]),
    allInRange: pts.every((p) => p.status === 'normal'),
    from: { id: first.id, value: first.value },
    to: { id: last.id, value: last.value },
    unit: s.unit
  }
}

/** One unusual result: the latest is outside the range and at least two earlier ones were all inside. */
function singleUnusual(s: Series): Finding | null {
  const known = s.points.filter((p) => p.status !== 'unknown')
  if (known.length < 3) return null
  const last = known[known.length - 1]
  const earlier = known.slice(0, -1)
  if (!isOut(last.status) || !earlier.every((p) => p.status === 'normal')) return null
  const ids = known.map((p) => p.id)
  return {
    key: keyOf('single_unusual', s.testId, ids),
    kind: 'single_unusual',
    testId: s.testId,
    direction: last.status,
    resultIds: ids,
    n: known.length,
    months: span(known),
    earlierInRange: earlier.length,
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
