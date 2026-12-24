// Stage 4 view models: All results (a cumulative sheet, Ali N-022 direction A) and Compare two reports
// (side by side, N-022 direction C). Only confirmed results on confirmed reports; calculated values (N-021) are
// their own rows ("calc:<testId>"). Units come from the profile's display choices and verified rules only.
import { fmtValue } from '../../core/format'
import type {
  AllResultsCell,
  AllResultsRow,
  AllResultsView,
  CompareRow,
  CompareSide,
  CompareView,
  Profile,
  ReportSummary,
  TestDef
} from '../../shared/types'
import type { ConfirmedResult, StoredReport, Store } from '../db/store'
import { calcUnit, derivedOf, type DerivedResult } from './derived'
import { displayUnitOf, measureOf, refOf, reportedStatus, resultInterval, segmentsOf, shownChange, toDisplay } from './history'
import { unusualOf } from './insight'
import { requireReportOf } from '../profile-check'

type TestInfo = Pick<TestDef, 'id' | 'name' | 'description' | 'icon' | 'kind'>

export interface Series {
  key: string
  test: TestInfo
  category: string
  sortOrder: number
  calculated: { formula: string; source: string } | null
  unit: string | null
  results: ConfirmedResult[]
}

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
    pendingNote: r.pendingNote
  }
}

/** Every series of the profile: one per test (lab results), one per calculated test, one per unmatched result. */
export function seriesOf(store: Store, profile: Profile): Series[] {
  const tests = store.listTests()
  const byId = new Map(tests.map((t, i) => [t.id, { t, i }]))
  const saved = store.listDisplayUnits(profile.id)
  const all = store.confirmedResults(profile.id)
  const derived = derivedOf(store, profile, all)
  const map = new Map<string, Series>()
  const add = (key: string, r: ConfirmedResult, calc: DerivedResult | null) => {
    let s = map.get(key)
    if (!s) {
      const hit = r.testId ? byId.get(r.testId) : undefined
      const t = hit?.t
      const test: TestInfo = t
        ? { id: t.id, name: t.name, description: t.description, icon: t.icon, kind: t.kind }
        : { id: key, name: r.reportedName, description: null, icon: 'flask', kind: r.value === null ? 'qualitative' : 'quantitative' }
      const unit = calc ? calcUnit(saved.get(key), derived.filter((d) => d.testId === calc.testId)) : t ? displayUnitOf(store, profile.id, t, saved) : r.unit
      s = {
        key,
        test,
        category: t ? t.category : 'Other tests',
        // Calculated rows sit just after the lab row of the same test, unmatched ones at the end.
        sortOrder: hit ? hit.i + (calc ? 0.5 : 0) : 1e9,
        calculated: calc ? { formula: calc.calculated.formula, source: calc.calculated.source } : null,
        unit,
        results: []
      }
      map.set(key, s)
    }
    s.results.push(r)
  }
  for (const r of all) add(r.testId ?? `unmatched:${r.reportedName.toLowerCase()}`, r, null)
  for (const d of derived) add(`calc:${d.testId}`, d, d)
  return [...map.values()].sort((a, b) => a.sortOrder - b.sortOrder || a.test.name.localeCompare(b.test.name))
}

/** A result in the series unit; in its own unit when no verified rule converts it. */
export function shown(r: ConfirmedResult, unit: string | null) {
  const d = toDisplay(r, unit)
  if (!('error' in d)) return { ...d, ownUnit: false }
  const own = toDisplay(r, null)
  return 'error' in own ? null : { ...own, ownUnit: true }
}

export function buildAllResults(store: Store, profileId: string): AllResultsView | null {
  const profile = store.getProfile(profileId)
  if (!profile) return null
  const reports = store.listReports(profileId, 'confirmed') // newest first
  if (!reports.length) return null
  const columns = reports.map((r) => ({ reportId: r.id, collectedAt: r.collectedAt, labName: r.labName, sourceKind: r.sourceKind }))
  const col = new Map(columns.map((c, i) => [c.reportId, i]))
  const groups = new Map<string, AllResultsRow[]>()
  for (const s of seriesOf(store, profile)) {
    const cells: (AllResultsCell | null)[] = columns.map(() => null)
    const inUnit = s.results.map((r) => ({ r, d: r.value === null ? null : shown(r, s.unit) }))
    // Only results without a known change of method or sample type between them are held against each other (A51).
    const comparable = inUnit.filter((x) => x.d && !x.d.ownUnit)
    const segments = segmentsOf(comparable.map((x) => x.r))
    const exact = comparable.map((x, i) => ({ id: x.r.id, measure: x.d!.measure, segment: segments[i] }))
    for (const { r, d } of inUnit) {
      const i = col.get(r.reportId)
      if (i === undefined) continue
      if (cells[i]) {
        cells[i]!.more += 1
        continue
      }
      const measure = d ? d.measure : null
      cells[i] = {
        resultId: r.id,
        measure,
        qualitative: r.qualitative,
        interval: measure ? null : resultInterval(r),
        status: reportedStatus(r),
        ownUnit: d ? d.ownUnit : false,
        unusual: d && !d.ownUnit ? unusualOf({ id: r.id, measure }, exact.filter((x) => x.segment === exact.find((y) => y.id === r.id)?.segment)) : null,
        more: 0
      }
    }
    const row: AllResultsRow = { key: s.key, test: s.test, calculated: s.calculated, unit: s.unit, cells }
    groups.set(s.category, [...(groups.get(s.category) ?? []), row])
  }
  return { profile, columns, groups: [...groups].map(([category, rows]) => ({ category, rows })) }
}

