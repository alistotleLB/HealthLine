// Import service and the BUILD.md section 8 regression cases that apply to text PDFs.
// The PDF reader is replaced by a stand-in built from the synthetic truth files (samples/truth), so these tests
// check what the import, review and history services do with a reading, not the reading itself.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CATALOGUE } from '../../src/main/db/catalogue'
import { Store } from '../../src/main/db/store'
import { ExtractError, type ExtractedReport, type ExtractedRow } from '../../src/main/extract/types'
import { buildTestHistory } from '../../src/main/services/history'
import { importFiles, resolveDate } from '../../src/main/services/import'
import { acceptRows, answerDate, confirmReport, correctRow, getReview } from '../../src/main/services/review'
import { deleteReport } from '../../src/main/services/delete-report'
import type { ImportFile, Profile } from '../../src/shared/types'

// ---------- stand-in reader ----------

const TEST_IDS: Record<string, string> = {
  'Glucose (fasting)': 'glucose-fasting',
  Glucose: 'glucose-fasting',
  'Glycémie à jeun': 'glucose-fasting',
  Creatinine: 'creatinine',
  Créatinine: 'creatinine',
  Hemoglobin: 'haemoglobin',
  Ferritin: 'ferritin',
  Ferritine: 'ferritin',
  TSH: 'tsh',
  '25-OH Vitamin D': 'vitamin-d'
}

interface TruthRow { page?: number; section: string | null; label: string; current: boolean; value: string; comparator: string | null; number: number | null; unit: string | null; reference: string | null; flag: string | null }

function swapDayMonth(iso: string): string {
  const [y, m, d] = iso.split('-')
  return `${y}-${d}-${m}`
}

function rangeOf(text: string | null): { low: number | null; high: number | null } {
  if (!text) return { low: null, high: null }
  const n = (s: string): number => Number(s.replace(',', '.'))
  let m = /^(\d+(?:[.,]\d+)?)\s*-\s*(\d+(?:[.,]\d+)?)$/.exec(text)
  if (m) return { low: n(m[1]), high: n(m[2]) }
  m = /^<\s*(\d+(?:[.,]\d+)?)$/.exec(text)
  if (m) return { low: null, high: n(m[1]) }
  m = /^>\s*(\d+(?:[.,]\d+)?)$/.exec(text)
  if (m) return { low: n(m[1]), high: null }
  return { low: null, high: null }
}

function reading(id: string, edit?: (rows: TruthRow[]) => TruthRow[]): ExtractedReport {
  const j = JSON.parse(readFileSync(join(process.cwd(), 'samples', 'truth', `${id}.json`), 'utf8'))
  const rows: TruthRow[] = edit ? edit(j.rows) : j.rows
  const iso = `${j.collection.date}T${j.collection.time}`
  return {
    kind: 'text-pdf',
    language: j.language,
    pageCount: j.pageCount,
    layoutKey: j.layout,
    labName: j.lab.name,
    labLocation: null,
    accession: j.accession,
    amended: Boolean(j.amended),
    patient: { name: j.patient.printedName ?? j.patient.name, dateOfBirth: { printed: j.patient.dob, iso: j.patient.dob, candidates: [] }, sex: j.patient.sex === 'F' ? 'female' : 'male' },
    collected: j.ambiguousDate
      ? { printed: j.collection.printed, iso: null, candidates: [j.collection.date, swapDayMonth(j.collection.date)] }
      : { printed: j.collection.printed, iso, candidates: [] },
    reported: { printed: j.report.printed, iso: j.ambiguousDate ? null : `${j.report.date}T${j.report.time}`, candidates: j.ambiguousDate ? [j.report.date, swapDayMonth(j.report.date)] : [] },
    fasting: null,
    comments: j.comments,
    rows: rows.map(
      (r, i): ExtractedRow => ({
        position: i,
        section: r.section,
        reportedName: r.label,
        labelAlt: null,
        reportedText: r.value,
        value: r.number,
        comparator: r.comparator as ExtractedRow['comparator'],
        decimals: /[.,](\d+)$/.exec(r.value)?.[1].length ?? 0,
        qualitative: r.number === null ? r.value : null,
        unit: r.unit,
        refText: r.reference,
        ...((): { refLow: number | null; refHigh: number | null } => {
          const x = rangeOf(r.reference)
          return { refLow: x.low, refHigh: x.high }
        })(),
        labFlag: r.flag,
        current: r.current,
        testId: TEST_IDS[r.label] ?? null,
        candidates: [],
        box: { page: r.page ?? 1, x: 0.08, y: 0.2 + i * 0.03, w: 0.84, h: 0.025 },
        fieldBoxes: { value: { page: r.page ?? 1, x: 0.5, y: 0.2 + i * 0.03, w: 0.1, h: 0.025 } },
        issues: []
      })
    )
  }
}

