// Audit 1.4.0, "wrong statements": every screen, the visit report and the AI input say the same true thing about a
// result (its value, unit, change and status). Synthetic data only.
import { limitWords } from '../../src/core/format'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { rangeStatus } from '../../src/core/calc'
import { rateConcern } from '../../src/core/concern'
import { convertRange } from '../../src/core/units'
import { defaultSelection, pickVisitReport } from '../../src/core/visit'
import { buildSummaryInput } from '../../src/main/ai/input'
import { CATALOGUE } from '../../src/main/db/catalogue'
import { Store, type NewResult } from '../../src/main/db/store'
import { buildFindings } from '../../src/main/services/findings'
import { buildTestHistory, setDisplayUnit, setTarget } from '../../src/main/services/history'
import { buildLatest } from '../../src/main/services/latest'
import { searchEverything } from '../../src/main/services/search'
import { buildAllResults, buildCompare } from '../../src/main/services/sheets'
import { buildTimeline } from '../../src/main/services/timeline'
import { buildVisitData } from '../../src/main/services/visit'
import { renderVisitHtml } from '../../src/main/services/visit-html'
import type { LatestView, RefRange, ResultRow } from '../../src/shared/types'

const root = join(process.cwd(), '.test-data')
let store: Store
let dir: string
let pid: string

beforeEach(() => {
  process.env.HEALTHLINE_TODAY = '2026-12-20'
  mkdirSync(root, { recursive: true })
  dir = mkdtempSync(join(root, 'same-'))
  store = Store.open(dir)
  store.seedCatalogue(CATALOGUE)
  pid = store.createProfile({ name: 'Test person', dateOfBirth: '1980-01-01', sex: 'female' }).id
})
afterEach(() => {
  store.close()
  rmSync(dir, { recursive: true, force: true })
  delete process.env.HEALTHLINE_TODAY
})

type Line = Partial<NewResult> & { testId: string; text: string; unit: string | null }
/** A confirmed report. A line with `waits` stays to be checked, as after automatic adding. */
function report(day: string, lines: (Line & { waits?: boolean })[], sourceKind: 'pdf' | 'manual' = 'pdf'): { id: string; rows: string[] } {
  const id = store.createReport({ profileId: pid, labName: 'Invented Lab', collectedAt: `${day}T08:00:00`, status: 'pending_review', sourceKind, pages: 1 })
  const rows = lines.map(({ text, waits: _w, ...l }, i) =>
    store.addResult({ reportId: id, reportedName: l.testId, reportedText: text, value: /^[<>]?[\d.]+$/.test(text) ? Number(text.replace(/[<>]/, '')) : null, comparator: text[0] === '<' ? '<' : text[0] === '>' ? '>' : null, position: i, accepted: true, status: 'pending', ...l })
  )
  if (lines.some((l) => l.waits)) store.confirmReportRows(id, rows.filter((_r, i) => !lines[i].waits))
  else store.confirmReport(id)
  return { id, rows }
}
const range = (low: number | null, high: number | null, text = `${low} - ${high}`) => ({ refText: text, refLow: low, refHigh: high })
const latest = (): LatestView => {
  const res = buildLatest(store, pid)
  if (res.kind !== 'report') throw new Error('expected a report')
  return res.view
}
const latestRow = (id: string): ResultRow => latest().rows.find((r) => r.rowId === id || (!r.calculated && r.test.id === id))!
const input = (reportId: string) => {
  const b = buildSummaryInput(store, pid, reportId)
  if (b.kind !== 'ok') throw new Error(b.message)
  return b.input
}
const findingOf = (kind: string, testId: string) => buildFindings(store, pid).findings.find((f) => f.kind === kind && f.testId === testId)

