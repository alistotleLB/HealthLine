// High / Low / In range comes from the result as reported (own unit, unrounded) on every screen, never from the value
// and range after conversion, which are rounded for display. Fasting glucose 101 mg/dL against 70 - 100 is high; shown
// in mmol/L both the value and the upper limit round to 5.6.
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { drawnValue, rulerGeometry } from '../../src/core/ruler'
import { defaultSelection, pickVisitReport, visitCandidates } from '../../src/core/visit'
import { CATALOGUE } from '../../src/main/db/catalogue'
import { Store } from '../../src/main/db/store'
import { buildSummaryInput } from '../../src/main/ai/input'
import { buildFindings } from '../../src/main/services/findings'
import { buildTestHistory, setDisplayUnit } from '../../src/main/services/history'
import { buildLatest } from '../../src/main/services/latest'
import { searchEverything } from '../../src/main/services/search'
import { addManual } from '../../src/main/services/manual'
import { buildAllResults, buildCompare } from '../../src/main/services/sheets'
import { buildVisitData } from '../../src/main/services/visit'
import { renderVisitHtml } from '../../src/main/services/visit-html'
import type { RefRange } from '../../src/shared/types'

const root = join(process.cwd(), '.test-data')
let store: Store
let dir: string
let profileId: string

function glucose(collectedAt: string, valueText: string): void {
  const out = addManual(store, { profileId, testId: 'glucose-fasting', collectedAt, valueText, unit: 'mg/dL', refText: '70 - 100', labName: 'Test lab', note: null }, true)
  expect(out.kind).toBe('saved')
}

beforeEach(() => {
  process.env.HEALTHLINE_TODAY = '2026-12-13'
  mkdirSync(root, { recursive: true })
  dir = mkdtempSync(join(root, 'reported-status-'))
  store = Store.open(dir)
  store.seedCatalogue(CATALOGUE)
  profileId = store.createProfile({ name: 'Test person', dateOfBirth: '1980-01-01', sex: 'female' }).id
  glucose('2025-01-10', '90')
  glucose('2025-07-10', '92')
  glucose('2026-12-10', '101')
  setDisplayUnit(store, profileId, 'glucose-fasting', 'mmol/L')
})

afterEach(() => {
  store.close()
  rmSync(dir, { recursive: true, force: true })
  delete process.env.HEALTHLINE_TODAY
})

describe('status from the reported value, not the rounded conversion', () => {
  it('101 mg/dL against 70 - 100, shown in mmol/L as 5.6 against 3.9 - 5.6, is high everywhere', () => {
    // Latest
    const latest = buildLatest(store, profileId)
    if (latest.kind !== 'report') throw new Error('expected a report')
    const row = latest.view.rows.find((r) => r.test.id === 'glucose-fasting')!
    expect(row.measure).toMatchObject({ value: 5.6, unit: 'mmol/L' })
    expect(row.ref).toMatchObject({ low: 3.9, high: 5.6 })
    expect(row.status).toBe('high')
    expect(row.history.map((h) => h.status)).toEqual(['normal', 'normal', 'high'])
    expect(latest.view.counts.outsideRange).toBe(1)

    // History
    const history = buildTestHistory(store, profileId, 'glucose-fasting')
    expect(history.displayUnit).toBe('mmol/L')
    expect(history.points.map((p) => `${p.measure!.value} ${p.status}`)).toEqual(['5 normal', '5.1 normal', '5.6 high'])

    // All results
    const all = buildAllResults(store, profileId)!
    const cells = all.groups.flatMap((g) => g.rows).find((r) => r.key === 'glucose-fasting')!.cells
    expect(cells[0]).toMatchObject({ measure: { value: 5.6 }, status: 'high' })

    // Compare (the two newest reports by default)
    const compare = buildCompare(store, profileId)!
    const c = compare.rows.find((r) => r.key === 'glucose-fasting')!
    expect([c.a!.status, c.b!.status]).toEqual(['normal', 'high'])
    expect(compare.counts.nowOutside).toBe(1)

    // Findings take their statuses from history: one high result after two in range.
    const f = buildFindings(store, profileId).findings.find((x) => x.testId === 'glucose-fasting')!
    expect(f).toMatchObject({ kind: 'single_unusual' })
    expect(f.points[f.points.length - 1].status).toBe('high')

    // The visit report already did this; it still does.
    const visit = buildVisitData(store, profileId).series.find((s) => s.key === 'glucose-fasting')!
    expect(visit.values[visit.values.length - 1].status).toBe('high')
  })
})