const pdf = (name: string): ImportFile => {
  const buf = readFileSync(join(process.cwd(), 'samples', 'tune', name))
  return { name, bytes: buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer }
}

/** A distinct "PDF" (unique bytes) for readings that have no sample file of their own. */
const fakePdf = (name: string): ImportFile => ({ name, bytes: new TextEncoder().encode(`%PDF-1.7 synthetic ${name}`).buffer as ArrayBuffer })

/** A reader stand-in that answers by file name. */
function readerFor(map: Record<string, ExtractedReport | Error>) {
  const names = Object.keys(map)
  return vi.fn(async (bytes: Uint8Array) => {
    const text = Buffer.from(bytes).toString('latin1')
    const key = names.find((n) => text.includes(n)) ?? names.find((n) => bytesOf(n)?.equals(Buffer.from(bytes)))
    if (!key) throw new Error('unknown file')
    const v = map[key]
    if (v instanceof Error) throw v
    return structuredClone(v)
  })
}

const sampleCache = new Map<string, Buffer | null>()
function bytesOf(name: string): Buffer | null {
  if (!sampleCache.has(name)) {
    const p = join(process.cwd(), 'samples', 'tune', name)
    sampleCache.set(name, existsSync(p) ? readFileSync(p) : null)
  }
  return sampleCache.get(name) ?? null
}

// ---------- store per test ----------

const root = join(process.cwd(), '.test-data')
let store: Store
let dir: string
let rami: Profile

beforeEach(() => {
  mkdirSync(root, { recursive: true })
  dir = mkdtempSync(join(root, 'import-'))
  store = Store.open(dir)
  store.seedCatalogue(CATALOGUE)
  rami = store.createProfile({ name: 'Rami Haddad', dateOfBirth: '1984-03-12', sex: 'male' })
})

afterEach(() => {
  store.close()
  rmSync(dir, { recursive: true, force: true })
})

function acceptAll(reportId: string): void {
  const v = getReview(store, reportId)
  acceptRows(store, reportId, v.rows.map((r) => r.resultId))
}

async function importConfirmed(file: ImportFile, extract: ReturnType<typeof readerFor>, opts: { answer?: string; patientConfirmed?: boolean } = {}): Promise<string> {
  const [o] = await importFiles(store, rami.id, [file], { extract })
  if (o.kind !== 'imported') throw new Error(`expected imported, got ${o.kind}: ${'message' in o ? o.message : ''}`)
  if (opts.answer) answerDate(store, o.reportId, 'collectedAt', opts.answer)
  for (const q of getReview(store, o.reportId).dateQuestions) if (!q.answer) answerDate(store, o.reportId, q.field, q.options[0].iso)
  acceptAll(o.reportId)
  confirmReport(store, o.reportId, { patientConfirmed: opts.patientConfirmed ?? false })
  return o.reportId
}

// ---------- tests ----------

