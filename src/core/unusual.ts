// Possible outliers and data-entry errors, judged against the person's own history (BUILD.md section 3).
// A flag never changes a value: it asks Ali to look at the source page.
//
// Rules (Claude's, 2026-12-12; Ali can tune them):
// - Needs at least 3 other exact comparable results; otherwise nothing is said.
// - "Possible decimal slip": the value is 8-12 times, or 1/12-1/8 of, the median of the others (a dropped or extra
//   digit, e.g. 0.8 read for 0.08).
// - "Unusual for you": the value is more than 3.5 robust standard deviations (1.4826 x median absolute deviation)
//   from the median of the others, and also at least 50% away from it, so tight series do not flag lab noise.

export type Unusual = { kind: 'decimal' | 'outlier'; ratio: number; median: number; n: number }

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b)
  const m = Math.floor(s.length / 2)
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

/** Judges `value` against `others` (exact comparable results of the same test, same unit, excluding this one). */
export function unusualAgainst(value: number, others: number[]): Unusual | null {
  const xs = others.filter((x) => Number.isFinite(x))
  if (xs.length < 3 || !Number.isFinite(value)) return null
  const med = median(xs)
  if (med > 0 && value > 0) {
    const ratio = value / med
    if ((ratio >= 8 && ratio <= 12) || (ratio >= 1 / 12 && ratio <= 1 / 8)) return { kind: 'decimal', ratio, median: med, n: xs.length }
  }
  const mad = median(xs.map((x) => Math.abs(x - med)))
  const spread = 1.4826 * mad
  const far = med !== 0 ? Math.abs(value - med) / Math.abs(med) >= 0.5 : value !== 0
  const z = spread > 0 ? Math.abs(value - med) / spread : value === med ? 0 : Infinity
  if (z > 3.5 && far) return { kind: 'outlier', ratio: med !== 0 ? value / med : Infinity, median: med, n: xs.length }
  return null
}

/** Change from the person's own baseline: the earliest comparable exact result before the current one. */
export function baselineOf<T extends { date: string; value: number; exact: boolean }>(earlier: T[]): T | null {
  const xs = earlier.filter((p) => p.exact).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
  return xs[0] ?? null
}
