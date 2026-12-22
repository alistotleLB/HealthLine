import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { CATALOGUE } from '../../src/main/db/catalogue'
import { ensureDemoProfile } from '../support/demo'
import { Store } from '../../src/main/db/store'
import { buildTestHistory, setDisplayUnit, setTarget } from '../../src/main/services/history'
import { buildLatest } from '../../src/main/services/latest'
import { addManualReport } from '../../src/main/services/manual'
import { buildAllResults, buildCompare } from '../../src/main/services/sheets'
import type { LatestView } from '../../src/shared/types'

const root = join(process.cwd(), '.test-data')
let store: Store
let dir: string

beforeEach(() => {
  mkdirSync(root, { recursive: true })
  dir = mkdtempSync(join(root, 'stage4-'))
  store = Store.open(dir)
  store.seedCatalogue(CATALOGUE)
})

afterEach(() => {
  store.close()
  rmSync(dir, { recursive: true, force: true })
})

function latest(): LatestView {
  const p = ensureDemoProfile(store)
  const res = buildLatest(store, p.id)
  if (res.kind !== 'report') throw new Error('expected a report')
  return res.view
}

describe('Latest: verdicts, baseline and calculated rows', () => {
  it('ferritin 61 -> 38 (-38%) is beyond usual variation; ALT 28 -> 31 is within', () => {
    const v = latest()
    const fer = v.rows.find((r) => r.test.id === 'ferritin')!
    expect(fer.verdict?.beyond).toBe(true)
    expect(fer.verdict?.text).toBe('Bigger than usual day-to-day variation for Ferritin.')
    expect(fer.verdict?.basis).toMatch(/\+49% or −33%.*12\.9%/)
    const alt = v.rows.find((r) => r.test.id === 'alt')!
    expect(alt.verdict?.beyond).toBe(false)
  })

  it('change from baseline uses the earliest comparable result', () => {
    const fer = latest().rows.find((r) => r.test.id === 'ferritin')!
    expect(fer.fromBaseline).toMatchObject({ abs: -88, n: 5 })
    expect(fer.fromBaseline!.pct).toBeCloseTo(-69.84, 1)
  })

  it('calculated rows have no verdict and keep their formula', () => {
    const v = latest()
    const ratio = v.rows.find((r) => r.rowId === 'calc:tg-hdl-ratio')!
    expect(ratio.measure).toMatchObject({ value: 2.51, unit: '{ratio}' }) // 118 / 47
    expect(ratio.verdict).toBeNull()
    expect(ratio.calculated?.source).toMatch(/McLaughlin/)
    expect(ratio.history).toHaveLength(4)
  })
})

describe('All results sheet', () => {
  it('reports newest first; one row per test with calculated rows after their test', () => {
    const p = ensureDemoProfile(store)
    const v = buildAllResults(store, p.id)!
    expect(v.columns).toHaveLength(5)
    expect(v.columns[0].collectedAt > v.columns[4].collectedAt).toBe(true)
    const rows = v.groups.flatMap((g) => g.rows)
    const keys = rows.map((r) => r.key)
    expect(keys.indexOf('calc:egfr')).toBe(keys.indexOf('egfr') >= 0 ? keys.indexOf('egfr') + 1 : keys.indexOf('calc:egfr'))
    const fer = rows.find((r) => r.key === 'ferritin')!
    expect(fer.cells.map((c) => c?.measure?.value)).toEqual([38, 61, 84, 112, 126])
    const hba1c = rows.find((r) => r.key === 'hba1c')!
    expect(hba1c.cells.filter((c) => c === null)).toHaveLength(2)
    expect(rows.find((r) => r.key === 'calc:egfr')?.calculated?.formula).toMatch(/CKD-EPI 2021/)
  })
})

describe('Compare two reports', () => {
  it('defaults to the latest lab report and the one before; A is the earlier', () => {
    const p = ensureDemoProfile(store)
    const v = buildCompare(store, p.id)!
    expect(v.a.collectedAt < v.b.collectedAt).toBe(true)
    const fer = v.rows.find((r) => r.key === 'ferritin')!
    expect([fer.a?.measure?.value, fer.b?.measure?.value]).toEqual([61, 38])
    expect(fer.change?.abs).toBe(-23)
    expect(fer.verdict?.beyond).toBe(true)
    expect(v.counts.both).toBe(v.rows.filter((r) => r.a && r.b).length)
  })

  it('swapped ids still read earlier -> later; a report missing a test shows it on one side', () => {
    const p = ensureDemoProfile(store)
    const reports = store.listReports(p.id, 'confirmed')
    const newest = reports[0]
    const oldest = reports[reports.length - 1]
    const v = buildCompare(store, p.id, newest.id, oldest.id)!
    expect(v.a.id).toBe(oldest.id)
    const ldl = v.rows.find((r) => r.key === 'ldl')!
    expect(ldl.a).toBeNull() // no LDL on the first demo report
    expect(ldl.b?.measure?.value).toBe(142)
    expect(ldl.change).toBeNull()
    expect(v.counts.onlyB).toBeGreaterThan(0)
  })

  it('null with fewer than two reports', () => {
    const p = store.createProfile({ name: 'Nobody', dateOfBirth: '1990-01-01', sex: 'female' })
    expect(buildCompare(store, p.id)).toBeNull()
    expect(buildAllResults(store, p.id)).toBeNull()
  })
})