describe('import', () => {
  it('imports a text PDF as a pending report, keeps the original unchanged and printed text as printed', async () => {
    const extract = readerFor({ 't01-qadisha-en-text.pdf': reading('t01-qadisha-en-text') })
    const file = pdf('t01-qadisha-en-text.pdf')
    const [o] = await importFiles(store, rami.id, [file], { extract })
    expect(o).toMatchObject({ kind: 'imported', fileName: 't01-qadisha-en-text.pdf', rows: 13 })
    if (o.kind !== 'imported') return
    const report = store.getReport(o.reportId)!
    expect(report).toMatchObject({ status: 'pending_review', labName: 'Qadisha Ridge Laboratories', collectedAt: '2025-02-14T08:10', accession: 'QR-25-00731', sourceKind: 'pdf' })
    const stored = readdirSync(join(dir, 'files'))
    expect(stored).toHaveLength(1)
    expect(readFileSync(join(dir, 'files', stored[0])).equals(Buffer.from(file.bytes))).toBe(true)
    const results = store.listReportResults(o.reportId)
    expect(results.every((r) => r.status === 'pending')).toBe(true)
    const tsh = results.find((r) => r.reportedName === 'TSH')!
    expect(tsh).toMatchObject({ reportedText: '2.14', value: 2.14, unit: 'u[IU]/mL' })
    expect(tsh.review?.printedUnit).toBe('µIU/mL')
    expect(tsh.review?.box).toMatchObject({ page: 1 })
    // Nothing pending feeds charts.
    expect(store.confirmedResults(rami.id)).toHaveLength(0)
  })

  it('blocks an identical re-import into the same profile, but not into another profile', async () => {
    const extract = readerFor({ 't01-qadisha-en-text.pdf': reading('t01-qadisha-en-text') })
    const reportId = await importConfirmed(pdf('t01-qadisha-en-text.pdf'), extract)
    const [again] = await importFiles(store, rami.id, [pdf('t01-qadisha-en-text.pdf')], { extract })
    expect(again).toMatchObject({ kind: 'duplicate_file', fileName: 't01-qadisha-en-text.pdf', existingReportId: reportId })
    expect('message' in again && again.message).toMatch(/already in HealthLine: Qadisha Ridge Laboratories/)
    expect(store.listReports(rami.id)).toHaveLength(1)
    expect(store.confirmedResults(rami.id)).toHaveLength(13)

    const nour = store.createProfile({ name: 'Nour Haddad', dateOfBirth: '1987-09-25', sex: 'female' })
    const [other] = await importFiles(store, nour.id, [pdf('t01-qadisha-en-text.pdf')], { extract })
    expect(other.kind).toBe('imported')
  })

  it('images go to the page reader, other files are not reports, and one failure never undoes the others', async () => {
    const png = { name: 'photo.png', bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]).buffer as ArrayBuffer }
    const txt = { name: 'notes.txt', bytes: new TextEncoder().encode('hello').buffer as ArrayBuffer }
    const extract = readerFor({
      't01-qadisha-en-text.pdf': reading('t01-qadisha-en-text'),
      'scan.pdf': new ExtractError('This PDF has only images of pages.', 'unsupported'),
      'broken.pdf': new Error('boom')
    })
    const readDocument = vi.fn(async () => {
      throw new ExtractError('This image could not be opened.', 'failed')
    })
    const out = await importFiles(store, rami.id, [png, fakePdf('scan.pdf'), txt, pdf('t01-qadisha-en-text.pdf'), fakePdf('broken.pdf'), { name: 'x', bytes: 5 as unknown as ArrayBuffer }], { extract, readDocument })
    expect(out.map((o) => o.kind)).toEqual(['failed', 'unsupported', 'unsupported', 'imported', 'failed', 'failed'])
    expect(readDocument).toHaveBeenCalledTimes(1)
    expect(out[0]).toMatchObject({ message: 'This image could not be opened.', retryable: false })
    expect(out[2]).toMatchObject({ message: expect.stringContaining('PDF, JPG, PNG or HEIC') })
    expect(out[4]).toMatchObject({ retryable: true })
    expect(store.listReports(rami.id)).toHaveLength(1)
    // The imported report's original, and broken.pdf's kept copy for Retry.
    expect(readdirSync(join(dir, 'files'))).toHaveLength(2)
  })

  it('a Previous column value is context only, never a second result (t10)', async () => {
    const extract = readerFor({ 't10-hillside-en-family.pdf': reading('t10-hillside-en-family') })
    const [o] = await importFiles(store, rami.id, [pdf('t10-hillside-en-family.pdf')], { extract })
    if (o.kind !== 'imported') throw new Error('expected imported')
    expect(o.rows).toBe(4)
    const results = store.listReportResults(o.reportId)
    expect(results.map((r) => r.reportedText)).toEqual(['12.1', '23', '3.10', '27'])
    expect(store.getReport(o.reportId)!.extract?.previousRows.map((r) => r.reportedText)).toEqual(['11.8', '19', '2.85'])
  })

  it('warns about a family member report (t10) and needs an explicit yes to confirm', async () => {
    const extract = readerFor({ 't10-hillside-en-family.pdf': reading('t10-hillside-en-family') })
    const [o] = await importFiles(store, rami.id, [pdf('t10-hillside-en-family.pdf')], { extract })
    if (o.kind !== 'imported') throw new Error('expected imported')
    const v = getReview(store, o.reportId)
    expect(v.printedPatient).toEqual({ name: 'Nour Haddad', dateOfBirth: '1987-09-25', sex: 'female' })
    expect(v.patientWarning).toMatch(/may not be Rami Haddad's: the name, date of birth and sex printed on it do not match/)
    acceptAll(o.reportId)
    expect(() => confirmReport(store, o.reportId, { patientConfirmed: false })).toThrow(/may not be Rami Haddad's/)
    expect(store.confirmedResults(rami.id)).toHaveLength(0)
    expect(confirmReport(store, o.reportId, { patientConfirmed: true })).toEqual({ confirmed: 4 })

    // The main profile's own report gives no warning (title and capitals ignored: "M. Rami HADDAD").
    const own = readerFor({ 't04-zeitoun-fr-text-si.pdf': reading('t04-zeitoun-fr-text-si') })
    const [o2] = await importFiles(store, rami.id, [pdf('t04-zeitoun-fr-text-si.pdf')], { extract: own })
    if (o2.kind !== 'imported') throw new Error('expected imported')
    expect(getReview(store, o2.reportId).patientWarning).toBeNull()
  })

  it('two genuine same-day draws with the same value are both kept (t09a, t09b)', async () => {
    const extract = readerFor({ 't09a-qadisha-en-sameday-am.pdf': reading('t09a-qadisha-en-sameday-am'), 't09b-qadisha-en-sameday-pm.pdf': reading('t09b-qadisha-en-sameday-pm') })
    await importConfirmed(pdf('t09a-qadisha-en-sameday-am.pdf'), extract)
    const [o] = await importFiles(store, rami.id, [pdf('t09b-qadisha-en-sameday-pm.pdf')], { extract })
    if (o.kind !== 'imported') throw new Error('expected imported')
    expect(store.getReport(o.reportId)!.pendingNote).toMatch(/possible duplicate/i)
    acceptAll(o.reportId)
    confirmReport(store, o.reportId, { patientConfirmed: false })
    const glucose = store.confirmedResults(rami.id, 'glucose-fasting')
    expect(glucose.map((g) => [g.collectedAt, g.value])).toEqual([
      ['2025-12-01T07:40', 112],
      ['2025-12-01T16:15', 112]
    ])
    expect(buildTestHistory(store, rami.id, 'glucose-fasting').points).toHaveLength(2)
  })

  it('a correction 0.8 -> 0.08 updates history and outdates AI; a later report printing 0.8 still imports as 0.8', async () => {
    const withTsh = (text: string) => (rows: TruthRow[]) => rows.map((r) => (r.label === 'TSH' ? { ...r, value: text, number: Number(text) } : r))
    const first = reading('t01-qadisha-en-text', withTsh('0.8'))
    const later = reading('t01-qadisha-en-text', withTsh('0.8'))
    later.collected = { printed: '14/08/2025 08:00', iso: '2025-08-14T08:00', candidates: [] }
    const extract = readerFor({ 'first.pdf': first, 'later.pdf': later })

    const reportId = await importConfirmed(fakePdf('first.pdf'), extract)
    store.saveAiOutput({ profileId: rami.id, reportId, kind: 'report_summary', text: 'TSH 0.8.', model: 'stand-in', input: {}, evidence: [] })
    const tshId = store.listReportResults(reportId).find((r) => r.reportedName === 'TSH')!.id

    const v = correctRow(store, { resultId: tshId, field: 'value', value: '0.08', reason: 'Misread decimal' })
    const row = v.rows.find((r) => r.resultId === tshId)!
    expect(row).toMatchObject({ reportedText: '0.8', measure: { value: 0.08, decimals: 2 }, corrected: ['value'] })
    expect(store.latestAiOutput(rami.id, 'report_summary', reportId)?.outdated).toBe(true)
    expect(store.listCorrections(tshId).map((c) => [c.field, c.oldValue, c.newValue])).toEqual([['value', '0.8', '0.08']])

    const h1 = buildTestHistory(store, rami.id, 'tsh')
    expect(h1.points.map((p) => [p.measure?.value, p.corrected, p.original.text])).toEqual([[0.08, true, '0.8']])

    const [o] = await importFiles(store, rami.id, [fakePdf('later.pdf')], { extract })
    if (o.kind !== 'imported') throw new Error('expected imported')
    const laterTsh = store.listReportResults(o.reportId).find((r) => r.reportedName === 'TSH')!
    expect(laterTsh.value).toBe(0.8)
    expect(store.listCorrections(laterTsh.id)).toHaveLength(0)
  })

  it('glucose in mg/dL (t01) and mmol/L (t04) make one series; both originals stay inspectable', async () => {
    const extract = readerFor({ 't01-qadisha-en-text.pdf': reading('t01-qadisha-en-text'), 't04-zeitoun-fr-text-si.pdf': reading('t04-zeitoun-fr-text-si') })
    const r1 = await importConfirmed(pdf('t01-qadisha-en-text.pdf'), extract)
    const r4 = await importConfirmed(pdf('t04-zeitoun-fr-text-si.pdf'), extract, { answer: '2025-05-04' })
    expect(store.getReport(r4)!.collectedAt).toBe('2025-05-04T07:55')

    const h = buildTestHistory(store, rami.id, 'glucose-fasting')
    expect(h.displayUnit).toBe('mg/dL')
    expect(h.unitChoices).toEqual(expect.arrayContaining(['mg/dL', 'mmol/L']))
    expect(h.excluded).toEqual([])
    expect(h.points.map((p) => [p.reportId, p.measure?.value, p.measure?.unit, p.conversion?.ruleId ?? null])).toEqual([
      [r1, 98, 'mg/dL', null],
      [r4, 101, 'mg/dL', 'glucose-mw']
    ])
    const si = h.points[1]
    expect(si.original).toEqual({ text: '5,6', unit: 'mmol/L', refText: '3,9 - 5,8' })
    expect(si.ref).toMatchObject({ low: 70, high: 104 }) // 3,9 - 5,8 mmol/L at the precision printed
    expect(si.sourceFileId).toBe(store.getReport(r4)!.sourceFileId)
    expect(si.box).toMatchObject({ page: 1 })
  })
})

