// Builds the exact data the model receives for a report summary (BUILD.md section 4):
// only confirmed results (this report's and the comparable history of the same tests), values the app
// calculated with src/core, and age and sex. Never the person's name, never unconfirmed rows.
// Every number in here comes from the lab or from src/core; the model is never asked to calculate.
// Values are in the profile's display units, converted exactly as Latest and History convert them
// (services/history toDisplay), so the summary, the eGFR and the screen always show the same numbers.
import { ageOn, monthsBetween, robustTrend } from '../../core/calc'
import { methodsDiffer, specimensDiffer } from '../../core/method'
import type { Comparator, ConversionInfo, Measure, RangeStatus, RateResult, Sex } from '../../shared/types'
import type { ConfirmedResult, Store, StoredResult } from '../db/store'
import { valueText } from '../services/findings'
import { displayUnitOf, exactChange, measureOf, refOf, reportedStatus, resultInterval, segmentsOf, shownChange, toDisplay } from '../services/history'
import { calcUnit, derivedOf } from '../services/derived'

export const SUMMARY_INPUT_SCHEMA = 'healthline.ai.report_summary'
/** 2: values, ranges and history in the profile's display units (as on screen), printed values kept beside.
 *  3: changeFromPrevious carries the EFLM usual-variation verdict, as History shows it.
 *  4: each history names its own result (currentResultId), newerResultExists, corrected values under notCompared.
 *  5: full collection times (collectedAt); every word of a sentence is known and proven (claim-binding.ts).
 *  6: the checks got stricter (fourth review, 24 Dec 2026: ai-claims-round5.test.ts).
 *  A saved summary with another version is treated as outdated (saved.ts): raise it too when the checks change. */
export const SUMMARY_INPUT_VERSION = 6

type Converted = { printedValue: number; printedUnit: string; ruleId: string; ruleVersion: number; source: string } | null

function convertedInfo(r: StoredResult, conversion: ConversionInfo | null): Converted {
  if (!conversion || r.value === null || !r.unit) return null
  return { printedValue: r.value, printedUnit: r.unit, ruleId: conversion.ruleId, ruleVersion: conversion.ruleVersion, source: conversion.source }
}

export interface InputResult {
  resultId: string
  testId: string | null
  testName: string
  reportedName: string // the lab's own label
  value: number | null
  comparator: Comparator | null
  unit: string | null
  qualitative: string | null
  refText: string | null
  refLow: number | null
  refHigh: number | null
  status: RangeStatus // app-calculated against the lab's printed range
  /** A range of counts ("2 - 4" /HPF) that crosses an edge of the lab range; status is then "unknown". */
  partlyOutside?: 'above the lab range' | 'below the lab range'
  labFlag: string | null // exactly as printed
  criticalFlag: boolean
  /** Set when value, unit and range were converted to the display unit with a verified rule. */
  converted: (NonNullable<Converted> & { printedRefText: string | null }) | null
  /** True when a later report holds a newer result of this test: this one is not the latest. */
  newerResultExists?: true
}

export interface InputPoint {
  resultId: string
  reportId: string
  collectedOn: string // yyyy-mm-dd
  /** With the time of day: two results of one day have an order. */
  collectedAt: string
  labName: string
  value: number
  comparator: Comparator | null
  unit: string
  status: RangeStatus
  /** Set when the app converted the printed value with a verified rule. */
  converted: Converted
}

export type Pattern =
  | { kind: 'single_result' }
  | { kind: 'two_results'; monthsApart: number }
  | { kind: 'several_results'; n: number; months: number; direction: 'rising' | 'falling' | 'mixed'; sustained: boolean }

export interface InputTestHistory {
  testId: string
  testName: string
  /** The result of this report the history, change and rate belong to: a report can hold a test more than once. */
  currentResultId: string
  unit: string
  /** Comparable confirmed results in this unit up to this report's date, oldest first; includes this report's result. */
  points: InputPoint[]
  /** Confirmed results of the same test the app could not compare (other unit without a verified rule). */
  notCompared: { resultId: string; reportId: string; collectedOn: string; collectedAt: string; text: string; unit: string | null; reason: string }[]
  calculated: {
    changeFromPrevious: {
      previousResultId: string
      abs: number
      pct: number | null
      unit: string
      /** EFLM verdict (src/core/variation) on this change; null when no published variation applies. */
      usualVariation: { beyondUsual: boolean; risePct: number; fallPct: number; basis: string } | null
    } | null
    rate: RateResult & { unit: string | null }
    pattern: Pattern
    outOfRangeCount: number
    /** True when this report's result is out of range and every earlier comparable one was in range. */
    onlyThisResultOutOfRange: boolean
  }
}

