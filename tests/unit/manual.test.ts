// Manual entry (services/manual.ts) and the Stage 2 reading fields of the Review view (services/review.ts).
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { CATALOGUE } from '../../src/main/db/catalogue'
import { Store } from '../../src/main/db/store'
import { MANUAL_LAB, addManual, addManualReport, validCollectedAt } from '../../src/main/services/manual'
import { getReview, readingOf } from '../../src/main/services/review'
import type { ManualReportInput, ManualReportLine, ManualResultInput, Profile, ReviewIssue } from '../../src/shared/types'

const root = join(process.cwd(), '.test-data')
let store: Store
let dir: string
let profile: Profile

beforeEach(() => {
  mkdirSync(root, { recursive: true })
  dir = mkdtempSync(join(root, 'manual-'))
  store = Store.open(dir)
  store.seedCatalogue(CATALOGUE)
  profile = store.createProfile({ name: 'Rami Haddad', dateOfBirth: '1984-03-12', sex: 'male' })
})

afterEach(() => {
  store.close()
  rmSync(dir, { recursive: true, force: true })
})

function input(extra: Partial<ManualResultInput> = {}): ManualResultInput {
  return {
    profileId: profile.id,
    testId: 'glucose-fasting',
    collectedAt: '2025-05-04',
    valueText: '96',
    unit: 'mg/dL',
    refText: '70 - 99',
    labName: null,
    note: null,
    ...extra
  }
}

describe('addManual', () => {
  it('saves a clear result at once as a confirmed manual report, text kept as typed', () => {
    const out = addManual(store, input({ valueText: ' 5,6 ', unit: 'mmol/L', refText: '3,9 - 5,5', note: 'Pharmacy finger-prick' }), false)
    expect(out.kind).toBe('saved')
    if (out.kind !== 'saved') return
    const report = store.getReport(out.reportId)!
    expect(report.status).toBe('confirmed')
    expect(report.sourceKind).toBe('manual')
    expect(report.labName).toBe(MANUAL_LAB)
    const r = store.getResult(out.resultId)!
    expect(r.reportedText).toBe('5,6')
    expect(r.value).toBe(5.6)
    expect(r.unit).toBe('mmol/L')
    expect(r.refLow).toBe(3.9)
    expect(r.refHigh).toBe(5.5)
    expect(r.note).toBe('Pharmacy finger-prick')
    expect(store.confirmedResults(profile.id, 'glucose-fasting')).toHaveLength(1)
  })

  it('keeps a comparator and the typed decimals', () => {
    const out = addManual(store, input({ testId: 'crp', valueText: '<0.50', unit: 'mg/L', refText: '< 5' }), false)
    expect(out.kind).toBe('saved')
    if (out.kind !== 'saved') return
    const r = store.getResult(out.resultId)!
    expect(r.comparator).toBe('<')
    expect(r.value).toBe(0.5)
    expect(r.valueDecimals).toBe(2)
  })

  it('asks first about an implausible value, then saves it after an explicit yes', () => {
    const first = addManual(store, input({ valueText: '9600' }), false)
    expect(first.kind).toBe('check')
    if (first.kind === 'check') expect(first.messages.join(' ')).toMatch(/decimal point/)
    expect(store.confirmedResults(profile.id)).toHaveLength(0)
    expect(addManual(store, input({ valueText: '9600' }), true).kind).toBe('saved')
  })

  it('flags a lost decimal point such as 08', () => {
    const out = addManual(store, input({ testId: 'creatinine', valueText: '08', unit: 'mg/dL', refText: null }), false)
    expect(out.kind).toBe('check')
  })

  it('asks about a unit HealthLine cannot compare and an unknown unit spelling', () => {
    const out = addManual(store, input({ unit: 'mg/furlong' }), false)
    expect(out.kind).toBe('check')
    if (out.kind === 'check') expect(out.messages.some((m) => /recognises/.test(m))).toBe(true)
  })

  it('finds a duplicate of a confirmed result, also across units', () => {
    expect(addManual(store, input({ valueText: '90' }), false).kind).toBe('saved')
    const again = addManual(store, input({ valueText: '90', labName: 'Qadisha Lab' }), false)
    expect(again.kind).toBe('check')
    if (again.kind === 'check') {
      expect(again.duplicate?.text).toBe('90')
      expect(again.duplicate?.labName).toBe(MANUAL_LAB)
    }
    // Another day is not a duplicate.
    expect(addManual(store, input({ valueText: '90', collectedAt: '2025-05-05' }), false).kind).toBe('saved')
  })

  it('keeps result words for qualitative tests', () => {
    const out = addManual(store, input({ testId: 'urine-protein', valueText: 'Negative', unit: null, refText: null }), false)
    expect(out.kind).toBe('saved')
    if (out.kind === 'saved') expect(store.getResult(out.resultId)!.qualitative).toBe('Negative')
  })

  it('refuses what it cannot read, with one plain sentence', () => {
    const cases: [Partial<ManualResultInput>, RegExp][] = [
      [{ testId: 'not-a-test' }, /Choose a test/],
      [{ collectedAt: '2999-01-01' }, /future/],
      [{ collectedAt: '04/05/2025' }, /such as 2025-05-04/],
      [{ valueText: '' }, /Type the result/],
      [{ valueText: 'high-ish' }, /Type a number/],
      [{ valueText: '6,800' }, /could mean 6800 or 6.8\b/],
      [{ unit: null }, /Choose the unit/],
      [{ refText: 'normal' }, /lab range/],
      [{ profileId: 'nobody' }, /profile/]
    ]
    for (const [extra, msg] of cases) {
      const out = addManual(store, input(extra), true)
      expect(out.kind, JSON.stringify(extra)).toBe('invalid')
      if (out.kind === 'invalid') expect(out.message).toMatch(msg)
    }
    expect(addManual(store, null, false).kind).toBe('invalid')
    expect(store.confirmedResults(profile.id)).toHaveLength(0)
  })

  it('accepts a collection time', () => {
    expect(validCollectedAt('2025-05-04T07:55')).toBe('2025-05-04T07:55')
    expect(validCollectedAt('2025-05-04T25:00')).toBeNull()
    expect(validCollectedAt('2025-02-30')).toBeNull()
  })
})

