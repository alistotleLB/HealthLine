// How close a value is to the concerning edges of its lab range, and whether a change or a yearly rate
// moves it toward them (Ali's notes N-007 to N-010). Pure functions; the renderer only draws what these return.
import type { Comparator, RateResult, RefRange } from '../shared/types'
import { refStrictness } from './calc'

/**
 * The range edges that are concerning. A closed range has two; "< 130" only its upper edge; "> 40" only its lower edge.
 * In a closed range, a lower edge of exactly 0 ("0 - 5" for CRP, "0 - 40" for ALT) is not concerning: the range is read
 * as "< 5". Negative lower edges (signed tests such as base excess "-2 - 2") and a lone "> 0" stay concerning.
 */
export interface ConcernEdges {
  low: number | null
  high: number | null
}

export function concernEdges(ref: RefRange | null): ConcernEdges {
  if (!ref) return { low: null, high: null }
  return {
    low: ref.low !== null && Number.isFinite(ref.low) && !(ref.low === 0 && ref.high !== null) ? ref.low : null,
    high: ref.high !== null && Number.isFinite(ref.high) ? ref.high : null
  }
}

/**
 * Signed distance from a value to the nearest concerning edge, in the test's own unit:
 * positive inside the range, negative outside, 0 on the edge. null when the range has no edges.
 */
export function edgeDistance(value: number, ref: RefRange | null): number | null {
  if (!Number.isFinite(value)) return null
  const { low, high } = concernEdges(ref)
  const d: number[] = []
  if (low !== null) d.push(value - low)
  if (high !== null) d.push(high - value)
  return d.length ? Math.min(...d) : null
}

export type ChangeQuality = 'better' | 'worse' | 'neutral'

type Valued = { value: number; comparator: Comparator | null }

/**
 * Whether a change from the previous to the current result is good or bad (N-007):
 * 'better' when the distance to the nearest concerning edge grows (moving away from the edges, or back toward the range
 * from outside), 'worse' when it shrinks, 'neutral' when it stays the same, there is no range, or a value is bounded (<, >).
 */
export function changeQuality(previous: Valued, current: Valued, ref: RefRange | null): ChangeQuality {
  if (previous.comparator !== null || current.comparator !== null) return 'neutral'
  const before = edgeDistance(previous.value, ref)
  const after = edgeDistance(current.value, ref)
  if (before === null || after === null) return 'neutral'
  const tolerance = 1e-9 * Math.max(1, Math.abs(previous.value), Math.abs(current.value))
  if (Math.abs(after - before) <= tolerance) return 'neutral'
  return after > before ? 'better' : 'worse'
}

/** Share of the remaining distance to an edge that a yearly change must reach to count as concerning (N-008). */
export const RATE_CONCERN_SHARE = 0.25

/**
 * Minimum yearly change below which a rate is never concerning, so ordinary lab noise next to an edge is not flagged:
 * a share of the range width for a closed range, and a share of the edge itself for a one-sided range.
 */
export const RATE_FLOOR_SHARE = 0.1
export const RATE_FLOOR_SHARE_ONE_SIDED = 0.05

function rateFloor(low: number | null, high: number | null): number {
  if (low !== null && high !== null) return RATE_FLOOR_SHARE * Math.abs(high - low)
  return RATE_FLOOR_SHARE_ONE_SIDED * Math.abs((low ?? high) as number)
}

function fmt(n: number): string {
  return String(Number(n.toPrecision(12)))
}

/**
 * Whether a yearly rate is concerning (N-008). CLAUDE'S GUESS, recorded in PROJECT.md (Decisions, N-008); Ali can change it:
 * - only when there is a real trend (rate.status 'ok': at least 4 comparable results over at least 12 months)
 *   and the current value is exact (not bounded);
 * - and the yearly change is at least 10% of the range width (5% of the edge for a one-sided range);
 * - inside the range: the trend heads toward a concerning edge (the edge in its direction of travel) and the yearly
 *   change is at least 25% of the distance still left to that edge;
 * - outside the range: the trend moves further out.
 * The reason is plain words. It never says when a limit will be crossed: BUILD.md rules out projections in v1.
 */
