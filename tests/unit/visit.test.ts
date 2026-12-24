// Stage 6 part 5: the doctor-visit report. What goes in (pure picking), the data built from the store, and the
// printed page's text.
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { COLUMNS_PER_TABLE, defaultSelection, normaliseRange, pickVisitReport, presetRange, visitCandidates, yearBefore } from '../../src/core/visit'
import type { Profile, RangeStatus, VisitData, VisitSeries, VisitValue } from '../../src/shared/types'
import { CATALOGUE } from '../../src/main/db/catalogue'
import { ensureDemoProfile } from '../support/demo'
import { REVIEW_KIND, REVIEW_SCHEMA, STAGE5_PROMPT_VERSION } from '../../src/main/ai/stage5'
import { historyReview } from '../../src/main/ai/stage5-service'
import { Store } from '../../src/main/db/store'
import { addQuestion } from '../../src/main/services/questions'
import { addManual } from '../support/add-manual'
import { setDisplayUnit } from '../../src/main/services/history'
import { aiWordingFits, buildVisitData } from '../../src/main/services/visit'
import { renderVisitHtml, VISIT_FOOTER_TEXT, visitFooterTemplate } from '../../src/main/services/visit-html'

const profile: Profile = { id: 'p1', name: 'Rami Haddad', dateOfBirth: '1984-03-12', sex: 'male', isDemo: false, createdAt: '2026-01-01' }

function val(reportId: string, day: string, value: number, status: RangeStatus, unit = 'mg/dL'): VisitValue {
  return {
    resultId: `${reportId}-${value}`,
    reportId,
    collectedAt: `${day}T08:00:00`,
    day,
    measure: { value, comparator: null, unit, decimals: 0 },
    qualitative: null,
    ref: { text: '< 130', low: null, high: 130 },
    status,
    ownUnit: false,
    labFlag: null,
    printedRange: null
  }
}

function data(over: Partial<VisitData> = {}): VisitData {
  const series: VisitSeries[] = [
    { key: 'glucose', name: 'Glucose', calculated: false, values: [val('r1', '2025-03-06', 90, 'normal'), val('r3', '2026-05-12', 95, 'normal')] },
    { key: 'ldl', name: 'LDL cholesterol', calculated: false, values: [val('r1', '2025-03-06', 131, 'high'), val('r2', '2025-11-20', 136, 'high'), val('r3', '2026-05-12', 142, 'high')] },
    { key: 'calc:egfr', name: 'eGFR', calculated: true, values: [val('r3', '2026-05-12', 91, 'normal', 'mL/min/{1.73_m2}')] },
    { key: 'ferritin', name: 'Ferritin', calculated: false, values: [val('r2', '2025-11-20', 38, 'normal')] }
  ]
  return {
    profile,
    today: '2026-12-13',
    firstDay: '2025-03-06',
    lastVisit: null,
    findings: [{ key: 'f-ferritin', testKey: 'ferritin', text: 'Ferritin went down.', ai: false, evidence: '5 results · 29 months', lastDay: '2025-11-20' }],
    series,
    medicineChanges: [
      { key: 'm2', day: '2026-05-20', name: 'Vitamin D3', text: 'Dose changed: 1000 IU daily → 2000 IU daily' },
      { key: 'm1', day: '2024-09-02', name: 'Omeprazole', text: 'Started: 20 mg daily' }
    ],
    questions: [
      { id: 'q1', text: 'Should we recheck LDL?', ai: false },
      { id: 'q2', text: 'Is ferritin worth looking into?', ai: true }
    ],
    ...over
  }
}

describe('visit report: date ranges', () => {
  it('goes back one calendar year, and 29 Feb becomes 28 Feb', () => {
    expect(yearBefore('2026-12-13')).toBe('2025-12-13')
    expect(yearBefore('2028-02-29')).toBe('2027-02-28')
  })

  it('offers "Since last visit" only when a visit is recorded', () => {
    expect(presetRange(data(), 'last-visit')).toBeNull()
    expect(presetRange(data({ lastVisit: { day: '2026-12-03', title: 'Dr Saliba' } }), 'last-visit')).toEqual({ from: '2026-12-03', to: '2026-12-13' })
    expect(presetRange(data(), '12-months')).toEqual({ from: '2025-12-13', to: '2026-12-13' })
    expect(presetRange(data(), 'all')).toEqual({ from: '2025-03-06', to: '2026-12-13' })
    expect(presetRange(data({ firstDay: null }), 'all')).toEqual({ from: '2026-12-13', to: '2026-12-13' })
  })

  it('puts the days in order and refuses anything that is not a day', () => {
    expect(normaliseRange('2026-12-13', '2025-01-01')).toEqual({ from: '2025-01-01', to: '2026-12-13' })
    expect(() => normaliseRange('2026-02-30', '2026-12-13')).toThrow(/both dates/)
    expect(() => normaliseRange(null, '2026-12-13')).toThrow()
  })
})