describe('Test history: calculated series and personal target', () => {
  it('opens HealthLine’s calculated eGFR series', () => {
    const p = ensureDemoProfile(store)
    const h = buildTestHistory(store, p.id, 'calc:egfr')
    expect(h.calculated?.formula).toMatch(/CKD-EPI 2021/)
    expect(h.points).toHaveLength(5)
    expect(h.points.every((pt) => (pt.inputIds ?? []).length === 1)).toBe(true)
  })

  it('points carry change, verdict and one segment when methods agree', () => {
    const p = ensureDemoProfile(store)
    const h = buildTestHistory(store, p.id, 'ferritin')
    expect(h.points.every((pt) => pt.segment === 0)).toBe(true)
    expect(h.points[0].change).toBeNull()
    expect(h.points[4].change?.abs).toBe(-23)
    expect(h.points[4].verdict?.beyond).toBe(true)
    expect(h.comparability).toEqual([])
  })

  it('a target range is saved, shown in the display unit, and cleared', () => {
    const p = ensureDemoProfile(store)
    let h = setTarget(store, p.id, 'ldl', { low: null, high: 100, unit: 'mg/dL', note: 'Dr Haddad' })
    expect(h.target).toMatchObject({ low: null, high: 100, unit: 'mg/dL', note: 'Dr Haddad' })
    setDisplayUnit(store, p.id, 'ldl', 'mmol/L')
    h = buildTestHistory(store, p.id, 'ldl')
    expect(h.target?.unit).toBe('mmol/L')
    expect(h.target?.high).toBeCloseTo(2.586, 2)
    expect(() => setTarget(store, p.id, 'ldl', { low: 5, high: 2, unit: 'mg/dL', note: null })).toThrow(/lower limit/)
    h = setTarget(store, p.id, 'ldl', null)
    expect(h.target).toBeNull()
  })
})

describe('Codex review of 0.6.0 (regressions)', () => {
  function byHand(profileId: string, collectedAt: string, fasting: boolean | null, lines: [string, string, string][]): string {
    const input = { profileId, collectedAt, labName: null, fasting, lines: lines.map(([testId, valueText, unit]) => ({ testId, valueText, unit, refText: null, markedRight: true })) }
    const checked = addManualReport(store, input, false)
    const approved = checked.kind === 'checked' ? { ...input, lines: input.lines.map((l, i) => ({ ...l, approvedMessages: checked.lines[i].messages })) } : input
    const out = addManualReport(store, approved, true)
    if (out.kind !== 'saved') throw new Error(`expected saved, got ${JSON.stringify(out)}`)
    return out.reportId
  }
  const person = () => store.createProfile({ name: 'Test R.', dateOfBirth: '1980-01-01', sex: 'male' })
  const calcOf = (pId: string, testId: string) => {
    const res = buildLatest(store, pId)
    if (res.kind !== 'report') throw new Error('expected report')
    return res.view.rows.find((r) => r.rowId === `calc:${testId}`)
  }

  it('HOMA-IR uses unrounded converted glucose: 100 mg/dL x 15 = 3.70, not 3.73', () => {
    const p = person()
    byHand(p.id, '2026-01-10', true, [['glucose-fasting', '100', 'mg/dL'], ['insulin-fasting', '15', 'uIU/mL']])
    expect(calcOf(p.id, 'homa-ir')?.measure?.value).toBe(3.7)
  })

  it('no HOMA-IR when the report says not fasting', () => {
    const p = person()
    byHand(p.id, '2026-01-10', false, [['glucose-fasting', '100', 'mg/dL'], ['insulin-fasting', '15', 'uIU/mL']])
    expect(calcOf(p.id, 'homa-ir')).toBeUndefined()
  })

  it('Friedewald checks the cut-off in the printed units: TG 4.51 mmol/L gives no LDL', () => {
    const p = person()
    byHand(p.id, '2026-01-10', true, [['cholesterol-total', '5.0', 'mmol/L'], ['hdl', '1.2', 'mmol/L'], ['triglycerides', '4.51', 'mmol/L']])
    expect(calcOf(p.id, 'ldl')).toBeUndefined()
    expect(calcOf(p.id, 'non-hdl')?.measure).toMatchObject({ value: 3.8, unit: 'mmol/L' })
  })

  it('a verdict does not depend on the display unit (glucose 100 -> 117 mg/dL)', () => {
    const p = person()
    byHand(p.id, '2026-01-10', true, [['glucose-fasting', '100', 'mg/dL']])
    byHand(p.id, '2026-06-10', true, [['glucose-fasting', '117', 'mg/dL']])
    const get = () => {
      const res = buildLatest(store, p.id)
      if (res.kind !== 'report') throw new Error('expected report')
      return res.view.rows.find((r) => r.test.id === 'glucose-fasting')!
    }
    const inMg = get()
    setDisplayUnit(store, p.id, 'glucose-fasting', 'mmol/L')
    const inMmol = get()
    expect(inMmol.measure?.unit).toBe('mmol/L')
    expect(inMmol.verdict?.beyond).toBe(inMg.verdict?.beyond)
    expect(inMmol.verdict?.beyond).toBe(true)
  })

  it('compare does not compute a change when a report has the test twice', () => {
    const p = person()
    byHand(p.id, '2026-01-10', true, [['ferritin', '45', 'ug/L']])
    const id = store.createReport({ profileId: p.id, labName: 'Invented Lab', collectedAt: '2026-06-10T08:00', status: 'pending_review', sourceKind: 'pdf', pages: 1 })
    for (const v of ['61', '28'])
      store.addResult({ reportId: id, testId: 'ferritin', reportedName: 'Ferritin', reportedText: v, value: Number(v), unit: 'ug/L', refText: null, refLow: null, refHigh: null, status: 'pending', accepted: true })
    store.confirmReport(id)
    const v = buildCompare(store, p.id)!
    const fer = v.rows.find((r) => r.key === 'ferritin')!
    expect(fer.change).toBeNull()
    expect(fer.notComparable).toMatch(/2 results/)
  })
})

