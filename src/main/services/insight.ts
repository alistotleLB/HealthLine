// Stage 4 wording for calculations shown beside results: change verdicts, baseline change and unusual values.
// The numbers all come from src/core; this file only turns them into plain sentences.
import { changeBetween, monthsBetween } from '../../core/calc'
import { unusualAgainst, type Unusual } from '../../core/unusual'
import { changeVerdict } from '../../core/variation'
import type { BaselineChange, ChangeVerdictInfo, Measure, UnusualInfo } from '../../shared/types'

function pctText(x: number): string {
  const r = Math.round(x)
  return `${r > 0 ? '+' : r < 0 ? '−' : ''}${Math.abs(r)}%`
}

function num(x: number): string {
  return String(Number(x.toPrecision(3)))
}

/** Verdict on a change between two exact results of one lab-measured test in one unit. Null = no published data. */
export function verdictInfo(testId: string, testName: string, unit: string, previous: Measure, current: Measure): ChangeVerdictInfo | null {
  if (previous.comparator !== null || current.comparator !== null) return null
  const v = changeVerdict(testId, unit, previous.value, current.value)
  if (!v) return null
  const name = testName
  return {
    beyond: v.beyond,
    text: v.beyond ? `Bigger than usual day-to-day variation for ${name}.` : `Within usual day-to-day variation for ${name}.`,
    basis: `Based on typical published values: a change beyond ${pctText(v.limits.upPct)} or ${pctText(v.limits.downPct)} (within-person variation ${v.limits.cvi}%, typical lab imprecision ${num(v.limits.cva)}%, EFLM).`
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

/** Change from the earliest exact comparable result before the current one (history oldest first). */
export function baselineChange(history: { resultId: string; collectedAt: string; measure: Measure }[], currentId: string): BaselineChange | null {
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
    pct: c.pct,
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
