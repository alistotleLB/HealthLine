import type { Comparator, RangeStatus, RefRange } from '../shared/types'
import { concernEdges, concernZones, zoneStops, type ZoneStop } from './concern'

/**
 * Geometry for the "position in range" ruler. All positions are fractions 0..1 of the track.
 * Scale is per test: covers the reference range and every value shown, plus 10% padding of the span either side (BUILD.md section 5; PROJECT.md design direction).
 * An open range (e.g. "< 130") runs to the edge of the track.
 * Every concerning edge keeps at least MIN_OUT_SHARE of the track beyond it, so the red zone shows on every row (N-010).
 */
export interface RulerGeometry {
  min: number
  max: number
  band: { start: number; end: number } | null // the lab range
  /** Track colour stops (N-009/N-010): solid 'out' beyond each concerning edge, gradual 'near' inside next to it, 'ok' mid-range. null = no range (plain track). */
  stops: ZoneStop[] | null
  /** Track positions of the concerning edges, where the solid red begins. */
  edges: number[]
  marker: { pos: number; kind: 'point' | 'bracket-left' | 'bracket-right' | 'span'; end?: number }
  // bracket-left = "<x": the bracket opens toward lower values; bracket-right = ">x"; span = a printed range of
  // counts ("0 - 2" /HPF), drawn from pos to end
  status: RangeStatus
  label: string // accessible name in words, e.g. "38 ng/mL, inside the lab range 30 to 400"
}

const COMPARATOR_WORDS: Record<Comparator, string> = {
  '<': 'less than',
  '<=': 'at most',
  '>': 'more than',
  '>=': 'at least'
}

function fmt(n: number): string {
  // Plain digits; avoid float noise such as 0.30000000000000004.
  return String(Number(n.toPrecision(12)))
}

function rangeWords(ref: RefRange | null): string | null {
  if (!ref) return null
  if (ref.low !== null && ref.high !== null) return `the lab range ${fmt(ref.low)} to ${fmt(ref.high)}`
  if (ref.high !== null) return `the lab range of below ${fmt(ref.high)}`
  if (ref.low !== null) return `the lab range of above ${fmt(ref.low)}`
  return null
}

function buildLabel(value: number, comparator: Comparator | null, unit: string, ref: RefRange | null, status: RangeStatus): string {
  const valueWords = `${comparator ? COMPARATOR_WORDS[comparator] + ' ' : ''}${fmt(value)}${unit ? ' ' + unit : ''}`
  const range = rangeWords(ref)
  if (!range) return `${valueWords}, no lab range given`
  switch (status) {
    case 'normal':
      return `${valueWords}, inside ${range}`
    case 'high':
      return `${valueWords}, above ${range}`
    case 'low':
      return `${valueWords}, below ${range}`
    default:
      return `${valueWords}, position against ${range} is unclear`
  }
}

export function rulerGeometry(input: {
  value: number
  comparator: Comparator | null
  unit: string
  ref: RefRange | null
  status: RangeStatus
  otherValues?: number[] // e.g. previous results shown in the row, included in the scale
}): RulerGeometry {
  const { value, comparator, unit, status } = input
  const ref = input.ref && (input.ref.low !== null || input.ref.high !== null) ? input.ref : null
  const low = ref?.low ?? null
  const high = ref?.high ?? null

  const { min, max } = rulerScale([value, ...(input.otherValues ?? [])], ref)

  const pos = (x: number): number => {
    const f = (x - min) / (max - min)
    return Math.min(1, Math.max(0, f))
  }

  const band = ref
    ? { start: low === null ? 0 : pos(low), end: high === null ? 1 : pos(high) }
    : null

  const zones = concernZones(ref, min, max)
  const stops = zones ? zoneStops(zones, min, max) : null
  const edges = [low, high].filter((e): e is number => e !== null).map(pos)

  const kind: RulerGeometry['marker']['kind'] =
    comparator === '<' || comparator === '<=' ? 'bracket-left' : comparator === '>' || comparator === '>=' ? 'bracket-right' : 'point'

  return {
    min,
    max,
    band,
    stops,
    edges,
    // On the short ruler the marker goes to the middle of the red zone kept beyond each edge, so it clearly clears it.
    marker: { pos: pos(drawnValue(value, status, ref, (max - min) * (MIN_OUT_SHARE / 2))), kind },
    status,
    label: buildLabel(value, comparator, unit, input.ref, status)
  }
}