describe('visit report: what can go in', () => {
  it('keeps only items inside the range and lists tests with a key change or an out-of-range value first', () => {
    const c = visitCandidates(data(), '2025-01-01', '2026-12-13')
    expect(c.findings.map((f) => f.key)).toEqual(['f-ferritin'])
    expect(c.tests.map((t) => [t.series.key, t.flagged])).toEqual([
      ['ferritin', true],
      ['ldl', true],
      ['glucose', false],
      ['calc:egfr', false]
    ])
    expect(c.medicines.map((m) => m.key)).toEqual(['m2'])
    const later = visitCandidates(data(), '2026-01-01', '2026-12-13')
    expect(later.findings).toEqual([]) // the finding's newest result is from 2025
    expect(later.tests.map((t) => [t.series.key, t.values.length])).toEqual([
      ['ldl', 1],
      ['glucose', 1],
      ['calc:egfr', 1]
    ])
  })

  it('ticks the flagged tests by default, or every test when none is flagged', () => {
    const sel = defaultSelection(data(), '2025-01-01', '2026-12-13')
    expect(sel.tests).toEqual(['ferritin', 'ldl'])
    expect(sel.findings).toEqual(['f-ferritin'])
    expect(sel.medicines).toEqual(['m2'])
    expect(sel.questions).toEqual(['q1', 'q2'])
    const quiet = defaultSelection(data(), '2026-05-01', '2026-05-31')
    expect(quiet.tests).toEqual(['ldl']) // LDL high: flagged, so the quiet tests start unticked
    const calm = data({ series: data().series.filter((s) => s.key === 'glucose') })
    expect(defaultSelection(calm, '2025-01-01', '2026-12-13').tests).toEqual(['glucose'])
  })
})

