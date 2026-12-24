import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { CATALOGUE } from '../../src/main/db/catalogue'
import { ensureDemoProfile } from '../support/demo'
import { Store } from '../../src/main/db/store'
import { buildTestHistory } from '../../src/main/services/history'
import { buildLatest } from '../../src/main/services/latest'
import { addManualReport } from '../../src/main/services/manual'
import type { LatestView, ResultRow } from '../../src/shared/types'

const root = join(process.cwd(), '.test-data')
let store: Store
let dir: string

beforeEach(() => {
  mkdirSync(root, { recursive: true })
  dir = mkdtempSync(join(root, 'latest-'))
  store = Store.open(dir)
  store.seedCatalogue(CATALOGUE)
})

afterEach(() => {
  store.close()
  rmSync(dir, { recursive: true, force: true })
})

function demoView(): LatestView {
  const profile = ensureDemoProfile(store)
  const res = buildLatest(store, profile.id)
  if (res.kind !== 'report') throw new Error('expected a report')
  return res.view
}

const row = (v: LatestView, testId: string): ResultRow => {
  const r = v.rows.find((x) => x.test.id === testId)
  if (!r) throw new Error(`no row ${testId}`)
  return r
}

describe('demo Latest view reproduces the mockup', () => {
  it('report header, counts, order and pending items', () => {
    const v = demoView()
    expect(v.profile).toMatchObject({ name: 'Karim H.', isDemo: true })
    expect(v.report).toMatchObject({ labName: 'Laboratoire Al-Manara', labLocation: 'Beirut', collectedAt: '2026-11-28T07:40:00', fasting: true, pages: 2, status: 'confirmed' })
    expect(v.report.confirmedAt?.startsWith('2026-11-29')).toBe(true)
    expect(v.previousReport?.collectedAt.startsWith('2026-05-12')).toBe(true)
    expect(v.counts).toEqual({ labResults: 11, calculated: 2, outsideRange: 2 })
    expect(v.rows.map((r) => r.test.id)).toEqual([
      'ferritin', 'haemoglobin', 'ldl', 'hdl', 'triglycerides', 'tg-hdl-ratio', 'glucose-fasting', 'hba1c', 'tsh', 'vitamin-d', 'creatinine', 'egfr', 'alt'
    ])
    expect(v.pending.map((p) => [p.collectedAt.slice(0, 10), p.sourceKind, p.pendingNote])).toEqual([
      ['2023-09-03', 'scan', '3 fields uncertain'],
      ['2022-01-14', 'photo', 'possible duplicate']
    ])
    expect(v.aiSummary?.model).toBe('demo - invented text')
    expect(v.aiSummary?.outdated).toBe(false)
    const ldlIds = row(v, 'ldl').history.slice(-3).map((h) => h.resultId)
    expect(v.aiSummary?.evidence[0].resultIds).toEqual(ldlIds)
    expect(v.aiSummary?.evidence[1].resultIds).toEqual(row(v, 'ferritin').history.map((h) => h.resultId))
    expect(v.reminders.reminders.map((r) => [r.testId, r.dueOn]).sort()).toEqual([['ferritin', '2027-01-05'], ['ldl', '2027-05-28'], ['vitamin-d', '2027-02-28']])
  })

  it('ferritin: 38 vs 61, change -23 / -37.7%, rate ok over 5 results and 29 months', () => {
    const f = row(demoView(), 'ferritin')
    expect(f.measure).toMatchObject({ value: 38, comparator: null, unit: 'ng/mL' })
    expect(f.ref).toEqual({ text: '30 - 400', low: 30, high: 400 })
    expect(f.status).toBe('normal')
    expect(f.previous?.measure.value).toBe(61)
    expect(f.previous?.collectedAt.startsWith('2026-05-12')).toBe(true)
    expect(f.change?.abs).toBe(-23)
    expect(f.change?.pct).toBeCloseTo(-37.7, 1)
    expect(f.rate).toMatchObject({ status: 'ok', n: 5, months: 29 })
    if (f.rate.status === 'ok') expect(f.rate.perYear).toBeLessThan(0)
    expect(f.history.map((h) => h.measure.value)).toEqual([126, 112, 84, 61, 38])
    expect(f.sameLabAndMethod).toBe(true)
  })

  it('every row matches the mockup values', () => {
    const v = demoView()
    const expected: [string, number, number, string][] = [
      ['haemoglobin', 13.9, 14.4, 'g/dL'],
      ['ldl', 142, 136, 'mg/dL'],
      ['hdl', 47, 49, 'mg/dL'],
      ['triglycerides', 118, 131, 'mg/dL'],
      ['glucose-fasting', 96, 93, 'mg/dL'],
      ['hba1c', 5.6, 5.5, '%'],
      ['tsh', 2.1, 2.34, 'mIU/L'],
      ['vitamin-d', 24, 19, 'ng/mL'],
      ['creatinine', 0.98, 0.95, 'mg/dL'],
      ['alt', 31, 28, 'U/L']
    ]
    for (const [id, cur, prev, unit] of expected) {
      const r = row(v, id)
      expect(r.measure, id).toMatchObject({ value: cur, comparator: null, unit })
      expect(r.previous?.measure.value, id).toBe(prev)
    }
    expect(row(v, 'haemoglobin').change?.abs).toBe(-0.5)
    expect(row(v, 'creatinine').change?.abs).toBe(0.03)
    expect(row(v, 'tsh').change?.abs).toBe(-0.24)
    expect(row(v, 'ldl')).toMatchObject({ status: 'high', labFlag: 'H' })
    expect(row(v, 'vitamin-d')).toMatchObject({ status: 'low', labFlag: 'L' })
    expect(row(v, 'tsh').reportedName).toBe('TSH us')
    expect(row(v, 'alt').reportedName).toBe('ALAT (SGPT)')
    for (const id of ['ldl', 'hdl', 'triglycerides']) expect(row(v, id).rate).toMatchObject({ status: 'ok', n: 4, months: 20 })
    for (const id of ['haemoglobin', 'glucose-fasting', 'tsh', 'creatinine', 'alt']) expect(row(v, id).rate).toMatchObject({ status: 'ok', n: 5, months: 29 })
  })

  it('HbA1c and vitamin D are too thin for a rate', () => {
    const v = demoView()
    expect(row(v, 'hba1c').rate).toEqual({ status: 'too_thin', n: 3, months: 12 })
    expect(row(v, 'vitamin-d').rate).toEqual({ status: 'too_thin', n: 3, months: 12 })
  })

  it('eGFR is a calculated row from creatinine, CKD-EPI 2021', () => {
    const v = demoView()
    const e = row(v, 'egfr')
    expect(e.rowId).toBe('calc:egfr')
    expect(e.calculated?.formula).toMatch(/CKD-EPI 2021/)
    expect(e.labFlag).toBeNull()
    expect(e.measure?.unit).toBe('mL/min/1.73 m²')
    expect(Number.isInteger(e.measure!.value)).toBe(true)
    expect(e.measure!.value).toBeGreaterThan(90)
    expect(e.measure!.value).toBeLessThan(105)
    expect(e.history).toHaveLength(5)
    expect(e.rate).toMatchObject({ status: 'ok', n: 5, months: 29 })
    // No lab printed a range for a calculated value, so none is shown.
    expect(e.ref).toBeNull()
    expect(e.status).toBe('unknown')
    expect(e.change?.abs).toBe(e.measure!.value - e.previous!.measure.value)
  })
})