/**
 * The ruler for a result printed as a range of counts ("0 - 2" /HPF, see core/interval.ts): a bracket spanning
 * both printed ends, never a point. The scale covers both ends and the lab range.
 */
export function intervalRulerGeometry(input: { low: number; high: number; unit: string; ref: RefRange | null; status: RangeStatus; partly: 'above' | 'below' | null }): RulerGeometry {
  const base = rulerGeometry({ value: input.low, comparator: null, unit: input.unit, ref: input.ref, status: input.status, otherValues: [input.high] })
  const pos = (x: number) => Math.min(1, Math.max(0, (x - base.min) / (base.max - base.min)))
  const valueWords = `between ${fmt(input.low)} and ${fmt(input.high)}${input.unit ? ' ' + input.unit : ''}`
  const range = rangeWords(input.ref)
  const where = !range
    ? 'no lab range given'
    : input.partly
      ? `partly ${input.partly} ${range}`
      : input.status === 'normal'
        ? `inside ${range}`
        : input.status === 'high'
          ? `above ${range}`
          : input.status === 'low'
            ? `below ${range}`
            : `position against ${range} is unclear`
  return { ...base, marker: { pos: pos(input.low), end: pos(input.high), kind: 'span' }, label: `${valueWords}, ${where}` }
}

/** Share of the chart height a value is drawn beyond a range edge it only reaches by rounding (the ruler uses half
 *  of MIN_OUT_SHARE). */
export const EDGE_NUDGE = 0.015

/**
 * Where to draw a value so it sits on the side of the range its status says. The status comes from the result as
 * reported (own unit, unrounded); a converted value and range are rounded for display, so 101 mg/dL against 70 - 100
 * shows as 5.6 against 3.9 - 5.6 yet is high. Such a value is drawn `nudge` beyond the edge, and an in-range value
 * that rounding put past an edge is drawn on it. Any other value is drawn where it is.
 */
export function drawnValue(value: number, status: RangeStatus, ref: RefRange | null, nudge: number): number {
  const low = ref?.low ?? null
  const high = ref?.high ?? null
  if (status === 'high' && high !== null && value <= high) return high + nudge
  if (status === 'low' && low !== null && value >= low) return low - nudge
  if (status === 'normal' && high !== null && value > high) return high
  if (status === 'normal' && low !== null && value < low) return low
  return value
}

/** Share of the track always left beyond each concerning edge, so the red zone is visible on every row. */
export const MIN_OUT_SHARE = 0.1

/**
 * The per-test ruler scale: the values and the range plus 10% padding of the span either side (BUILD.md section 5),
 * widened where needed so every concerning edge has at least MIN_OUT_SHARE of the track beyond it.
 * A lower-open range ("< 130") with only non-negative values starts at zero with no padding below.
 */
export function rulerScale(values: number[], ref: RefRange | null): { min: number; max: number } {
  const { low, high } = concernEdges(ref)
  const finite = values.filter((v) => Number.isFinite(v))
  const points = [...finite]
  if (low !== null) points.push(low)
  if (high !== null) points.push(high)

  let lo = points.length ? Math.min(...points) : 0
  const hi = points.length ? Math.max(...points) : 1
  const lowerOpen = low === null && high !== null
  const fromZero = lowerOpen && finite.every((v) => v >= 0) && high! >= 0
  if (fromZero) lo = 0
  let span = hi - lo
  if (span === 0) span = Math.abs(hi) || 1
  const pad = span * 0.1 // padding is taken from the span actually drawn (after any reset to zero)
  let min = fromZero ? 0 : lo - pad
  let max = hi + pad

  // Widen toward each concerning edge until it has its share of red. Each pass fixes one side and only slightly
  // disturbs the other, so a few passes settle it.
  const f = MIN_OUT_SHARE
  for (let i = 0; i < 40; i++) {
    let changed = false
    if (high !== null && max - high < f * (max - min) * (1 - 1e-9)) {
      max = (high - f * min) / (1 - f)
      changed = true
    }
    if (low !== null && low - min < f * (max - min) * (1 - 1e-9)) {
      min = (low - f * max) / (1 - f)
      changed = true
    }
    if (!changed) break
  }
  return { min, max }
}
