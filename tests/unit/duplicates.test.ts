// Possible duplicates (BUILD.md §2 Integrity, §8 "two genuine blood draws"), read from the real tune samples t09a/t09b.
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { CATALOGUE } from '../../src/main/db/catalogue'
import { Store } from '../../src/main/db/store'
import { extractPdf } from '../../src/main/extract'
import type { ExtractedReport } from '../../src/main/extract/types'
import { answerDuplicate, findDuplicates, sameMeasure, timeOf } from '../../src/main/services/duplicates'
import { importFiles } from '../../src/main/services/import'
import { acceptRows, answerDate, confirmReport, correctRow, getReview } from '../../src/main/services/review'
import type { ImportFile, Profile } from '../../src/shared/types'

const sample = (name: string): Uint8Array => new Uint8Array(readFileSync(join(process.cwd(), 'samples', 'tune', name)))
const file = (name: string, bytes: Uint8Array = sample(name)): ImportFile => ({ name, bytes: bytes.slice().buffer as ArrayBuffer })
const read = (name: string): Promise<ExtractedReport> => extractPdf(sample(name), { catalogue: CATALOGUE })
const realReader = (b: Uint8Array, o: Parameters<typeof extractPdf>[1]) => extractPdf(b, o)

const root = join(process.cwd(), '.test-data')
let store: Store
let dir: string
let rami: Profile

beforeEach(() => {
  mkdirSync(root, { recursive: true })
  dir = mkdtempSync(join(root, 'dup-'))
  store = Store.open(dir)
  store.seedCatalogue(CATALOGUE)
  rami = store.createProfile({ name: 'Rami Haddad', dateOfBirth: '1984-03-12', sex: 'male' })
})

afterEach(() => {
  store.close()
  rmSync(dir, { recursive: true, force: true })
})

/** Settles what the reader asks (dates as d/m/y, a bare "Glucose" as fasting) and accepts every row. */
function settle(reportId: string): void {
  for (const q of getReview(store, reportId).dateQuestions) {
    if (q.answer) continue
    const dmy = q.options.find((o) => o.iso.slice(8, 10) === q.printed.slice(0, 2)) ?? q.options[0]
    answerDate(store, reportId, q.field, dmy.iso)
  }
  for (const r of getReview(store, reportId).rows) if (!r.testId && r.reportedName.toLowerCase().startsWith('glucose')) correctRow(store, { resultId: r.resultId, field: 'test', value: 'glucose-fasting' })
  acceptRows(store, reportId, getReview(store, reportId).rows.map((r) => r.resultId))
}

async function importOne(f: ImportFile, extract = realReader): Promise<string> {
  const [o] = await importFiles(store, rami.id, [f], { extract })
  if (o.kind !== 'imported') throw new Error(`expected imported, got ${o.kind}`)
  settle(o.reportId)
  return o.reportId
}

const glucose = () => store.confirmedResults(rami.id, 'glucose-fasting').map((g) => [g.collectedAt, g.value])

