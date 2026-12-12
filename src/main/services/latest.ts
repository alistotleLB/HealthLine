// Builds the Latest (home) view model. All arithmetic comes from src/core.
// Only confirmed results on confirmed (non-superseded) reports feed the numbers here.
import { ageOn, changeBetween, egfrCkdEpi2021, rangeStatus, robustTrend } from '../../core/calc'
import type {
  AiSummary,
  HandResult,
  HistoryPoint,
  LatestResponse,
  Measure,
  Profile,
  RangeStatus,
  RefRange,
  ReportSummary,
  ResultRow,
  TestDef
} from '../../shared/types'
import type { ConfirmedResult, StoredReport, StoredResult, Store } from '../db/store'
import { displayUnitOf, measureOf, printedDecimals, refOf, toDisplay } from './history'
import { withLab } from './labs'

export { printedDecimals }

export const EGFR_FORMULA = 'CKD-EPI 2021 (creatinine, age, sex; race-free)'
export const EGFR_SOURCE = 'Inker LA et al., N Engl J Med 2021;385:1737-49 (National Kidney Foundation)'
// eGFR is calculated, so no lab printed a range for it. `ref` holds only lab-printed ranges, so it stays null
// and the row reads "None given" / "No lab range" rather than showing a guideline as if a lab had printed it.
const EGFR_REF: RefRange | null = null

function summary(r: StoredReport): ReportSummary {
  return {
    id: r.id,
    profileId: r.profileId,
    labName: r.labName,
    labLocation: r.labLocation,
    collectedAt: r.collectedAt,
    reportDate: r.reportDate,
    fasting: r.fasting,
    pages: r.pages,
    status: r.status,
    confirmedAt: r.confirmedAt,
    sourceKind: r.sourceKind,
    pendingNote: r.pendingNote,
    ...(r.extract?.autoAdded ? { addedAutomatically: true } : {})
  }
}

/** Reports waiting for Ali: pending ones, then added ones with rows still to check (N-018). */
function waitingReports(store: Store, profileId: string): ReportSummary[] {
  return [...store.listReports(profileId, 'pending_review'), ...store.listReportsWithWaitingRows(profileId)].map(summary)
}


function decimals(n: number): number {
  const s = String(n)
  if (s.includes('e')) return 6
  const dot = s.indexOf('.')
  return dot < 0 ? 0 : s.length - dot - 1
}

/** Change with float noise removed (absolute rounded to the precision of the two values). */
function change(current: Measure, previous: Measure): ResultRow['change'] {
  if (current.comparator !== null || previous.comparator !== null) return null
  const c = changeBetween(current.value, previous.value)
  const places = Math.max(decimals(current.value), decimals(previous.value))
  return { abs: Number(c.abs.toFixed(places)), pct: c.pct }
}

/** Method as compared: trimmed and case-folded; blank counts as not recorded. */
function methodKey(method: string | null | undefined): string | null {
  const m = (method ?? '').trim().toLowerCase()
  return m ? m : null
}

/** Two results from different known assay methods are not comparable; an unrecorded method does not block. */
function methodsCompatible(a: string | null | undefined, b: string | null | undefined): boolean {
  const ka = methodKey(a)
  const kb = methodKey(b)
  return ka === null || kb === null || ka === kb
}

function sameLabAndMethod(points: { labName: string; method: string | null }[]): boolean {
  if (points.length === 0) return true
  const labName = points[0].labName
  const method = methodKey(points[0].method)
  return points.every((p) => p.labName === labName && methodKey(p.method) === method)
}

type TestInfo = Pick<TestDef, 'id' | 'name' | 'description' | 'icon' | 'kind'>

function testInfo(tests: Map<string, TestDef>, r: StoredResult): TestInfo {
  const t = r.testId ? tests.get(r.testId) : undefined
  if (t) return { id: t.id, name: t.name, description: t.description, icon: t.icon, kind: t.kind }
  // Unmatched result: shown under the lab's own label.
  return { id: r.testId ?? `unmatched:${r.id}`, name: r.reportedName, description: null, icon: 'flask', kind: r.value === null ? 'qualitative' : 'quantitative' }
}

/**
 * One Latest row in the display unit (value, range, previous, change, history and rate all in that unit).
 * A result that cannot be shown in the display unit by a verified rule stays in its own unit, with only
 * same-unit history beside it.
 */