export interface InputCalculated {
  id: string
  name: string
  value: number
  unit: string
  formula: string
  source: string
  basedOnResultIds: string[]
  newerResultExists?: true
}

export interface SummaryInput {
  schema: typeof SUMMARY_INPUT_SCHEMA
  version: typeof SUMMARY_INPUT_VERSION
  person: { ageYears: number; sex: Sex }
  report: { reportId: string; collectedOn: string; collectedAt: string; labName: string; fasting: boolean | null }
  /** Confirmed reports cited by the history, oldest first. */
  reports: { reportId: string; collectedOn: string; labName: string }[]
  results: InputResult[]
  history: InputTestHistory[]
  calculated: InputCalculated[]
  criticalFlags: { resultId: string; testName: string; flag: string }[]
}

export type BuildInputResult = { kind: 'ok'; input: SummaryInput; resultIds: Set<string> } | { kind: 'error'; message: string }


/** Lab flags that mean "critical" or "urgent" on common reports. Kept prominent in every summary. */
export function isCriticalFlag(flag: string | null): boolean {
  if (!flag) return false
  const f = flag.trim().toLowerCase()
  return /^(hh|ll|h\*|l\*|\*\*|!+|c|crit|critical|critique|panic|urgent|alert)$/.test(f) || /crit|panic|urgen/.test(f)
}

/** A result that was not compared, as it is now: corrections included, never the first printed text beside a corrected
 *  unit. */
function workingText(r: StoredResult): string {
  const m = measureOf(r)
  return m ? valueText(m) : (r.qualitative ?? r.reportedText)
}

const day = (iso: string): string => iso.slice(0, 10)

function statusOf(r: StoredResult): RangeStatus {
  return reportedStatus(r)
}

function places(n: number): number {
  const s = String(n)
  if (s.includes('e')) return 6
  const dot = s.indexOf('.')
  return dot < 0 ? 0 : s.length - dot - 1
}

const round = (n: number, p: number): number => Number(n.toFixed(Math.min(Math.max(p, 0), 10)))

function patternOf(points: InputPoint[]): Pattern {
  const n = points.length
  if (n <= 1) return { kind: 'single_result' }
  const months = monthsBetween(points[0].collectedOn, points[n - 1].collectedOn)
  if (n === 2) return { kind: 'two_results', monthsApart: months }
  const exact = points.filter((p) => p.comparator === null)
  let up = 0
  let down = 0
  for (let i = 1; i < exact.length; i++) {
    if (exact[i].value > exact[i - 1].value) up++
    else if (exact[i].value < exact[i - 1].value) down++
  }
  const direction = up > 0 && down === 0 ? 'rising' : down > 0 && up === 0 ? 'falling' : 'mixed'
  const rate = robustTrend(points.map((p) => ({ date: p.collectedOn, value: p.value, comparator: p.comparator })))
  return { kind: 'several_results', n, months, direction, sustained: rate.status === 'ok' && direction !== 'mixed' && exact.length >= 4 }
}

