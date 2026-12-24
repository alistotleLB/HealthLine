// Audit of 1.4.0 (December 2026): ways wrong data could get into the record, findings A4 to A9, A12, A27 to A39 and A80.
// Page and table readers are small fakes; everything after them is the real import, Review and store.
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { parseDate, parseNumber } from '../../src/core/parse'
import { ocrCheck } from '../../src/main/ai/ocr-check'
import type { AiModelProvider } from '../../src/main/ai/types'
import { rowsToExtracted, type VisionRow } from '../../src/main/ai/vision-rows'
import { CATALOGUE } from '../../src/main/db/catalogue'
import { Store } from '../../src/main/db/store'
import { checkReadRows } from '../../src/main/extract'
import type { PageReading, TextItem } from '../../src/main/extract/page'
import type { ExtractedReport, ExtractedRow } from '../../src/main/extract/types'
import { aiFirstReport, detailsOf } from '../../src/main/services/airead'
import { holdReason } from '../../src/main/services/autoadd'
import { anyImportRunning, unfinishedBatches } from '../../src/main/services/batch'
import { deleteReport } from '../../src/main/services/delete-report'
import { answerDuplicate } from '../../src/main/services/duplicates'
import { importFiles, retryBatch, withPrintedTime, type ImportDeps } from '../../src/main/services/import'
import { acceptRows, confirmReport, correctRow, getReview, removeRow } from '../../src/main/services/review'
import type { ImportFile, Profile, ReviewIssue } from '../../src/shared/types'

const root = join(process.cwd(), '.test-data')
let store: Store
let dir: string
let rami: Profile

beforeEach(() => {
  mkdirSync(root, { recursive: true })
  dir = mkdtempSync(join(root, 'audit-import-'))
  store = Store.open(dir)
  store.seedCatalogue(CATALOGUE)
  rami = store.createProfile({ name: 'Rami Haddad', dateOfBirth: '1984-03-12', sex: 'male' })
})

afterEach(() => {
  store.close()
  rmSync(dir, { recursive: true, force: true })
})

// ---------- fakes ----------

const file = (name: string): ImportFile => ({ name, bytes: new TextEncoder().encode(`%PDF-1.7 synthetic ${name}`).buffer as ArrayBuffer })

type FakeRow = Partial<ExtractedRow> & { reportedName: string; reportedText: string; page?: number }
const fakeRow = ({ page = 1, ...r }: FakeRow, i: number): ExtractedRow => ({
  position: i, section: null, labelAlt: null, value: parseNumber(r.reportedText)?.value ?? null, comparator: null, decimals: parseNumber(r.reportedText)?.decimals ?? null,
  qualitative: null, unit: null, refText: null, refLow: null, refHigh: null, labFlag: null, current: true, testId: null, candidates: [],
  box: { page, x: 0.1, y: 0.1 + i * 0.03, w: 0.8, h: 0.02 }, fieldBoxes: {}, issues: [], ...r
})
const report = (rows: FakeRow[], more: Partial<ExtractedReport> = {}): ExtractedReport => ({
  kind: 'text-pdf', language: 'en', pageCount: 1, layoutKey: 'cedar', labName: 'Cedar Test Lab', labLocation: null, accession: null, amended: false,
  patient: { name: 'Rami Haddad', dateOfBirth: null, sex: null }, collected: { printed: '2025-03-01', iso: '2025-03-01', candidates: [] },
  reported: null, fasting: null, comments: [], rows: rows.map(fakeRow), ...more
})
const FERRITIN: FakeRow = { reportedName: 'Ferritin', reportedText: '88', unit: 'ng/mL', refText: '30 - 400', refLow: 30, refHigh: 400, testId: 'ferritin' }
const TSH: FakeRow = { reportedName: 'TSH', reportedText: '2.10', unit: 'mIU/L', refText: '0.4 - 4.0', refLow: 0.4, refHigh: 4, testId: 'tsh' }

