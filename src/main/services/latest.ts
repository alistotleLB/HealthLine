// Builds the Latest (home) view model. All arithmetic comes from src/core.
// Only confirmed results on confirmed (non-superseded) reports feed the numbers here.
import { robustTrend } from '../../core/calc'
import { fmtValue } from '../../core/format'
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
import { displayUnitOf, exactValue, measureOf, printedDecimals, refOf, reportedStatus, resultInterval, segmentsOf, shownChange, toDisplay, type Displayed } from './history'
import { withLab } from './labs'
import { calcUnit, derivedOf, type DerivedResult } from './derived'
import { baselineChange, unusualOf } from './insight'
import { listReminders } from './reminders'

export { printedDecimals }

// Calculated rows have no lab range: `ref` holds only lab-printed ranges, so the row reads "No lab range" rather
// than showing a guideline as if a lab had printed it.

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

/** Method as compared: trimmed and case-folded; blank counts as not recorded. */
function methodKey(method: string | null | undefined): string | null {
  const m = (method ?? '').trim().toLowerCase()
  return m ? m : null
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
  const status: RangeStatus = measure || resultInterval(current) ? reportedStatus(current) : 'unknown'

  // Comparable history: confirmed results of the same test that can be shown in this unit by a verified rule,
  // in the same group as this result (no known change of method or sample type between them, as on History).
  const history: HistoryPoint[] = []
  const comparable: ConfirmedResult[] = []
  // A result with no unit is never compared (nothing says the numbers mean the same thing).
  const candidates =
    measure && current.testId && measure.unit
      ? all.filter(
          (r) =>
            r.testId === current.testId &&
            r.value !== null &&
            !!r.unit
        )
      : all.filter((r) => r.id === current.id)
  const convertible = candidates.map((r) => ({ r, d: toDisplay(r, unit) })).filter((x): x is { r: ConfirmedResult; d: Exclude<Displayed, { error: string }> } => !('error' in x.d))
  const segments = segmentsOf(convertible.map((x) => x.r))
  const mine = segments[convertible.findIndex((x) => x.r.id === current.id)]
  for (const [i, { r, d }] of convertible.entries()) {
    if (segments[i] !== mine) continue
    comparable.push(r)
    history.push({
      resultId: r.id,
      collectedAt: r.collectedAt,
      measure: d.measure,
      ref: d.ref,
      status: reportedStatus(r),
      labName: r.labName
    })
  }

  const idx = history.findIndex((h) => h.resultId === current.id)
  const prevPoint = idx > 0 ? history[idx - 1] : null
  const changed = measure && prevPoint ? shownChange({ r: comparable[idx - 1], measure: prevPoint.measure }, { r: current, measure }, current.testId ? testInfo(tests, current).name : null) : null
  const previous = prevPoint ? { measure: prevPoint.measure, collectedAt: prevPoint.collectedAt } : null

  return {
    rowId: current.id,
    test: testInfo(tests, current),
    reportedName: current.reportedName,
    measure,
    qualitative: current.qualitative,
    interval: measure ? null : resultInterval(current),
    ref,
    status,
    labFlag: current.labFlag,
    calculated: null,
    previous,
    change: changed?.change ?? null,
    rate: robustTrend(history.map((h) => ({ date: h.collectedAt, value: h.measure.value, comparator: h.measure.comparator }))),
    history,
    sameLabAndMethod: sameLabAndMethod(comparable),
    verdict: changed?.verdict ?? null,
    fromBaseline: measure ? baselineChange(history.map((h, i) => ({ ...h, exact: exactValue(comparable[i], measure.unit) })), current.id) : null,
    unusual: measure ? unusualOf({ id: current.id, measure }, history.map((h) => ({ id: h.resultId, measure: h.measure }))) : null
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

  // Calculated values (N-021): their own series, placed after the last lab row they were worked out from.
  const derived = derivedOf(store, profile, all)
  const ordered: ConfirmedResult[] | StoredResult[] = [...current, ...derived.filter((d) => d.reportId === latest.id)].sort((a, b) => a.position - b.position)
  const rows: ResultRow[] = []
  for (const r of ordered) {
    const d = 'calculated' in r ? (r as DerivedResult) : null
    // A calculated row is shown in its formula's unit unless a verified rule converts it to the chosen unit.
    // A calculated series has its own unit choice ("calc:<testId>"), else its formula's unit.
    const row = d ? rowFor(d, derived, tests, calcUnit(saved.get(`calc:${d.testId}`), derived.filter((x) => x.testId === d.testId))) : rowFor(r, all, tests, unitFor(r.testId))
    if (d) {
      row.calculated = { formula: d.calculated.formula, source: d.calculated.source }
      // Published variation is for measured tests; a calculated value carries its inputs' variation, so no verdict.
      row.verdict = null
      row.rowId = `calc:${d.testId}`
    }
    rows.push(row)
  }

  const labRows = rows.filter((r) => !r.calculated)
  const ai = store.latestAiOutput(profileId, 'report_summary', latest.id)
  const aiSummary: AiSummary | null = ai
    ? { id: ai.id, text: ai.text, model: ai.model, createdAt: ai.createdAt, outdated: ai.outdated, evidence: ai.evidence }
    : null

  // Hand-entered results collected on or after the shown report's day, newest first.
  const shownDay = latest.collectedAt.slice(0, 10)
  const addedByHand: HandResult[] = []
  for (const rep of confirmedReports) {
    if (rep.sourceKind !== 'manual' || rep.id === latest.id || rep.collectedAt.slice(0, 10) < shownDay) continue
    for (const r of store.listReportResults(rep.id)) {
      if (r.status !== 'confirmed') continue
      const t = testInfo(tests, r)
      // The working value in the test's unit, as every other screen shows it: a correction included (audit A17).
      const inUnit = toDisplay(r, unitFor(r.testId))
      const measure = 'error' in inUnit ? measureOf(r) : inUnit.measure
      addedByHand.push({
        resultId: r.id,
        reportId: rep.id,
        testId: r.testId,
        testName: t.name,
        icon: t.icon,
        collectedAt: rep.collectedAt,
        text: measure ? fmtValue(measure) : (r.qualitative ?? r.reportedText),
        unit: measure ? measure.unit || null : r.unit,
        status: reportedStatus(r)
      })
    }
  }

  return {
    kind: 'report',
    view: {
      profile,
      report: { ...withLab(store, summary(latest), latest), samples: store.reportSamples(latest.id) },
      previousReport: previousReport ? summary(previousReport) : null,
      counts: {
        labResults: labRows.length,
        calculated: rows.length - labRows.length,
        outsideRange: labRows.filter((r) => r.status === 'low' || r.status === 'high').length
      },
      rows,
      pending: waitingReports(store, profileId),
      aiSummary,
      reminders: listReminders(store, profileId),
      addedByHand
    }
  }
}