function rowFor(current: StoredResult, all: ConfirmedResult[], tests: Map<string, TestDef>, displayUnit: string | null): ResultRow {
  const own = measureOf(current)
  let unit = displayUnit ?? own?.unit ?? null
  let shown = own ? toDisplay(current, unit) : null
  if (shown && 'error' in shown) {
    unit = own!.unit
    shown = toDisplay(current, unit)
  }
  const measure = shown && !('error' in shown) ? shown.measure : null
  const ref = shown && !('error' in shown) ? shown.ref : refOf(current)
  const status: RangeStatus = measure ? rangeStatus(measure.value, measure.comparator, ref) : 'unknown'

  // Comparable history: confirmed results of the same test that can be shown in this unit by a verified rule,
  // and the same assay method when both results record one.
  const history: HistoryPoint[] = []
  const comparable: ConfirmedResult[] = []
  const candidates =
    measure && current.testId
      ? all.filter((r) => r.testId === current.testId && r.value !== null && methodsCompatible(r.method, current.method))
      : all.filter((r) => r.id === current.id)
  for (const r of candidates) {
    const d = toDisplay(r, unit)
    if ('error' in d) continue
    comparable.push(r)
    history.push({
      resultId: r.id,
      collectedAt: r.collectedAt,
      measure: d.measure,
      ref: d.ref,
      status: rangeStatus(d.measure.value, d.measure.comparator, d.ref),
      labName: r.labName
    })
  }

  const idx = history.findIndex((h) => h.resultId === current.id)
  const prevPoint = idx > 0 ? history[idx - 1] : null
  const previous = prevPoint ? { measure: prevPoint.measure, collectedAt: prevPoint.collectedAt } : null

  return {
    rowId: current.id,
    test: testInfo(tests, current),
    reportedName: current.reportedName,
    measure,
    qualitative: current.qualitative,
    ref,
    status,
    labFlag: current.labFlag,
    calculated: null,
    previous,
    change: measure && previous ? change(measure, previous.measure) : null,
    rate: robustTrend(history.map((h) => ({ date: h.collectedAt, value: h.measure.value, comparator: h.measure.comparator }))),
    history,
    sameLabAndMethod: sameLabAndMethod(comparable)
  }
}

/** eGFR rows computed from creatinine in mg/dL (whole numbers, the lab convention). Adults only. */
function egfrRow(creatinineRow: ResultRow, creatinineResults: ConfirmedResult[], profile: Profile, tests: Map<string, TestDef>): ResultRow | null {
  if (!creatinineRow.measure || creatinineRow.measure.unit !== 'mg/dL' || creatinineRow.measure.comparator !== null) return null
  const byId = new Map(creatinineResults.map((r) => [r.id, r]))
  const history: HistoryPoint[] = []
  for (const h of creatinineRow.history) {
    if (h.measure.comparator !== null) continue
    // A zero, negative or non-finite creatinine would give an infinite or meaningless eGFR.
    if (!Number.isFinite(h.measure.value) || h.measure.value <= 0) continue
    const age = ageOn(profile.dateOfBirth, h.collectedAt)
    if (age < 18) continue
    const raw = egfrCkdEpi2021(h.measure.value, age, profile.sex)
    if (!Number.isFinite(raw)) continue
    const value = Math.round(raw)
    const measure: Measure = { value, comparator: null, unit: 'mL/min/1.73 m²' }
    history.push({ resultId: h.resultId, collectedAt: h.collectedAt, measure, ref: EGFR_REF, status: rangeStatus(value, null, EGFR_REF), labName: h.labName })
  }
  const idx = history.findIndex((h) => h.resultId === creatinineRow.rowId)
  if (idx < 0) return null
  const current = history[idx]
  const prev = idx > 0 ? history[idx - 1] : null
  const t = tests.get('egfr')
  return {
    rowId: 'calc:egfr',
    test: t ? { id: t.id, name: t.name, description: t.description, icon: t.icon, kind: t.kind } : { id: 'egfr', name: 'eGFR', description: null, icon: 'kidney', kind: 'quantitative' },
    reportedName: 'eGFR',
    measure: current.measure,
    qualitative: null,
    ref: EGFR_REF,
    status: current.status,
    labFlag: null,
    calculated: { formula: EGFR_FORMULA, source: EGFR_SOURCE },
    previous: prev ? { measure: prev.measure, collectedAt: prev.collectedAt } : null,
    change: prev ? change(current.measure, prev.measure) : null,
    rate: robustTrend(history.map((h) => ({ date: h.collectedAt, value: h.measure.value }))),
    history,
    sameLabAndMethod: sameLabAndMethod(history.map((h) => ({ labName: h.labName, method: byId.get(h.resultId)?.method ?? null })))
  }
}