describe('review view: Stage 2 reading fields', () => {
  it('printed PDF text: read by text, never read once', () => {
    expect(readingOf(undefined, 'not_needed')).toEqual({ readBy: ['text'], readOnce: false, otherReading: null, confidence: null })
  })

  it('OCR alone is read once while the AI check has not run or failed, not once it is done', () => {
    const ocr = { readBy: ['ocr' as const], readOnce: false, otherReading: null, confidence: 0.62 }
    expect(readingOf(ocr, 'not_run').readOnce).toBe(true)
    expect(readingOf(ocr, 'failed').readOnce).toBe(true)
    expect(readingOf(ocr, 'running').readOnce).toBe(true)
    expect(readingOf(ocr, 'done').readOnce).toBe(false)
    expect(readingOf(ocr, 'not_run').confidence).toBe(0.62)
    const both = { readBy: ['ocr' as const, 'vision' as const], readOnce: false, otherReading: { reader: 'vision' as const, fields: { value: '5,9' } }, confidence: 0.9 }
    expect(readingOf(both, 'done')).toMatchObject({ readOnce: false, otherReading: { reader: 'vision', fields: { value: '5,9' } } })
  })

  it('fills pages, aiCheck and reading fields, meaning errors first', () => {
    const reportId = store.createReport({ profileId: profile.id, labName: 'Cedar Lab', collectedAt: '2025-05-04', pages: 2, status: 'pending_review', sourceKind: 'scan' })
    const disagree: ReviewIssue = { field: 'value', kind: 'readers_disagree', severity: 'meaning', message: 'OCR read 59, AI read 5,9.' }
    const base = { reportId, testId: 'glucose-fasting', unit: 'mmol/L', status: 'pending' as const }
    const clear = store.addResult({ ...base, position: 0, reportedName: 'Glucose', reportedText: '5.1', value: 5.1 })
    const split = store.addResult({
      ...base,
      position: 1,
      reportedName: 'Glucose',
      reportedText: '59',
      value: 59,
      review: { section: null, labelAlt: null, printedUnit: 'mmol/L', printedRef: null, printedFlag: null, issues: [disagree], fieldBoxes: {}, candidates: [], box: null }
    })
    store.setResultReading(clear, { readBy: ['ocr'], readOnce: true, otherReading: null, confidence: 0.8 })
    store.setResultReading(split, { readBy: ['ocr', 'vision'], readOnce: false, otherReading: { reader: 'vision', fields: { value: '5,9' } }, confidence: 0.4 })
    store.setAiCheck(reportId, 'failed', 'The AI check could not reach the service.')
    const v = getReview(store, reportId)
    expect(v.aiCheck).toEqual({ state: 'failed', message: 'The AI check could not reach the service.' })
    expect(v.rows.map((r) => r.resultId)).toEqual([split, clear])
    expect(v.rows[0].otherReading?.fields.value).toBe('5,9')
    expect(v.rows[1].readOnce).toBe(true)
    expect(Array.isArray(v.pages)).toBe(true)
  })
})

