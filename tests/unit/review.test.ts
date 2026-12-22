import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { CATALOGUE } from '../../src/main/db/catalogue'
import { type NewResult, Store } from '../../src/main/db/store'
import {
  acceptRows,
  answerDate,
  confirmReport,
  correctRow,
  discardReport,
  getReview,
  namesMatch
} from '../../src/main/services/review'
import type { Profile, ReviewIssue } from '../../src/shared/types'
import { answerDuplicate } from '../../src/main/services/duplicates'
import { fmtValue } from '../../src/core/format'
import { readTypedNumber, readTypedRange } from '../../src/core/parse'

const parseTypedValue = (t: string, dc: boolean | null = null) => readTypedNumber(t, dc)
const parseRangeText = (t: string, dc: boolean | null = null) => readTypedRange(t, dc)

const root = join(process.cwd(), '.test-data')
let store: Store
let dir: string
let profile: Profile

beforeEach(() => {
  mkdirSync(root, { recursive: true })
  dir = mkdtempSync(join(root, 'review-'))
  store = Store.open(dir)
  store.seedCatalogue(CATALOGUE)
  profile = store.createProfile({ name: 'Rami Haddad', dateOfBirth: '1984-03-12', sex: 'male' })
})

afterEach(() => {
  store.close()
  rmSync(dir, { recursive: true, force: true })
})

const missingDecimal: ReviewIssue = { field: 'value', kind: 'missing_decimal', severity: 'meaning', message: '08 may be 0.8.' }
const unknownUnit: ReviewIssue = { field: 'unit', kind: 'unknown_unit', severity: 'check', message: 'Unit not known.' }

function row(reportId: string, position: number, name: string, text: string, extra: Partial<NewResult> = {}, issues: ReviewIssue[] = []): string {
  const value = Number(text.replace(',', '.').replace(/^[<>]/, ''))
  return store.addResult({
    reportId,
    testId: null,
    position,
    reportedName: name,
    reportedText: text,
    value: Number.isFinite(value) ? value : null,
    status: 'pending',
    ...extra,
    review: {
      section: 'Biochemistry',
      labelAlt: null,
      printedUnit: (extra.unit as string | undefined) ?? null,
      printedRef: (extra.refText as string | undefined) ?? null,
      printedFlag: null,
      issues,
      fieldBoxes: {},
      candidates: [{ testId: 'tsh', name: 'TSH' }],
      box: { page: 1, x: 0.1, y: 0.2 + position * 0.03, w: 0.8, h: 0.02 }
    }
  })
}

function pendingReport(extra: { layoutKey?: string; withFile?: boolean } = {}): { reportId: string; ids: string[] } {
  let sourceFileId: string | null = null
  if (extra.withFile) {
    writeFileSync(join(store.filesDir, 'r.pdf'), '%PDF-1.7 test')
    sourceFileId = store.addSourceFile({ profileId: profile.id, sha256: 'abc', storedPath: 'r.pdf', mime: 'application/pdf', originalName: 'report.pdf' })
  }
  const reportId = store.createReport({
    profileId: profile.id,
    sourceFileId,
    labName: 'Qadisha Ridge Laboratories',
    collectedAt: '2025-02-14T08:10',
    status: 'pending_review',
    sourceKind: 'pdf',
    layoutKey: extra.layoutKey ?? null,
    extract: { language: 'en', printedPatient: { name: 'Rami Haddad', dateOfBirth: '12/03/1984', dobIso: '1984-03-12', dobCandidates: [], sex: 'male' }, comments: [], amended: false, previousRows: [] }
  })
  const ids = [
    row(reportId, 0, 'Glucose (fasting)', '98', { testId: 'glucose-fasting', unit: 'mg/dL', refText: '70 - 100', refLow: 70, refHigh: 100 }),
    row(reportId, 1, 'TSH', '08', { testId: 'tsh', unit: 'mIU/L', refText: '0.27 - 4.20', refLow: 0.27, refHigh: 4.2 }, [missingDecimal]),
    row(reportId, 2, 'Odd test', '5', { unit: 'blips' }, [unknownUnit])
  ]
  return { reportId, ids }
}