describe('findings say what the latest result is', () => {
  const na = (day: string, text: string) => report(day, [{ testId: 'sodium', text, unit: 'mmol/L', ...range(135, 145) }])

  it('high, high, then low: never "was inside" (A13)', () => {
    na('2025-01-10', '148')
    na('2025-07-10', '149')
    na('2026-01-10', '130')
    const text = findingOf('repeated_out_of_range', 'sodium')!.text
    expect(text).not.toContain('inside')
    expect(text).toContain('the latest, on 10 Jan 2026, was below it (130 mmol/L)')
  })

  it('does not call a result the latest when a newer one could not be placed (A13)', () => {
    na('2025-01-10', '148')
    na('2025-07-10', '149')
    na('2026-01-10', '140')
    report('2026-06-10', [{ testId: 'sodium', text: '150', unit: 'mmol/L' }]) // no range printed
    expect(findingOf('repeated_out_of_range', 'sodium')!.text).toContain('the latest counted here, on 10 Jan 2026, was inside it')
  })

  it('names the date of a baseline shift instead of "is now" (A14)', () => {
    const f = (day: string, text: string) => report(day, [{ testId: 'ferritin', text, unit: 'ng/mL', ...range(10, 400) }])
    f('2024-01-10', '150')
    f('2025-01-10', '60')
    f('2026-01-10', '<15')
    const text = findingOf('baseline_shift', 'ferritin')!.text
    expect(text).not.toContain('is now')
    expect(text).toContain('60 ng/mL on 10 Jan 2025')
  })

  it('counts two rows of one report as one report (A46)', () => {
    na('2025-01-10', '140')
    na('2025-04-10', '141')
    report('2025-07-10', [
      { testId: 'sodium', text: '148', unit: 'mmol/L', ...range(135, 145) },
      { testId: 'sodium', text: '149', unit: 'mmol/L', ...range(135, 145) }
    ])
    expect(findingOf('repeated_out_of_range', 'sodium')).toBeUndefined()
    expect(findingOf('single_unusual', 'sodium')!.text).toContain('in 2 results on 10 Jul 2025 (148 mmol/L and 149 mmol/L); the 2 results before them were inside')
    na('2026-01-10', '150')
    expect(findingOf('repeated_out_of_range', 'sodium')!.text).toContain('on 2 reports in a row')
  })

  it('needs two earlier reports, not two earlier rows, to call a result unusual (A46)', () => {
    const line = (text: string): Line => ({ testId: 'potassium', text, unit: 'mmol/L', ...range(3.5, 5) })
    report('2025-01-10', [line('4.1'), line('4.2')])
    report('2025-07-10', [line('5.6')])
    expect(findingOf('single_unusual', 'potassium')).toBeUndefined()
  })

  it('judges a change from the unrounded values (A16)', () => {
    for (const [day, v] of [['2025-01-10', '100'], ['2026-01-10', '117']]) report(day, [{ testId: 'glucose-fasting', text: v, unit: 'mg/dL', ...range(70, 130) }])
    expect(findingOf('baseline_shift', 'glucose-fasting')).toBeDefined()
    setDisplayUnit(store, pid, 'glucose-fasting', 'mmol/L')
    expect(findingOf('baseline_shift', 'glucose-fasting')).toBeDefined()
  })
})

