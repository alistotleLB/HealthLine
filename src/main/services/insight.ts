// Stage 4 wording for calculations shown beside results: change verdicts, baseline change and unusual values.
// The numbers all come from src/core; this file only turns them into plain sentences.
import { changeBetween, monthsBetween } from '../../core/calc'
import { unusualAgainst, type Unusual } from '../../core/unusual'
import { unitLabel } from '../../core/format'
import type { ChangeVerdict } from '../../core/variation'
import type { BaselineChange, ChangeVerdictInfo, Measure, UnusualInfo } from '../../shared/types'

function pctText(x: number): string {
  const r = Math.round(x)
  return `${r > 0 ? '+' : r < 0 ? '−' : ''}${Math.abs(r)}%`
}

function num(x: number): string {
  return String(Number(x.toPrecision(3)))
}

/** A change verdict in words. judgedIn: the unit it was judged in, when that is not the unit shown. */
export function verdictInfo(testName: string, v: ChangeVerdict, judgedIn: string | null): ChangeVerdictInfo {
  const name = testName
  return {
    beyond: v.beyond,
    text: v.beyond ? `Bigger than usual day-to-day variation for ${name}.` : `Within usual day-to-day variation for ${name}.`,
    basis: `Based on typical published values${judgedIn ? `, comparing ${name} in ${unitLabel(judgedIn)}` : ''}: a change beyond ${pctText(v.limits.upPct)} or ${pctText(v.limits.downPct)} (within-person variation ${v.limits.cvi}%, typical lab imprecision ${num(v.limits.cva)}%, EFLM).`
  }
}

export function unusualText(u: Unusual, unit: string): UnusualInfo {
  const usual = `your usual ${num(u.median)} ${unit}`.trim()
  if (u.kind === 'decimal') {
    const size = u.ratio > 1 ? `About ${Math.round(u.ratio)} times ${usual}` : `About a tenth of ${usual}`
    return { kind: 'decimal', text: `${size} (${u.n} other results). Check the source page for a decimal-point slip.` }
  }
  return { kind: 'outlier', text: `Far from ${usual} (${u.n} other results). Check the source page before relying on it.` }
}

/** A point judged against the other exact points of the same series. */
export function unusualOf(target: { id: string; measure: Measure | null }, series: { id: string; measure: Measure | null }[]): UnusualInfo | null {
  const m = target.measure
  if (!m || m.comparator !== null) return null
  const others = series.filter((p) => p.id !== target.id && p.measure && p.measure.comparator === null).map((p) => p.measure!.value)
  const u = unusualAgainst(m.value, others)
  return u ? unusualText(u, m.unit) : null
}

/** Change from the earliest exact comparable result before the current one (history oldest first). `exact` is the value
 *  before rounding for display: the percentage uses it when both results have it (audit A16). */
export function baselineChange(history: { resultId: string; collectedAt: string; measure: Measure; exact?: number | null }[], currentId: string): BaselineChange | null {
  const idx = history.findIndex((h) => h.resultId === currentId)
  if (idx < 1) return null
  const cur = history[idx]
  if (cur.measure.comparator !== null) return null
  const first = history.slice(0, idx).find((h) => h.measure.comparator === null)
  if (!first) return null
  const c = changeBetween(cur.measure.value, first.measure.value)
  const places = Math.max(decimals(cur.measure.value), decimals(first.measure.value))
  const firstIdx = history.indexOf(first)
  return {
    abs: Number(c.abs.toFixed(places)),
    pct: cur.exact != null && first.exact != null ? changeBetween(cur.exact, first.exact).pct : c.pct,
    collectedAt: first.collectedAt,
    n: idx - firstIdx + 1,
    months: monthsBetween(first.collectedAt, cur.collectedAt)
  }
}

function decimals(n: number): number {
  const s = String(n)
  if (s.includes('e')) return 6
  const dot = s.indexOf('.')
  return dot < 0 ? 0 : s.length - dot - 1
}