describe('only confirmed data feeds calculations', () => {
  it('pending rows never appear in histories, previous values or counts', () => {
    const v = demoView()
    const pendingReportIds = new Set(v.pending.map((p) => p.id))
    const pendingResultIds = new Set(
      (store.db.prepare("SELECT id FROM results WHERE status = 'pending'").all() as { id: string }[]).map((r) => r.id)
    )
    expect(pendingResultIds.size).toBe(5)
    for (const r of v.rows) {
      for (const h of r.history) expect(pendingResultIds.has(h.resultId)).toBe(false)
      expect(pendingResultIds.has(r.rowId)).toBe(false)
    }
    expect(pendingReportIds.has(v.report.id)).toBe(false)
    // Invented pending ferritin values (310, 205) would change the trend if they leaked in.
    expect(row(v, 'ferritin').history.map((h) => h.measure.value)).toEqual([126, 112, 84, 61, 38])
    expect(row(v, 'vitamin-d').history).toHaveLength(3)
    expect(row(v, 'ldl').history).toHaveLength(4)
  })

  it('a correction changes the working value, keeps the reported text and outdates the AI summary', () => {
    const v = demoView()
    const f = row(v, 'ferritin')
    store.correctResult(f.rowId, 'value', 39, 'test correction')
    const after = buildLatest(store, v.profile.id)
    if (after.kind !== 'report') throw new Error('expected report')
    const f2 = row(after.view, 'ferritin')
    expect(f2.measure?.value).toBe(39)
    expect(store.getResult(f.rowId)!.reportedText).toBe('38')
    expect(after.view.aiSummary?.outdated).toBe(true)
  })

  it('a different unit is compared through a verified rule; a unit with no rule is not comparable', () => {
    const profile = store.createProfile({ name: 'Test E.', dateOfBirth: '1970-06-01', sex: 'female' })
    const a = store.createReport({ profileId: profile.id, labName: 'Invented Lab', collectedAt: '2025-01-01T08:00:00', status: 'confirmed', sourceKind: 'manual' })
    const b = store.createReport({ profileId: profile.id, labName: 'Invented Lab', collectedAt: '2026-01-01T08:00:00', status: 'confirmed', sourceKind: 'manual' })
    store.addResult({ reportId: a, profileId: profile.id, testId: 'glucose-fasting', reportedName: 'Glucose', reportedText: '5.0', value: 5, unit: 'mmol/L', refText: '3.9 - 5.5', refLow: 3.9, refHigh: 5.5, status: 'confirmed' })
    store.addResult({ reportId: b, profileId: profile.id, testId: 'glucose-fasting', reportedName: 'Glucose', reportedText: '92', value: 92, unit: 'mg/dL', status: 'confirmed' })
    store.addResult({ reportId: a, profileId: profile.id, testId: 'ferritin', reportedName: 'Ferritin', reportedText: '40', value: 40, unit: 'mg/24h', status: 'confirmed' })
    store.addResult({ reportId: b, profileId: profile.id, testId: 'ferritin', reportedName: 'Ferritin', reportedText: '42', value: 42, unit: 'ng/mL', status: 'confirmed' })
    let res = buildLatest(store, profile.id)
    if (res.kind !== 'report') throw new Error('expected report')
    let g = row(res.view, 'glucose-fasting')
    expect(g.history.map((h) => [h.measure.value, h.measure.unit])).toEqual([
      [90, 'mg/dL'],
      [92, 'mg/dL']
    ])
    expect(g.history[0].ref).toMatchObject({ low: 70, high: 99 })
    expect(g.previous?.measure).toMatchObject({ value: 90, unit: 'mg/dL' })
    expect(g.change).toMatchObject({ abs: 2 })
    const f = row(res.view, 'ferritin')
    expect(f.history).toHaveLength(1)
    expect(f.previous).toBeNull()
    expect(res.view.counts.calculated).toBe(0)

    // The display unit applies to value, range, previous, change and history at once.
    store.setDisplayUnit(profile.id, 'glucose-fasting', 'mmol/L')
    res = buildLatest(store, profile.id)
    if (res.kind !== 'report') throw new Error('expected report')
    g = row(res.view, 'glucose-fasting')
    expect(g.measure).toMatchObject({ value: 5.1, unit: 'mmol/L' })
    expect(g.previous?.measure).toMatchObject({ value: 5, unit: 'mmol/L' })
    expect(g.history.every((h) => h.measure.unit === 'mmol/L')).toBe(true)
    expect(g.history[0].ref).toMatchObject({ low: 3.9, high: 5.5 })
  })

  it('eGFR still uses creatinine in mg/dL when creatinine is shown in umol/L', () => {
    const before = row(demoView(), 'egfr').measure!.value
    store.setDisplayUnit(demoView().profile.id, 'creatinine', 'umol/L')
    const v = demoView()
    expect(row(v, 'creatinine').measure?.unit).toBe('umol/L')
    expect(row(v, 'egfr').measure?.value).toBe(before)
  })

  it('results from different known assay methods are not comparable', () => {
    const profile = store.createProfile({ name: 'Test H.', dateOfBirth: '1970-06-01', sex: 'female' })
    const rep = (d: string) => store.createReport({ profileId: profile.id, labName: 'Invented Lab', collectedAt: d, status: 'confirmed', sourceKind: 'manual' })
    const add = (reportId: string, value: number, method: string | null) =>
      store.addResult({ reportId, testId: 'vitamin-d', reportedName: 'Vitamin D', reportedText: String(value), value, unit: 'ng/mL', method, status: 'confirmed' })
    add(rep('2024-01-01T08:00:00'), 20, null)
    add(rep('2025-01-01T08:00:00'), 30, 'LC-MS/MS')
    add(rep('2026-01-01T08:00:00'), 25, 'Immunoassay')
    const res = buildLatest(store, profile.id)
    if (res.kind !== 'report') throw new Error('expected report')
    const d = row(res.view, 'vitamin-d')
    // As on History: the known change of method starts a new group, so nothing before it is compared (audit A51).
    expect(d.history.map((h) => h.measure.value)).toEqual([25])
    expect(d.previous).toBeNull()
    expect(d.change).toBeNull()
    expect(buildTestHistory(store, profile.id, 'vitamin-d').points.map((p) => p.change?.abs ?? null)).toEqual([null, 10, null])
  })

  it('the same method (case and spaces aside) stays comparable and is reported as the same method', () => {
    const profile = store.createProfile({ name: 'Test I.', dateOfBirth: '1970-06-01', sex: 'female' })
    const rep = (d: string) => store.createReport({ profileId: profile.id, labName: 'Invented Lab', collectedAt: d, status: 'confirmed', sourceKind: 'manual' })
    store.addResult({ reportId: rep('2025-01-01T08:00:00'), testId: 'vitamin-d', reportedName: 'Vitamin D', reportedText: '30', value: 30, unit: 'ng/mL', method: 'LC-MS/MS', status: 'confirmed' })
    store.addResult({ reportId: rep('2026-01-01T08:00:00'), testId: 'vitamin-d', reportedName: 'Vitamin D', reportedText: '25', value: 25, unit: 'ng/mL', method: ' lc-ms/ms', status: 'confirmed' })
    const res = buildLatest(store, profile.id)
    if (res.kind !== 'report') throw new Error('expected report')
    const d = row(res.view, 'vitamin-d')
    expect(d.history).toHaveLength(2)
    expect(d.sameLabAndMethod).toBe(true)
  })

  it('eGFR skips a creatinine that is not a finite positive number', () => {
    const profile = store.createProfile({ name: 'Test J.', dateOfBirth: '1970-06-01', sex: 'male' })
    const rep = (d: string) => store.createReport({ profileId: profile.id, labName: 'Invented Lab', collectedAt: d, status: 'confirmed', sourceKind: 'manual' })
    store.addResult({ reportId: rep('2025-01-01T08:00:00'), testId: 'creatinine', reportedName: 'Creatinine', reportedText: '0.95', value: 0.95, unit: 'mg/dL', status: 'confirmed' })
    const latestId = store.addResult({ reportId: rep('2026-01-01T08:00:00'), testId: 'creatinine', reportedName: 'Creatinine', reportedText: '0.98', value: 0.98, unit: 'mg/dL', status: 'confirmed' })
    // A zero creatinine (e.g. a bad correction stored before validation) must not produce eGFR Infinity.
    store.db.prepare('UPDATE results SET value = 0 WHERE id = ?').run(latestId)
    let res = buildLatest(store, profile.id)
    if (res.kind !== 'report') throw new Error('expected report')
    expect(res.view.rows.some((r) => r.calculated)).toBe(false)
    store.correctResult(latestId, 'value', 0.98)
    res = buildLatest(store, profile.id)
    if (res.kind !== 'report') throw new Error('expected report')
    const e = res.view.rows.find((r) => r.calculated)!
    expect(Number.isFinite(e.measure!.value)).toBe(true)
    // History holds only finite values.
    store.db.prepare("UPDATE results SET value = 0 WHERE reported_text = '0.95'").run()
    res = buildLatest(store, profile.id)
    if (res.kind !== 'report') throw new Error('expected report')
    const e2 = res.view.rows.find((r) => r.calculated)!
    expect(e2.history).toHaveLength(1)
    expect(e2.history.every((h) => Number.isFinite(h.measure.value))).toBe(true)
  })

  it('empty states', () => {
    expect(buildLatest(store, 'missing')).toEqual({ kind: 'empty', profile: null, pending: [] })
    const p = store.createProfile({ name: 'Test F.', dateOfBirth: '1991-02-03', sex: 'male' })
    expect(buildLatest(store, p.id)).toEqual({ kind: 'empty', profile: p, pending: [] })
  })

  it('demo creation is idempotent', () => {
    const a = ensureDemoProfile(store)
    const b = ensureDemoProfile(store)
    expect(b.id).toBe(a.id)
    expect(store.listProfiles().filter((p) => p.isDemo)).toHaveLength(1)
  })
})

