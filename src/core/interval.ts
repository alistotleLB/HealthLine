// Results printed as a range of counts, such as urine microscopy "0 - 2" red cells per high-power field.
// The lab printed two numbers, so HealthLine keeps both and never makes one up (no middle, no upper end alone).
// The printed text is stored as the result's word (qualitative) value, exactly as printed; the two ends are read
// from it whenever needed. Only per-field counts (/HPF, /LPF) are read this way: a "10 - 15" in a chemistry row is
// more likely a range in the wrong column and keeps asking. Intervals never enter trends, changes or calculations.
// Pure: no I/O. See docs/ARCHITECTURE.md ("Results printed as a range").
import type { RangeStatus, RefRange } from '../shared/types'
import { refStrictness } from './calc'

export interface Interval {
  low: number
  high: number
}

/** A count per microscope field: "/HPF", "/ HPF", "/hpf", "/LPF", "per HPF", "/champ", UCUM "/[HPF]". */
export function isPerFieldUnit(unit: string | null | undefined): boolean {
  if (!unit) return false
  return /^(?:\/|per\s+)\s*\[?\s*(?:hpf|lpf|hp\s*field|lp\s*field|field|champ)\s*\]?$/i.test(unit.trim())
}

/**
 * "0 - 2", "0-2", "2 – 4", "10 - 20": two plain numbers (point decimals, no signs) with the lower first. Anything
 * else (one number, a comparator, a decimal comma, words) is not an interval.
 */
export function readInterval(text: string | null | undefined): Interval | null {
  const m = /^\s*(\d+(?:\.\d+)?)\s*[-–]\s*(\d+(?:\.\d+)?)\s*$/.exec(text ?? '')
  if (!m) return null
  const low = Number(m[1])
  const high = Number(m[2])
  return low < high ? { low, high } : null
}

/** The two ends of a stored result's printed range, when it is a per-field count; else null. */
export function intervalOf(r: { value: number | null; qualitative: string | null; unit: string | null }): Interval | null {
  if (r.value !== null || !isPerFieldUnit(r.unit)) return null
  return readInterval(r.qualitative)
}

/** Where a printed range of counts sits against the lab range. "partly" = it crosses an edge of the range. */
export interface IntervalStatus {
  status: RangeStatus
  partly: 'above' | 'below' | null
}

/**
 * Inside when both ends are inside the lab range; high or low when both ends are beyond the same edge; otherwise
 * "partly above" or "partly below" (status unknown, so it is never shown as in range).
 */
export function intervalStatus(iv: Interval, ref: RefRange | null): IntervalStatus {
  if (!ref || (ref.low === null && ref.high === null)) return { status: 'unknown', partly: null }
  const { lowStrict, highStrict } = refStrictness(ref)
  const below = (x: number) => ref.low !== null && (lowStrict ? x <= ref.low : x < ref.low)
  const above = (x: number) => ref.high !== null && (highStrict ? x >= ref.high : x > ref.high)
  if (above(iv.low)) return { status: 'high', partly: null }
  if (below(iv.high)) return { status: 'low', partly: null }
  if (above(iv.high)) return { status: 'unknown', partly: 'above' }
  if (below(iv.low)) return { status: 'unknown', partly: 'below' }
  return { status: 'normal', partly: null }
}