describe('addManualReport (a paper report copied by hand)', () => {
  const line = (testId: string, valueText: string, unit: string | null, refText: string | null = null, markedRight = false): ManualReportLine => ({
    testId,
    valueText,
    unit,
    refText,
    markedRight
  })
  function report(lines: ManualReportLine[], extra: Partial<ManualReportInput> = {}): ManualReportInput {
    return { profileId: profile.id, collectedAt: '2025-05-04', labName: 'Cedar Lab, Jounieh', fasting: true, lines, ...extra }
  }
  const reportsNow = (): number => store.listReports(profile.id).length
  /** "It's right" as the screen sends it: the concerns shown by a check first, approved for the marked lines. */
  function approve(input: ManualReportInput): ManualReportInput {
    const checked = addManualReport(store, input, false)
    if (checked.kind !== 'checked') return input
    return { ...input, lines: input.lines.map((l, i) => (l.markedRight ? { ...l, approvedMessages: checked.lines[i].messages } : l)) }
  }

  it('checks every line without saving when confirmed=false, empty lines left out', () => {
    const out = addManualReport(store, report([line('cholesterol-total', '196', 'mg/dL', '< 200'), line('ldl', '1180', 'mg/dL', '< 130'), line('hdl', '', 'mg/dL')]), false)
    expect(out.kind).toBe('checked')
    if (out.kind !== 'checked') return
    expect(out.lines.map((l) => l.state)).toEqual(['ok', 'check', 'empty'])
    expect(out.lines[1].messages.join(' ')).toMatch(/decimal point/)
    expect(out.ready).toBe(false)
    expect(reportsNow()).toBe(0)
  })

  it('ready lines are still not saved on confirmed=false', () => {
    const out = addManualReport(store, report([line('cholesterol-total', '196', 'mg/dL')]), false)
    expect(out).toMatchObject({ kind: 'checked', ready: true })
    expect(reportsNow()).toBe(0)
  })

  it('refuses to save while a flagged line is not marked right', () => {
    const out = addManualReport(store, report([line('cholesterol-total', '196', 'mg/dL'), line('ldl', '1180', 'mg/dL')]), true)
    expect(out).toMatchObject({ kind: 'checked', ready: false })
    expect(reportsNow()).toBe(0)
  })

  it('saves ONE confirmed manual report with every typed line once flagged lines are marked right', () => {
    const out = addManualReport(
      store,
      approve(report([line('cholesterol-total', '196', 'mg/dL', '< 200'), line('ldl', '1180', 'mg/dL', '< 130', true), line('hdl', ' 4,6 ', 'mg/dL', '> 40'), line('triglycerides', '', 'mg/dL')])),
      true
    )
    expect(out.kind).toBe('saved')
    if (out.kind !== 'saved') return
    expect(out.resultIds).toHaveLength(3)
    const reports = store.listReports(profile.id)
    expect(reports).toHaveLength(1)
    const rep = store.getReport(out.reportId)!
    expect(rep.status).toBe('confirmed')
    expect(rep.sourceKind).toBe('manual')
    expect(rep.labName).toBe('Cedar Lab, Jounieh')
    expect(rep.fasting).toBe(true)
    expect(rep.collectedAt).toBe('2025-05-04')
    const rows = store.listReportResults(out.reportId)
    expect(rows.map((r) => [r.testId, r.reportedText, r.status])).toEqual([
      ['cholesterol-total', '196', 'confirmed'],
      ['ldl', '1180', 'confirmed'],
      ['hdl', '4,6', 'confirmed']
    ])
    expect(rows[2].value).toBe(4.6)
  })

  it('an invalid line blocks saving and says why; an unreadable or ambiguous value is never guessed', () => {
    const out = addManualReport(store, report([line('glucose-fasting', 'abc', 'mg/dL'), line('wbc', '6,800', '10*3/uL'), line('tsh', '2.1', null)]), true)
    expect(out.kind).toBe('checked')
    if (out.kind !== 'checked') return
    expect(out.lines.map((l) => l.state)).toEqual(['invalid', 'invalid', 'invalid'])
    expect(out.lines[2].messages[0]).toMatch(/unit/)
    expect(reportsNow()).toBe(0)
  })

  it('a test listed twice is refused on the later line', () => {
    const out = addManualReport(store, report([line('hdl', '44', 'mg/dL'), line('hdl', '45', 'mg/dL')]), false)
    expect(out.kind === 'checked' && out.lines.map((l) => l.state)).toEqual(['ok', 'invalid'])
  })

  it('a repeat of a saved result is a check, saved only when marked right', () => {
    expect(addManualReport(store, report([line('hdl', '44', 'mg/dL')]), true).kind).toBe('saved')
    const again = addManualReport(store, report([line('hdl', '44', 'mg/dL')]), true)
    expect(again.kind).toBe('checked')
    if (again.kind === 'checked') expect(again.lines[0].duplicate).not.toBeNull()
    expect(addManualReport(store, approve(report([line('hdl', '44', 'mg/dL', null, true)])), true).kind).toBe('saved')
  })

  it('"It\'s right" covers only the concerns shown: none sent, or a new one after a change, asks again', () => {
    // Marked right with no concerns approved (an old or stale mark): not saved.
    expect(addManualReport(store, report([line('ldl', '1180', 'mg/dL', '< 130', true)]), true)).toMatchObject({ kind: 'checked', ready: false })
    // Approved for one value; the unit then changed to one with a different concern: not saved.
    const first = approve(report([line('ldl', '1180', 'mg/dL', '< 130', true)]))
    const changed = { ...first, lines: [{ ...first.lines[0], unit: 'IU/L' }] }
    const out = addManualReport(store, changed, true)
    expect(out).toMatchObject({ kind: 'checked', ready: false })
    expect(reportsNow()).toBe(0)
    // The same concerns as approved: saved.
    expect(addManualReport(store, first, true).kind).toBe('saved')
  })

  it('report-level problems: date, profile, no typed lines, lab name length, fasting type', () => {
    expect(addManualReport(store, report([line('hdl', '44', 'mg/dL')], { collectedAt: '2999-01-01' }), false).kind).toBe('invalid')
    expect(addManualReport(store, report([line('hdl', '44', 'mg/dL')], { profileId: 'nobody' }), false).kind).toBe('invalid')
    expect(addManualReport(store, report([line('hdl', '44', 'mg/dL')], { labName: 'x'.repeat(200) }), false).kind).toBe('invalid')
    expect(addManualReport(store, { ...report([]), fasting: 'yes' }, false).kind).toBe('invalid')
    expect(addManualReport(store, { ...report([]), lines: 'nope' }, false).kind).toBe('invalid')
    expect(addManualReport(store, report([line('hdl', '', 'mg/dL')]), true)).toMatchObject({ kind: 'checked', ready: false })
    expect(addManualReport(store, null, true).kind).toBe('invalid')
    expect(reportsNow()).toBe(0)
  })

  it('no lab name falls back to "Entered by hand"; fasting not printed is kept as unknown', () => {
    const out = addManualReport(store, report([line('hdl', '44', 'mg/dL')], { labName: '  ', fasting: null }), true)
    if (out.kind !== 'saved') throw new Error('expected saved')
    const rep = store.getReport(out.reportId)!
    expect(rep.labName).toBe(MANUAL_LAB)
    expect(rep.fasting).toBeNull()
  })
})