describe('one change and one verdict everywhere', () => {
  it('the HbA1c verdict is the same in % and in mmol/mol (A15)', () => {
    report('2025-01-10', [{ testId: 'hba1c', text: '5.00', unit: '%', ...range(4, 6) }])
    const { id } = report('2026-01-10', [{ testId: 'hba1c', text: '5.18', unit: '%', ...range(4, 6) }])
    const verdicts = () => [
      latestRow('hba1c').verdict!.beyond,
      buildTestHistory(store, pid, 'hba1c').points[1].verdict!.beyond,
      buildCompare(store, pid)!.rows.find((r) => r.key === 'hba1c')!.verdict!.beyond,
      input(id).history[0].calculated.changeFromPrevious!.usualVariation!.beyondUsual,
      findingOf('baseline_shift', 'hba1c') !== undefined
    ]
    expect(verdicts()).toEqual([false, false, false, false, false])
    setDisplayUnit(store, pid, 'hba1c', 'mmol/mol')
    expect(verdicts()).toEqual([false, false, false, false, false])
    expect(latestRow('hba1c').verdict!.basis).toContain('comparing HbA1c in %')
  })

  it('glucose 100 to 117 mg/dL shown in mmol/L is +17% and beyond usual everywhere (A16)', () => {
    report('2025-01-10', [{ testId: 'glucose-fasting', text: '100', unit: 'mg/dL', ...range(70, 130) }])
    const { id } = report('2026-01-10', [{ testId: 'glucose-fasting', text: '117', unit: 'mg/dL', ...range(70, 130) }])
    setDisplayUnit(store, pid, 'glucose-fasting', 'mmol/L')
    const row = latestRow('glucose-fasting')
    const ai = input(id).history[0].calculated.changeFromPrevious!
    expect(row.change!.pct).toBeCloseTo(17, 6)
    expect(row.fromBaseline!.pct).toBeCloseTo(17, 6)
    expect(buildTestHistory(store, pid, 'glucose-fasting').points[1].change!.pct).toBeCloseTo(17, 6)
    expect(ai.pct).toBe(17)
    expect(ai.usualVariation!.beyondUsual).toBe(true)
    expect(row.verdict!.beyond).toBe(true)
  })

  it('never compares across sample types or known methods (A51)', () => {
    const hdl = (day: string, text: string, method: string | null, specimen: string | null) => report(day, [{ testId: 'hdl', text, unit: 'mg/dL', method, specimen, ...range(40, 90) }])
    for (const [i, v] of ['5', '5.1', '5.2', '5.1'].entries()) hdl(`2025-0${i + 1}-10`, v, null, 'urine')
    const { id } = hdl('2026-01-10', '50', null, 'serum')
    const cell = buildAllResults(store, pid)!.groups.flatMap((g) => g.rows).find((r) => r.key === 'hdl')!.cells[0]!
    expect(cell.measure!.value).toBe(50)
    expect(cell.unusual).toBeNull() // "about 10 times your usual" came from the other sample type
    expect(latestRow('hdl').change).toBeNull()
    const h = input(id).history[0]
    expect(h.points).toHaveLength(1)
    expect(h.calculated.changeFromPrevious).toBeNull()
    expect(h.notCompared.map((n) => n.reason)).toEqual(Array(4).fill('Different sample type.'))
  })

  it('a method change breaks the comparison on Latest and for the AI where History breaks it (A51)', () => {
    const hdl = (day: string, text: string, method: string | null) => report(day, [{ testId: 'hdl', text, unit: 'mg/dL', method, ...range(40, 90) }])
    hdl('2025-01-10', '50', 'Method A')
    hdl('2025-06-10', '70', 'Method B')
    const { id } = hdl('2026-01-10', '71', null)
    const points = buildTestHistory(store, pid, 'hdl').points
    expect(points.map((p) => p.segment)).toEqual([0, 1, 1])
    expect(latestRow('hdl').history.map((h) => h.measure.value)).toEqual([70, 71])
    expect(input(id).history[0].points.map((p) => p.value)).toEqual([70, 71])
  })
})