describe('empty Latest with imports waiting', () => {
  it('still lists pending reports so they can be reviewed', () => {
    const p = store.createProfile({ name: 'Test G.', dateOfBirth: '1990-01-01', sex: 'female' })
    const id = store.createReport({ profileId: p.id, labName: 'Invented Lab', collectedAt: '2025-01-02T08:00', status: 'pending_review', sourceKind: 'pdf' })
    const res = buildLatest(store, p.id)
    if (res.kind !== 'empty') throw new Error('expected empty')
    expect(res.pending.map((r) => r.id)).toEqual([id])
  })
})

describe('hand-entered results never become the latest report (N-013)', () => {
  function labReport(profileId: string, collectedAt: string, value: string): string {
    const id = store.createReport({ profileId, labName: 'Invented Lab', collectedAt, status: 'pending_review', sourceKind: 'pdf', pages: 1 })
    store.addResult({ reportId: id, testId: 'hdl', reportedName: 'HDL', reportedText: value, value: Number(value), unit: 'mg/dL', refText: '> 40', refLow: 40, refHigh: null, status: 'pending', accepted: true })
    store.confirmReport(id)
    return id
  }
  function byHand(profileId: string, collectedAt: string, lines: [string, string, string][]): string {
    const input = { profileId, collectedAt, labName: null, fasting: null, lines: lines.map(([testId, valueText, unit]) => ({ testId, valueText, unit, refText: null, markedRight: true })) }
    const checked = addManualReport(store, input, false)
    const approved = checked.kind === 'checked' ? { ...input, lines: input.lines.map((l, i) => ({ ...l, approvedMessages: checked.lines[i].messages })) } : input
    const out = addManualReport(store, approved, true)
    if (out.kind !== 'saved') throw new Error(`expected saved, got ${JSON.stringify(out)}`)
    return out.reportId
  }

  it('Latest keeps the last lab report; newer hand-entered results are listed below it', () => {
    const p = store.createProfile({ name: 'Test F.', dateOfBirth: '1980-01-01', sex: 'male' })
    byHand(p.id, '2024-01-10', [['hdl', '41', 'mg/dL']]) // older than the lab report: not listed
    const lab = labReport(p.id, '2025-03-01T08:00', '44')
    byHand(p.id, '2025-06-01', [
      ['hdl', '47', 'mg/dL'],
      ['ldl', '120', 'mg/dL']
    ])
    const res = buildLatest(store, p.id)
    if (res.kind !== 'report') throw new Error('expected report')
    const v = res.view
    expect(v.report.id).toBe(lab)
    expect(v.report.sourceKind).toBe('pdf')
    expect(v.rows.map((r) => r.test.id)).toEqual(['hdl'])
    expect(v.addedByHand.map((h) => [h.testId, h.text, h.unit, h.collectedAt])).toEqual([
      ['hdl', '47', 'mg/dL', '2025-06-01'],
      ['ldl', '120', 'mg/dL', '2025-06-01']
    ])
    // History still holds every confirmed result, hand-entered ones included.
    expect(v.rows[0].history.map((h) => h.measure.value)).toEqual([41, 44, 47])
  })

  it('with no lab report, the newest hand-entered report is shown', () => {
    const p = store.createProfile({ name: 'Test G.', dateOfBirth: '1980-01-01', sex: 'female' })
    byHand(p.id, '2025-01-10', [['hdl', '50', 'mg/dL']])
    const newest = byHand(p.id, '2025-02-10', [['hdl', '52', 'mg/dL']])
    const res = buildLatest(store, p.id)
    if (res.kind !== 'report') throw new Error('expected report')
    expect(res.view.report.id).toBe(newest)
    expect(res.view.addedByHand).toEqual([])
  })

  it('the demo profile has nothing added by hand', () => {
    expect(demoView().addedByHand).toEqual([])
  })
})
