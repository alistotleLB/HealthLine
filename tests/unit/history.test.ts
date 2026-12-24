import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { CATALOGUE } from '../../src/main/db/catalogue'
import { type NewResult, Store } from '../../src/main/db/store'
import { buildTestHistory, setDisplayUnit, setTarget } from '../../src/main/services/history'
import type { Profile } from '../../src/shared/types'

const root = join(process.cwd(), '.test-data')
let store: Store
let dir: string
let profile: Profile

beforeEach(() => {
  mkdirSync(root, { recursive: true })
  dir = mkdtempSync(join(root, 'history-'))
  store = Store.open(dir)
  store.seedCatalogue(CATALOGUE)
  profile = store.createProfile({ name: 'Rami Haddad', dateOfBirth: '1984-03-12', sex: 'male' })
})

afterEach(() => {
  store.close()
  rmSync(dir, { recursive: true, force: true })
})

/** A confirmed report with the given results. */
function confirmed(collectedAt: string, labName: string, rows: Omit<NewResult, 'reportId' | 'status'>[], status: 'confirmed' | 'pending_review' = 'confirmed'): string {
  const reportId = store.createReport({ profileId: profile.id, labName, collectedAt, status: 'pending_review', sourceKind: 'pdf' })
  for (const r of rows) store.addResult({ ...r, reportId, status: 'pending' })
  if (status === 'confirmed') store.confirmReport(reportId)
  return reportId
}

const glucose = (text: string, unit: string, ref: [string, number, number]): Omit<NewResult, 'reportId' | 'status'> => ({
  testId: 'glucose-fasting',
  reportedName: 'Glucose',
  reportedText: text,
  value: Number(text.replace(',', '.')),
  unit,
  refText: ref[0],
  refLow: ref[1],
  refHigh: ref[2]
})

describe('a target typed in another unit than it is kept in', () => {
  it('raising one limit up to the other never turns the range around (audit of 1.4.0, round 3)', () => {
    confirmed('2026-01-10', 'Lab', [glucose('5.2', 'mmol/L', ['3.9 - 5.5', 3.9, 5.5])])
    setTarget(store, profile.id, 'glucose-fasting', { low: 90, high: 100, unit: 'mg/dL', note: null })
    setDisplayUnit(store, profile.id, 'glucose-fasting', 'mmol/L')
    expect(buildTestHistory(store, profile.id, 'glucose-fasting').target).toMatchObject({ low: 5, high: 5.6 })
    const up = setTarget(store, profile.id, 'glucose-fasting', { low: 5.6, high: 5.6, unit: 'mmol/L', note: null })
    expect(up.target).toMatchObject({ low: 5.6, high: 5.6 })
    expect(store.getTarget(profile.id, 'glucose-fasting')).toMatchObject({ low: 100, high: 100, unit: 'mg/dL' })
    setTarget(store, profile.id, 'glucose-fasting', { low: 91, high: 100, unit: 'mg/dL', note: null })
    setTarget(store, profile.id, 'glucose-fasting', { low: 5.1, high: 5.1, unit: 'mmol/L', note: null })
    const t = store.getTarget(profile.id, 'glucose-fasting')!
    expect(t.low!).toBeLessThanOrEqual(t.high!)
    expect(() => setTarget(store, profile.id, 'glucose-fasting', { low: 5.7, high: 5.6, unit: 'mmol/L', note: null })).toThrow(/lower limit/)
  })
})