async function importText(name: string, ext: ExtractedReport): Promise<string> {
  const [o] = await importFiles(store, rami.id, [file(name)], { extract: async () => ext })
  if (o.kind !== 'imported') throw new Error(`expected imported, got ${JSON.stringify(o)}`)
  return o.reportId
}
const rowOf = (reportId: string, name: string) => getReview(store, reportId).rows.find((r) => r.reportedName === name)!
const acceptAll = (reportId: string) => acceptRows(store, reportId, getReview(store, reportId).rows.map((r) => r.resultId))
async function confirmed(name: string, ext: ExtractedReport): Promise<string> {
  const id = await importText(name, ext)
  acceptAll(id)
  confirmReport(store, id, { patientConfirmed: true })
  return id
}

/** A scan of several pages; `bad` pages fail until they are taken out of the set. */
function pagedReader(reading: (pages: number[]) => ExtractedReport, pageCount: number, bad: Set<number>, onRead?: () => void): ImportDeps {
  const saved = new Map<string, PageReading[]>()
  const page = (n: number): PageReading => ({ page: n, source: 'ocr', width: 1000, height: 1400, items: [], meanConf: 0.95 })
  return {
    readDocument: async (_b, _m, opts) => {
      const want = opts?.pages ?? Array.from({ length: pageCount }, (_, i) => i + 1)
      await Promise.resolve()
      onRead?.()
      return { kind: 'scan-pdf', pageCount, pages: want.filter((n) => !bad.has(n)).map(page), images: new Map(), failedPages: want.filter((n) => bad.has(n)).map((n) => ({ page: n, message: 'OCR failed' })) }
    },
    readReport: (pages) => {
      const ext = reading(pages.map((p) => p.page))
      return { ...ext, kind: 'scan-pdf', rows: ext.rows.filter((r) => pages.some((p) => p.page === r.box!.page)) }
    },
    crossCheck: (ocr) => ocr,
    savePages: (_s, id, doc) => saved.set(id, [...(saved.get(id) ?? []), ...doc.pages]),
    pageReadings: (_s, id) => saved.get(id) ?? []
  }
}
const batchOf = (): string => store.listBatchIds(rami.id)[0]

const item = (str: string, x0: number, x1: number, y = 500): TextItem => ({ str, x0, x1, top: y, bottom: y + 20, h: 17, arabic: false, conf: 0.97 })
const vision = (label: string, value: string, unit: string | null, reference: string | null = null): VisionRow => ({
  section: null, label, labelAlt: null, value, unit, reference, flag: null, column: 'current', previousDate: null, rowBox: [50, 500, 740, 520], valueBox: [300, 500, 340, 520]
})

// ---------- reading ----------

describe('A4: the scan check compares whole units', () => {
  const line = (...units: string[]): PageReading => ({ page: 1, source: 'ocr', width: 1000, height: 1000, items: [item('Protein', 50, 160), item('5.4', 300, 340), ...units.map((u, i) => item(u, 380 + i * 80, 450 + i * 80))] })
  const loose = (ai: string, ...units: string[]) => ocrCheck(vision('Protein', '5.4', ai), line(...units), { decimalComma: false }).loose

  it('doubts a unit that is only part of the printed one', () => {
    expect(loose('g/L', 'mg/L')).toBe(true)
    expect(loose('g/L', 'm', 'g/L')).toBe(true)
    expect(loose('mol/L', 'mmol/L')).toBe(true)
    expect(loose('/uL', '10^3/uL')).toBe(true)
    expect(loose('mg/L', 'mg/L/24h')).toBe(true)
  })
  it('accepts the same unit however the scan splits or spells it', () => {
    expect(loose('mg/L', 'mg/L')).toBe(false)
    expect(loose('µmol/L', 'μmol/L')).toBe(false)
    expect(loose('mmol/L', 'mmol', '/L')).toBe(false)
    expect(loose('g/dL', 'g/dL 12-16')).toBe(false)
    expect(loose('%', '%')).toBe(false)
    expect(loose('10^9/L', 'x10^9/L')).toBe(false)
  })
  it('accepts a unit glued to its number', () => {
    const p = line()
    p.items[1] = item('5.4mg/L', 300, 340)
    expect(ocrCheck(vision('Protein', '5.4', 'mg/L'), p, { decimalComma: false }).loose).toBe(false)
    expect(ocrCheck(vision('Protein', '5.4', 'g/L'), p, { decimalComma: false }).loose).toBe(true)
  })
})