describe('possible duplicates', () => {
  it('two genuine same-day draws (t09a 07:40, t09b 16:15, different accessions) are both kept and never block', async () => {
    const a = await importOne(file('t09a-qadisha-en-sameday-am.pdf'))
    confirmReport(store, a, {})
    const b = await importOne(file('t09b-qadisha-en-sameday-pm.pdf'))
    const v = getReview(store, b)
    expect(v.duplicates).toHaveLength(1)
    const q = v.duplicates[0]
    expect(q.existing).toMatchObject({ reportId: a, labName: 'Qadisha Ridge Laboratories', text: '112' })
    expect(q.reason).toMatch(/collected at 16:15, not 07:40/)
    expect(q.reason).toMatch(/different accession number/)
    expect(q.reason).toMatch(/probably a separate draw/)
    expect(q.answer).toBe('keep_both')
    expect(v.blockers).toEqual([])
    expect(store.getReport(b)!.pendingNote).toMatch(/possible duplicate/i)
    confirmReport(store, b, {})
    expect(glucose()).toEqual([
      ['2025-12-01T07:40', 112],
      ['2025-12-01T16:15', 112]
    ])
    // Ali never answered (keep both was the default), so the confirmed report shows no question.
    expect(getReview(store, b).duplicates).toEqual([])
  })

  it('Ali may still leave a separate draw out: the row stays in its report, never in confirmed results', async () => {
    const a = await importOne(file('t09a-qadisha-en-sameday-am.pdf'))
    confirmReport(store, a, {})
    const b = await importOne(file('t09b-qadisha-en-sameday-pm.pdf'))
    const q = getReview(store, b).duplicates[0]
    const v = answerDuplicate(store, b, q.resultId, 'skip_new')
    expect(v.duplicates[0].answer).toBe('skip_new')
    confirmReport(store, b, {})
    expect(glucose()).toEqual([['2025-12-01T07:40', 112]])
    expect(store.listReportResults(b).find((r) => r.id === q.resultId)).toMatchObject({ reportedText: '112', status: 'pending' })
    expect(getReview(store, b).duplicates).toEqual([expect.objectContaining({ resultId: q.resultId, answer: 'skip_new' })])
  })

  it('a "skip new" answer is forgotten when the row is corrected, so the row is never left out silently (A5)', async () => {
    const a = await importOne(file('t09a-qadisha-en-sameday-am.pdf'))
    confirmReport(store, a, {})
    const b = await importOne(file('t09b-qadisha-en-sameday-pm.pdf'))
    const q = getReview(store, b).duplicates[0]
    answerDuplicate(store, b, q.resultId, 'skip_new')
    // Ali then sees the value was misread and corrects it: it no longer matches the confirmed result.
    correctRow(store, { resultId: q.resultId, field: 'value', value: '121' })
    expect(getReview(store, b).duplicates).toEqual([])
    expect(store.duplicateAnswers(b).size).toBe(0)
    confirmReport(store, b, {})
    expect(glucose()).toEqual([
      ['2025-12-01T07:40', 112],
      ['2025-12-01T16:15', 121]
    ])
  })

  it('a corrected row that still matches is asked about again; unrelated corrections keep the answer (A5)', async () => {
    const a = await importOne(file('t09a-qadisha-en-sameday-am.pdf'))
    confirmReport(store, a, {})
    const b = await importOne(file('t09b-qadisha-en-sameday-pm.pdf'))
    const q = getReview(store, b).duplicates[0]
    answerDuplicate(store, b, q.resultId, 'skip_new')
    store.correctResult(q.resultId, 'note', 'checked')
    expect(getReview(store, b).duplicates[0].answer).toBe('skip_new')
    store.correctResult(q.resultId, 'unit', 'mg/dL')
    // The unit was already mg/dL: nothing changed, the answer stays.
    expect(getReview(store, b).duplicates[0].answer).toBe('skip_new')
    store.correctResult(q.resultId, 'value', 113)
    store.correctResult(q.resultId, 'value', 112)
    // Back to the same value: the question is asked again (a separate draw defaults to keep both).
    expect(store.duplicateAnswers(b).size).toBe(0)
    expect(getReview(store, b).duplicates[0].answer).toBe('keep_both')
  })

  it('a "skip new" answer is forgotten when the report\'s collection date changes (A5)', async () => {
    const a = await importOne(file('t09a-qadisha-en-sameday-am.pdf'))
    confirmReport(store, a, {})
    const b = await importOne(file('t09b-qadisha-en-sameday-pm.pdf'))
    const q = getReview(store, b).duplicates[0]
    answerDuplicate(store, b, q.resultId, 'skip_new')
    store.setReportDate(b, 'collectedAt', '2025-01-12T16:15')
    expect(getReview(store, b).duplicates).toEqual([])
    expect(store.duplicateAnswers(b).size).toBe(0)
    confirmReport(store, b, {})
    expect(glucose()).toEqual([
      ['2025-01-12T16:15', 112],
      ['2025-12-01T07:40', 112]
    ])
    // The same through a header read again (Retry recovered the header page).
    const c = await importOne(file('t09a-copy.pdf', new TextEncoder().encode('%PDF-1.7 a third copy')), async () => {
      const r = await read('t09b-qadisha-en-sameday-pm.pdf')
      r.accession = 'QR-OTHER-1'
      return r
    })
    const qc = getReview(store, c).duplicates.find((d) => d.existing.reportId === a)!
    answerDuplicate(store, c, qc.resultId, 'skip_new')
    store.updateReportHeader(c, { collectedAt: '2025-12-02T16:15' })
    expect(store.duplicateAnswers(c).size).toBe(0)
  })

  it('same accession and time (the t09a draw read again, one row reprinted differently): asks, blocks, never merges', async () => {
    const a = await importOne(file('t09a-qadisha-en-sameday-am.pdf'))
    confirmReport(store, a, {})
    const again = await read('t09a-qadisha-en-sameday-am.pdf')
    const creat = again.rows.find((r) => r.reportedName.startsWith('Creatinine'))!
    creat.reportedText = '1.10'
    creat.value = 1.1
    const reader = async () => structuredClone(again)
    const b = await importOne(file('t09a-copy.pdf', new TextEncoder().encode('%PDF-1.7 another copy')), reader)

    const v = getReview(store, b)
    expect(v.duplicates).toHaveLength(1)
    expect(v.duplicates[0].answer).toBeNull()
    expect(v.duplicates[0].reason).toMatch(/same accession number and the same collection time/)
    expect(v.blockers).toEqual(['One row may repeat a result already in HealthLine. Choose to keep both or leave the new one out.'])
    expect(() => confirmReport(store, b, {})).toThrow(/may repeat a result/)

    answerDuplicate(store, b, v.duplicates[0].resultId, 'keep_both')
    expect(getReview(store, b).blockers).toEqual([])
    confirmReport(store, b, {})
    expect(glucose()).toHaveLength(2) // both kept: nothing merged
    expect(store.listReports(rami.id)).toHaveLength(2)
  })

  it('answerDuplicate checks its input', async () => {
    const a = await importOne(file('t09a-qadisha-en-sameday-am.pdf'))
    expect(() => answerDuplicate(store, a, store.listReportResults(a)[0].id, 'keep_both')).toThrow(/no duplicate question/)
    expect(() => answerDuplicate(store, a, 'x', 'merge')).toThrow(/keep_both or skip_new/)
    confirmReport(store, a, {})
    expect(() => answerDuplicate(store, a, 'x', 'keep_both')).toThrow(/before the report is confirmed/)
    expect(findDuplicates(store, rami.id, 'missing')).toEqual([])
  })
})