describe('typed text', () => {
  it('reads values the way they are typed', () => {
    expect(parseTypedValue('0.08')).toEqual({ value: 0.08, comparator: null, decimals: 2 })
    expect(parseTypedValue('<0.01')).toEqual({ value: 0.01, comparator: '<', decimals: 2 })
    expect(parseTypedValue('≥ 5,60')).toEqual({ value: 5.6, comparator: '>=', decimals: 2 })
    expect(parseTypedValue('7 800')).toEqual({ value: 7800, comparator: null, decimals: 0 })
    expect(parseTypedValue('0.8.1')).toBeNull()
    expect(parseTypedValue('abc')).toBeNull()
    expect(parseTypedValue('')).toBeNull()
  })

  it('reads ranges and keeps the text', () => {
    expect(parseRangeText('3.5 - 5.0')).toEqual({ text: '3.5 - 5.0', low: 3.5, high: 5 })
    expect(parseRangeText('3,9 à 5,8')).toEqual({ text: '3,9 à 5,8', low: 3.9, high: 5.8 })
    expect(parseRangeText('< 200')).toEqual({ text: '< 200', low: null, high: 200 })
    expect(parseRangeText('> 40')).toEqual({ text: '> 40', low: 40, high: null })
    expect(parseRangeText('5 - 3')).toBeNull()
    expect(parseRangeText('normal')).toBeNull()
  })

  it('matches names despite titles, capitals, accents and initials', () => {
    expect(namesMatch('Rami Haddad', 'M. Rami HADDAD')).toBe(true)
    expect(namesMatch('Karim H.', 'Karim Haddad')).toBe(true)
    expect(namesMatch('Hélène Aoun', 'HELENE AOUN')).toBe(true)
    expect(namesMatch('Rami Haddad', 'Nour Haddad')).toBe(false)
  })
})

describe('review view', () => {
  it('puts meaning errors first, then checks, then clear rows; shows printed text and boxes', () => {
    const { reportId, ids } = pendingReport({ withFile: true })
    const v = getReview(store, reportId)
    expect(v.rows.map((r) => r.resultId)).toEqual([ids[1], ids[2], ids[0]])
    expect(v.rows[0]).toMatchObject({ reportedText: '08', section: 'Biochemistry', testName: 'TSH', box: { page: 1 }, accepted: false, corrected: [] })
    expect(v.report).toMatchObject({ fileName: 'report.pdf', labName: 'Qadisha Ridge Laboratories' })
    expect(v.patientWarning).toBeNull()
    expect(v.blockers).toEqual(['3 rows still need checking. Accept or correct each one.'])
  })

  it('confirm is blocked until every row is accepted or corrected, then confirms and outdates AI', () => {
    const { reportId, ids } = pendingReport()
    expect(() => confirmReport(store, reportId, { patientConfirmed: false })).toThrow(/3 rows still need checking/)
    acceptRows(store, reportId, [ids[0], ids[2]])
    correctRow(store, { resultId: ids[1], field: 'value', value: '0.8' })
    store.saveAiOutput({ profileId: profile.id, kind: 'report_summary', text: 'x', model: 'm', input: {}, evidence: [] })
    expect(getReview(store, reportId).blockers).toEqual([])
    expect(confirmReport(store, reportId, { patientConfirmed: false })).toEqual({ confirmed: 3 })
    expect(store.getReport(reportId)?.status).toBe('confirmed')
    expect(store.confirmedResults(profile.id)).toHaveLength(3)
    expect(store.latestAiOutput(profile.id, 'report_summary')?.outdated).toBe(true)
    expect(confirmReport(store, reportId, { patientConfirmed: false })).toEqual({ confirmed: 0 }) // no change
  })

  it('accept rejects rows from another report', () => {
    const a = pendingReport()
    const b = pendingReport()
    expect(() => acceptRows(store, a.reportId, [b.ids[0]])).toThrow(/not part of this report/)
    expect(() => acceptRows(store, a.reportId, 'x' as unknown as string[])).toThrow()
  })
})