function historyFor(current: StoredResult, testName: string, reportDate: string, all: ConfirmedResult[], unit: string): InputTestHistory | null {
  if (!current.testId || current.value === null || !Number.isFinite(current.value)) return null
  const points: InputPoint[] = []
  const notCompared: InputTestHistory['notCompared'] = []
  const convertible: { r: ConfirmedResult; d: Exclude<ReturnType<typeof toDisplay>, { error: string }> }[] = []
  for (const r of all) {
    if (r.testId !== current.testId || (r.collectedAt > reportDate && r.id !== current.id)) continue
    if (r.value === null || !Number.isFinite(r.value)) continue
    const d = toDisplay(r, unit)
    if ('error' in d) {
      notCompared.push({ resultId: r.id, reportId: r.reportId, collectedOn: day(r.collectedAt), collectedAt: r.collectedAt, text: workingText(r), unit: r.unit, reason: 'Different unit and no verified conversion rule.' })
      continue
    }
    convertible.push({ r, d })
  }
  // Grouped as on History: no comparison across a known change of sample type or method (audit A51).
  const segments = segmentsOf(convertible.map((x) => x.r))
  const mine = segments[convertible.findIndex((x) => x.r.id === current.id)]
  for (const [i, { r, d }] of convertible.entries()) {
    if (segments[i] !== mine) {
      const reason = specimensDiffer(r.specimen, current.specimen) ? 'Different sample type.' : methodsDiffer(r.method, current.method) ? 'Different assay method.' : 'Before a change of method or sample type.'
      notCompared.push({ resultId: r.id, reportId: r.reportId, collectedOn: day(r.collectedAt), collectedAt: r.collectedAt, text: workingText(r), unit: r.unit, reason })
      continue
    }
    points.push({
      resultId: r.id,
      reportId: r.reportId,
      collectedOn: day(r.collectedAt),
      collectedAt: r.collectedAt,
      labName: r.labName,
      value: d.measure.value,
      comparator: d.measure.comparator,
      unit,
      status: statusOf(r), // as reported: a converted value and range are rounded
      converted: convertedInfo(r, d.conversion)
    })
  }
  points.sort((a, b) => (a.collectedOn < b.collectedOn ? -1 : a.collectedOn > b.collectedOn ? 1 : 0))
  const idx = points.findIndex((p) => p.resultId === current.id)
  const cur = points[idx]
  const prev = idx > 0 ? points[idx - 1] : null
  let changeFromPrevious: InputTestHistory['calculated']['changeFromPrevious'] = null
  if (cur && prev && cur.comparator === null && prev.comparator === null) {
    // The amount, percentage and verdict as History shows them (audit A16).
    const at = (id: string): { r: StoredResult; measure: Measure } => {
      const q = convertible.find((x) => x.r.id === id)!
      return { r: q.r, measure: q.d.measure }
    }
    const { abs, pct } = shownChange(at(prev.resultId), at(cur.resultId), null).change!
    const x = exactChange(at(prev.resultId).r, current, unit)
    const v = x.verdict
    const usualVariation = v
      ? { beyondUsual: v.beyond, risePct: round(v.limits.upPct, 1), fallPct: round(Math.abs(v.limits.downPct), 1), basis: `EFLM published biological variation${x.judgedIn ? `, compared in ${x.judgedIn}` : ''}` }
      : null
    changeFromPrevious = { previousResultId: prev.resultId, abs, pct: pct === null ? null : round(pct, 1), unit, usualVariation }
  }
  const rate = robustTrend(points.map((p) => ({ date: p.collectedOn, value: p.value, comparator: p.comparator })))
  const p = places(current.value) + 1
  const rateOut = rate.status === 'ok' ? { ...rate, perYear: round(rate.perYear, p), unit: `${unit} per year` } : { ...rate, unit: null }
  const earlier = points.slice(0, Math.max(idx, 0))
  const out = (s: RangeStatus): boolean => s === 'low' || s === 'high'
  // Two results of one report outside the range are not "one unusual result" (audit A46), whichever comes first.
  const sameReportOut = points.some((x) => x.resultId !== current.id && x.reportId === current.reportId && out(x.status))
  return {
    testId: current.testId,
    testName,
    currentResultId: current.id,
    unit,
    points,
    notCompared,
    calculated: {
      changeFromPrevious,
      rate: rateOut,
      pattern: patternOf(points),
      outOfRangeCount: points.filter((x) => out(x.status)).length,
      onlyThisResultOutOfRange: !!cur && out(cur.status) && !sameReportOut && earlier.length > 0 && earlier.every((x) => !out(x.status))
    }
  }
}

