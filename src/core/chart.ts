// Trend chart geometry: value scale, gridlines, which points the line joins, and bounded-value markers.
// Pure and tested; TrendChart.tsx only draws what these return.
import type { Comparator, RefRange } from '../shared/types'
import { concernZones, zoneStops, type ZoneStop } from './concern'
import { rulerScale } from './ruler'

const MAX_TICKS = 6

/**
 * The finest 1-2-2.5-5 step that gives at most six gridlines over [lo, hi].
 * Safe for any input: non-finite bounds or a zero or negative span never loop forever.
 */
export function niceStep(lo: number, hi: number): number {
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return 1
  const span = hi - lo
  if (!Number.isFinite(span) || span <= 0) return 1
  let mag = Math.pow(10, Math.floor(Math.log10(span / MAX_TICKS)))
  if (!Number.isFinite(mag) || mag <= 0) return span
  for (let tries = 0; tries < 40; tries++) {
    for (const m of [1, 2, 2.5, 5]) {
      const step = m * mag
      if (Math.ceil(hi / step) - Math.floor(lo / step) + 1 <= MAX_TICKS) return step
    }
    mag *= 10
    if (!Number.isFinite(mag)) break
  }
  return span
}

export interface ChartScale {
  /** Bottom and top of the value axis (always y1 > y0). */
  y0: number
  y1: number
  step: number
  ticks: number[]
}

/** Least share of the chart height left beyond each concerning edge, so some red zone always shows (N-010). */
export const CHART_MIN_OUT_SHARE = 0.05

/**
 * Value axis for the trend chart: the values and the lab range, padded 12%, snapped to a nice step.
 * Each range edge given is a concerning edge: the axis reaches at least CHART_MIN_OUT_SHARE beyond it
 * (one more step at a time), except below zero when every value is non-negative.
 * Non-finite values are ignored; nothing to show gives a 0-1 axis.
 */
export function chartScale(values: number[], refLow: number | null = null, refHigh: number | null = null): ChartScale {
  const domain = [...values, ...(refLow !== null ? [refLow] : []), ...(refHigh !== null ? [refHigh] : [])].filter((v) => Number.isFinite(v))
  if (!domain.length) return { y0: 0, y1: 1, step: 0.2, ticks: [0, 0.2, 0.4, 0.6, 0.8, 1] }
  const dMin = Math.min(...domain)
  const dMax = Math.max(...domain)
  let lo = dMin
  let hi = dMax
  if (hi === lo) {
    hi += Math.abs(hi) * 0.1 || 1
    lo -= Math.abs(lo) * 0.1 || 1
  }
  const pad = (hi - lo) * 0.12
  lo -= pad
  hi += pad
  if (lo < 0 && dMin >= 0) lo = 0
  const step = niceStep(lo, hi)
  let y0 = Math.floor(lo / step) * step
  let y1 = Math.ceil(hi / step) * step
  if (!(y1 > y0)) y1 = y0 + step
  for (let i = 0; i < 4; i++) {
    const share = CHART_MIN_OUT_SHARE * (y1 - y0)
    let changed = false
    if (refHigh !== null && Number.isFinite(refHigh) && y1 - refHigh < share) {
      y1 += step
      changed = true
    }
    if (refLow !== null && Number.isFinite(refLow) && refLow - y0 < share && !(dMin >= 0 && y0 - step < 0)) {
      y0 -= step
      changed = true
    }
    if (!changed) break
  }
  // Count steps instead of adding repeatedly, so float noise or a huge y0 can never stall the loop.
  const n = Math.min(MAX_TICKS * 4, Math.max(1, Math.round((y1 - y0) / step)))
  const ticks: number[] = []
  for (let i = 0; i <= n; i++) ticks.push(Number((y0 + i * step).toPrecision(12)))
  return { y0, y1, step, ticks }
}

/**
 * Runs of point indexes the line joins. A bounded point ("<0.01", ">90") has no exact value,
 * so the line breaks around it; runs of one point draw no line.
 */
export function lineRuns(points: { comparator: Comparator | null }[]): number[][] {
  const runs: number[][] = []
  let run: number[] = []
  points.forEach((p, i) => {
    if (p.comparator === null) run.push(i)
    else {
      if (run.length > 1) runs.push(run)
      run = []
    }
  })
  if (run.length > 1) runs.push(run)
  return runs
}

/** Marker for a chart point. On the vertical value axis a "<" bracket opens downward (toward lower values), ">" upward. */
export type TrendMarkerKind = 'point' | 'bracket-down' | 'bracket-up'

export function trendMarkerKind(comparator: Comparator | null): TrendMarkerKind {
  if (comparator === '<' || comparator === '<=') return 'bracket-down'
  if (comparator === '>' || comparator === '>=') return 'bracket-up'
  return 'point'
}

/** SVG path of an open bracket at (cx, cy): a flat bar at the bound with arms reaching toward the possible values. */
export function bracketPath(kind: Exclude<TrendMarkerKind, 'point'>, cx: number, cy: number, halfWidth = 7, arm = 5): string {
  const dy = kind === 'bracket-down' ? arm : -arm // SVG y grows downward, so lower values are further down
  return `M${cx - halfWidth} ${cy + dy} V${cy} H${cx + halfWidth} V${cy + dy}`
}

/**
 * Background zones for the trend chart (N-010): the same stops as the range ruler, for a vertical axis from y0 (at 0)
 * to y1 (at 1). The near-edge transition has the same width in the test's unit as on the ruler for these values.
 * null when the range has no edges.
 */
export function trendZoneStops(ref: RefRange | null, values: number[], y0: number, y1: number): ZoneStop[] | null {
  const ruler = rulerScale(values, ref)
  const zones = concernZones(ref, ruler.min, ruler.max)
  return zones ? zoneStops(zones, y0, y1) : null
}

/**
 * An axis label for a gridline: as many decimals as the step needs (step 2.5 -> "2.5", "7.5"; 0.25 -> "0.25"),
 * never rounded to a different number (audit A10). The minus is a real minus sign.
 */
export function tickText(v: number, step: number): string {
  let dec = 0
  while (dec < 10 && Math.abs(step * 10 ** dec - Math.round(step * 10 ** dec)) > 1e-9) dec++
  return v.toFixed(dec).replace('-', '−')
}