describe('A5: the decimal style is decided once per report', () => {
  const provider: AiModelProvider = { kind: 'anthropic', model: 'fake', status: async () => ({ state: 'ready', provider: 'anthropic', model: 'fake' }), generate: async () => { throw new Error('not called') } }
  const page = (n: number, rows: [string, string, string, string][]): PageReading => ({
    page: n, source: 'ocr', width: 1000, height: 1400,
    items: [
      item('Test', 100, 160, 300), item('Result', 400, 470, 300), item('Unit', 560, 610, 300), item('Reference range', 720, 880, 300),
      ...rows.flatMap(([a, b, c, d], i) => [item(a, 100, 260, 360 + i * 40), item(b, 400, 460, 360 + i * 40), item(c, 560, 620, 360 + i * 40), item(d, 720, 860, 360 + i * 40)])
    ]
  })
  const read = async (pages: PageReading[], decimalComma: boolean | null = null) => {
    const opts = { catalogue: CATALOGUE }
    const doc = { kind: 'scan-pdf' as const, pageCount: pages.length, pages, images: new Map(pages.map((p) => [p.page, new Uint8Array()])), failedPages: [] }
    return (await aiFirstReport(doc, detailsOf(pages, opts), opts, { provider, standIn: true, identity: { names: [], birthDates: [] }, decimalComma } as Parameters<typeof aiFirstReport>[3]))!
  }
  const COMMAS = page(1, [['Hemoglobin', '13,1', 'g/dL', '12,0 - 16,0'], ['Potassium', '4,2', 'mmol/L', '3,5 - 5,1']])

  it('reads "1,250" as 1.25 when another page writes decimals with commas', async () => {
    const ext = await read([COMMAS, page(2, [['Creatinine', '1,250', 'mg/dL', '0,700 - 1,300']])])
    expect(ext.rows.find((r) => r.reportedName === 'Creatinine')!.value).toBe(1.25)
  })
  it('reads "248.000" as 248 thousand beside "13,1", on the same page too', async () => {
    const one = await read([page(1, [['Hemoglobin', '13,1', 'g/dL', '12 - 16'], ['Platelets', '248.000', '/uL', '150.000 - 400.000']])])
    expect(one.rows.find((r) => r.reportedName === 'Platelets')!.value).toBe(248000)
    expect(rowsToExtracted([vision('Hemoglobin', '13,1', 'g/dL'), vision('Platelets', '248.000', '/uL', '150.000 - 400.000')], 1)[1].value).toBe(248000)
  })
  it('sends a number that stays unclear to Review', () => {
    const check = (rows: ExtractedRow[], decimalComma: boolean | null) => checkReadRows(rows, { catalogue: CATALOGUE }, { labName: null, fasting: null, decimalComma })
    const issues = (r: ExtractedRow): ReviewIssue[] => r.issues.filter((i) => /thousands or as/.test(i.message))
    const rows = [vision('Zinc', '1,250', 'mg/L'), vision('Platelets', '248.000', '/uL', '150.000 - 400.000')]
    const unclear = check(rowsToExtracted(rows, 1), null)
    expect(issues(unclear[0]).map((i) => i.severity)).toEqual(['meaning'])
    expect(issues(unclear[1]).map((i) => i.field)).toEqual(['value', 'ref'])
    expect(issues(check(rowsToExtracted([vision('Zinc', '0,125', 'mg/L'), vision('Zinc', '1,250', 'mg/L')], 1), true)[1])).toEqual([])
  })
})