describe('corrections', () => {
  it('a value correction keeps the printed text, logs history and re-checks the row', () => {
    const { reportId, ids } = pendingReport()
    const v = correctRow(store, { resultId: ids[1], field: 'value', value: '0.80', reason: 'decimal lost' })
    const r = v.rows.find((x) => x.resultId === ids[1])!
    expect(r).toMatchObject({ reportedText: '08', measure: { value: 0.8, decimals: 2 }, corrected: ['value'], issues: [] })
    expect(store.getResult(ids[1])?.reportedText).toBe('08')
    expect(store.listCorrections(ids[1])).toMatchObject([{ field: 'value', oldValue: '8', newValue: '0.8', reason: 'decimal lost' }])

    // The one plausibility table (core): 9800 mg/dL glucose is 980 with a lost decimal point; 98000.5 is just impossible.
    const bad = correctRow(store, { resultId: ids[0], field: 'value', value: '9800' })
    expect(bad.rows[0].issues.map((i) => i.kind)).toEqual(['missing_decimal'])
    const worse = correctRow(store, { resultId: ids[0], field: 'value', value: '98000.5' })
    expect(worse.rows[0].issues.map((i) => i.kind)).toEqual(['implausible'])
    expect(() => correctRow(store, { resultId: ids[0], field: 'value', value: 'lots' })).toThrow(/Type a number/)
  })

  it('a bound typed with a comparator is stored bounded', () => {
    const { reportId, ids } = pendingReport()
    const v = correctRow(store, { resultId: ids[1], field: 'value', value: '<0.01' })
    expect(v.rows.find((x) => x.resultId === ids[1])!.measure).toEqual({ value: 0.01, comparator: '<', unit: 'mIU/L', decimals: 2 })
    void reportId
  })

  it('unit, range and flag corrections', () => {
    const { ids } = pendingReport()
    let v = correctRow(store, { resultId: ids[2], field: 'unit', value: 'mg/dl' })
    let r = v.rows.find((x) => x.resultId === ids[2])!
    expect(r.measure?.unit).toBe('mg/dL')
    expect(r.printedUnit).toBe('blips') // printed unit kept
    expect(r.issues.some((i) => i.kind === 'unknown_unit')).toBe(false)

    v = correctRow(store, { resultId: ids[0], field: 'ref', value: '70 - 99' })
    r = v.rows.find((x) => x.resultId === ids[0])!
    expect(r.ref).toEqual({ text: '70 - 99', low: 70, high: 99 })
    expect(r.printedRef).toBe('70 - 100')
    expect(r.corrected).toEqual(['ref'])
    expect(() => correctRow(store, { resultId: ids[0], field: 'ref', value: 'wide' })).toThrow(/Type a range/)

    v = correctRow(store, { resultId: ids[0], field: 'labFlag', value: 'H' })
    expect(v.rows.find((x) => x.resultId === ids[0])!.corrected).toEqual(['ref', 'labFlag'])
    expect(store.getResult(ids[0])?.labFlag).toBe('H')
    correctRow(store, { resultId: ids[0], field: 'labFlag', value: '' })
    expect(store.getResult(ids[0])?.labFlag).toBeNull()
  })

  it('a test correction saves an alias for that lab only, from the final test, at confirm', () => {
    const { reportId, ids } = pendingReport()
    correctRow(store, { resultId: ids[2], field: 'test', value: 'tsh' }) // wrong pick first
    const v = correctRow(store, { resultId: ids[2], field: 'test', value: 'ferritin' })
    expect(v.rows.find((x) => x.resultId === ids[2])).toMatchObject({ testId: 'ferritin', testName: 'Ferritin', corrected: ['test'] })
    expect(store.listLabAliases()).toEqual([]) // nothing learned before confirm
    expect(() => correctRow(store, { resultId: ids[2], field: 'test', value: 'no-such-test' })).toThrow(/Choose a test/)
    // The unit "blips" is still unknown: correcting the test does not clear that check (audit A18), so it is accepted.
    acceptRows(store, reportId, [ids[0], ids[1], ids[2]])
    confirmReport(store, reportId, {})
    expect(store.listLabAliases()).toEqual([{ text: 'Odd test', testId: 'ferritin', labName: 'Qadisha Ridge Laboratories' }])

    // A later report with the same text replaces the older alias instead of sitting behind it.
    const b = pendingReport()
    correctRow(store, { resultId: b.ids[2], field: 'test', value: 'iron' })
    acceptRows(store, b.reportId, [b.ids[0], b.ids[1], b.ids[2]])
    // The same rows on the same day and time are possible duplicates (Stage 2): Ali keeps both.
    for (const q of getReview(store, b.reportId).duplicates) answerDuplicate(store, b.reportId, q.resultId, 'keep_both')
    confirmReport(store, b.reportId, {})
    expect(store.listLabAliases()).toEqual([{ text: 'Odd test', testId: 'iron', labName: 'Qadisha Ridge Laboratories' }])
  })

  it('a discarded report teaches no alias; a bare "Glucose" is never learned as fasting', () => {
    const a = pendingReport()
    correctRow(store, { resultId: a.ids[2], field: 'test', value: 'ferritin' })
    discardReport(store, a.reportId)
    expect(store.listLabAliases()).toEqual([])

    const b = pendingReport()
    const bare = row(b.reportId, 3, 'Glucose', '92', { unit: 'mg/dL' })
    correctRow(store, { resultId: bare, field: 'test', value: 'glucose-fasting' })
    acceptRows(store, b.reportId, b.ids)
    confirmReport(store, b.reportId, {})
    expect(store.listLabAliases()).toEqual([])
  })

  it('a row with an unresolved meaning issue still blocks confirm after another field is corrected', () => {
    const { reportId, ids } = pendingReport()
    acceptRows(store, reportId, [ids[0], ids[2]])
    correctRow(store, { resultId: ids[1], field: 'ref', value: '0.3 - 4.0' }) // only the range: the decimal issue stays
    expect(getReview(store, reportId).blockers).toEqual(['1 row still needs checking. Accept or correct each one.'])
    expect(() => confirmReport(store, reportId, {})).toThrow(/still needs checking/)
    correctRow(store, { resultId: ids[1], field: 'value', value: '0.8' })
    expect(getReview(store, reportId).blockers).toEqual([])
  })

  it('a unit corrected to % on an absolute count is asked about, and correcting it back clears the question', () => {
    const { reportId, ids } = pendingReport()
    acceptRows(store, reportId, ids)
    const id = row(reportId, 3, 'Lymphocytes', '1.9', { testId: 'lymphocytes-abs', unit: '10*3/uL', refText: '1.0 - 4.0', refLow: 1, refHigh: 4 })
    const get = (v: ReturnType<typeof getReview>) => v.rows.find((r) => r.resultId === id)!
    let v = correctRow(store, { resultId: id, field: 'unit', value: '%' })
    expect(get(v).issues.map((i) => [i.field, i.kind, i.severity])).toContainEqual(['test', 'unknown_test', 'meaning'])
    expect(() => confirmReport(store, reportId, {})).toThrow(/checking/)
    v = correctRow(store, { resultId: id, field: 'unit', value: '10*3/uL' })
    expect(get(v).issues).toEqual([])
    // A row already accepted is asked about too, never confirmed with the question hidden.
    acceptRows(store, reportId, [id])
    v = correctRow(store, { resultId: id, field: 'unit', value: '%' })
    expect(get(v).accepted).toBe(false)
    expect(() => confirmReport(store, reportId, {})).toThrow(/checking/)
  })

  it('a unit correction keeps the other questions about which test a row is', () => {
    const { reportId } = pendingReport()
    const asked: ReviewIssue = { field: 'test', kind: 'unknown_test', severity: 'check', message: "The label does not say fasting or random; HealthLine chose fasting from the report's fasting note. Check it." }
    const between: ReviewIssue = { field: 'test', kind: 'adjacent_row', severity: 'meaning', message: 'This label sits between two rows; check that it belongs to this value.' }
    const id = row(reportId, 3, 'Glucose', '5.4', { testId: 'glucose-fasting', unit: 'mg/dL' }, [asked, between])
    const v = correctRow(store, { resultId: id, field: 'unit', value: 'mmol/L' })
    expect(v.rows.find((r) => r.resultId === id)!.issues.map((i) => i.message)).toEqual(expect.arrayContaining([asked.message, between.message]))
  })

  it('typed numbers follow the report decimal style; an ambiguous "6,800" is refused', () => {
    expect(parseTypedValue('6,800', false)).toEqual({ value: 6800, comparator: null, decimals: 0 })
    expect(parseTypedValue('6,8', true)).toEqual({ value: 6.8, comparator: null, decimals: 1 })
    expect(parseRangeText('4,000 - 11,000', false)).toEqual({ text: '4,000 - 11,000', low: 4000, high: 11000 })
    // Typed, "150.000" on a decimal-comma report could be 150000 (as printed) or 150 (as HealthLine shows numbers): asked (audit A1).
    expect(parseRangeText('150.000 - 400.000', true)).toEqual({ error: '"150.000" could mean 150000 or 150. Type it without the point, or with a comma.' })
    expect(parseRangeText('4 000 - 11 000')).toEqual({ text: '4 000 - 11 000', low: 4000, high: 11000 })

    const { reportId, ids } = pendingReport() // no decimal style recorded
    expect(() => correctRow(store, { resultId: ids[0], field: 'value', value: '6,800' })).toThrow(/could mean 6800 or 6.8/)
    expect(() => correctRow(store, { resultId: ids[0], field: 'ref', value: '4,000 - 11,000' })).toThrow(/could mean/)
    const pointReport = store.createReport({
      profileId: profile.id,
      sourceFileId: null,
      labName: 'Qadisha Ridge Laboratories',
      collectedAt: '2025-02-15T08:10',
      status: 'pending_review',
      sourceKind: 'pdf',
      extract: { language: 'en', printedPatient: { name: null, dateOfBirth: null, dobIso: null, dobCandidates: [], sex: null }, comments: [], amended: false, decimalComma: false, previousRows: [] }
    })
    const wbc = row(pointReport, 0, 'WBC', '6,800', { testId: 'wbc', unit: '/uL', value: 6800 })
    correctRow(store, { resultId: wbc, field: 'value', value: '7,100' })
    expect(store.getResult(wbc)).toMatchObject({ value: 7100, valueDecimals: 0 })
    correctRow(store, { resultId: wbc, field: 'ref', value: '4,000 - 11,000' })
    expect(store.getResult(wbc)).toMatchObject({ refLow: 4000, refHigh: 11000 })
    void reportId
  })

  it('a correction on a row without review state keeps the printed unit as printed', () => {
    const reportId = store.createReport({ profileId: profile.id, sourceFileId: null, labName: 'Lab', collectedAt: '2025-02-14T08:10', status: 'pending_review', sourceKind: 'pdf' })
    const id = store.addResult({ reportId, testId: 'glucose-fasting', position: 0, reportedName: 'Glucose', reportedText: '98', value: 98, unit: 'mg/dl', refText: '70 - 100', refLow: 70, refHigh: 100, status: 'pending' })
    const v = correctRow(store, { resultId: id, field: 'unit', value: 'mmol/L' })
    expect(v.rows[0]).toMatchObject({ printedUnit: 'mg/dl', printedRef: '70 - 100' })
    expect(v.rows[0].measure?.unit).toBe('mmol/L')
  })

  it('rejects malformed corrections', () => {
    const { ids } = pendingReport()
    expect(() => correctRow(store, null)).toThrow()
    expect(() => correctRow(store, { resultId: ids[0], field: 'reportedText', value: 'x' })).toThrow(/cannot be corrected/)
    expect(() => correctRow(store, { resultId: ids[0], field: 'value', value: 5 })).toThrow(/must be text/)
    expect(() => correctRow(store, { resultId: 'nope', field: 'value', value: '1' })).toThrow(/no longer/)
  })
})