/** The exact summary input for one confirmed report of one profile. */
export function buildSummaryInput(store: Store, profileId: string, reportId: string): BuildInputResult {
  const profile = store.getProfile(profileId)
  if (!profile) return { kind: 'error', message: 'That profile does not exist.' }
  const report = store.getReport(reportId)
  if (!report || report.profileId !== profileId) return { kind: 'error', message: 'That report is not in this profile.' }
  if (report.status !== 'confirmed') return { kind: 'error', message: 'Only confirmed reports can be summarised. Confirm this report first.' }

  const tests = new Map(store.listTests().map((t) => [t.id, t]))
  const all = store.confirmedResults(profileId) // confirmed results on confirmed reports only
  const own = all.filter((r) => r.reportId === reportId)
  if (own.length === 0) return { kind: 'error', message: 'This report has no confirmed results to summarise.' }

  const nameOf = (r: StoredResult): string => (r.testId ? tests.get(r.testId)?.name : undefined) ?? r.reportedName
  const saved = store.listDisplayUnits(profileId)
  /** A result in its test's display unit, as Latest shows it; as stored when there is no verified rule. */
  const shown = (r: StoredResult): ReturnType<typeof toDisplay> | null => {
    const t = r.testId ? tests.get(r.testId) : undefined
    const unit = t ? displayUnitOf(store, profileId, t, saved) : null
    if (r.value === null || !Number.isFinite(r.value)) return null
    const d = toDisplay(r, unit)
    return 'error' in d ? toDisplay(r, null) : d
  }

  const results: InputResult[] = own.map((r) => {
    const d = shown(r)
    const ok = d && !('error' in d) ? d : null
    const ref = ok ? ok.ref : refOf(r)
    const conv = ok ? convertedInfo(r, ok.conversion) : null
    const partly = resultInterval(r)?.partly
    return {
      resultId: r.id,
      testId: r.testId,
      testName: nameOf(r),
      reportedName: r.reportedName,
      value: ok ? ok.measure.value : r.value,
      comparator: ok ? ok.measure.comparator : r.comparator,
      unit: ok && ok.measure.unit ? ok.measure.unit : r.unit,
      qualitative: r.qualitative,
      refText: conv ? (ref?.text ?? null) : r.refText,
      refLow: conv ? (ref?.low ?? null) : r.refLow,
      refHigh: conv ? (ref?.high ?? null) : r.refHigh,
      status: statusOf(r),
      ...(partly ? { partlyOutside: partly === 'above' ? ('above the lab range' as const) : ('below the lab range' as const) } : {}),
      labFlag: r.labFlag,
      criticalFlag: isCriticalFlag(r.labFlag),
      converted: conv ? { ...conv, printedRefText: r.refText } : null,
      ...(r.testId && all.some((x) => x.testId === r.testId && x.collectedAt > report.collectedAt) ? { newerResultExists: true as const } : {})
    }
  })

  const history: InputTestHistory[] = []
  for (const r of own) {
    const d = shown(r)
    const unit = d && !('error' in d) ? d.measure.unit : null
    if (!unit) continue
    const h = historyFor(r, nameOf(r), report.collectedAt, all, unit)
    if (h) history.push(h)
  }

  const ageYears = ageOn(profile.dateOfBirth, report.collectedAt)
  const calculated: InputCalculated[] = []
  // Every value HealthLine calculates from this report (N-021), exactly as Latest shows them.
  const testNames = new Map(store.listTests().map((t) => [t.id, t.name]))
  const derived = derivedOf(store, profile, all)
  for (const d of derived) {
    if (d.reportId !== reportId) continue
    const inUnit = toDisplay(d, calcUnit(saved.get(`calc:${d.testId}`), derived.filter((x) => x.testId === d.testId)))
    const m = 'error' in inUnit ? null : inUnit.measure
    calculated.push({
      id: d.testId!,
      name: `${testNames.get(d.testId!) ?? d.testId} (calculated)`,
      value: m ? m.value : d.value!,
      unit: m ? m.unit : (d.unit ?? ''),
      formula: d.calculated.formula,
      source: d.calculated.source,
      basedOnResultIds: d.calculated.inputIds,
      ...(derived.some((x) => x.testId === d.testId && x.collectedAt > report.collectedAt) ? { newerResultExists: true as const } : {})
    })
  }

  const reportIds = new Set<string>([reportId])
  for (const h of history) for (const p of h.points) reportIds.add(p.reportId)
  const reports = store
    .listReports(profileId, 'confirmed')
    .filter((x) => reportIds.has(x.id))
    .map((x) => ({ reportId: x.id, collectedOn: day(x.collectedAt), labName: x.labName }))
    .sort((a, b) => (a.collectedOn < b.collectedOn ? -1 : a.collectedOn > b.collectedOn ? 1 : 0))

  const input: SummaryInput = {
    schema: SUMMARY_INPUT_SCHEMA,
    version: SUMMARY_INPUT_VERSION,
    person: { ageYears, sex: profile.sex },
    report: { reportId, collectedOn: day(report.collectedAt), collectedAt: report.collectedAt, labName: report.labName, fasting: report.fasting },
    reports,
    results,
    history,
    calculated,
    criticalFlags: results.filter((r) => r.criticalFlag).map((r) => ({ resultId: r.resultId, testName: r.testName, flag: r.labFlag ?? '' }))
  }

  const resultIds = new Set<string>()
  for (const r of results) resultIds.add(r.resultId)
  for (const h of history) {
    for (const p of h.points) resultIds.add(p.resultId)
    for (const n of h.notCompared) resultIds.add(n.resultId)
  }
  return { kind: 'ok', input, resultIds }
}
