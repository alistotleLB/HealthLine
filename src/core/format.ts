// Display formatting shared by the screens (renderer) and the printed visit report (main). Pure; no arithmetic on
// medical values beyond rounding for display.
import type { Comparator, Measure, RefRange, TimelineReport } from '../shared/types'
import { refStrictness } from './calc'

const MINUS = '−'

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

const COMPARATOR_TEXT: Record<Comparator, string> = { '<': '<', '<=': '≤', '>': '>', '>=': '≥' }

/** "38", "<0.01", "≥ 90": the value as reported, without unit. */
export function fmtValue(m: Pick<Measure, 'value' | 'comparator' | 'decimals'>): string {
  return (m.comparator ? COMPARATOR_TEXT[m.comparator] : '') + fmtNum(m.value, measureDecimals(m))
}

/** Printed decimal places when known, never fewer than the number itself needs. */
export function measureDecimals(m: Pick<Measure, 'value' | 'decimals'>): number {
  return Math.max(m.decimals ?? 0, decimalsOf(m.value))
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
  // A bare count (total sperm number, N-033) reads as "144 million", not "144 10⁶".
  if (code === '10*6') return 'million'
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

/** The limit of a one-sided range in words: "below 5" or "up to 5", "above 5" or "at least 5" (audit A48). */
export function limitWords(ref: RefRange): string | null {
  const { lowStrict, highStrict } = refStrictness(ref)
  if (ref.high !== null) return `${highStrict ? 'below' : 'up to'} ${fmtNum(ref.high)}`
  if (ref.low !== null) return `${lowStrict ? 'above' : 'at least'} ${fmtNum(ref.low)}`
  return null
}

/** What stands out on a report, for the Timeline and search: ["2 high", "1 low", "1 partly high"]. */
export function outsideWords(r: Pick<TimelineReport, 'high' | 'low' | 'partlyHigh' | 'partlyLow'>): string[] {
  const words: [number | undefined, string][] = [[r.high, 'high'], [r.low, 'low'], [r.partlyHigh, 'partly high'], [r.partlyLow, 'partly low']]
  return words.filter(([n]) => n).map(([n, w]) => `${n} ${w}`)
}