describe('visit report: the content', () => {
  it('prints only ticked items, values exactly as held, dates oldest to newest with the newest range and flag', () => {
    const r = pickVisitReport(data(), { from: '2025-01-01', to: '2026-12-13', findings: ['f-ferritin'], tests: ['ldl', 'calc:egfr'], medicines: ['m2'], questions: ['q2'] })
    expect(r.keyChanges).toEqual([{ text: 'Ferritin went down.', ai: false, evidence: '5 results · 29 months' }])
    expect(r.tables).toHaveLength(1)
    const t = r.tables[0]
    expect(t.columns.map((c) => c.day)).toEqual(['2025-03-06', '2025-11-20', '2026-05-12'])
    expect(t.rows.map((x) => x.key)).toEqual(['ldl', 'calc:egfr'])
    const ldl = t.rows[0]
    expect(ldl.cells.map((c) => c.map((v) => v.measure!.value))).toEqual([[131], [136], [142]])
    expect(ldl.latest.measure!.value).toBe(142)
    expect(t.rows[1].calculated).toBe(true)
    expect(t.rows[1].cells.map((c) => c.length)).toEqual([0, 0, 1])
    expect(r.medicineChanges).toEqual([{ day: '2026-05-20', name: 'Vitamin D3', text: 'Dose changed: 1000 IU daily → 2000 IU daily' }])
    expect(r.questions).toEqual([{ text: 'Is ferritin worth looking into?', ai: true }])
    expect(r.anyAi).toBe(true)
    expect(r.empty).toBe(false)
  })

  it('ignores ticks for items outside the range and unknown ids', () => {
    const r = pickVisitReport(data(), { from: '2026-01-01', to: '2026-12-13', findings: ['f-ferritin', 'nope'], tests: ['ferritin', 'x'], medicines: ['m1'], questions: [] })
    expect(r).toMatchObject({ keyChanges: [], tables: [], medicineChanges: [], questions: [], empty: true, anyAi: false })
  })

  it('splits many report dates into tables of four, the newest first, each with its own newest value', () => {
    const days = ['2021-01-05', '2022-01-05', '2023-01-05', '2024-01-05', '2025-01-05', '2026-01-05']
    const values = days.map((d, i) => val(`r${i}`, d, 120 + i, 120 + i >= 130 ? 'high' : 'normal'))
    const d = data({ series: [{ key: 'ldl', name: 'LDL cholesterol', calculated: false, values }], findings: [] })
    const r = pickVisitReport(d, { from: '2020-01-01', to: '2026-12-13', findings: [], tests: ['ldl'], medicines: [], questions: [] })
    expect(r.tables.map((t) => t.columns.map((c) => c.day))).toEqual([days.slice(2), days.slice(0, 2)])
    expect(r.tables[0].columns).toHaveLength(COLUMNS_PER_TABLE)
    expect(r.tables[0].rows[0].latest.measure!.value).toBe(125)
    expect(r.tables[1].rows[0].latest.measure!.value).toBe(121)
  })

  it('keeps both values when a test was printed twice on one report, and orders same-day reports by time', () => {
    const a = { ...val('rA', '2026-05-12', 90, 'normal'), collectedAt: '2026-05-12T07:00:00' }
    const b = { ...val('rB', '2026-05-12', 140, 'high'), collectedAt: '2026-05-12T15:00:00' }
    const twice = { ...val('rB', '2026-05-12', 141, 'high'), resultId: 'rB-2', collectedAt: '2026-05-12T15:00:00' }
    const d = data({ series: [{ key: 'glucose', name: 'Glucose', calculated: false, values: [a, b, twice] }], findings: [] })
    const r = pickVisitReport(d, { from: '2026-05-12', to: '2026-05-12', findings: [], tests: ['glucose'], medicines: [], questions: [] })
    expect(r.tables[0].columns.map((c) => c.reportId)).toEqual(['rA', 'rB'])
    expect(r.tables[0].rows[0].cells.map((c) => c.map((v) => v.measure!.value))).toEqual([[90], [140, 141]])
    expect(r.tables[0].rows[0].latest.measure!.value).toBe(141)
  })

  it('marks AI wording', () => {
    const d = data({ findings: [{ key: 'f', testKey: 'ldl', text: 'LDL has been above range.', ai: true, evidence: '3 results · 14 months', lastDay: '2026-05-12' }] })
    const r = pickVisitReport(d, { ...defaultSelection(d, '2025-01-01', '2026-12-13') })
    expect(r.anyAi).toBe(true)
    const html = renderVisitHtml(r)
    expect(html).toContain('LDL has been above range. <span class="mark">*</span>')
    expect(html).toContain("Worded by AI from HealthLine's own findings")
  })
})

describe('visit report: the printed page', () => {
  it('prints values with their units, arrows beside out-of-range values, the calculated mark, and escapes text', () => {
    const d = data({ questions: [{ id: 'q1', text: 'Is <b>this</b> & that "ok"?', ai: false }] })
    const r = pickVisitReport(d, { from: '2025-01-01', to: '2026-12-13', findings: ['f-ferritin'], tests: ['ldl', 'calc:egfr'], medicines: ['m2'], questions: ['q1'] })
    const html = renderVisitHtml(r)
    expect(html).toContain('<b>142</b> <span class="u">mg/dL</span> <span class="out">▲</span>')
    expect(html).toContain('<span class="calc">Calculated</span>')
    expect(html).toContain('<span class="pill bad">▲ High</span>')
    expect(html).toContain('Date range: 1 Jan 2025 – 13 Dec 2026')
    expect(html).toContain('Is &lt;b&gt;this&lt;/b&gt; &amp; that &quot;ok&quot;?')
    expect(html).not.toContain('<b>this</b>')
    expect(html).not.toMatch(/<script/i)
    expect(html).not.toContain('Worded by AI')
    expect(visitFooterTemplate()).toContain(VISIT_FOOTER_TEXT)
    expect(visitFooterTemplate()).toContain('<span class="totalPages"></span>')
  })
})

