// Stage 6 part 5: what goes into the doctor-visit report. Pure: it only filters, orders and groups values HealthLine
// has already worked out (src/main/services/visit.ts); it never changes or calculates a value.
import type { Profile, VisitData, VisitFinding, VisitMedicineChange, VisitSelection, VisitSeries, VisitValue } from '../shared/types'
import { addDays, isDay } from './days'

export type VisitPreset = 'last-visit' | '12-months' | 'all'

/** Report columns per results table: an A4 page holds four values side by side with their units. */
export const COLUMNS_PER_TABLE = 4

/** The same calendar day one year earlier (29 Feb becomes 28 Feb). */
export function yearBefore(day: string): string {
  const y = Number(day.slice(0, 4)) - 1
  const md = day.slice(5)
  const out = `${y}-${md}`
  return isDay(out) ? out : addDays(`${y}-${md.slice(0, 2)}-01`, Number(md.slice(3)) - 2)
}

/** The days a preset button chooses, or null when it can't be used (no visit recorded yet). */
export function presetRange(data: Pick<VisitData, 'today' | 'firstDay' | 'lastVisit'>, preset: VisitPreset): { from: string; to: string } | null {
  const to = data.today
  if (preset === 'last-visit') return data.lastVisit ? { from: data.lastVisit.day, to } : null
  if (preset === '12-months') return { from: yearBefore(to), to }
  const from = data.firstDay && data.firstDay < to ? data.firstDay : to
  return { from, to }
}

export function inRange(day: string, from: string, to: string): boolean {
  return day >= from && day <= to
}

/** Checks the days and puts them in order. */
export function normaliseRange(from: unknown, to: unknown): { from: string; to: string } {
  if (!isDay(from) || !isDay(to)) throw new Error('Choose both dates of the range.')
  return from <= to ? { from, to } : { from: to, to: from }
}

export interface VisitTestChoice {
  series: VisitSeries
  /** Its values inside the range, oldest first. */
  values: VisitValue[]
  /** In a key change, or outside the lab range or marked critical by the lab at least once in the range: ticked by default and listed first. */
  flagged: boolean
}

export interface VisitCandidates {
  findings: VisitFinding[]
  tests: VisitTestChoice[]
  medicines: VisitMedicineChange[]
  questions: { id: string; text: string; ai: boolean }[]
}

/** Everything that can go in the report for a range, in the order the report uses. */
export function visitCandidates(data: VisitData, from: string, to: string): VisitCandidates {
  const findings = data.findings.filter((f) => inRange(f.lastDay, from, to))
  const findingOrder = new Map<string, number>()
  findings.forEach((f, i) => {
    if (!findingOrder.has(f.testKey)) findingOrder.set(f.testKey, i)
  })
  const tests = data.series
    .map((series, i) => {
      const values = series.values.filter((v) => inRange(v.day, from, to))
      const outside = values.some((v) => v.status === 'high' || v.status === 'low' || !!v.interval?.partly || !!v.critical)
      const rank = findingOrder.has(series.key) ? findingOrder.get(series.key)! : outside ? 1e6 : 2e6
      return { series, values, flagged: findingOrder.has(series.key) || outside, rank, i }
    })
    .filter((t) => t.values.length > 0)
    .sort((a, b) => a.rank - b.rank || a.i - b.i)
    .map(({ series, values, flagged }) => ({ series, values, flagged }))
  const medicines = data.medicineChanges.filter((m) => inRange(m.day, from, to))
  return { findings, tests, medicines, questions: data.questions }
}

/** What is ticked when a range is chosen: every key change, medicine change and question; the flagged tests (every
 *  test when none is flagged, so a quiet year still shows its results). */
export function defaultSelection(data: VisitData, from: string, to: string): VisitSelection {
  const c = visitCandidates(data, from, to)
  const flagged = c.tests.filter((t) => t.flagged)
  return {
    from,
    to,
    findings: c.findings.map((f) => f.key),
    tests: (flagged.length ? flagged : c.tests).map((t) => t.series.key),
    medicines: c.medicines.map((m) => m.key),
    questions: c.questions.map((q) => q.id)
  }
}