describe('test history', () => {
  it('shows confirmed results in the display unit, with originals, conversion and source', () => {
    const a = confirmed('2025-02-14T08:10', 'Qadisha', [glucose('98', 'mg/dL', ['70 - 100', 70, 100])])
    const b = confirmed('2025-05-04T07:55', 'Zeitoun', [glucose('5,6', 'mmol/L', ['3,9 - 5,8', 3.9, 5.8])])
    confirmed('2025-06-01', 'Pending lab', [glucose('200', 'mg/dL', ['70 - 100', 70, 100])], 'pending_review')

    const h = buildTestHistory(store, profile.id, 'glucose-fasting')
    expect(h.test).toMatchObject({ id: 'glucose-fasting', defaultUnit: 'mg/dL' })
    expect(h.points.map((p) => [p.reportId, p.measure?.value, p.measure?.unit, p.status])).toEqual([
      [a, 98, 'mg/dL', 'normal'],
      [b, 101, 'mg/dL', 'normal']
    ])
    expect(h.points[0].conversion).toBeNull()
    expect(h.points[1].conversion).toMatchObject({ from: 'mmol/L', to: 'mg/dL', ruleId: 'glucose-mw', factor: 18.016 })
    expect(h.points[1].original).toEqual({ text: '5,6', unit: 'mmol/L', refText: '3,9 - 5,8' })
    expect(h.rate).toMatchObject({ status: 'too_thin', n: 2 })

    setDisplayUnit(store, profile.id, 'glucose-fasting', 'mmol/l')
    const si = buildTestHistory(store, profile.id, 'glucose-fasting')
    expect(si.displayUnit).toBe('mmol/L')
    expect(si.points.map((p) => [p.measure?.value, p.measure?.unit])).toEqual([
      [5.4, 'mmol/L'],
      [5.6, 'mmol/L']
    ])
    expect(si.points[0].ref).toMatchObject({ low: 3.9, high: 5.6 })

    setDisplayUnit(store, profile.id, 'glucose-fasting', null)
    expect(buildTestHistory(store, profile.id, 'glucose-fasting').displayUnit).toBe('mg/dL')
  })

  it('leaves a result without a verified rule off the chart, with the reason', () => {
    confirmed('2025-02-14', 'Lab', [glucose('98', 'mg/dL', ['70 - 100', 70, 100])])
    const odd = confirmed('2025-03-14', 'Lab', [{ ...glucose('4', 'mg/24h', ['1 - 9', 1, 9]) }])
    const h = buildTestHistory(store, profile.id, 'glucose-fasting')
    expect(h.points).toHaveLength(1)
    expect(h.excluded).toHaveLength(1)
    expect(h.excluded[0]).toMatchObject({ text: '4', unit: 'mg/24h' })
    expect(h.excluded[0].reason.length).toBeGreaterThan(10)
    void odd
  })

  it('keeps a bounded value bounded after conversion', () => {
    confirmed('2025-02-14', 'Lab', [{ testId: 'glucose-fasting', reportedName: 'Glucose', reportedText: '<1,0', value: 1, comparator: '<', unit: 'mmol/L' }])
    const h = buildTestHistory(store, profile.id, 'glucose-fasting')
    expect(h.points[0].measure).toMatchObject({ comparator: '<', unit: 'mg/dL' })
  })

  it('rejects a display unit with no verified rule and unknown ids', () => {
    confirmed('2025-02-14', 'Lab', [glucose('98', 'mg/dL', ['70 - 100', 70, 100])])
    expect(() => setDisplayUnit(store, profile.id, 'glucose-fasting', 'ng/mL')).toThrow(/cannot be shown in ng\/mL/)
    expect(() => setDisplayUnit(store, profile.id, 'nope', null)).toThrow(/not in the catalogue/)
    expect(() => setDisplayUnit(store, 'nope', 'glucose-fasting', null)).toThrow(/profile/)
    expect(() => setDisplayUnit(store, profile.id, 'glucose-fasting', 5)).toThrow(/text or nothing/)
    expect(() => buildTestHistory(store, profile.id, 'nope')).toThrow(/not in the catalogue/)
  })

  it('qualitative results are points with no number, kept as printed', () => {
    confirmed('2025-02-14', 'Lab', [{ testId: 'urine-glucose', reportedName: 'Glucose (dipstick)', reportedText: 'Negative', value: null, qualitative: 'Negative', unit: null }])
    const h = buildTestHistory(store, profile.id, 'urine-glucose')
    expect(h.points).toHaveLength(1)
    expect(h.points[0]).toMatchObject({ measure: null, status: 'unknown', original: { text: 'Negative' } })
  })
})