describe('dates', () => {
  it('an ambiguous date becomes a question, and the answer is remembered for that layout', async () => {
    const extract = readerFor({ 't04-zeitoun-fr-text-si.pdf': reading('t04-zeitoun-fr-text-si'), 'z2.pdf': { ...reading('t04-zeitoun-fr-text-si'), accession: 'Z2-OTHER' } })
    const [o] = await importFiles(store, rami.id, [pdf('t04-zeitoun-fr-text-si.pdf')], { extract })
    if (o.kind !== 'imported') throw new Error('expected imported')
    const v = getReview(store, o.reportId)
    expect(v.dateQuestions[0]).toEqual({
      field: 'collectedAt',
      printed: '04/05/2025 à 07h55',
      options: [
        { iso: '2025-05-04', label: '4 May 2025' },
        { iso: '2025-04-05', label: '5 April 2025' }
      ],
      answer: null
    })
    expect(v.blockers[0]).toMatch(/Choose the collection date/)
    expect(() => answerDate(store, o.reportId, 'collectedAt', '2099-06-01')).toThrow(/not after today/)
    // A question saved by an older version may still offer a date after today: picking it is refused too (Codex review).
    const q = store.listDateQuestions(o.reportId).find((x) => x.field === 'collectedAt')!
    store.saveDateQuestion(o.reportId, { ...q, options: [...q.options, { iso: '2099-06-01', label: '1 June 2099' }] })
    expect(() => answerDate(store, o.reportId, 'collectedAt', '2099-06-01')).toThrow(/not after today/)
    answerDate(store, o.reportId, 'collectedAt', '2025-05-04')
    expect(store.getLabLayout('T3')?.dateFormat).toBe('dmy')

    // A later report from the same layout is read the same way without asking.
    const [o2] = await importFiles(store, rami.id, [fakePdf('z2.pdf')], { extract })
    if (o2.kind !== 'imported') throw new Error('expected imported')
    const v2 = getReview(store, o2.reportId)
    expect(v2.dateQuestions).toEqual([])
    expect(v2.report.collectedAt).toBe('2025-05-04T07:55')
    expect(v2.report.reportDate).toBe('2025-05-04T12:30')
  })

  it('resolveDate keeps a clear date and uses one candidate directly', () => {
    expect(resolveDate({ printed: '14/02/2025', iso: '2025-02-14', candidates: [] }, 'collectedAt', null)).toEqual({ iso: '2025-02-14', question: null })
    expect(resolveDate({ printed: '13/02/2025 08:00', iso: null, candidates: ['2025-02-13'] }, 'collectedAt', null).iso).toBe('2025-02-13T08:00')
    expect(resolveDate({ printed: '04/05/2025', iso: null, candidates: ['2025-05-04', '2025-04-05'] }, 'collectedAt', { layoutKey: 'k', labName: null, dateFormat: 'mdy' }).iso).toBe('2025-04-05')
  })

  // Audit A9: a misread year must not make a report "Latest" without a question.
  it('a date after today becomes a question with a date box, never a saved date (A9)', () => {
    const today = '2026-12-13'
    const future = resolveDate({ printed: '06/10/2062', iso: '2062-10-06', candidates: [] }, 'collectedAt', null, today)
    expect(future).toEqual({ iso: null, question: { field: 'collectedAt', printed: '06/10/2062', options: [], answer: null } })
    expect(resolveDate({ printed: '13/12/2026', iso: '2026-12-13', candidates: [] }, 'collectedAt', null, today).iso).toBe('2026-12-13')
    expect(resolveDate({ printed: '01/12/2027', iso: null, candidates: ['2027-12-01'] }, 'reportDate', null, today).question?.options).toEqual([])
    // Of two readings, only the ones not after today are offered.
    const two = resolveDate({ printed: '12/11/2026', iso: null, candidates: ['2026-11-12', '2026-12-11'] }, 'collectedAt', null, '2026-11-20')
    expect(two.question?.options.map((o) => o.iso)).toEqual(['2026-11-12'])
  })

  it('a report collected after today waits for a typed date before it can be confirmed (A9)', async () => {
    const r = reading('t01-qadisha-en-text')
    const extract = readerFor({ 'future.pdf': { ...r, collected: { printed: '06/10/2062 08:10', iso: '2062-10-06T08:10', candidates: [] } } })
    const [o] = await importFiles(store, rami.id, [fakePdf('future.pdf')], { extract })
    if (o.kind !== 'imported') throw new Error('expected imported')
    const v = getReview(store, o.reportId)
    expect(v.dateQuestions).toEqual([{ field: 'collectedAt', printed: '06/10/2062 08:10', options: [], answer: null }])
    expect(v.report.collectedAt.slice(0, 4)).not.toBe('2062')
    expect(v.blockers.some((b) => /collection date/.test(b))).toBe(true)
    expect(() => answerDate(store, o.reportId, 'collectedAt', '2062-10-06')).toThrow(/not after today/)
    expect(() => answerDate(store, o.reportId, 'collectedAt', '2026-02-30')).toThrow(/real date/)
    const after = answerDate(store, o.reportId, 'collectedAt', '2025-10-06')
    expect(after.report.collectedAt).toBe('2025-10-06T08:10')
    expect(after.blockers.some((b) => /collection date/.test(b))).toBe(false)
  })

  // Audit A19: with no collection date printed, the report date is offered, not used silently.
  it('a report with no collection date asks, offering the report date first (A19)', async () => {
    const r = reading('t01-qadisha-en-text')
    const extract = readerFor({ 'nodate.pdf': { ...r, collected: null } })
    const [o] = await importFiles(store, rami.id, [fakePdf('nodate.pdf')], { extract })
    if (o.kind !== 'imported') throw new Error('expected imported')
    const v = getReview(store, o.reportId)
    const reportDay = v.report.reportDate!.slice(0, 10)
    expect(v.dateQuestions).toEqual([{ field: 'collectedAt', printed: '', options: [{ iso: reportDay, label: expect.any(String) }], answer: null }])
    expect(v.blockers.some((b) => /collection date/.test(b))).toBe(true)
    // The report date in one click, or another date typed in the box.
    expect(answerDate(store, o.reportId, 'collectedAt', reportDay).report.collectedAt).toBe(reportDay)
    expect(answerDate(store, o.reportId, 'collectedAt', '2025-01-02').report.collectedAt).toBe('2025-01-02')
  })
})