export interface VisitColumn {
  reportId: string
  day: string
  collectedAt: string
}

export interface VisitTableRow {
  key: string
  name: string
  calculated: boolean
  /** Aligned with the table's columns; usually one value, more when the test was printed twice on one report. */
  cells: VisitValue[][]
  /** The newest value in this table: its range and flag are printed at the end of the row. */
  latest: VisitValue
}

export interface VisitTable {
  columns: VisitColumn[] // oldest -> newest, at most COLUMNS_PER_TABLE
  rows: VisitTableRow[]
}

export interface VisitReport {
  profile: Pick<Profile, 'name' | 'dateOfBirth' | 'sex'>
  preparedOn: string
  from: string
  to: string
  keyChanges: { text: string; ai: boolean; evidence: string }[]
  /** The newest dates first: the first table holds the latest results; later ones go back in time. */
  tables: VisitTable[]
  medicineChanges: { day: string; name: string; text: string }[]
  /** ai: an untouched AI draft, marked in the report. */
  questions: { text: string; ai: boolean }[]
  anyAi: boolean
  /** Nothing ticked in any section. */
  empty: boolean
}

function byTime(a: { collectedAt: string; reportId: string }, b: { collectedAt: string; reportId: string }): number {
  return a.collectedAt < b.collectedAt ? -1 : a.collectedAt > b.collectedAt ? 1 : a.reportId < b.reportId ? -1 : a.reportId > b.reportId ? 1 : 0
}

/** The report's content: only ticked items inside the range, values exactly as HealthLine holds them. */
export function pickVisitReport(data: VisitData, selection: VisitSelection): VisitReport {
  const { from, to } = normaliseRange(selection.from, selection.to)
  const c = visitCandidates(data, from, to)
  const has = (list: string[]): ((id: string) => boolean) => {
    const set = new Set(list)
    return (id) => set.has(id)
  }
  const findingOn = has(selection.findings)
  const testOn = has(selection.tests)
  const medOn = has(selection.medicines)
  const questionOn = has(selection.questions)

  const keyChanges = c.findings.filter((f) => findingOn(f.key)).map((f) => ({ text: f.text, ai: f.ai, evidence: f.evidence }))
  const tests = c.tests.filter((t) => testOn(t.series.key))

  const columnsById = new Map<string, VisitColumn>()
  for (const t of tests) for (const v of t.values) if (!columnsById.has(v.reportId)) columnsById.set(v.reportId, { reportId: v.reportId, day: v.day, collectedAt: v.collectedAt })
  const columns = [...columnsById.values()].sort(byTime)
  const tables: VisitTable[] = []
  for (let end = columns.length; end > 0; end -= COLUMNS_PER_TABLE) {
    const cols = columns.slice(Math.max(0, end - COLUMNS_PER_TABLE), end)
    const index = new Map(cols.map((col, i) => [col.reportId, i]))
    const rows: VisitTableRow[] = []
    for (const t of tests) {
      const cells: VisitValue[][] = cols.map(() => [])
      let latest: VisitValue | null = null
      for (const v of t.values) {
        const i = index.get(v.reportId)
        if (i === undefined) continue
        cells[i].push(v)
        if (!latest || byTime(latest, v) <= 0) latest = v
      }
      if (latest) rows.push({ key: t.series.key, name: t.series.name, calculated: t.series.calculated, cells, latest })
    }
    if (rows.length) tables.push({ columns: cols, rows })
  }

  const medicineChanges = c.medicines
    .filter((m) => medOn(m.key))
    .slice()
    .sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0))
    .map((m) => ({ day: m.day, name: m.name, text: m.text }))
  const questions = c.questions.filter((q) => questionOn(q.id)).map((q) => ({ text: q.text, ai: q.ai }))

  return {
    profile: { name: data.profile.name, dateOfBirth: data.profile.dateOfBirth, sex: data.profile.sex },
    preparedOn: data.today,
    from,
    to,
    keyChanges,
    tables,
    medicineChanges,
    questions,
    anyAi: keyChanges.some((k) => k.ai) || questions.some((q) => q.ai),
    empty: !keyChanges.length && !tables.length && !medicineChanges.length && !questions.length
  }
}