function side(r: ConfirmedResult | undefined, unit: string | null): CompareSide | null {
  if (!r) return null
  const d = r.value === null ? null : shown(r, unit)
  const measure = d ? d.measure : null
  const ref = d ? d.ref : refOf(r)
  const own = measureOf(r)
  return {
    resultId: r.id,
    measure,
    qualitative: r.qualitative,
    interval: measure ? null : resultInterval(r),
    ref,
    status: reportedStatus(r),
    // The working value (a correction included), the one the conversion used.
    convertedFrom: d && d.conversion && own ? `converted from ${fmtValue(own)} ${own.unit}`.trim() : null
  }
}

const methodKey = (m: string | null | undefined): string | null => ((m ?? '').trim().toLowerCase() || null)

export function buildCompare(store: Store, profileId: string, reportA?: string | null, reportB?: string | null): CompareView | null {
  const profile = store.getProfile(profileId)
  if (!profile) return null
  // Another profile's report is refused rather than quietly swapped for one of this profile's.
  for (const id of [reportA, reportB]) if (id) requireReportOf(store, profileId, id)
  const reports = store.listReports(profileId, 'confirmed') // newest first
  if (reports.length < 2) return null
  const lab = reports.filter((r) => r.sourceKind !== 'manual')
  const pick = (id: string | null | undefined) => (id ? reports.find((r) => r.id === id) : undefined)
  let b = pick(reportB) ?? (lab[0] ?? reports[0])
  let a = pick(reportA) ?? (lab.length > 1 ? lab : reports).find((r) => r.collectedAt < b.collectedAt && r.id !== b.id) ?? reports.find((r) => r.id !== b.id)!
  if (a.id === b.id) a = reports.find((r) => r.id !== b.id)!
  // A is always the earlier one, so a change reads A -> B.
  if (a.collectedAt > b.collectedAt) [a, b] = [b, a]

  const rows: CompareRow[] = []
  for (const s of seriesOf(store, profile)) {
    const allA = s.results.filter((r) => r.reportId === a.id)
    const allB = s.results.filter((r) => r.reportId === b.id)
    const ra = allA[0]
    const rb = allB[0]
    if (!ra && !rb) continue
    const sa = side(ra, s.unit)
    const sb = side(rb, s.unit)
    let change: CompareRow['change'] = null
    let notComparable: string | null = null
    let verdict: CompareRow['verdict'] = null
    if (sa?.measure && sb?.measure) {
      const ma = methodKey(ra!.method)
      const mb = methodKey(rb!.method)
      const pa = methodKey(ra!.specimen)
      const pb = methodKey(rb!.specimen)
      if (allA.length > 1 || allB.length > 1)
        notComparable = `One report has ${Math.max(allA.length, allB.length)} results for this test, so the change is not shown. Open its history to see each.`
      else if (ma && mb && ma !== mb) notComparable = 'Measured by different methods, so the change is not shown.'
      else if (pa && pb && pa !== pb) notComparable = 'Measured in different sample types, so the change is not shown.'
      else if (!sa.measure.unit || !sb.measure.unit) notComparable = 'No unit is printed for one of these results, so the change is not shown.'
      else if (sa.measure.unit !== sb.measure.unit) notComparable = `No verified rule converts ${sa.measure.unit} to ${sb.measure.unit}.`
      else ({ change, verdict } = shownChange({ r: ra!, measure: sa.measure }, { r: rb!, measure: sb.measure }, s.calculated ? null : s.test.name))
    }
    rows.push({ key: s.key, test: s.test, category: s.category, calculated: s.calculated, unit: s.unit, a: sa, b: sb, change, verdict, notComparable })
  }
  const out = (x: CompareSide | null) => x !== null && (x.status === 'low' || x.status === 'high')
  return {
    profile,
    reports: reports.map(summary),
    a: summary(a),
    b: summary(b),
    rows,
    counts: {
      both: rows.filter((r) => r.a && r.b).length,
      onlyA: rows.filter((r) => r.a && !r.b).length,
      onlyB: rows.filter((r) => !r.a && r.b).length,
      // "Now" needs an earlier result that was inside: one not measured, or without a range, says nothing (audit A50).
      nowOutside: rows.filter((r) => !r.calculated && out(r.b) && r.a?.status === 'normal').length
    }
  }
}