describe('deleting a confirmed report (A27)', () => {
  it('removes its results, pages and stored file in one go, after which the same file imports again', async () => {
    const extract = readerFor({ 't01-qadisha-en-text.pdf': reading('t01-qadisha-en-text') })
    const id = await importConfirmed(pdf('t01-qadisha-en-text.pdf'), extract)
    expect(store.confirmedResults(rami.id).length).toBeGreaterThan(0)
    const stored = store.getSourceFile(store.getReport(id)!.sourceFileId!)!.storedPath
    expect(existsSync(join(store.filesDir, stored))).toBe(true)
    const [again] = await importFiles(store, rami.id, [pdf('t01-qadisha-en-text.pdf')], { extract })
    expect(again.kind).toBe('duplicate_file')

    deleteReport(store, id)
    expect(store.getReport(id)).toBeNull()
    expect(store.confirmedResults(rami.id)).toHaveLength(0)
    expect(store.listReportPages(id)).toHaveLength(0)
    expect(existsSync(join(store.filesDir, stored))).toBe(false)
    const [back] = await importFiles(store, rami.id, [pdf('t01-qadisha-en-text.pdf')], { extract })
    expect(back.kind).toBe('imported')
  })

  it('removes saved AI explanations of the report, so later backups no longer hold its values (Codex review)', async () => {
    const extract = readerFor({ 't01-qadisha-en-text.pdf': reading('t01-qadisha-en-text') })
    const id = await importConfirmed(pdf('t01-qadisha-en-text.pdf'), extract)
    store.saveAiOutput({ profileId: rami.id, reportId: id, kind: 'report_summary', text: 'Explained.', model: 'stand-in', input: { v: 112 }, evidence: [] })
    expect(store.db.prepare('SELECT COUNT(*) AS n FROM ai_outputs WHERE report_id = ?').get(id)).toEqual({ n: 1 })
    deleteReport(store, id)
    expect(store.db.prepare('SELECT COUNT(*) AS n FROM ai_outputs').get()).toEqual({ n: 0 })
  })

  it('refuses a report still waiting for review (that one is discarded) with a plain message', async () => {
    const extract = readerFor({ 't01-qadisha-en-text.pdf': reading('t01-qadisha-en-text') })
    const [o] = await importFiles(store, rami.id, [pdf('t01-qadisha-en-text.pdf')], { extract })
    if (o.kind !== 'imported') throw new Error('expected imported')
    expect(() => deleteReport(store, o.reportId)).toThrow('Only a report already in your records can be deleted. Use Discard report instead.')
    expect(() => deleteReport(store, 'nope')).toThrow('That report is not in HealthLine.')
  })
})