export function buildLatest(store: Store, profileId: string): LatestResponse {
  const profile = store.getProfile(profileId)
  if (!profile) return { kind: 'empty', profile: null, pending: [] }

  const confirmedReports = store.listReports(profileId, 'confirmed') // newest first
  // Hand-entered results never become the latest report (Ali, N-013): Latest shows the newest lab report, and a
  // hand-entered report only when no lab report exists. Newer hand-entered results get their own small list.
  const labReports = confirmedReports.filter((r) => r.sourceKind !== 'manual')
  const latest = labReports[0] ?? confirmedReports[0]
  if (!latest) return { kind: 'empty', profile, pending: waitingReports(store, profileId) }
  const previousReport = (labReports.length ? labReports : confirmedReports).find((r) => r.collectedAt < latest.collectedAt) ?? null

  const tests = new Map(store.listTests().map((t) => [t.id, t]))
  const saved = store.listDisplayUnits(profileId)
  const unitFor = (testId: string | null): string | null => {
    const t = testId ? tests.get(testId) : undefined
    return t ? displayUnitOf(store, profileId, t, saved) : null
  }
  const all = store.confirmedResults(profileId)
  const current = store.listReportResults(latest.id).filter((r) => r.status === 'confirmed')

  const rows: ResultRow[] = []
  for (const r of current) {
    const row = rowFor(r, all, tests, unitFor(r.testId))
    rows.push(row)
    if (r.testId === 'creatinine') {
      // eGFR needs creatinine in mg/dL whatever unit the row is shown in.
      const inMgDl = row.measure?.unit === 'mg/dL' ? row : rowFor(r, all, tests, 'mg/dL')
      const calc = egfrRow(inMgDl, all.filter((x) => x.testId === 'creatinine'), profile, tests)
      if (calc) rows.push(calc)
    }
  }

  const labRows = rows.filter((r) => !r.calculated)
  const ai = store.latestAiOutput(profileId, 'report_summary', latest.id)
  const aiSummary: AiSummary | null = ai
    ? { id: ai.id, text: ai.text, model: ai.model, createdAt: ai.createdAt, outdated: ai.outdated, evidence: ai.evidence }
    : null
  const retest = store.nextRetest(profileId)

  // Hand-entered results collected on or after the shown report's day, newest first.
  const shownDay = latest.collectedAt.slice(0, 10)
  const addedByHand: HandResult[] = []
  for (const rep of confirmedReports) {
    if (rep.sourceKind !== 'manual' || rep.id === latest.id || rep.collectedAt.slice(0, 10) < shownDay) continue
    for (const r of store.listReportResults(rep.id)) {
      if (r.status !== 'confirmed') continue
      const t = testInfo(tests, r)
      const m = measureOf(r)
      addedByHand.push({
        resultId: r.id,
        reportId: rep.id,
        testId: r.testId,
        testName: t.name,
        icon: t.icon,
        collectedAt: rep.collectedAt,
        text: r.reportedText,
        unit: r.unit,
        status: m ? rangeStatus(m.value, m.comparator, refOf(r)) : 'unknown'
      })
    }
  }

  return {
    kind: 'report',
    view: {
      profile,
      report: withLab(store, summary(latest), latest),
      previousReport: previousReport ? summary(previousReport) : null,
      counts: {
        labResults: labRows.length,
        calculated: rows.length - labRows.length,
        outsideRange: labRows.filter((r) => r.status === 'low' || r.status === 'high').length
      },
      rows,
      pending: waitingReports(store, profileId),
      aiSummary,
      nextRetest: retest ? { testId: retest.testId, testName: retest.testName, dueDate: retest.dueDate } : null,
      addedByHand
    }
  }
}