describe('calculated series unit choice', () => {
  it('calc:non-hdl can be shown in mmol/L and Latest follows', () => {
    const p = store.createProfile({ name: 'Unit U.', dateOfBirth: '1980-01-01', sex: 'female' })
    const id = store.createReport({ profileId: p.id, labName: 'Invented Lab', collectedAt: '2026-06-10T08:00', status: 'pending_review', sourceKind: 'pdf', pages: 1 })
    store.addResult({ reportId: id, testId: 'cholesterol-total', reportedName: 'TC', reportedText: '200', value: 200, unit: 'mg/dL', refText: null, refLow: null, refHigh: null, status: 'pending', accepted: true })
    store.addResult({ reportId: id, testId: 'hdl', reportedName: 'HDL', reportedText: '50', value: 50, unit: 'mg/dL', refText: null, refLow: null, refHigh: null, status: 'pending', accepted: true })
    store.confirmReport(id)
    setDisplayUnit(store, p.id, 'calc:non-hdl', 'mmol/L')
    expect(buildTestHistory(store, p.id, 'calc:non-hdl').displayUnit).toBe('mmol/L')
    const res = buildLatest(store, p.id)
    if (res.kind !== 'report') throw new Error('expected report')
    expect(res.view.rows.find((r) => r.rowId === 'calc:non-hdl')?.measure).toMatchObject({ value: 3.88, unit: 'mmol/L' })
  })
})

describe('Compare: the caption under a converted value', () => {
  /** Two reports with fasting glucose; the newer value starts as printed. */
  function twoReports(): { profileId: string; newer: string } {
    const p = store.createProfile({ name: 'Caption C.', dateOfBirth: '1980-01-01', sex: 'female' })
    let newer = ''
    for (const [date, value, unit] of [['2026-01-10T08:00', '95', 'mg/dL'], ['2026-06-10T08:00', '180', 'mg/dL']] as const) {
      const id = store.createReport({ profileId: p.id, labName: 'Invented Lab', collectedAt: date, status: 'pending_review', sourceKind: 'pdf', pages: 1 })
      newer = store.addResult({ reportId: id, testId: 'glucose-fasting', reportedName: 'Glucose (fasting)', reportedText: value, value: Number(value), unit, refText: '70 - 100', refLow: 70, refHigh: 100, status: 'pending', accepted: true })
      store.confirmReport(id)
    }
    setDisplayUnit(store, p.id, 'glucose-fasting', 'mmol/L')
    return { profileId: p.id, newer }
  }
  const sideB = (profileId: string) => buildCompare(store, profileId)!.rows.find((r) => r.key === 'glucose-fasting')!.b!

  it('names the value that was converted: the printed one, or the corrected one after a correction', () => {
    const { profileId, newer } = twoReports()
    expect(sideB(profileId)).toMatchObject({ measure: { value: 10, unit: 'mmol/L' }, convertedFrom: 'converted from 180 mg/dL' })
    store.correctResult(newer, 'value', 108, 'misread')
    expect(sideB(profileId)).toMatchObject({ measure: { value: 6, unit: 'mmol/L' }, convertedFrom: 'converted from 108 mg/dL' })
  })

  it('uses the corrected unit too', () => {
    const { profileId, newer } = twoReports()
    store.correctResult(newer, 'value', 1.08, 'misread')
    store.correctResult(newer, 'unit', 'g/L', 'misread')
    expect(sideB(profileId).convertedFrom).toBe('converted from 1.08 g/L')
  })
})