describe('one value, unit and status everywhere', () => {
  it('"Added by hand" shows the corrected value in the test\'s unit (A17)', () => {
    report('2025-01-10', [{ testId: 'hdl', text: '50', unit: 'mg/dL' }])
    const { rows } = report('2025-02-10', [{ testId: 'creatinine', text: '0.8', unit: 'mg/dL' }], 'manual')
    store.correctResult(rows[0], 'value', 1.0)
    expect(latest().addedByHand[0]).toMatchObject({ text: '1', unit: 'mg/dL' })
    setDisplayUnit(store, pid, 'creatinine', 'umol/L')
    expect(latest().addedByHand[0]).toMatchObject({ text: '88.4', unit: 'umol/L' })
  })

  it('a calculated test has one unit on every screen (A53)', () => {
    const lipids = (day: string, tc: string, hdl: string, unit: string) => report(day, [{ testId: 'cholesterol-total', text: tc, unit }, { testId: 'hdl', text: hdl, unit }])
    lipids('2024-01-10', '200', '50', 'mg/dL')
    lipids('2025-01-10', '5.2', '1.3', 'mmol/L')
    const { id } = lipids('2026-01-10', '210', '50', 'mg/dL')
    const key = 'calc:non-hdl'
    const units = () => [
      latestRow(key).measure!.unit,
      buildTestHistory(store, pid, key).displayUnit,
      buildAllResults(store, pid)!.groups.flatMap((g) => g.rows).find((r) => r.key === key)!.unit,
      buildCompare(store, pid)!.rows.find((r) => r.key === key)!.unit,
      buildVisitData(store, pid).series.find((s) => s.key === key)!.values[0].measure!.unit,
      input(id).calculated.find((c) => c.id === 'non-hdl')!.unit
    ]
    expect(new Set(units())).toEqual(new Set(['mg/dL']))
    setDisplayUnit(store, pid, key, 'mmol/L')
    expect(new Set(units())).toEqual(new Set(['mmol/L']))
  })

  it('no eGFR while a second creatinine on the report waits to be checked (A55)', () => {
    const cr = (text: string, waits: boolean): Line & { waits: boolean } => ({ testId: 'creatinine', text, unit: 'mg/dL', waits })
    const { id, rows } = report('2026-01-10', [cr('0.8', false), cr('1.4', true)])
    expect(latestRow('calc:egfr')).toBeUndefined()
    expect(buildTestHistory(store, pid, 'calc:egfr').points).toEqual([])
    expect(buildAllResults(store, pid)!.groups.flatMap((g) => g.rows).some((r) => r.key === 'calc:egfr')).toBe(false)
    expect(input(id).calculated).toEqual([])
    store.saveDuplicateAnswer(rows[1], rows[0], 'skip_new') // left out: nothing waits any more
    expect(latestRow('calc:egfr')).toBeDefined()
  })

  it('Timeline and search count abnormal results printed as a range (A49)', () => {
    const rbc = (day: string, text: string) => report(day, [{ testId: 'urine-rbc', text, qualitative: text, unit: '/[HPF]', ...range(0, 3) }])
    const high = rbc('2026-01-10', '4 - 6')
    const partly = rbc('2026-02-10', '2 - 4')
    const view = buildTimeline(store, pid)
    expect(view.reports.map((r) => r.high)).toEqual([1, 0])
    expect(view.entries.find((e) => e.key === `report:${high.id}`)!.alarm).toBe('1 high')
    expect(view.entries.find((e) => e.key === `report:${partly.id}`)!.alarm).toBe('1 partly high')
    const hits = searchEverything(store, pid, 'invented').groups.find((g) => g.key === 'results')!.hits
    expect(hits.map((h) => h.detail)).toEqual(['1 result · 1 partly high', '1 result · 1 high'])
  })

  it('Compare says "now outside" only when the earlier result was inside (A50)', () => {
    const k = (text: string): Line => ({ testId: 'potassium', text, unit: 'mmol/L', ...range(3.5, 5) })
    report('2025-01-10', [k('4.1'), { testId: 'chloride', text: '100', unit: 'mmol/L' }])
    report('2026-01-10', [k('5.6'), { testId: 'sodium', text: '150', unit: 'mmol/L', ...range(135, 145) }, { testId: 'chloride', text: '120', unit: 'mmol/L', ...range(98, 107) }])
    expect(buildCompare(store, pid)!.counts.nowOutside).toBe(1)
  })

  it('Compare does not count a result measured by another method as "now outside" (A50)', () => {
    const tsh = (text: string, method: string): Line => ({ testId: 'tsh', text, unit: 'mIU/L', method, ...range(0.4, 4) }) as Line
    report('2025-01-10', [tsh('2.1', 'ECLIA')])
    report('2026-01-10', [tsh('5.6', 'ELISA')])
    const view = buildCompare(store, pid)!
    expect(view.rows[0].notComparable).toMatch(/different methods/)
    expect(view.counts.nowOutside).toBe(0)
  })

  it('a corrected value left off the chart is listed as corrected, beside its corrected unit (A18)', () => {
    const { rows } = report('2025-01-10', [{ testId: 'ferritin', text: '18', unit: 'blips' }])
    report('2026-01-10', [{ testId: 'ferritin', text: '90', unit: 'ng/mL' }])
    store.correctResult(rows[0], 'value', 20)
    expect(buildTestHistory(store, pid, 'ferritin').excluded.map((x) => `${x.text} ${x.unit}`)).toEqual(['20 blips'])
  })

  it('two results of one report outside the range are never "only this result" for the AI, in either order (A46)', () => {
    const na = (text: string): Line => ({ testId: 'sodium', text, unit: 'mmol/L', ...range(135, 145) })
    report('2025-01-10', [na('140')])
    const { id } = report('2026-01-10', [na('150'), na('151')])
    expect(input(id).history.map((h) => h.calculated.onlyThisResultOutOfRange)).toEqual([false, false])
  })
})