describe('visit report: review fixes', () => {
  it('prints the lab flag and the printed range when HealthLine has no range in the value unit', () => {
    const v = { ...val('r1', '2026-05-12', 7, 'unknown'), ref: null, labFlag: 'H', printedRange: '0 - 5 mg/dL' }
    const d = data({ series: [{ key: 'x', name: 'Test X', calculated: false, values: [v] }], findings: [] })
    const html = renderVisitHtml(pickVisitReport(d, { from: '2026-01-01', to: '2026-12-13', findings: [], tests: ['x'], medicines: [], questions: [] }))
    expect(html).toContain('<td class="range">0 - 5 mg/dL</td>')
    expect(html).toContain('<span class="labflag">Lab: H</span>')
  })

  it('tells two reports on one day apart by their collection time', () => {
    const a = { ...val('rA', '2026-05-12', 90, 'normal'), collectedAt: '2026-05-12T07:00:00' }
    const b = { ...val('rB', '2026-05-12', 140, 'high'), collectedAt: '2026-05-12T15:00:00' }
    const d = data({ series: [{ key: 'glucose', name: 'Glucose', calculated: false, values: [a, b] }], findings: [] })
    const html = renderVisitHtml(pickVisitReport(d, { from: '2026-05-12', to: '2026-05-12', findings: [], tests: ['glucose'], medicines: [], questions: [] }))
    expect(html).toContain('<th>12 May 2026<br>07:00</th><th>12 May 2026<br>15:00</th>')
  })

  it('marks an untouched AI-drafted question as AI-generated', () => {
    const r = pickVisitReport(data(), { from: '2025-01-01', to: '2026-12-13', findings: [], tests: [], medicines: [], questions: ['q1', 'q2'] })
    const html = renderVisitHtml(r)
    expect(html).toContain('Is ferritin worth looking into? <span class="mark">*</span>')
    expect(html).not.toContain('Should we recheck LDL? <span class="mark">')
    expect(html).toContain('Drafted by AI (AI-generated)')
    expect(html).not.toContain('Worded by AI')
  })

  it("uses AI wording only when every number in it belongs to that finding", () => {
    const f = {
      text: 'LDL cholesterol was above the lab range on 3 reports in a row, most recently on 28 Nov 2026 (142 mg/dL).',
      n: 3,
      months: 12,
      points: [134, 136, 142].map((value, i) => ({
        resultId: `r${i}`,
        collectedAt: ['2025-11-20', '2026-05-12', '2026-11-28'][i],
        measure: { value, comparator: null, unit: 'mg/dL' },
        ref: { text: '< 130', low: null, high: 130 },
        status: 'high' as const
      }))
    }
    expect(aiWordingFits({ ...f, aiText: 'Your LDL was above 130 three times, most recently 142 mg/dL.' })).toBe(true)
    expect(aiWordingFits({ ...f, aiText: 'Your LDL was 38 mg/dL.' })).toBe(false) // ferritin's number
    expect(aiWordingFits({ ...f, aiText: null })).toBe(false)
  })
})