describe('matching rules', () => {
  it('reads the printed time and compares values across units', () => {
    expect(timeOf('2025-12-01T16:15')).toBe('16:15')
    expect(timeOf('2025-12-01')).toBeNull()
    const mg = { value: 101, comparator: null, unit: 'mg/dL', qualitative: null, valueDecimals: 0 }
    const mmol = { value: 5.6, comparator: null, unit: 'mmol/L', qualitative: null, valueDecimals: 1 }
    expect(sameMeasure('glucose-fasting', mg, mmol)).toBe(true)
    expect(sameMeasure('glucose-fasting', { ...mg, value: 110 }, mmol)).toBe(false)
    expect(sameMeasure('glucose-fasting', { ...mg, comparator: '<' }, mg)).toBe(false)
    expect(sameMeasure('hba1c', { value: null, comparator: null, unit: null, qualitative: 'Negative' }, { value: null, comparator: null, unit: null, qualitative: 'negative', valueDecimals: null })).toBe(true)
  })
})

describe('answers about the existing result (Codex review of 1.1.0)', () => {
  it('a "skip new" answer is forgotten when the existing result it was compared with is corrected', async () => {
    const a = await importOne(file('t09a-qadisha-en-sameday-am.pdf'))
    confirmReport(store, a, {})
    const b = await importOne(file('t09b-qadisha-en-sameday-pm.pdf'))
    const q = getReview(store, b).duplicates[0]
    answerDuplicate(store, b, q.resultId, 'skip_new')
    const existing = store.duplicateAnswers(b).get(q.resultId)!.existingResultId
    // Ali corrects the earlier, confirmed result: the two no longer match, so the question goes away.
    store.correctResult(existing, 'value', 130)
    expect(getReview(store, b).duplicates).toEqual([])
    expect(store.duplicateAnswers(b).size).toBe(0)
    confirmReport(store, b, {})
    expect(glucose()).toEqual([
      ['2025-12-01T07:40', 130],
      ['2025-12-01T16:15', 112]
    ])
  })

  it('a "skip new" answer is forgotten when the existing result\'s report gets another collection date', async () => {
    const a = await importOne(file('t09a-qadisha-en-sameday-am.pdf'))
    confirmReport(store, a, {})
    const b = await importOne(file('t09b-qadisha-en-sameday-pm.pdf'))
    const q = getReview(store, b).duplicates[0]
    answerDuplicate(store, b, q.resultId, 'skip_new')
    store.setReportDate(a, 'collectedAt', '2025-01-12T07:40')
    expect(store.duplicateAnswers(b).size).toBe(0)
    confirmReport(store, b, {})
    expect(glucose()).toHaveLength(2)
  })
})