describe('limits that include or exclude their own number (A48)', () => {
  const upper = (text: string): RefRange => ({ text, low: null, high: 5 })
  const lower = (text: string): RefRange => ({ text, low: 5, high: null })
  it('is read from the printed text, brackets and colons included', () => {
    for (const t of ['(<5)', '( < 5 )', '[<5]', 'Below: 5', 'less than : 5', '(below 5)']) expect(rangeStatus(5, null, upper(t)), t).toBe('high')
    for (const t of ['≤5', '(≤5)', '(<=5)', 'up to 5', 'Up to: 5', 'max: 5']) expect(rangeStatus(5, null, upper(t)), t).toBe('normal')
    for (const t of ['(>5)', 'Above: 5']) expect(rangeStatus(5, null, lower(t)), t).toBe('low')
    for (const t of ['at least 5', '(≥5)', 'min: 5']) expect(rangeStatus(5, null, lower(t)), t).toBe('normal')
    for (const v of [3.5, 5]) expect(rangeStatus(v, null, { text: '(3.5 - 5.0)', low: 3.5, high: 5 })).toBe('normal')
  })
  it('stays the same after a conversion', () => {
    const conv = (text: string, low: number | null, high: number | null) => {
      const r = convertRange('hdl', { text, low, high }, 'mg/dL', 'mmol/L')
      return 'ref' in r ? r.ref.text : r.error
    }
    expect(conv('at least 40', 40, null)).toBe('≥ 1.03')
    expect(conv('min 40', 40, null)).toBe('≥ 1.03')
    expect(conv('(>40)', 40, null)).toBe('> 1.03')
    expect(conv('max 40', null, 40)).toBe('≤ 1.03')
    expect(conv('(<= 40)', null, 40)).toBe('≤ 1.03')
    expect(conv('Below: 40', null, 40)).toBe('< 1.03')
  })
  it('is worded the same way on screen', () => {
    expect(limitWords(upper('(<5)'))).toBe('below 5')
    expect(limitWords(upper('up to 5'))).toBe('up to 5')
    expect(limitWords(lower('at least 5'))).toBe('at least 5')
  })
  it('a value on an excluded limit is already outside when its yearly change is judged', () => {
    const rate = { status: 'ok' as const, perYear: 2, n: 5, months: 40 }
    expect(rateConcern(rate, { value: 5, comparator: null }, upper('(<5)')).reason).toContain('Already above')
    expect(rateConcern(rate, { value: 5, comparator: null }, upper('up to 5')).reason).toContain('toward the upper limit')
  })
})