describe('dates and patient', () => {
  it('answers a date question and learns the layout date format', () => {
    const { reportId } = pendingReport({ layoutKey: 'T3' })
    store.saveDateQuestion(reportId, {
      field: 'collectedAt',
      printed: '04/05/2025 à 07h55',
      options: [
        { iso: '2025-05-04', label: '4 May 2025' },
        { iso: '2025-04-05', label: '5 April 2025' }
      ],
      answer: null
    })
    expect(getReview(store, reportId).blockers[0]).toMatch(/Choose the collection date/)
    expect(() => answerDate(store, reportId, 'reportDate', '2025-05-04')).toThrow(/no date question/)
    expect(() => answerDate(store, reportId, 'when', '2025-05-04')).toThrow()
    const v = answerDate(store, reportId, 'collectedAt', '2025-04-05')
    expect(v.dateQuestions[0].answer).toBe('2025-04-05')
    expect(v.report.collectedAt).toBe('2025-04-05T07:55')
    expect(store.getLabLayout('T3')?.dateFormat).toBe('mdy')
  })

  it('answering one date answers the report\'s other date the same way', () => {
    const { reportId } = pendingReport({ layoutKey: 'T3' })
    const opts = [
      { iso: '2025-05-04', label: '4 May 2025' },
      { iso: '2025-04-05', label: '5 April 2025' }
    ]
    store.saveDateQuestion(reportId, { field: 'collectedAt', printed: '04/05/2025 à 07h55', options: opts, answer: null })
    store.saveDateQuestion(reportId, { field: 'reportDate', printed: '04/05/2025 à 12h30', options: opts, answer: null })
    const v = answerDate(store, reportId, 'collectedAt', '2025-05-04')
    expect(v.dateQuestions.map((d) => d.answer)).toEqual(['2025-05-04', '2025-05-04'])
    expect(v.blockers.filter((b) => /date/.test(b))).toEqual([])
  })

  it('a different printed patient needs patientConfirmed', () => {
    const { reportId, ids } = pendingReport()
    store.db
      .prepare('UPDATE reports SET extract_json = ? WHERE id = ?')
      .run(JSON.stringify({ language: 'en', printedPatient: { name: 'Rami Haddad', dateOfBirth: null, dobIso: null, dobCandidates: [], sex: 'female' }, comments: [], amended: false, previousRows: [] }), reportId)
    const v = getReview(store, reportId)
    expect(v.patientWarning).toMatch(/the sex printed on it does not match/)
    acceptRows(store, reportId, ids)
    expect(() => confirmReport(store, reportId, {})).toThrow(/may not be/)
    expect(confirmReport(store, reportId, { patientConfirmed: true }).confirmed).toBe(3)
  })
})