describe('A28 and A33: ranges of counts and afternoon times', () => {
  it('keeps an AI-read range of counts as its result, only per field', () => {
    const [a, b] = rowsToExtracted([vision('Leukocytes', '4-6', '/HPF', '0 - 5'), vision('Glucose', '4-6', 'mmol/L')], 1)
    expect(a.qualitative).toBe('4-6')
    expect(b.qualitative).toBeNull()
  })
  it('keeps 3:30 PM as 15:30 when an unclear date is answered', () => {
    expect(withPrintedTime('04/05/2025 3:30 PM', '2025-05-04')).toBe('2025-05-04T15:30')
    expect(withPrintedTime('04/05/2025 12:10 AM', '2025-05-04')).toBe('2025-05-04T00:10')
    expect(withPrintedTime('04-05-2025 à 07h55', '2025-05-04')).toBe('2025-05-04T07:55')
    expect(withPrintedTime('04/05/2025, 3:30 p.m.', '2025-05-04')).toBe('2025-05-04T15:30')
    expect(parseDate('4 May 2025 3:30 p.m.')!.iso).toBe('2025-05-04T15:30')
  })
})

// ---------- import ----------

describe('A6 and A12: what is added by itself, and names that cannot be read', () => {
  const held = async (patient: ExtractedReport['patient'], profile = rami): Promise<string | null> => {
    const [o] = await importFiles(store, profile.id, [file(`${profile.name}-${patient.name}-${patient.dateOfBirth?.printed}.pdf`)], { extract: async () => report([FERRITIN], { patient }) })
    return holdReason(store, (o as { reportId: string }).reportId, [])
  }
  it('an unreadable birth date is no proof of whose report it is', async () => {
    expect(await held({ name: null, dateOfBirth: { printed: '1?/0?/19', iso: null, candidates: [] }, sex: null })).toBe('patient to check')
  })
  it('a profile named only "M" matches nobody by name', async () => {
    const m = store.createProfile({ name: 'M', dateOfBirth: '1990-01-01', sex: 'male' })
    expect(await held({ name: 'Karim Khalil', dateOfBirth: null, sex: null }, m)).toBe('patient to check')
    expect(await held({ name: 'Karim Khalil', dateOfBirth: { printed: '1990-01-01', iso: '1990-01-01', candidates: [] }, sex: null }, m)).toBeNull()
  })
  it('a real name or birth date is enough', async () => {
    expect(await held({ name: 'M. Rami HADDAD', dateOfBirth: null, sex: null })).toBeNull()
  })
  it('a test name read as "?" stays without a test and never fails the file', async () => {
    const id = await importText('q.pdf', report([{ reportedName: '?', reportedText: '5.4', unit: 'mmol/L' }, FERRITIN]))
    expect(rowOf(id, '?')).toMatchObject({ testId: null, issues: [expect.objectContaining({ kind: 'unknown_test' })] })
  })
})

describe('A39: an import that ends with an error', () => {
  it('never leaves the app busy', async () => {
    store.finishBatch = () => {
      throw new Error('disk full')
    }
    await importFiles(store, rami.id, [file('busy.pdf')], { extract: async () => report([FERRITIN]) }).catch(() => undefined)
    expect(anyImportRunning()).toBe(false)
  })
})

// ---------- Review ----------