describe('drawing a value on the side of the range its status says', () => {
  const ref: RefRange = { text: '3.9 - 5.6', low: 3.9, high: 5.6 }

  it('moves a value that only reaches an edge by rounding just past it, and leaves the rest alone', () => {
    expect(drawnValue(5.6, 'high', ref, 0.05)).toBeCloseTo(5.65)
    expect(drawnValue(3.9, 'low', ref, 0.05)).toBeCloseTo(3.85)
    expect(drawnValue(5.7, 'normal', ref, 0.05)).toBe(5.6) // in range, rounded past the edge
    expect(drawnValue(3.8, 'normal', ref, 0.05)).toBe(3.9)
    expect(drawnValue(6.2, 'high', ref, 0.05)).toBe(6.2)
    expect(drawnValue(5.6, 'normal', ref, 0.05)).toBe(5.6)
    expect(drawnValue(5.6, 'unknown', ref, 0.05)).toBe(5.6)
    expect(drawnValue(5.6, 'high', null, 0.05)).toBe(5.6)
  })

  it('the ruler puts 5.6 "high" beyond the 5.6 edge and says so', () => {
    const g = rulerGeometry({ value: 5.6, comparator: null, unit: 'mmol/L', ref, status: 'high' })
    expect(g.marker.pos).toBeGreaterThan(g.band!.end)
    expect(g.label).toBe('5.6 mmol/L, above the lab range 3.9 to 5.6')
    const inRange = rulerGeometry({ value: 5.6, comparator: null, unit: 'mmol/L', ref, status: 'normal' })
    expect(inRange.marker.pos).toBeCloseTo(inRange.band!.end)
  })
})

describe('a range of counts has the same status on every screen', () => {
  const addUrine = (date: string, text: string, value: number | null = null): void => {
    const id = store.createReport({ profileId, labName: 'Invented Lab', collectedAt: date, status: 'pending_review', sourceKind: 'pdf', pages: 1 })
    store.addResult({ reportId: id, testId: 'urine-rbc', reportedName: 'Red blood cells', reportedText: text, value, qualitative: value === null ? text : null, unit: '/[HPF]', refText: '0 - 3', refLow: 0, refHigh: 3, status: 'pending', accepted: true })
    store.confirmReport(id)
  }
  const statusEverywhere = () => {
    const latest = buildLatest(store, profileId)
    if (latest.kind !== 'report') throw new Error('expected a report')
    const row = latest.view.rows.find((r) => r.test.id === 'urine-rbc')!
    const point = buildTestHistory(store, profileId, 'urine-rbc').points.at(-1)!
    const cell = buildAllResults(store, profileId)!.groups.flatMap((g) => g.rows).find((r) => r.key === 'urine-rbc')!.cells[0]!
    const cmp = buildCompare(store, profileId)!
    const side = cmp.rows.find((r) => r.key === 'urine-rbc')!.b!
    const visit = buildVisitData(store, profileId)
    const value = visit.series.find((s) => s.key === 'urine-rbc')!.values.at(-1)!
    return { row, others: [point, cell, side, value], cmp, visit }
  }

  it('4 - 6 against 0 - 3 is high everywhere, and no number is made up for it', () => {
    addUrine('2026-12-11', '0 - 2')
    addUrine('2026-12-12', '4 - 6')
    const { row, others, cmp } = statusEverywhere()
    expect(row.status).toBe('high')
    for (const o of others) expect(o).toMatchObject({ status: 'high', measure: null, interval: { low: 4, high: 6, partly: null } })
    expect(cmp.rows.find((r) => r.key === 'urine-rbc')!.a!.status).toBe('normal')
    expect(cmp.rows.find((r) => r.key === 'urine-rbc')!.change).toBeNull()
    expect(cmp.counts.nowOutside).toBe(1)
  })

  it('2 - 4 against 0 - 3 is partly high everywhere, never "in range", and the visit report ticks it', () => {
    addUrine('2026-12-11', '0 - 2')
    addUrine('2026-12-12', '2 - 4')
    const { row, others, visit } = statusEverywhere()
    expect(row.interval?.partly).toBe('above')
    for (const o of others) expect(o).toMatchObject({ status: 'unknown', interval: { low: 2, high: 4, partly: 'above' } })
    expect(visitCandidates(visit, '2026-12-01', '2026-12-13').tests.find((t) => t.series.key === 'urine-rbc')!.flagged).toBe(true)
    const html = renderVisitHtml(pickVisitReport(visit, defaultSelection(visit, '2026-12-01', '2026-12-13')))
    expect(html).toContain('Partly high')
    // Search finds it by "high" and shows the same warning; the AI is told it too.
    const hit = searchEverything(store, profileId, 'urine red high').groups.find((g) => g.key === 'results')!.hits[0]
    expect(hit.results).toHaveLength(1)
    expect(hit.results[0]).toMatchObject({ text: '2 - 4', interval: { partly: 'above' } })
    const input = buildSummaryInput(store, profileId, store.listReports(profileId, 'confirmed')[0].id)
    expect(JSON.stringify(input)).toContain('"partlyOutside":"above the lab range"')
  })

  it('a word result keeps no status', () => {
    addUrine('2026-12-11', '0 - 2')
    addUrine('2026-12-12', 'Few')
    for (const o of statusEverywhere().others) expect(o).toMatchObject({ status: 'unknown', interval: null })
  })
})