describe('discard', () => {
  it('removes a pending report, its results and its stored file', () => {
    const { reportId, ids } = pendingReport({ withFile: true })
    const fileId = store.getReport(reportId)!.sourceFileId!
    discardReport(store, reportId)
    expect(store.getReport(reportId)).toBeNull()
    expect(store.getResult(ids[0])).toBeNull()
    expect(store.getSourceFile(fileId)).toBeNull()
    expect(existsSync(join(store.filesDir, 'r.pdf'))).toBe(false)
  })

  it('a discard the database refuses keeps the report and its page pictures; one that works removes them', () => {
    const { reportId } = pendingReport({ withFile: true })
    writeFileSync(join(store.filesDir, 'page-1.png'), 'picture')
    store.saveReportPage({ reportId, page: 1, view: 'image', reader: 'ocr', imageId: 'img-1', imagePath: 'page-1.png', failed: null, readingJson: null })
    store.db.exec("CREATE TRIGGER boom BEFORE DELETE ON reports BEGIN SELECT RAISE(ABORT, 'disk'); END")
    expect(() => discardReport(store, reportId)).toThrow(/disk/)
    expect(store.getReport(reportId)).toBeTruthy()
    expect(existsSync(join(store.filesDir, 'page-1.png'))).toBe(true)
    expect(existsSync(join(store.filesDir, 'r.pdf'))).toBe(true)
    store.db.exec('DROP TRIGGER boom')
    discardReport(store, reportId)
    expect(existsSync(join(store.filesDir, 'page-1.png'))).toBe(false)
    expect(existsSync(join(store.filesDir, 'r.pdf'))).toBe(false)
  })

  it('refuses to discard a confirmed report', () => {
    const { reportId, ids } = pendingReport()
    acceptRows(store, reportId, ids)
    confirmReport(store, reportId, { patientConfirmed: false })
    expect(() => discardReport(store, reportId)).toThrow(/Only a report still waiting/)
  })
})