describe('Review corrections', () => {
  it('A8: a new warning cancels an earlier acceptance, and shows on a result already added', async () => {
    const id = await importText('a8.pdf', report([TSH]))
    acceptAll(id)
    const wrong = correctRow(store, { resultId: rowOf(id, 'TSH').resultId, field: 'value', value: '21000' })
    expect(wrong.rows[0]).toMatchObject({ accepted: false, issues: [expect.objectContaining({ severity: 'meaning' })] })
    expect(wrong.blockers.join(' ')).toMatch(/still needs checking/)
    correctRow(store, { resultId: wrong.rows[0].resultId, field: 'value', value: '2.1' })
    acceptAll(id)
    confirmReport(store, id, {})
    expect(correctRow(store, { resultId: wrong.rows[0].resultId, field: 'value', value: '21000' }).rows[0]).toMatchObject({ added: true, accepted: false })
    expect(acceptRows(store, id, [wrong.rows[0].resultId]).rows[0].accepted).toBe(true)
  })

  it('A27: a row with no value cannot be accepted or confirmed', async () => {
    const id = await importText('a27.pdf', report([{ reportedName: 'Something', reportedText: 'see note' }, FERRITIN]))
    const bad = rowOf(id, 'Something').resultId
    expect(() => acceptRows(store, id, [bad])).toThrow(/no result yet/)
    acceptAll(id)
    expect(rowOf(id, 'Something').accepted).toBe(false)
    expect(rowOf(id, 'Ferritin').accepted).toBe(true)
    // Also when an earlier version had accepted it.
    store.setAccepted(id, [bad])
    expect(() => confirmReport(store, id, {})).toThrow(/still needs checking/)
  })

  it('A29: a number replaces a word, and a word a number', async () => {
    const id = await importText('a29.pdf', report([{ reportedName: 'Protein (urine)', reportedText: 'Negative', qualitative: 'Negative', value: null, testId: 'urine-protein' }, FERRITIN]))
    const word = rowOf(id, 'Protein (urine)').resultId
    correctRow(store, { resultId: word, field: 'value', value: '12' })
    expect(store.getResult(word)).toMatchObject({ value: 12, qualitative: null })
    correctRow(store, { resultId: word, field: 'value', value: 'Negative' })
    expect(store.getResult(word)).toMatchObject({ value: null, comparator: null, qualitative: 'Negative' })
    // A range of counts still needs a per-field unit.
    expect(() => correctRow(store, { resultId: rowOf(id, 'Ferritin').resultId, field: 'value', value: '4 - 6' })).toThrow(/Type a number/)
  })

  it('A34: a warning only the reader could give stays after another field is corrected', async () => {
    const reader: ReviewIssue = { field: 'value', kind: 'missing_decimal', severity: 'meaning', message: 'The decimals do not match the range.' }
    const id = await importText('a34.pdf', report([{ ...FERRITIN, issues: [reader] }]))
    const r = rowOf(id, 'Ferritin').resultId
    expect(correctRow(store, { resultId: r, field: 'unit', value: 'ug/L' }).rows[0].issues).toContainEqual(reader)
    expect(correctRow(store, { resultId: r, field: 'value', value: '8.8' }).rows[0].issues).not.toContainEqual(reader)
  })
})