describe('personal targets', () => {
  it('editing only the note keeps 100 mg/dL (A47)', () => {
    report('2026-01-10', [{ testId: 'glucose-fasting', text: '95', unit: 'mg/dL' }])
    setTarget(store, pid, 'glucose-fasting', { low: 80, high: 100, unit: 'mg/dL', note: null })
    setDisplayUnit(store, pid, 'glucose-fasting', 'mmol/L')
    const shown = buildTestHistory(store, pid, 'glucose-fasting').target!
    expect(shown.unit).toBe('mmol/L')
    setTarget(store, pid, 'glucose-fasting', { low: shown.low, high: shown.high, unit: shown.unit, note: 'Dr Haddad' })
    setDisplayUnit(store, pid, 'glucose-fasting', 'mg/dL')
    expect(buildTestHistory(store, pid, 'glucose-fasting').target).toMatchObject({ low: 80, high: 100, unit: 'mg/dL', note: 'Dr Haddad' })
    // A changed limit is saved as typed.
    setTarget(store, pid, 'glucose-fasting', { low: null, high: 6.1, unit: 'mmol/L', note: null })
    expect(store.getTarget(pid, 'glucose-fasting')).toMatchObject({ low: null, high: 6.1, unit: 'mmol/L' })
  })

  it('editing one limit leaves the other as it was (A47)', () => {
    report('2026-01-10', [{ testId: 'glucose-fasting', text: '95', unit: 'mg/dL' }])
    setTarget(store, pid, 'glucose-fasting', { low: 70, high: 100, unit: 'mg/dL', note: null })
    setDisplayUnit(store, pid, 'glucose-fasting', 'mmol/L')
    const shown = buildTestHistory(store, pid, 'glucose-fasting').target!
    const after = setTarget(store, pid, 'glucose-fasting', { low: 4.1, high: shown.high, unit: shown.unit, note: null }).target!
    expect(after).toMatchObject({ low: 4.1, high: shown.high, unit: 'mmol/L' })
    setDisplayUnit(store, pid, 'glucose-fasting', 'mg/dL')
    expect(buildTestHistory(store, pid, 'glucose-fasting').target).toMatchObject({ low: 74, high: 100, unit: 'mg/dL' })
  })

  it('a target goes with its own test (A54)', () => {
    const own = store.ensureOwnTest('Zorbium', 'mg/L', 'quantitative')
    store.setTarget(pid, own, { low: 1, high: 2, unit: 'mg/L', note: null })
    store.setTarget(pid, 'ferritin', { low: 50, high: 150, unit: 'ng/mL', note: null })
    store.setTarget(pid, 'calc:non-hdl', { low: null, high: 130, unit: 'mg/dL', note: null })
    store.pruneOwnTests()
    expect(store.getTest(own)).toBeNull()
    expect(store.getTarget(pid, own)).toBeNull()
    expect(store.getTarget(pid, 'ferritin')).not.toBeNull()
    expect(store.getTarget(pid, 'calc:non-hdl')).not.toBeNull()
  })
})

describe('the visit report keeps the lab\'s critical mark (A19)', () => {
  const html = (): string => {
    const d = buildVisitData(store, pid, '2026-12-20')
    return renderVisitHtml(pickVisitReport(d, defaultSelection(d, '2025-01-01', '2026-12-20')))
  }
  it('beside HealthLine\'s own High, and on an older value', () => {
    const k = (day: string, text: string, labFlag: string | null) => report(day, [{ testId: 'potassium', text, unit: 'mmol/L', labFlag, ...range(3.5, 5.1) }])
    k('2025-06-10', '7.2', 'CRIT')
    k('2026-01-10', '6.9', 'HH')
    const page = html()
    expect(page).toContain('▲ High')
    expect(page).toContain('Lab: HH')
    expect(page).toContain('Lab: CRIT')
  })
  it('an ordinary flag is not repeated, and a critical result is ticked by default', () => {
    report('2026-01-10', [
      { testId: 'potassium', text: '5.6', unit: 'mmol/L', labFlag: 'H', ...range(3.5, 5.1) },
      { testId: 'sodium', text: '118', unit: 'mmol/L', labFlag: 'Critical' }
    ])
    const page = html()
    expect(page).not.toContain('Lab: H<')
    expect(page).toContain('Lab: Critical')
  })
})