describe('visit report: the demo profile', () => {
  const root = join(process.cwd(), '.test-data')
  let store: Store
  let dir: string

  beforeEach(() => {
    process.env.HEALTHLINE_TODAY = '2026-12-13'
    mkdirSync(root, { recursive: true })
    dir = mkdtempSync(join(root, 'visit-'))
    store = Store.open(dir)
    store.seedCatalogue(CATALOGUE)
  })

  afterEach(() => {
    store.close()
    rmSync(dir, { recursive: true, force: true })
    delete process.env.HEALTHLINE_TODAY
  })

  it('builds the report from confirmed results, findings, medicine changes and questions', () => {
    const demo = ensureDemoProfile(store)
    addQuestion(store, demo.id, 'Should we recheck my LDL?', null)
    const v = buildVisitData(store, demo.id)
    expect(v.today).toBe('2026-12-13')
    expect(v.lastVisit).toEqual({ day: '2026-12-03', title: 'Dr Saliba' })
    expect(v.questions.map((q) => q.text)).toEqual(['Should we recheck my LDL?'])
    expect(v.findings.length).toBeGreaterThan(0)
    expect(v.findings.every((f) => !f.ai)).toBe(true) // no AI review on the demo: HealthLine's own sentences
    expect(v.medicineChanges.map((m) => `${m.day} ${m.name}: ${m.text}`)).toContain('2026-05-20 Vitamin D3: Dose changed: 1000 IU daily → 2000 IU daily')
    expect(v.series.some((s) => s.calculated)).toBe(true)

    // Every value is the confirmed result as All results shows it.
    const ldl = v.series.find((s) => s.key === 'ldl')!
    expect(ldl.values.map((x) => `${x.day} ${x.measure!.value} ${x.measure!.unit} ${x.status}`).slice(-3)).toEqual([
      '2025-11-20 134 mg/dL high',
      '2026-05-12 136 mg/dL high',
      '2026-11-28 142 mg/dL high'
    ])

    const range = presetRange(v, '12-months')!
    const sel = defaultSelection(v, range.from, range.to)
    const r = pickVisitReport(v, sel)
    expect(r.tables[0].columns.map((c) => c.day)).toEqual(['2026-05-12', '2026-11-28'])
    expect(r.tables[0].rows.find((x) => x.key === 'ldl')!.latest.measure!.value).toBe(142)
    expect(r.questions).toEqual([{ text: 'Should we recheck my LDL?', ai: false }])
    const html = renderVisitHtml(r)
    expect(html).toContain(demo.name)
    expect(html).toContain('<b>142</b> <span class="u">mg/dL</span>')

    // Flags come from the result as reported: 101 mg/dL against 70-100 stays high when shown in mmol/L, where both
    // the value and the limit round to 5.6.
    expect(addManual(store, { profileId: demo.id, testId: 'glucose-fasting', collectedAt: '2026-12-10', valueText: '101', unit: 'mg/dL', refText: '70 - 100', labName: null }, true).kind).toBe('saved')
    setDisplayUnit(store, demo.id, 'glucose-fasting', 'mmol/L')
    const glucose = buildVisitData(store, demo.id).series.find((x) => x.key === 'glucose-fasting')!.values.find((x) => x.day === '2026-12-10')!
    expect(glucose.measure!.unit).toBe('mmol/L')
    expect(glucose.status).toBe('high')

    // Since the last visit (3 Dec 2026) there is nothing new but the questions.
    const since = presetRange(v, 'last-visit')!
    const after = pickVisitReport(v, defaultSelection(v, since.from, since.to))
    expect(after).toMatchObject({ keyChanges: [], tables: [], medicineChanges: [] })
  })
})

// Audit A13, A18: wording saved before the checks got stricter replaced HealthLine's corrected sentence.
describe('visit report: AI wording saved by an older HealthLine', () => {
  it('is not used: the report has the current sentence', () => {
    mkdirSync('.test-data', { recursive: true })
    const dir = mkdtempSync(join('.test-data', 'visit-ai-'))
    const store = Store.open(dir)
    try {
      store.seedCatalogue(CATALOGUE)
      const p = store.createProfile({ name: 'P', dateOfBirth: '1990-01-01', sex: 'female' })
      for (const [day, value] of [['2025-01-10', 200], ['2025-06-10', 210], ['2026-01-10', 10]] as const) {
        const reportId = store.createReport({ profileId: p.id, labName: 'Lab', collectedAt: `${day}T08:00:00`, status: 'pending_review', sourceKind: 'pdf' })
        store.addResult({ reportId, testId: 'ferritin', reportedName: 'Ferritin', reportedText: String(value), value, unit: 'ng/mL', refText: '15 - 150', refLow: 15, refHigh: 150, status: 'pending' })
        store.confirmReport(reportId)
      }
      const finding = buildVisitData(store, p.id).findings[0]
      expect(finding.text).toMatch(/was below it/)
      const label = 'Ferritin was above the lab range on 2 of 3 reports; the latest was inside it.'
      const save = (version: number, createdAt: string) =>
        store.saveAiOutput({ profileId: p.id, kind: REVIEW_KIND, text: label, model: 'm', input: { schema: REVIEW_SCHEMA, version }, evidence: [{ key: finding.key, label, resultIds: [] }], createdAt })
      save(STAGE5_PROMPT_VERSION - 1, '2026-02-01T00:00:00Z')
      expect(historyReview(store, p.id).ai?.outdated).toBe(true)
      expect(buildVisitData(store, p.id).findings[0]).toMatchObject({ ai: false, text: finding.text })
      // Wording of the current version still goes in.
      save(STAGE5_PROMPT_VERSION, '2026-03-01T00:00:00Z')
      expect(buildVisitData(store, p.id).findings[0]).toMatchObject({ ai: true })
    } finally {
      store.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