describe('left-out duplicates', () => {
  const twice = async (): Promise<[string, string]> => {
    const a = await confirmed('first.pdf', report([FERRITIN]))
    const b = await importText('second.pdf', report([{ ...FERRITIN }, TSH]))
    answerDuplicate(store, b, rowOf(b, 'Ferritin').resultId, 'skip_new')
    return [a, b]
  }
  it('A35: a left-out row needs no accepting and is not counted', async () => {
    const [, b] = await twice()
    acceptRows(store, b, [rowOf(b, 'TSH').resultId])
    expect(getReview(store, b).blockers).toEqual([])
    expect(confirmReport(store, b, {})).toEqual({ confirmed: 1 })
    // The answer can still be changed, and is refused for a result already added.
    expect(answerDuplicate(store, b, rowOf(b, 'Ferritin').resultId, 'keep_both').blockers.join(' ')).toMatch(/1 row still needs checking/)
  })
  it('A36: when the first copy is deleted, the left-out row waits again and says why', async () => {
    for (const how of ['report', 'row'] as const) {
      const [a, b] = await twice()
      acceptRows(store, b, [rowOf(b, 'TSH').resultId])
      confirmReport(store, b, {})
      if (how === 'report') deleteReport(store, a)
      else removeRow(store, a, rowOf(a, 'Ferritin').resultId)
      expect(rowOf(b, 'Ferritin')).toMatchObject({ added: false, accepted: false, issues: [expect.objectContaining({ message: expect.stringMatching(/since been deleted/) })] })
      expect(store.getReport(b)!.pendingNote).toBe('1 row to check')
      for (const r of store.listReports(rami.id)) deleteReport(store, r.id)
    }
  })
  it('A32: rows still waiting on an added report are compared again', async () => {
    const b = await importText('b.pdf', report([FERRITIN, TSH]))
    store.confirmReportRows(b, [rowOf(b, 'TSH').resultId])
    await confirmed('a.pdf', report([FERRITIN], { labName: 'Other Lab' }))
    acceptRows(store, b, [rowOf(b, 'Ferritin').resultId])
    expect(getReview(store, b).duplicates).toEqual([expect.objectContaining({ answer: null })])
    expect(() => confirmReport(store, b, {})).toThrow(/may repeat a result/)
    answerDuplicate(store, b, rowOf(b, 'Ferritin').resultId, 'skip_new')
    expect(confirmReport(store, b, {})).toEqual({ confirmed: 0 })
    expect(store.confirmedResults(rami.id, 'ferritin')).toHaveLength(1)
  })
})

describe('A37: a reprint that changes only the flag or the range', () => {
  const numbered = (row: Partial<FakeRow>, amended = false): ExtractedReport => report([{ ...FERRITIN, ...row }], { accession: 'C-100', amended })
  it('is not the same report again', async () => {
    await confirmed('one.pdf', numbered({ labFlag: 'H' }))
    const again = async (name: string, flag: string | null) => (await importFiles(store, rami.id, [file(name)], { extract: async () => numbered({ labFlag: flag }) }))[0].kind
    expect(await again('same.pdf', '▲ High')).toBe('duplicate_file')
    expect(await again('flag.pdf', null)).toBe('imported')
  })
  it('shows in the list of changes', async () => {
    await confirmed('one.pdf', numbered({ labFlag: 'H' }))
    const b = await importText('two.pdf', numbered({ labFlag: null, refText: '30 - 300' }, true))
    expect(getReview(store, b).supersedes!.changes).toEqual([
      { testName: 'Ferritin', kind: 'changed', before: '88 ng/mL (lab range 30 - 400, flag H)', after: '88 ng/mL (lab range 30 - 300, flag none)' }
    ])
  })
})

// ---------- Retry ----------