export function rateConcern(rate: RateResult, current: Valued | null, ref: RefRange | null): { concerning: boolean; reason: string } {
  const none = { concerning: false, reason: '' }
  if (rate.status !== 'ok' || !current || current.comparator !== null) return none
  const v = current.value
  const perYear = rate.perYear
  if (!Number.isFinite(v) || !Number.isFinite(perYear) || perYear === 0) return none
  const { low, high } = concernEdges(ref)
  if (low === null && high === null) return none
  const rising = perYear > 0
  if (Math.abs(perYear) < rateFloor(low, high)) return none

  // On a limit the range excludes ("< 5"), a value is already outside (audit A48).
  const { lowStrict, highStrict } = ref ? refStrictness(ref) : { lowStrict: false, highStrict: false }
  if (high !== null && (highStrict ? v >= high : v > high)) {
    return rising ? { concerning: true, reason: 'Already above the lab range and still rising each year.' } : none
  }
  if (low !== null && (lowStrict ? v <= low : v < low)) {
    return rising ? none : { concerning: true, reason: 'Already below the lab range and still falling each year.' }
  }

  const edge = rising ? high : low
  if (edge === null) return none // heading toward an open side of the range, which is never concerning
  const remaining = Math.abs(edge - v)
  if (Math.abs(perYear) < RATE_CONCERN_SHARE * remaining) return none
  return {
    concerning: true,
    reason: rising
      ? `Rising quickly toward the upper limit of the lab range (${fmt(edge)}).`
      : `Falling quickly toward the lower limit of the lab range (${fmt(edge)}).`
  }
}

/* ---------- Zones for the ruler and the trend chart (N-009, N-010) ---------- */

/** Width of the gradual near-edge transition, as a share of the range width (or, for one-sided ranges, of the distance from the edge to the far end of the scale). */
export const NEAR_EDGE_SHARE = 0.2

export type ZoneTone = 'ok' | 'near' | 'out'

/** A colour stop along a scale: at = 0..1 from the scale's low end to its high end. */
export interface ZoneStop {
  at: number
  tone: ZoneTone
}

/** Concerning edges with the width (in value units) of the gradual transition inside the range next to each. */
export interface ConcernZones {
  low: number | null
  high: number | null
  lowFade: number
  highFade: number
}

/** Zones for a range drawn on a scale from scaleMin to scaleMax. null when the range has no edges. */
export function concernZones(ref: RefRange | null, scaleMin: number, scaleMax: number): ConcernZones | null {
  const { low, high } = concernEdges(ref)
  if (low === null && high === null) return null
  if (low !== null && high !== null) {
    const fade = NEAR_EDGE_SHARE * Math.max(0, high - low)
    return { low, high, lowFade: fade, highFade: fade }
  }
  if (high !== null) return { low: null, high, lowFade: 0, highFade: NEAR_EDGE_SHARE * Math.max(0, high - scaleMin) }
  return { low, high: null, lowFade: NEAR_EDGE_SHARE * Math.max(0, scaleMax - low!), highFade: 0 }
}

/**
 * Colour stops along a scale from min to max: solid 'out' beyond every concerning edge, 'ok' in the middle of the range,
 * and a gradual 'out' -> 'near' -> 'ok' transition inside the range next to each concerning edge.
 * A non-concerning open side stays 'ok'. Offsets are clamped to 0..1 and never decrease.
 */
export function zoneStops(zones: ConcernZones, min: number, max: number): ZoneStop[] {
  const span = max - min
  const f = (x: number): number => (span > 0 ? Math.min(1, Math.max(0, (x - min) / span)) : 0.5)
  const stops: ZoneStop[] = []
  if (zones.low !== null) {
    stops.push({ at: 0, tone: 'out' }, { at: f(zones.low), tone: 'out' })
    stops.push({ at: f(zones.low + zones.lowFade / 2), tone: 'near' }, { at: f(zones.low + zones.lowFade), tone: 'ok' })
  } else stops.push({ at: 0, tone: 'ok' })
  if (zones.high !== null) {
    stops.push({ at: f(zones.high - zones.highFade), tone: 'ok' }, { at: f(zones.high - zones.highFade / 2), tone: 'near' })
    stops.push({ at: f(zones.high), tone: 'out' }, { at: 1, tone: 'out' })
  } else stops.push({ at: 1, tone: 'ok' })
  let last = 0
  return stops.map((s) => {
    last = Math.max(last, s.at)
    return { at: last, tone: s.tone }
  })
}