describe('corrections on a decimal-comma report (audit A1)', () => {
  function commaReport(status: 'pending_review' | 'confirmed' = 'pending_review'): { reportId: string; tsh: string } {
    const reportId = store.createReport({
      profileId: profile.id,
      sourceFileId: null,
      labName: 'Laboratoire Zeitoun',
      collectedAt: '2025-03-02T08:00',
      status,
      sourceKind: 'pdf',
      extract: { language: 'fr', printedPatient: { name: null, dateOfBirth: null, dobIso: null, dobCandidates: [], sex: null }, comments: [], amended: false, decimalComma: true, previousRows: [] }
    })
    const tsh = row(reportId, 0, 'TSH', '1,250', { testId: 'tsh', unit: 'mUI/L', value: 1.25, valueDecimals: 3, refText: '0,270 - 4,200', refLow: 0.27, refHigh: 4.2 })
    if (status === 'confirmed') store.db.prepare("UPDATE results SET status = 'confirmed' WHERE id = ?").run(tsh)
    return { reportId, tsh }
  }

  it('pressing Enter on the value Review shows changes nothing', () => {
    const { reportId, tsh } = commaReport()
    const shown = fmtValue(getReview(store, reportId).rows[0].measure!)
    expect(shown).toBe('1.250')
    const v = correctRow(store, { resultId: tsh, field: 'value', value: shown })
    expect(store.getResult(tsh)?.value).toBe(1.25)
    expect(v.rows[0].corrected).toEqual([])
  })

  it('also on a confirmed report, and with a comparator shown as ≤', () => {
    const { reportId, tsh } = commaReport('confirmed')
    store.db.prepare("UPDATE results SET comparator = '<=' WHERE id = ?").run(tsh)
    const shown = fmtValue(getReview(store, reportId).rows[0].measure!).replace('≤', '<=')
    correctRow(store, { resultId: tsh, field: 'value', value: shown })
    expect(store.getResult(tsh)).toMatchObject({ value: 1.25, comparator: '<=' })
  })

  it('reads a typed point as a decimal point and asks about a number that could be thousands', () => {
    const { tsh } = commaReport()
    correctRow(store, { resultId: tsh, field: 'value', value: '0.125' })
    expect(store.getResult(tsh)?.value).toBe(0.125)
    expect(() => correctRow(store, { resultId: tsh, field: 'value', value: '1.300' })).toThrow(/"1.300" could mean 1300 or 1.3/)
    correctRow(store, { resultId: tsh, field: 'value', value: '1,3' })
    expect(store.getResult(tsh)?.value).toBe(1.3)
  })
})