describe('Retry', () => {
  const two = (more: Partial<ExtractedReport> = {}) => report([FERRITIN, { ...TSH, page: 2 }], { pageCount: 2, ...more })

  it('A38: still reads the missing pages after the report was confirmed; the rows wait on it', async () => {
    const bad = new Set([2])
    const deps = pagedReader(() => two(), 2, bad)
    const [o] = await importFiles(store, rami.id, [file('x.pdf')], deps)
    const id = (o as { reportId: string }).reportId
    acceptAll(id)
    confirmReport(store, id, {})
    expect(getReview(store, id).retryBatchId).toBe(batchOf())
    expect(unfinishedBatches(store, rami.id)).toEqual([]) // not brought up at every start
    bad.clear()
    await retryBatch(store, batchOf(), deps)
    expect(rowOf(id, 'TSH')).toMatchObject({ added: false })
    expect(store.confirmedResults(rami.id, 'tsh')).toEqual([])
    expect(getReview(store, id).retryBatchId).toBeNull()
    acceptRows(store, id, [rowOf(id, 'TSH').resultId])
    expect(confirmReport(store, id, {})).toEqual({ confirmed: 1 })
  })

  it("A9: a page recovered for an added report is asked about when it is someone else's or of another day", async () => {
    const bad = new Set([2])
    let late: Partial<ExtractedReport> = {}
    const deps = pagedReader((pages) => two(pages.includes(2) ? late : {}), 2, bad)
    const [o] = await importFiles(store, rami.id, [file('x.pdf')], deps)
    const id = (o as { reportId: string }).reportId
    acceptAll(id)
    confirmReport(store, id, {})
    bad.clear()
    late = {
      collected: { printed: '2024-01-09', iso: '2024-01-09', candidates: [] },
      pagePatients: [{ page: 2, name: 'Maya Khalil', dateOfBirth: { printed: '1990-01-01', iso: '1990-01-01', candidates: [] } }] as ExtractedReport['pagePatients']
    }
    await retryBatch(store, batchOf(), deps)
    const messages = rowOf(id, 'TSH').issues.map((i) => i.message).join(' ')
    expect(messages).toMatch(/printed for Maya Khalil/)
    expect(messages).toMatch(/another collection date \(2024-01-09\)/)
  })

  it('A9: a report cannot be confirmed while Retry is reading it', async () => {
    const bad = new Set([2])
    let during: string[] = []
    let id = ''
    const deps = pagedReader(() => two(), 2, bad, () => {
      if (!id) return
      expect(getReview(store, id).stillReading).toBe(true)
      during = getReview(store, id).blockers
      expect(() => confirmReport(store, id, {})).toThrow(/still reading/)
    })
    const [o] = await importFiles(store, rami.id, [file('x.pdf')], deps)
    id = (o as { reportId: string }).reportId
    acceptAll(id)
    bad.clear()
    const out = await retryBatch(store, batchOf(), deps)
    expect(during).toEqual(['HealthLine is still reading pages of this report. Wait for it to finish.'])
    expect(out).toEqual([{ index: 0, outcome: expect.objectContaining({ kind: 'imported', rows: 2 }) }])
    expect(getReview(store, id).stillReading).toBe(false)
  })

  it('A30: a fasting note on a recovered page reaches the report and its rows', async () => {
    const bad = new Set([2])
    const deps = pagedReader((pages) => two({ fasting: pages.includes(2) ? true : null }), 2, bad)
    const [o] = await importFiles(store, rami.id, [file('x.pdf')], deps)
    const id = (o as { reportId: string }).reportId
    bad.clear()
    await retryBatch(store, batchOf(), deps)
    expect(store.getReport(id)!.fasting).toBe(true)
    expect(store.listReportResults(id).map((r) => r.fasting)).toEqual([true, true])
  })

  it('A5: the decimal style a recovered page settles is remembered', async () => {
    const bad = new Set([2])
    const deps = pagedReader((pages) => two({ decimalComma: pages.includes(2) ? true : null }), 2, bad)
    const [o] = await importFiles(store, rami.id, [file('x.pdf')], deps)
    bad.clear()
    await retryBatch(store, batchOf(), deps)
    expect(store.getReport((o as { reportId: string }).reportId)!.extract!.decimalComma).toBe(true)
  })

  it('A80: names each file by its place in the batch, whatever was redone', async () => {
    const bad = new Set([2])
    const reads: Record<string, number> = {}
    const base = pagedReader(() => two(), 2, bad)
    const deps: ImportDeps = {
      ...base,
      readDocument: async (b, m, o) => {
        const name = Buffer.from(b).toString('latin1')
        reads[name] = (reads[name] ?? 0) + 1
        if (name.endsWith('second.pdf') && reads[name] === 1) throw new Error('worker crashed')
        return base.readDocument!(b, m, o)
      }
    }
    const [o] = await importFiles(store, rami.id, [file('first.pdf'), file('second.pdf')], deps)
    const first = (o as { reportId: string }).reportId
    acceptAll(first)
    confirmReport(store, first, {})
    store.supersede(first) // replaced meanwhile: Retry has nothing to do for it
    const out = await retryBatch(store, batchOf(), deps)
    expect(out.map((x) => [x.index, x.outcome.fileName])).toEqual([[1, 'second.pdf']])
  })
})
