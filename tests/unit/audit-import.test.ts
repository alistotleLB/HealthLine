// Audit of 1.4.0 (December 2026): ways wrong data could get into the record, findings A4 to A9, A12, A27 to A39 and A80.
// Page and table readers are small fakes; everything after them is the real import, Review and store.
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { PNG } from 'pngjs'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { decimalStyleOf, parseDate, parseNumber } from '../../src/core/parse'
import { ocrCheck } from '../../src/main/ai/ocr-check'
import type { AiModelProvider } from '../../src/main/ai/types'
import { rowsToExtracted, type VisionRow } from '../../src/main/ai/vision-rows'
import { CATALOGUE } from '../../src/main/db/catalogue'
import { Store } from '../../src/main/db/store'
import { checkReadRows, matchBySample } from '../../src/main/extract'
import type { PageReading, TextItem } from '../../src/main/extract/page'
import { ExtractError, type ExtractedReport, type ExtractedRow } from '../../src/main/extract/types'
import { aiFirstReport, detailsOf } from '../../src/main/services/airead'
import { holdReason, isClearRow } from '../../src/main/services/autoadd'
import { anyImportRunning, dismissBatch, unfinishedBatches } from '../../src/main/services/batch'
import { derivedOf } from '../../src/main/services/derived'
import { deleteReport } from '../../src/main/services/delete-report'
import { answerDuplicate } from '../../src/main/services/duplicates'
import { importFiles, retryBatch, withPrintedTime, type ImportDeps } from '../../src/main/services/import'
import { savePages } from '../../src/main/services/pages'
import { answerUnread, setLinesUnchecked } from '../../src/main/services/unread'
import { acceptRows, answerDate, confirmReport, correctRow, discardReport, getReview, removeRow } from '../../src/main/services/review'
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
function pagedReader(reading: (pages: number[]) => ExtractedReport, pageCount: number, bad: Set<number>, onRead?: () => void, printed?: (n: number) => TextItem[]): ImportDeps {
  const saved = new Map<string, PageReading[]>()
  const page = (n: number): PageReading => ({ page: n, source: 'ocr', width: 1000, height: 1400, items: printed?.(n) ?? [], meanConf: 0.95 })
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
    // Pages with printed text are stored for real: unread lines are looked for on them.
    ...(printed ? { savePages: savePages as ImportDeps['savePages'] } : {
      savePages: (_s: Store, id: string, doc: { pages: PageReading[] }) => void saved.set(id, [...(saved.get(id) ?? []), ...doc.pages]),
      pageReadings: (_s: Store, id: string) => saved.get(id) ?? []
    })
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
    const arrow = rowsToExtracted([vision('Glucose', '5,9↑', 'mmol/L')], 1)[0]
    expect([arrow.value, arrow.reportedText, arrow.labFlag]).toEqual([5.9, '5,9', '↑']) // the lab's arrow is a flag, not a digit
    expect(rowsToExtracted([vision('Hemoglobin', '13,1', 'g/dL'), vision('Platelets', '248.000', '/uL', '150.000 - 400.000')], 1)[1].value).toBe(248000)
  })
  it('R3-9: a page read later that shows the other style leaves none, whatever was settled before', async () => {
    const late = page(2, [['Hemoglobin', '13,1', 'g/dL', '12,0 - 16,0'], ['Zinc', '1,250', 'mg/L', '']])
    const ext = await read([late], false)
    expect(ext.decimalComma).toBeNull()
    expect(ext.rows.find((r) => r.reportedName === 'Zinc')!.issues.map((i) => i.kind)).toContain('missing_decimal')
    expect((await read([late], true)).decimalComma).toBe(true)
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

// ---------- the second review of the audit fixes (24 December 2026) ----------

describe('second review: whose report, which day, which version', () => {
  const two = (more: Partial<ExtractedReport> = {}) => report([FERRITIN, { ...TSH, page: 2 }], { pageCount: 2, ...more })
  const day = (iso: string) => ({ printed: iso, iso, candidates: [] })
  const either = { printed: '04/11/2024', iso: null, candidates: ['2024-11-04', '2024-04-11'] }
  /** Imports page 1, confirms it, then recovers page 2 with what `late` adds to the whole report. */
  async function recovered(late: Partial<ExtractedReport>, first: Partial<ExtractedReport> = {}): Promise<string> {
    const bad = new Set([2])
    const deps = pagedReader((pages) => two({ ...first, ...(pages.includes(2) ? late : {}) }), 2, bad)
    const [o] = await importFiles(store, rami.id, [file('late.pdf')], deps)
    const id = (o as { reportId: string }).reportId
    acceptAll(id)
    confirmReport(store, id, {})
    bad.clear()
    await retryBatch(store, getReview(store, id).retryBatchId!, deps)
    return id
  }
  const mayasPage = { pagePatients: [{ page: 2, name: 'Maya Khalil', dateOfBirth: { printed: '1990-01-01', iso: '1990-01-01', candidates: [] } }] as ExtractedReport['pagePatients'] }

  it("A9: correcting a value does not answer that the page is someone else's", async () => {
    const id = await recovered(mayasPage)
    correctRow(store, { resultId: rowOf(id, 'TSH').resultId, field: 'value', value: '2.2' })
    expect(rowOf(id, 'TSH').issues.map((i) => i.message).join(' ')).toMatch(/printed for Maya Khalil/)
    expect(() => confirmReport(store, id, {})).toThrow(/needs? checking/)
    acceptRows(store, id, [rowOf(id, 'TSH').resultId])
    expect(confirmReport(store, id, {})).toEqual({ confirmed: 1 })
  })

  it("A9: a page's own collection date is compared, not only the report's first one", async () => {
    const id = await recovered({ pageCollected: [{ page: 1, collected: day('2025-03-01') }, { page: 2, collected: day('2025-01-09') }] })
    expect(rowOf(id, 'TSH').issues.map((i) => i.message).join(' ')).toMatch(/another collection date \(2025-01-09\)/)
    const whole = await importText('whole.pdf', two({ accession: 'Z-1', pageCollected: [{ page: 2, collected: day('2025-01-09') }] }))
    expect(rowOf(whole, 'TSH').accepted).toBe(false)
    expect(rowOf(whole, 'TSH').issues.map((i) => i.kind)).toContain('other_page')
    expect(rowOf(whole, 'Ferritin').issues).toEqual([])
  })

  it('A6: an unclear birth date or a family name alone does not add anything by itself', async () => {
    const hold = async (name: string | null, dob: { iso: string | null; candidates: string[] } | null) =>
      holdReason(store, await importText(`${name}-${dob?.iso}.pdf`, report([FERRITIN], { patient: { name, dateOfBirth: dob && { printed: 'x', ...dob }, sex: null } })), [])
    expect(await hold(null, { iso: null, candidates: ['1984-03-12', '1984-12-03'] })).toBe('patient to check')
    expect(await hold(null, { iso: '1984-03-12', candidates: [] })).toBeNull()
    expect(await hold('Rami Haddad', { iso: null, candidates: ['1984-03-12', '1984-12-03'] })).toBeNull()
    store.createProfile({ name: 'Smith', dateOfBirth: '1970-01-01', sex: 'male' })
    rami = store.listProfiles().find((p) => p.name === 'Smith')!
    expect(await hold('Taylor Smith', null)).toBe('patient to check')
  })

  it('A2: an unclear date or an unread lab only asks; it never links two reports', async () => {
    const original = await confirmed('one.pdf', report([FERRITIN], { accession: 'N-1', collected: day('2024-11-04') }))
    const amended = await importText('two.pdf', report([{ ...FERRITIN, reportedText: '81', value: 81 }], { accession: 'N-1', amended: true, collected: either }))
    expect(store.getReport(amended)!.supersedesReportId).toBeNull()
    expect(getReview(store, amended).amendQuestion).toMatchObject({ reportId: original })
    const noLab = await importText('three.pdf', report([{ ...FERRITIN, reportedText: '82', value: 82 }], { accession: 'N-1', amended: true, labName: null, collected: day('2024-11-04') }))
    expect(store.getReport(noLab)!.supersedesReportId).toBeNull()
    expect(getReview(store, noLab).amendQuestion).toMatchObject({ reportId: original })
  })

  it('A2: a link an older version made is dropped when the date turns out to be another day', async () => {
    const original = await confirmed('one.pdf', report([FERRITIN], { accession: 'N-2', collected: day('2024-11-04') }))
    const amended = await importText('two.pdf', report([{ ...FERRITIN, reportedText: '81', value: 81 }], { accession: 'N-2', amended: true, collected: either }))
    store.setSupersedes(amended, original)
    answerDate(store, amended, 'collectedAt', '2024-04-11')
    expect(store.getReport(amended)!.supersedesReportId).toBeNull()
    expect(getReview(store, amended).amendQuestion).toMatchObject({ reportId: original })
  })

  it('A10: a recovered page that says "Amended" replaces the earlier version of an added report', async () => {
    const original = await confirmed('one.pdf', report([{ ...FERRITIN, reportedText: '80', value: 80 }], { accession: 'N-3' }))
    const id = await recovered({ amended: true, accession: 'N-3' })
    expect([store.getReport(original)!.status, store.getReport(id)!.status]).toEqual(['superseded', 'confirmed'])
    expect(store.confirmedResults(rami.id, 'ferritin')).toHaveLength(1)
  })

  it('A1: of two amendments issued on one day the later one stays', async () => {
    const amendment = (text: string, at: string) => report([{ ...FERRITIN, reportedText: text, value: Number(text) }], { accession: 'N-4', amended: true, reported: day(`2025-03-02T${at}`) })
    await importText('late.pdf', amendment('90', '16:00'))
    const early = await importText('early.pdf', amendment('91', '09:00'))
    const late = store.listReports(rami.id).find((r) => r.id !== early)!.id
    acceptAll(late)
    confirmReport(store, late, {})
    acceptAll(early)
    confirmReport(store, early, {})
    expect(store.confirmedResults(rami.id, 'ferritin').map((r) => r.value)).toEqual([90])
  })

  it('A3: an original imported after two amendments comes back when both are deleted', async () => {
    const v = (text: string, amended: boolean) => report([{ ...FERRITIN, reportedText: text, value: Number(text) }], { accession: 'N-5', amended })
    const a = await confirmed('a.pdf', v('90', true))
    const b = await confirmed('b.pdf', v('91', true))
    const original = await importText('o.pdf', v('80', false))
    expect(store.getReport(original)!.status).toBe('superseded')
    deleteReport(store, b)
    deleteReport(store, a)
    expect(store.getReport(original)!.status).toBe('pending_review')
  })

  it('A37: a critical mark, another method or another sample makes a reprint a new reading', async () => {
    const v = (row: Partial<FakeRow>, amended = false) => report([{ ...FERRITIN, labFlag: 'H', method: 'ECLIA', specimen: 'Serum', ...row }], { accession: 'N-6', amended })
    await confirmed('one.pdf', v({}))
    const kind = async (name: string, row: Partial<FakeRow>) => (await importFiles(store, rami.id, [file(name)], { extract: async () => v(row) }))[0].kind
    expect(await kind('same.pdf', { method: null, specimen: null })).toBe('duplicate_file')
    expect(await kind('star.pdf', { labFlag: 'H*' })).toBe('imported')
    expect(await kind('method.pdf', { method: 'ELISA' })).toBe('imported')
    expect(await kind('sample.pdf', { specimen: 'Plasma' })).toBe('imported')
    const amended = await importText('amended.pdf', v({ labFlag: 'H*', method: 'ELISA' }, true))
    expect(getReview(store, amended).supersedes!.changes).toEqual([expect.objectContaining({ after: '88 ng/mL (flag H*, method ELISA)' })])
  })
})

describe('second review: rows that wait', () => {
  it('A5: page 1 is read again when page 2 shows decimal commas; typed values stay', async () => {
    const bad = new Set([2])
    const rows = [{ ...FERRITIN, reportedText: '1,250', value: 1250, decimals: 0 }, { ...FERRITIN, reportedName: 'Other', reportedText: '2,500', value: 2500, decimals: 0 }, { ...TSH, page: 2 }]
    const deps = pagedReader((pages) => report(rows, { pageCount: 2, decimalComma: pages.includes(2) ? true : null }), 2, bad)
    const [o] = await importFiles(store, rami.id, [file('comma.pdf')], deps)
    const id = (o as { reportId: string }).reportId
    correctRow(store, { resultId: rowOf(id, 'Other').resultId, field: 'value', value: '2400' })
    acceptAll(id)
    confirmReport(store, id, {})
    bad.clear()
    await retryBatch(store, batchOf(), deps)
    expect(rowOf(id, 'Ferritin')).toMatchObject({ added: false, accepted: false, reportedText: '1,250', measure: { value: 1.25, decimals: 3 } })
    expect(rowOf(id, 'Ferritin').issues[0].message).toMatch(/now read as 1.25, not 1250/)
    expect(rowOf(id, 'Other')).toMatchObject({ added: true, measure: { value: 2400 } })
  })

  it('A11: a row left out of an added report waits again when the result it repeated is replaced', async () => {
    const numbered = (text: string, amended: boolean) => report([{ ...FERRITIN, reportedText: text, value: Number(text) }], { accession: 'N-7', amended })
    await confirmed('one.pdf', numbered('18', false))
    const other = await importText('other.pdf', report([{ ...FERRITIN, reportedText: '18', value: 18 }, TSH]))
    answerDuplicate(store, other, rowOf(other, 'Ferritin').resultId, 'skip_new')
    acceptAll(other)
    confirmReport(store, other, {})
    expect(store.listReportsWithWaitingRows(rami.id)).toEqual([])
    await confirmed('two.pdf', numbered('81', true))
    expect(store.listReportsWithWaitingRows(rami.id).map((r) => r.id)).toEqual([other])
    expect(rowOf(other, 'Ferritin').issues[0].message).toMatch(/since been replaced/)
  })

  it('A38: printed lines nobody read on a recovered page of an added report are listed; the settled ones stay', async () => {
    const line = (y: number, text: string, value: string): TextItem[] => [item(text, 50, 250, y), item(value, 400, 450, y), item('mg/L', 500, 560, y)]
    const bad = new Set([2])
    const page = (n: number): PageReading => ({ page: n, source: 'ocr', width: 1000, height: 1400, meanConf: 0.95, items: line(700, n === 1 ? 'Old line' : 'Lost line', '5.4') })
    const deps: ImportDeps = {
      ...pagedReader(() => report([FERRITIN], { pageCount: 2 }), 2, bad),
      readDocument: async (_b, _m, o) => {
        const want = o?.pages ?? [1, 2]
        return { kind: 'scan-pdf', pageCount: 2, pages: want.filter((n) => !bad.has(n)).map(page), images: new Map(), failedPages: want.filter((n) => bad.has(n)).map((n) => ({ page: n, message: 'OCR failed' })) }
      },
      savePages: savePages as ImportDeps['savePages'],
      pageReadings: undefined
    }
    const [o] = await importFiles(store, rami.id, [file('lines.pdf')], deps)
    const id = (o as { reportId: string }).reportId
    const old = getReview(store, id).unreadLines
    expect(old.map((l) => l.text)).toEqual(['Old line 5.4 mg/L'])
    answerUnread(store, id, old[0].id, 'dismissed')
    acceptAll(id)
    confirmReport(store, id, {})
    bad.clear()
    await retryBatch(store, batchOf(), deps)
    expect(getReview(store, id).unreadLines.map((l) => [l.text, l.answer])).toEqual([['Old line 5.4 mg/L', 'dismissed'], ['Lost line 5.4 mg/L', null]])
    expect(store.listReportsWithWaitingRows(rami.id).map((r) => r.id)).toEqual([id])
    expect(store.getReport(id)!.pendingNote).toBe('1 row to check')
  })

  it('A38: clearing the import from the list keeps Retry on a report that misses pages', async () => {
    const bad = new Set([2])
    const deps = pagedReader(() => report([FERRITIN, { ...TSH, page: 2 }], { pageCount: 2 }), 2, bad)
    const [o] = await importFiles(store, rami.id, [file('x.pdf')], deps)
    const id = (o as { reportId: string }).reportId
    dismissBatch(store, batchOf())
    expect(unfinishedBatches(store, rami.id)).toEqual([])
    const again = getReview(store, id).retryBatchId!
    expect(again).toBeTruthy()
    bad.clear()
    await retryBatch(store, again, deps)
    expect(rowOf(id, 'TSH')).toMatchObject({ reportedText: '2.10' })
  })
})

describe('second review: samples', () => {
  const CREATININE: FakeRow = { reportedName: 'Creatinine', reportedText: '1.0', unit: 'mg/dL', testId: 'creatinine', specimen: 'Urine' }

  it('A26: a sample typed on Review questions the test and stops the calculated value', async () => {
    const id = await confirmed('c.pdf', report([{ ...CREATININE, specimen: null }]))
    const calc = () => derivedOf(store, store.getProfile(rami.id)!).map((d) => d.testId)
    expect(calc()).toEqual(['egfr'])
    const v = correctRow(store, { resultId: rowOf(id, 'Creatinine').resultId, field: 'specimen', value: 'Urine' })
    expect(v.rows[0].issues[0]).toMatchObject({ field: 'test', severity: 'meaning' })
    expect(v.rows[0].accepted).toBe(false)
    expect(calc()).toEqual([])
    expect(correctRow(store, { resultId: v.rows[0].resultId, field: 'specimen', value: 'Serum' }).rows[0].issues).toEqual([])
    // It left the records with the question, so it comes back once he accepts and adds it again.
    acceptAll(id)
    confirmReport(store, id, {})
    expect(calc()).toEqual(['egfr'])
  })

  it('A26: the sample of its inputs travels with a calculated value', async () => {
    await confirmed('s.pdf', report([{ ...CREATININE, specimen: 'Serum' }]))
    expect(derivedOf(store, store.getProfile(rami.id)!)[0].specimen).toBe('Serum')
  })

  it('A55, A20: a second creatinine whose test is not settled blocks eGFR, and AI wording goes out of date', async () => {
    const id = await confirmed('c.pdf', report([{ ...CREATININE, specimen: null }]))
    const calc = () => derivedOf(store, store.getProfile(rami.id)!).map((d) => d.testId)
    store.saveAiOutput({ profileId: rami.id, reportId: id, kind: 'summary', model: 'stand-in', promptVersion: 'x', text: 'eGFR 95', input: {}, evidence: [] } as never)
    expect(store.latestAiOutput(rami.id, 'summary')!.outdated).toBe(false)
    store.addResult({
      reportId: id, testId: null, position: 9, reportedName: 'Creat.', reportedText: '1.4', value: 1.4, unit: 'mg/dL', status: 'pending',
      review: { section: null, labelAlt: null, printedUnit: 'mg/dL', printedRef: null, printedFlag: null, issues: [], fieldBoxes: {}, candidates: [{ testId: 'creatinine', name: 'Creatinine' }], box: null }
    })
    expect(calc()).toEqual([])
    expect(store.latestAiOutput(rami.id, 'summary')!.outdated).toBe(true)
  })

  it('A54: a test that gets the id of one long gone does not inherit its target', () => {
    const id = store.ensureOwnTest('فحص خاص', null, 'quantitative')
    store.setTarget(rami.id, id, { low: 1, high: 2, unit: 'mg/L', note: null })
    ;(store as unknown as { db: { exec(sql: string): void } }).db.exec(`DELETE FROM tests WHERE id = '${id}'`)
    const next = store.ensureOwnTest('تحليل آخر', null, 'quantitative')
    expect(next).toBe(id)
    expect(store.getTarget(rami.id, next)).toBeNull()
  })
})

describe('second review: numbers and units on a scan', () => {
  it('A5: a number that starts with 0 is never thousands, and mixed styles settle nothing', () => {
    expect(parseNumber('0.125', { decimalComma: true })).toMatchObject({ value: 0.125, decimals: 3 })
    expect(parseNumber('248.000', { decimalComma: true })!.value).toBe(248000)
    expect(decimalStyleOf(['13,1', '5,1', '0.125'])).toBeNull()
    expect(decimalStyleOf(['13,1', '0,125'])).toBe(true)
    const rows = rowsToExtracted([vision('Hb', '13,1', 'g/dL'), vision('K', '5,1', 'mmol/L'), vision('TSH', '0.125', 'mIU/L')], 1)
    expect(rows[2].value).toBe(0.125)
  })

  it('A4: a power of ten printed as a word of its own is part of the unit', () => {
    const loose = (ai: string, ...words: string[]) => {
      const items = [item('WBC', 50, 160), item('125', 300, 340), ...words.map((w, i) => item(w, 380 + i * 60, 430 + i * 60))]
      return ocrCheck(vision('WBC', '125', ai), { page: 1, source: 'ocr', width: 1000, height: 1000, items }, { decimalComma: false }).loose
    }
    expect(loose('/uL', '10^3', '/uL')).toBe(true)
    expect(loose('/uL', 'x', '10', '3', '/uL')).toBe(true)
    expect(loose('/uL', 'K', '/uL')).toBe(true)
    expect(loose('cells/uL', '10^3', 'cells/uL')).toBe(true)
    expect(loose('mg', 'mg', '/24h')).toBe(true)
    expect(loose('/uL', '/uL')).toBe(false)
    expect(loose('10^3/uL', '10^3', '/uL')).toBe(false)
  })

  it('A28: a range of counts is compared at its own place, both ends', () => {
    const items = [item('RBC', 50, 160), item('4–8', 300, 340), item('/HPF', 380, 450), item('0–2', 600, 660)]
    const loose = (value: string) => ocrCheck(vision('RBC', value, '/HPF', '0–2'), { page: 1, source: 'ocr', width: 1000, height: 1000, items }, { decimalComma: false }).loose
    expect(loose('0-2')).toBe(true)
    expect(loose('4-9')).toBe(true)
    expect(loose('4 - 8')).toBe(false)
  })
})

// ---------- the third review of the audit fixes (24 December 2026) ----------

describe('third review: whose report it is', () => {
  const named = async (profile: Profile, name: string, dob: string | null = null) => {
    const patient = { name, dateOfBirth: dob ? { printed: dob, iso: dob, candidates: [] } : null, sex: null }
    const [o] = await importFiles(store, profile.id, [file(`${profile.id}-${name}-${dob}.pdf`)], { extract: async () => report([FERRITIN], { patient }) })
    const id = (o as { reportId: string }).reportId
    return { hold: holdReason(store, id, []), warning: getReview(store, id).patientWarning }
  }
  const clear = { hold: null, warning: null }
  let alex: Profile
  beforeEach(() => {
    alex = store.createProfile({ name: 'Alex Test', dateOfBirth: '1960-05-01', sex: 'male' })
  })

  it("R3-1: a son's report (Jr) is asked about on his father's profile, with or without a profile of his own", async () => {
    const alone = await named(alex, 'Alex Test Jr')
    expect(alone.hold).toBe('patient to check')
    expect(alone.warning).toMatch(/may not be Alex Test's/)
    const son = store.createProfile({ name: 'Alex Test Jr', dateOfBirth: '1990-05-01', sex: 'male' })
    expect((await named(alex, 'TEST Alex, Jr.')).hold).toBe('patient to check')
    expect(await named(son, 'Alex Test Jr')).toEqual(clear)
    expect(await named(alex, 'Alex Test')).toEqual(clear)
  })
  it('R3-1: a printed birth date that is his settles the name', async () => {
    store.createProfile({ name: 'Alex Test Jr', dateOfBirth: '1990-05-01', sex: 'male' })
    expect(await named(alex, 'Alex Test Sr', '1960-05-01')).toEqual(clear)
  })
  it('R3-1: a middle name asks only when it is the name of another profile', async () => {
    expect(await named(alex, 'Alex John Test')).toEqual(clear)
    const john = store.createProfile({ name: 'Alex John Test', dateOfBirth: '1990-05-01', sex: 'male' })
    const asked = await named(alex, 'Alex  John Test')
    expect(asked.hold).toBe('patient to check')
    expect(asked.warning).toMatch(/fits Alex John Test's profile better/)
    expect(await named(john, 'Alex John Test')).toEqual(clear)
    expect(await named(alex, 'Alex John Test', '1960-05-01')).toEqual(clear)
    expect(await named(rami, 'Rami Haddad')).toEqual(clear)
  })
  it('R3-1: two people with one name are told apart by the birth date only', async () => {
    const other = store.createProfile({ name: 'Alex TEST', dateOfBirth: '1990-05-01', sex: 'male' })
    expect((await named(alex, 'Alex Test')).warning).toMatch(/more than one profile/)
    expect(await named(alex, 'Alex Test', '1960-05-01')).toEqual(clear)
    expect(await named(other, 'Alex Test', '1990-05-01')).toEqual(clear)
  })
  it("R3-1: a later page printed for the son is told, as another person's page is", async () => {
    const pagePatients = [{ page: 1, name: 'Alex Test', dateOfBirth: null }, { page: 2, name: 'Alex Test Jr', dateOfBirth: null }]
    const [o] = await importFiles(store, alex.id, [file('jr.pdf')], { extract: async () => report([FERRITIN, { ...TSH, page: 2 }], { pageCount: 2, patient: { name: 'Alex Test', dateOfBirth: null, sex: null }, pagePatients }) })
    expect(getReview(store, (o as { reportId: string }).reportId).patientWarning).toMatch(/page 2 is printed for Alex Test Jr/)
  })
})

describe('third review: samples', () => {
  const CREATININE: FakeRow = { reportedName: 'Creatinine', reportedText: '1.0', unit: 'mg/dL', testId: 'creatinine' }
  const calc = () => derivedOf(store, store.getProfile(rami.id)!).map((d) => d.testId)

  it('R3-2: a row moved to the urine test keeps the question about its decimal', () => {
    const urine = (value: string, decimalComma: boolean | null) => {
      const rows = checkReadRows(rowsToExtracted([vision('Creatinine', value, 'mg/dL')], 1), { catalogue: CATALOGUE }, { labName: null, fasting: null, decimalComma })
      rows[0].specimen = 'Urine'
      matchBySample(rows, { catalogue: CATALOGUE }, { labName: null, fasting: null })
      return rows[0]
    }
    const unclear = urine('1,250', null)
    expect(unclear.testId).toBe('urine-creatinine')
    expect(unclear.issues.map((i) => i.message).join(' ')).toMatch(/thousands or as a decimal/)
    // What was only asked because it is too high for blood is not asked about urine.
    expect(urine('110', false)).toMatchObject({ testId: 'urine-creatinine', issues: [] })
  })

  /** Page 1 holds a creatinine; page 2 is recovered later and prints `heading`. */
  async function withHeading(heading: string, row: FakeRow, before: (id: string) => void, more: Partial<ExtractedReport> = {}): Promise<string> {
    const bad = new Set([2])
    const deps = pagedReader((pages) => report([row, { ...TSH, page: 2 }], { pageCount: 2, ...(pages.includes(2) ? more : {}) }), 2, bad, undefined, (n) => [item(n === 2 ? heading : 'Results', 50, 300, 100)])
    const [o] = await importFiles(store, rami.id, [file('heading.pdf')], deps)
    const id = (o as { reportId: string }).reportId
    before(id)
    bad.clear()
    await retryBatch(store, getReview(store, id).retryBatchId!, deps)
    return id
  }
  const add = (id: string): void => {
    acceptAll(id)
    confirmReport(store, id, {})
  }

  it('R3-3: a urine heading found by Retry takes a creatinine already added out of the records until it is checked', async () => {
    let was: (string | null)[] = []
    const id = await withHeading('Urinalysis', CREATININE, (r) => {
      add(r)
      was = calc()
    })
    expect(was).toEqual(['egfr'])
    expect(calc()).toEqual([])
    expect(store.confirmedResults(rami.id, 'creatinine')).toEqual([])
    const r = rowOf(id, 'Creatinine')
    expect(r).toMatchObject({ added: false, accepted: false, testId: 'urine-creatinine' })
    expect(r.issues.map((i) => i.message).join(' ')).toMatch(/no longer read as Creatinine/)
    // The question has an answer: his own choice stands, now and at the next Retry.
    correctRow(store, { resultId: r.resultId, field: 'test', value: 'creatinine' })
    acceptAll(id)
    confirmReport(store, id, {})
    expect(calc()).toEqual(['egfr'])
  })
  it("R3-3: a row that prints its own blood sample, a test he chose, and another person's heading change nothing", async () => {
    const serum = await withHeading('Urinalysis', { ...CREATININE, specimen: 'Serum' }, add)
    expect(rowOf(serum, 'Creatinine')).toMatchObject({ added: true, testId: 'creatinine' })
    deleteReport(store, serum)
    const chosen = await withHeading('Urinalysis', { ...CREATININE, testId: null, candidates: [{ testId: 'creatinine', name: 'Creatinine' }] }, (id) => {
      correctRow(store, { resultId: rowOf(id, 'Creatinine').resultId, field: 'test', value: 'creatinine' })
      add(id)
    })
    expect(rowOf(chosen, 'Creatinine').added).toBe(true)
    deleteReport(store, chosen)
    const maya = await withHeading('Urinalysis', CREATININE, add, { pagePatients: [{ page: 2, name: 'Maya Khalil', dateOfBirth: null }] })
    expect(rowOf(maya, 'Creatinine')).toMatchObject({ added: true, testId: 'creatinine' })
  })

  it('R3-6: a result whose sample cannot be its test is never in the records, however it is accepted', async () => {
    const id = await importText('u.pdf', report([CREATININE, FERRITIN]))
    const row = rowOf(id, 'Creatinine').resultId
    correctRow(store, { resultId: row, field: 'specimen', value: 'Urine' })
    expect(() => acceptRows(store, id, [row])).toThrow(/sample/)
    acceptAll(id)
    store.setAccepted(id, [row]) // as an earlier version saved it
    expect(rowOf(id, 'Creatinine')).toMatchObject({ accepted: false, issues: [expect.objectContaining({ field: 'test', severity: 'meaning' })] })
    expect(() => confirmReport(store, id, {})).toThrow(/still needs checking/)
    correctRow(store, { resultId: row, field: 'test', value: 'urine-creatinine' })
    acceptAll(id)
    expect(confirmReport(store, id, {})).toEqual({ confirmed: 2 })
  })
  it('R3-6: typing Urine on an added creatinine takes it out of blood history, and the report waits', async () => {
    const id = await confirmed('u.pdf', report([CREATININE, FERRITIN]))
    const v = correctRow(store, { resultId: rowOf(id, 'Creatinine').resultId, field: 'specimen', value: 'Urine' })
    expect(store.confirmedResults(rami.id).map((r) => r.testId)).toEqual(['ferritin'])
    expect(v.blockers.join(' ')).toMatch(/1 row still needs checking/)
    expect(store.listReportsWithWaitingRows(rami.id).map((r) => r.id)).toEqual([id])
    // Kept as the lab's own test: a sample can always be kept.
    correctRow(store, { resultId: rowOf(id, 'Creatinine').resultId, field: 'test', value: '__own__' })
    acceptAll(id)
    expect(confirmReport(store, id, {})).toEqual({ confirmed: 1 })
  })
  it('R3-6: a mismatch saved by 1.4.0 waits for a check once HealthLine opens it', async () => {
    const id = await confirmed('old.pdf', report([CREATININE, { ...FERRITIN, specimen: 'Serum' }]))
    ;(store as unknown as { db: { exec(sql: string): void } }).db.exec("UPDATE results SET specimen = 'Urine' WHERE reported_name = 'Creatinine'")
    store.seedCatalogue(CATALOGUE) // every start
    expect(store.confirmedResults(rami.id).map((r) => r.testId)).toEqual(['ferritin'])
    expect(rowOf(id, 'Creatinine')).toMatchObject({ added: false, accepted: false, issues: [expect.objectContaining({ field: 'test', severity: 'meaning' })] })
    expect(store.getReport(id)!.pendingNote).toBe('1 row to check')
    correctRow(store, { resultId: rowOf(id, 'Creatinine').resultId, field: 'specimen', value: 'Serum' })
    acceptAll(id)
    confirmReport(store, id, {})
    store.seedCatalogue(CATALOGUE)
    expect(calc()).toEqual(['egfr'])
  })

  it('R3-6: such a row still waiting from 1.4.0 is asked about too, never added by itself', async () => {
    const id = await importText('wait.pdf', report([CREATININE]))
    acceptAll(id)
    ;(store as unknown as { db: { exec(sql: string): void } }).db.exec("UPDATE results SET specimen = 'Urine'")
    expect(isClearRow(store.listReportResults(id)[0])).toBe(true)
    store.seedCatalogue(CATALOGUE)
    store.seedCatalogue(CATALOGUE)
    expect(isClearRow(store.listReportResults(id)[0])).toBe(false)
    expect(rowOf(id, 'Creatinine')).toMatchObject({ accepted: false, issues: [expect.objectContaining({ kind: 'unknown_test' })] })
  })

  const suggesting = (testId: string): AiModelProvider => ({
    kind: 'anthropic', model: 'fake', status: async () => ({ state: 'ready', provider: 'anthropic', model: 'fake' }),
    generate: async () => ({ kind: 'ok', model: 'fake', json: { matches: [{ n: 0, testId }] } })
  }) as AiModelProvider
  it("R3-7: an AI suggestion that cannot be the row's sample is dropped, and the question about the sample stays", async () => {
    const asked: ReviewIssue = { field: 'test', kind: 'unknown_test', severity: 'meaning', message: 'The sample is printed as "Urine", so this is not Ferritin. Choose the test that matches it.' }
    const row = (more: Partial<FakeRow>): FakeRow => ({ ...FERRITIN, testId: null, candidates: [{ testId: 'ferritin', name: 'Ferritin' }], issues: [asked], ...more })
    const get = async (name: string, r: FakeRow, testId: string, standIn = false) => {
      const [o] = await importFiles(store, rami.id, [file(name)], { extract: async () => report([r]), aiRows: { provider: () => suggesting(testId), standIn } })
      return getReview(store, (o as { reportId: string }).reportId).rows[0]
    }
    expect(await get('a.pdf', row({ specimen: 'Urine' }), 'ferritin')).toMatchObject({ testId: null, aiSuggested: null, issues: [asked] })
    expect(await get('b.pdf', row({ section: 'Urinalysis' }), 'ferritin', true)).toMatchObject({ testId: null, aiSuggested: null, issues: [asked] })
    expect(await get('c.pdf', row({ specimen: 'Serum', issues: [] }), 'ferritin')).toMatchObject({ testId: 'ferritin', aiSuggested: 'ferritin' })
    expect(await get('d.pdf', row({ reportedName: 'Creat', specimen: 'Urine' }), 'urine-creatinine')).toMatchObject({ testId: 'urine-creatinine' })
    // A heading that names blood says as much as a printed sample (round 4).
    expect(await get('e.pdf', row({ reportedName: 'Creat', section: 'Clinical Chemistry' }), 'urine-creatinine')).toMatchObject({ testId: null, aiSuggested: null })
    expect(await get('f.pdf', row({ reportedName: 'Creat', section: 'Clinical Chemistry' }), 'creatinine')).toMatchObject({ testId: 'creatinine' })
  })

  it('R3-14: a waiting row the AI only suggested a test for still counts as every test it may be', async () => {
    const id = await confirmed('c.pdf', report([CREATININE]))
    const second = store.addResult({
      reportId: id, testId: 'urea', position: 9, reportedName: 'Creat.', reportedText: '1.4', value: 1.4, unit: 'mg/dL', status: 'pending',
      review: {
        section: null, labelAlt: null, printedUnit: 'mg/dL', printedRef: null, printedFlag: null, fieldBoxes: {}, box: null, aiSuggested: 'urea',
        issues: [{ field: 'test', kind: 'unknown_test', severity: 'check', message: 'Probably Urea (suggested by AI).' }],
        candidates: [{ testId: 'urea', name: 'Urea' }, { testId: 'creatinine', name: 'Creatinine' }]
      }
    })
    expect(calc()).toEqual([])
    acceptRows(store, id, [second]) // the suggestion is right: it is no second creatinine
    expect(calc()).toEqual(['egfr'])
  })
})

describe('third review: pages of another day or person', () => {
  const day = (iso: string, printed = iso) => ({ printed, iso, candidates: [] })
  const EITHER = { printed: '02/01/2025', iso: null, candidates: ['2025-01-02', '2025-02-01'] }
  const two = (more: Partial<ExtractedReport> = {}, rows: FakeRow[] = [FERRITIN, { ...TSH, page: 2 }]) => report(rows, { pageCount: 2, ...more })
  const kinds = (id: string, name: string) => rowOf(id, name).issues.map((i) => i.kind)
  /** Page 1 first, `before` what Ali does with it, then page 2 with what `late` adds. */
  async function recovered(late: Partial<ExtractedReport>, first: Partial<ExtractedReport>, before: (id: string) => void, rows?: FakeRow[], printed?: (n: number) => TextItem[]): Promise<string> {
    const bad = new Set([2])
    const deps = pagedReader((pages) => two({ ...first, ...(pages.includes(2) ? late : {}) }, rows), 2, bad, undefined, printed)
    const [o] = await importFiles(store, rami.id, [file('late.pdf')], deps)
    const id = (o as { reportId: string }).reportId
    before(id)
    bad.clear()
    await retryBatch(store, getReview(store, id).retryBatchId!, deps)
    return id
  }
  const add = (id: string): void => {
    acceptAll(id)
    confirmReport(store, id, {})
  }

  it('R3-4: the date chosen for a report is compared with what each page prints', async () => {
    const pages = { collected: EITHER, pageCollected: [{ page: 1, collected: EITHER }, { page: 2, collected: day('2025-01-02', '2 Jan 2025') }] }
    const id = await importText('dates.pdf', two(pages))
    acceptAll(id)
    expect(kinds(id, 'TSH')).toEqual([])
    const v = answerDate(store, id, 'collectedAt', '2025-02-01')
    expect(kinds(id, 'TSH')).toEqual(['other_page'])
    expect(rowOf(id, 'TSH')).toMatchObject({ accepted: false })
    expect(rowOf(id, 'Ferritin')).toMatchObject({ accepted: true, issues: [] })
    expect(v.blockers.join(' ')).toMatch(/1 row still needs checking/)
    // The other answer fits every page: nothing is asked.
    answerDate(store, id, 'collectedAt', '2025-01-02')
    expect(kinds(id, 'TSH')).toEqual([])
    acceptAll(id)
    expect(confirmReport(store, id, {})).toEqual({ confirmed: 2 })
  })
  it('R3-4: also for a page read later, and never for the page whose own date he corrected', async () => {
    const id = await recovered({ pageCollected: [{ page: 1, collected: EITHER }, { page: 2, collected: day('2025-01-02') }] }, { collected: EITHER, pageCollected: [{ page: 1, collected: EITHER }] }, () => undefined)
    expect(kinds(id, 'TSH')).toEqual([])
    answerDate(store, id, 'collectedAt', '2025-02-01')
    expect(kinds(id, 'TSH')).toEqual(['other_page'])
    // A misread year: he types the date, and the pages that print that same misread date ask nothing.
    const wrong = day('2095-03-01')
    const typed = await importText('typed.pdf', two({ accession: 'T-1', collected: wrong, pageCollected: [{ page: 1, collected: wrong }, { page: 2, collected: wrong }] }))
    answerDate(store, typed, 'collectedAt', '2025-03-01')
    expect([kinds(typed, 'Ferritin'), kinds(typed, 'TSH')]).toEqual([[], []])
    // Two readings of page 1 disagreed: the reading he did not choose is not another report's date.
    const disputed = { printed: '02/07/2025 / 02/01/2025', iso: null, candidates: ['2025-07-02', '2025-01-02'], disputed: [{ printed: '02/07/2025', candidates: ['2025-07-02'] }, { printed: '02/01/2025', candidates: ['2025-01-02'] }] }
    const two2 = await importText('disputed.pdf', two({ accession: 'T-2', collected: disputed, pageCollected: [{ page: 1, collected: day('2025-07-02', '02/07/2025') }] }))
    answerDate(store, two2, 'collectedAt', '2025-01-02')
    expect(kinds(two2, 'Ferritin')).toEqual([])
  })

  const MAYA = [{ page: 2, name: 'Maya Khalil', dateOfBirth: day('1990-01-01') }]
  it("R3-5: another person's page changes nothing on the report it is in", async () => {
    const COMMA: FakeRow = { ...FERRITIN, reportedText: '1,250', value: 1250, decimals: 0 }
    const page2 = { fasting: true, decimalComma: true, amended: true, accession: 'M-9' }
    for (const before of [add, () => undefined]) {
      const id = await recovered({ ...page2, pagePatients: MAYA }, {}, before, [COMMA, { ...TSH, page: 2 }])
      expect(store.getReport(id)).toMatchObject({ fasting: null, accession: null, extract: { decimalComma: null, amended: false } })
      expect(rowOf(id, 'Ferritin')).toMatchObject({ measure: { value: 1250 }, added: before === add })
      expect(store.listReportResults(id)[0].fasting).toBeNull()
      deleteReportOrDiscard(id)
    }
    // Another day's page: the same. A page that is his: the facts are taken.
    const otherDay = await recovered({ ...page2, pageCollected: [{ page: 2, collected: day('2024-01-09') }] }, {}, add, [COMMA, { ...TSH, page: 2 }])
    expect([store.getReport(otherDay)!.fasting, rowOf(otherDay, 'Ferritin').measure!.value]).toEqual([null, 1250])
    deleteReportOrDiscard(otherDay)
    const own = await recovered({ fasting: true, decimalComma: true }, {}, add, [COMMA, { ...TSH, page: 2 }])
    expect([store.getReport(own)!.fasting, rowOf(own, 'Ferritin').measure!.value]).toEqual([true, 1.25])
  })
  it("R3-5: nor when the whole file is read at once; the person's own pages still count", async () => {
    const facts = (pages: number[]): Partial<ExtractedReport> => (pages.includes(2) ? { fasting: true, decimalComma: true, accession: 'M-9' } : { fasting: false })
    for (const other of [{ pagePatients: MAYA }, { pageCollected: [{ page: 2, collected: day('2024-01-09') }] }, {}] as Partial<ExtractedReport>[]) {
      const patient = { name: 'Rami Haddad', dateOfBirth: day('1984-03-12'), sex: null }
      const deps = pagedReader((pages) => two({ patient, ...other, ...facts(pages) }), 2, new Set())
      const [o] = await importFiles(store, rami.id, [file('once.pdf')], deps)
      const id = (o as { reportId: string }).reportId
      const own = Object.keys(other).length === 0
      expect(store.getReport(id)).toMatchObject({ fasting: own, accession: own ? 'M-9' : null, extract: { decimalComma: own ? true : null } })
      expect(store.listReportResults(id).map((r) => r.reportedName)).toEqual(['Ferritin', 'TSH'])
      discardReport(store, id)
    }
  })
  const deleteReportOrDiscard = (id: string): void => void (store.getReport(id)!.status === 'confirmed' ? deleteReport(store, id) : discardReport(store, id))

  it("R3-8: a line added from another person's or another day's page asks what its other rows ask", async () => {
    const line = (n: number): TextItem[] => (n === 2 ? [item('Zinc', 50, 250, 900), item('5.4', 400, 450, 900), item('mg/L', 500, 560, 900)] : [])
    for (const late of [{ pagePatients: MAYA }, { pageCollected: [{ page: 2, collected: day('2024-01-09') }] }] as Partial<ExtractedReport>[]) {
      const id = await recovered(late, {}, add, undefined, line)
      const l = getReview(store, id).unreadLines[0]
      expect(l.text).toMatch(/Zinc/)
      answerUnread(store, id, l.id, 'add')
      expect(rowOf(id, 'Zinc').issues.map((i) => i.message)).toEqual(expect.arrayContaining(rowOf(id, 'TSH').issues.map((i) => i.message)))
      expect(kinds(id, 'Zinc')).toContain('other_page')
      deleteReport(store, id)
    }
    const own = await recovered({}, {}, add, undefined, line)
    answerUnread(store, own, getReview(store, own).unreadLines[0].id, 'add')
    expect(kinds(own, 'Zinc')).not.toContain('other_page')
  })

  it('R3-17: a Retry that stopped before the check for unread lines finishes it next time, on an added report too', async () => {
    const line = (n: number): TextItem[] => (n === 2 ? [item('Zinc', 50, 250, 900), item('5.4', 400, 450, 900), item('mg/L', 500, 560, 900)] : [])
    const db = (store as unknown as { db: { exec(sql: string): void } }).db
    let deps: ImportDeps = {}
    const bad = new Set([2, 3])
    deps = pagedReader(() => report([FERRITIN, { ...TSH, page: 2 }], { pageCount: 3 }), 3, bad, undefined, line)
    const [o] = await importFiles(store, rami.id, [file('stop.pdf')], deps)
    const id = (o as { reportId: string }).reportId
    add(id)
    db.exec("CREATE TRIGGER boom BEFORE INSERT ON report_unread_lines BEGIN SELECT RAISE(ABORT, 'disk'); END")
    bad.delete(2)
    await retryBatch(store, batchOf(), deps)
    db.exec('DROP TRIGGER boom')
    expect(getReview(store, id)).toMatchObject({ linesUnchecked: true, unreadLines: [] })
    // Page 3 is read now: page 2's lines are still looked for.
    bad.clear()
    await retryBatch(store, batchOf(), deps)
    expect(getReview(store, id)).toMatchObject({ linesUnchecked: false, unreadLines: [expect.objectContaining({ page: 2 })] })
    // The same when no page is left to read.
    store.replaceUnreadLines(id, [])
    setLinesUnchecked(store, id, true, new Set([2]))
    store.updateBatchFile(batchOf(), 0, { state: 'interrupted', failedPages: [] })
    await retryBatch(store, batchOf(), deps)
    expect(getReview(store, id)).toMatchObject({ linesUnchecked: false, unreadLines: [expect.objectContaining({ page: 2 })] })
  })
})

describe('third review: decimals', () => {
  it('R3-9: when a later page writes decimals the other way, the unclear numbers wait again', async () => {
    const rows: FakeRow[] = [{ ...FERRITIN, reportedText: '1,250', value: 1250, decimals: 0 }, { ...FERRITIN, reportedName: 'Typed', reportedText: '2,500', value: 2500 }, { ...FERRITIN, reportedName: 'Clear', reportedText: '5.4', value: 5.4 }, { ...TSH, page: 2, reportedText: '2,1', value: 2.1 }]
    const bad = new Set([2])
    const deps = pagedReader((pages) => report(rows, { pageCount: 2, decimalComma: pages.includes(2) ? null : false }), 2, bad)
    const [o] = await importFiles(store, rami.id, [file('styles.pdf')], deps)
    const id = (o as { reportId: string }).reportId
    correctRow(store, { resultId: rowOf(id, 'Typed').resultId, field: 'value', value: '2400' })
    acceptAll(id)
    confirmReport(store, id, {})
    bad.clear()
    await retryBatch(store, batchOf(), deps)
    expect(rowOf(id, 'Ferritin')).toMatchObject({ added: false, accepted: false, measure: { value: 1250 } })
    expect(rowOf(id, 'Ferritin').issues[0].message).toMatch(/1250 or 1.25/)
    expect(rowOf(id, 'Typed').added).toBe(true)
    expect(rowOf(id, 'Clear').added).toBe(true)
    expect(store.getReport(id)!.extract!.decimalComma).toBeNull()
    acceptRows(store, id, [rowOf(id, 'Ferritin').resultId])
    expect(rowOf(id, 'Ferritin').accepted).toBe(true)
  })

  it('R3-10: a decimal 1.4.0 saved 1,000 times too high is read again when HealthLine opens; nothing else is', async () => {
    const rows: FakeRow[] = [
      { ...TSH, reportedText: '0.125', value: 125, decimals: 0, refText: '0.400 - 4,0', refLow: 400, refHigh: 4 },
      { ...FERRITIN, reportedName: 'Typed', reportedText: '0.125', value: 0.125 },
      { ...FERRITIN, reportedName: 'Thousands', reportedText: '248.000', value: 248000 },
      { ...FERRITIN, reportedName: 'Fine', reportedText: '0.125', value: 0.125 },
      { ...FERRITIN, reportedName: 'Range', reportedText: '0,5', value: 0.5, refText: '0.100 - 0.400', refLow: 100, refHigh: 400 }
    ]
    const id = await importText('legacy.pdf', report(rows, { decimalComma: true }))
    store.correctResult(rowOf(id, 'Typed').resultId, 'value', 125)
    acceptAll(id)
    confirmReport(store, id, {})
    store.seedCatalogue(CATALOGUE)
    expect(rowOf(id, 'TSH')).toMatchObject({ added: false, accepted: false, reportedText: '0.125', measure: { value: 0.125, decimals: 3 } })
    expect(rowOf(id, 'TSH').issues[0]).toMatchObject({ field: 'value', severity: 'meaning', message: expect.stringMatching(/0.125/) })
    expect(rowOf(id, 'Range')).toMatchObject({ added: false, ref: { low: 0.1, high: 0.4 } })
    for (const n of ['Typed', 'Thousands', 'Fine']) expect(rowOf(id, n), n).toMatchObject({ added: true, issues: [] })
    expect(store.getReport(id)!.pendingNote).toBe('2 rows to check')
    acceptAll(id)
    confirmReport(store, id, {})
    store.seedCatalogue(CATALOGUE)
    expect(store.listReportsWithWaitingRows(rami.id)).toEqual([])
  })
})

// ---------- fourth review (24 December 2026) ----------

describe('fourth review: samples and pages', () => {
  const day = (iso: string, printed = iso) => ({ printed, iso, candidates: [] })
  const CREATININE: FakeRow = { reportedName: 'Creatinine', reportedText: '1.0', unit: 'mg/dL', testId: 'creatinine' }
  const add = (id: string): void => {
    acceptAll(id)
    confirmReport(store, id, {})
  }
  const MAYA = [{ page: 2, name: 'Maya Khalil', dateOfBirth: day('1990-01-01') }]

  it('R4-1: a plain "URINE" heading or sample line found by Retry reopens a creatinine already added', async () => {
    for (const found of [{ section: 'URINE' }, { section: 'Specimen: Urine' }, { specimen: 'Urine' }] as Partial<ExtractedRow>[]) {
      const bad = new Set([2])
      const deps = pagedReader((pages) => report([{ ...CREATININE, ...(pages.includes(2) ? found : {}) }, { ...TSH, page: 2 }], { pageCount: 2 }), 2, bad)
      const [o] = await importFiles(store, rami.id, [file('plain.pdf')], deps)
      const id = (o as { reportId: string }).reportId
      add(id)
      bad.clear()
      await retryBatch(store, getReview(store, id).retryBatchId!, deps)
      expect(rowOf(id, 'Creatinine'), JSON.stringify(found)).toMatchObject({ added: false, accepted: false, testId: 'urine-creatinine' })
      expect(store.confirmedResults(rami.id, 'creatinine')).toEqual([])
      deleteReport(store, id)
    }
  })

  it('R4-2: a page of another day never lends its sample to a line added by hand', async () => {
    const lines = (n: number): TextItem[] => (n === 2 ? [item('Urinalysis', 50, 200, 100)] : [item('Creatinine', 50, 250, 900), item('1.0', 400, 450, 900), item('mg/dL', 500, 560, 900)])
    const deps = pagedReader(() => report([FERRITIN, { ...TSH, page: 2 }], { pageCount: 2, pageCollected: [{ page: 2, collected: day('2024-01-09') }] }), 2, new Set(), undefined, lines)
    const [o] = await importFiles(store, rami.id, [file('lend.pdf')], deps)
    const id = (o as { reportId: string }).reportId
    answerUnread(store, id, getReview(store, id).unreadLines.find((l) => /Creatinine/.test(l.text))!.id, 'add')
    expect(rowOf(id, 'Creatinine').testId).toBe('creatinine')
  })

  it("R4-3: on a scan without a table, another person's page says nothing about the report", async () => {
    const original = await confirmed('first.pdf', report([FERRITIN], { accession: 'N-9' }))
    const at = (str: string, x: number, y: number) => item(str, x, x + 9 * str.length, y)
    const lines = (n: number): TextItem[] =>
      n === 1
        ? [at('Cedar Test Lab', 50, 40), at('Patient: Rami Haddad', 50, 80), at('Accession: N-9', 50, 110), at('Collected: 2025-03-01', 50, 140), at('Zinc 5.4 mg/L', 50, 900)]
        : [at('Cedar Test Lab', 50, 40), at('AMENDED REPORT', 50, 60), at('Patient: Maya Khalil', 50, 80), at('Copper 7.4 mg/L', 50, 900)]
    const deps = pagedReader(() => { throw new ExtractError('no table', 'failed') }, 2, new Set(), undefined, lines)
    const [o] = await importFiles(store, rami.id, [file('loose.pdf')], deps)
    const id = (o as { reportId: string }).reportId
    expect(store.getReport(id)).toMatchObject({ accession: 'N-9', supersedesReportId: null, extract: { amended: false } })
    expect(store.getReport(original)!.status).toBe('confirmed')
  })

  it("R4-4: the lab's date order also tells the pages apart", async () => {
    const either = (printed: string, ...candidates: string[]) => ({ printed, iso: null, candidates })
    const one = either('02/01/2025', '2025-01-02', '2025-02-01')
    const two = either('01/02/2025', '2025-02-01', '2025-01-02')
    const pages = { collected: one, pageCollected: [{ page: 1, collected: one }, { page: 2, collected: two }] }
    const id = await importText('swap.pdf', report([FERRITIN, { ...TSH, page: 2 }], { pageCount: 2, ...pages }))
    answerDate(store, id, 'collectedAt', '2025-01-02')
    expect(rowOf(id, 'TSH').issues.map((i) => i.kind)).toEqual(['other_page'])
    expect(rowOf(id, 'Ferritin').issues).toEqual([])
    // Known from an earlier report of the lab: asked at the import too.
    const again = await importText('swap2.pdf', report([FERRITIN, { ...TSH, page: 2 }], { accession: 'S-2', pageCount: 2, ...pages }))
    expect(store.getReport(again)!.collectedAt).toMatch(/^2025-01-02/)
    expect(rowOf(again, 'TSH').issues.map((i) => i.kind)).toEqual(['other_page'])
    expect(rowOf(again, 'Ferritin').issues).toEqual([])
  })

  it('R4-5: a date only the AI could read on a later page is compared too', async () => {
    const at = (str: string, x: number, y: number): TextItem => item(str, x, x + 9 * str.length, y)
    const page = (n: number, name: string, value: string, date: string | null): PageReading => ({
      page: n, source: 'ocr', width: 1000, height: 1400,
      items: [...(date ? [at(`Collected: ${date}`, 50, 100)] : []), at('Test', 100, 300), at('Result', 400, 300), at('Unit', 560, 300), at(name, 100, 360), at(value, 400, 360), at('ng/mL', 560, 360)]
    })
    const pages = [page(1, 'Ferritin', '88', '2025-01-01'), page(2, 'Vitamin D', '31', null)]
    const answers = [['Ferritin', '88', '2025-01-01'], ['Vitamin D', '31', '2025-02-03']]
    const provider = {
      kind: 'anthropic', model: 'fake', status: async () => ({ state: 'ready', provider: 'anthropic', model: 'fake' }),
      generate: async () => {
        const [label, value, collected] = answers.shift()!
        return { kind: 'ok', model: 'fake', json: { details: { lab_name: null, collected, reported: null }, rows: [{ section: null, label, label_alt: null, value, unit: 'ng/mL', reference: null, flag: null, column: 'current', previous_date: null, row_box: [100, 250, 700, 280], value_box: [400, 255, 420, 273] }] } }
      }
    } as unknown as AiModelProvider
    const png = PNG.sync.write(new PNG({ width: 1000, height: 1400 }))
    const doc = { kind: 'scan-pdf' as const, pageCount: 2, pages, images: new Map(pages.map((p) => [p.page, new Uint8Array(png)])), failedPages: [] }
    const ext = (await aiFirstReport(doc, detailsOf(pages, { catalogue: CATALOGUE }), { catalogue: CATALOGUE }, { provider, identity: { names: [], birthDates: [] } } as unknown as Parameters<typeof aiFirstReport>[3]))!
    expect(ext.pageCollected?.map((p) => [p.page, p.collected.iso?.slice(0, 10)])).toEqual([[1, '2025-01-01'], [2, '2025-02-03']])
  })
})

describe('fourth review: whose report it is', () => {
  const warning = async (profile: Profile, name: string, dob: string | null = null) => {
    const patient = { name, dateOfBirth: dob ? { printed: dob, iso: dob, candidates: [] } : null, sex: null }
    const [o] = await importFiles(store, profile.id, [file(`${profile.id}-${name}-${dob}.pdf`)], { extract: async () => report([FERRITIN], { patient }) })
    return getReview(store, (o as { reportId: string }).reportId).patientWarning
  }
  it("R4-6: a printed middle initial counts for the profile it fits better, never for a relative's", async () => {
    const alex = store.createProfile({ name: 'Alex Smith', dateOfBirth: '1960-05-01', sex: 'male' })
    store.createProfile({ name: 'Alex John Smith', dateOfBirth: '1990-05-01', sex: 'male' })
    store.createProfile({ name: 'Karim Smith', dateOfBirth: '1935-05-01', sex: 'male' })
    expect(await warning(alex, 'Alex J. Smith')).toMatch(/fits Alex John Smith's profile better/)
    expect(await warning(alex, 'Alex K. Smith')).toBeNull() // the father's initial, printed on every report
    expect(await warning(alex, 'Alex J. Smith', '1960-05-01')).toBeNull()
  })
  it('R4-7: a report that leaves out "Jr" but prints his birth date is his', async () => {
    const son = store.createProfile({ name: 'Alex Test Jr', dateOfBirth: '1990-05-01', sex: 'male' })
    expect(await warning(son, 'Alex Test', '1990-05-01')).toBeNull()
    expect(await warning(son, 'Alex Test')).toMatch(/may not be/)
  })
})

describe('fourth review: numbers', () => {
  const provider: AiModelProvider = { kind: 'anthropic', model: 'fake', status: async () => ({ state: 'ready', provider: 'anthropic', model: 'fake' }), generate: async () => { throw new Error('not called') } }
  const page = (n: number, source: 'ocr' | 'text', rows: [string, string, string, string][]): PageReading => ({
    page: n, source, width: 1000, height: 1400,
    items: [
      item('Test', 100, 160, 300), item('Result', 400, 470, 300), item('Unit', 560, 610, 300), item('Reference range', 720, 880, 300),
      ...rows.flatMap(([a, b, c, d], i) => [item(a, 100, 260, 360 + i * 40), item(b, 400, 460, 360 + i * 40), item(c, 560, 620, 360 + i * 40), item(d, 720, 860, 360 + i * 40)])
    ]
  })
  it('R4-8: the printed-text pages of a mixed PDF count for the decimal style, and are held to it', async () => {
    const pages = [page(1, 'text', [['Hemoglobin', '13,1', 'g/dL', '12,0 - 16,0'], ['Ferritin', '1,250', 'ng/mL', '']]), page(2, 'ocr', [['Potassium', '4.2', 'mmol/L', '3.5 - 5.1'], ['Zinc', '1,250', 'mg/L', '']])]
    const doc = { kind: 'scan-pdf' as const, pageCount: 2, pages, images: new Map([[2, new Uint8Array()]]), failedPages: [] }
    const ext = (await aiFirstReport(doc, { ...detailsOf(pages, { catalogue: CATALOGUE }) }, { catalogue: CATALOGUE }, { provider, standIn: true, identity: { names: [], birthDates: [] } } as unknown as Parameters<typeof aiFirstReport>[3]))!
    expect(ext.decimalComma).toBeNull()
    for (const n of ['Zinc', 'Ferritin']) expect(ext.rows.find((r) => r.reportedName === n)!.issues.map((i) => i.kind), n).toContain('missing_decimal')
  })

  it('R4-9: Retry asks about the value and the range of one row, each on its own', async () => {
    const rows: FakeRow[] = [{ ...FERRITIN, reportedText: '1,250', value: 1250, decimals: 0, refText: '1,000 - 2,000', refLow: 1000, refHigh: 2000 }, { ...TSH, page: 2, reportedText: '2,1', value: 2.1, refText: null }]
    for (const was of [false, null]) {
      const bad = new Set([2])
      const deps = pagedReader((pages) => report(rows, { pageCount: 2, decimalComma: pages.includes(2) ? (was === null ? true : null) : was }), 2, bad)
      const [o] = await importFiles(store, rami.id, [file('both.pdf')], deps)
      const id = (o as { reportId: string }).reportId
      acceptAll(id)
      confirmReport(store, id, {})
      bad.clear()
      await retryBatch(store, getReview(store, id).retryBatchId!, deps)
      expect(rowOf(id, 'Ferritin').issues.map((i) => i.field).sort(), String(was)).toEqual(['ref', 'value'])
      correctRow(store, { resultId: rowOf(id, 'Ferritin').resultId, field: 'value', value: '1.25' })
      expect(rowOf(id, 'Ferritin').issues.map((i) => i.field)).toEqual(['ref'])
      expect(() => confirmReport(store, id, {})).toThrow(/needs? checking/)
      deleteReport(store, id)
    }
  })

  const legacyRows: FakeRow[] = [{ ...TSH, reportedText: '0.125', value: 125, decimals: 0 }]
  it('R4-10: a report that comes back when its amendment is deleted is checked before it counts', async () => {
    const original = await confirmed('old.pdf', report(legacyRows, { accession: 'L-1', decimalComma: true }))
    const amended = await confirmed('new.pdf', report([{ ...TSH, reportedText: '0,130', value: 0.13, decimals: 3 }], { accession: 'L-1', amended: true, decimalComma: true }))
    expect(store.getReport(original)!.status).toBe('superseded')
    store.seedCatalogue(CATALOGUE)
    deleteReport(store, amended)
    expect(store.confirmedResults(rami.id, 'tsh')).toEqual([])
    expect(rowOf(original, 'TSH')).toMatchObject({ added: false, measure: { value: 0.125 } })
  })

  it('R4-11: "1,250" that 1.4.0 read as 1250 beside "0,125" is read again, and nothing else is', async () => {
    const rows: FakeRow[] = [
      { ...TSH, reportedText: '0,125', value: 0.125, decimals: 3, refText: null },
      { ...FERRITIN, reportedText: '1,250', value: 1250, decimals: 0 },
      { ...FERRITIN, reportedName: 'Range', reportedText: '5', value: 5, refText: '1,000 - 2,000', refLow: 1000, refHigh: 2000 }
    ]
    const id = await confirmed('three.pdf', report(rows, { decimalComma: null }))
    const plain = await confirmed('none.pdf', report([{ ...FERRITIN, reportedText: '1,250', value: 1250, decimals: 0 }], { accession: 'P-1', decimalComma: null, collected: { printed: '2024-03-01', iso: '2024-03-01', candidates: [] } }))
    store.seedCatalogue(CATALOGUE)
    expect(rowOf(id, 'Ferritin')).toMatchObject({ added: false, measure: { value: 1.25 } })
    expect(rowOf(id, 'Range')).toMatchObject({ added: false, ref: { low: 1, high: 2 } })
    expect(rowOf(id, 'TSH').added).toBe(true)
    expect(rowOf(plain, 'Ferritin').added).toBe(true)
    acceptAll(id)
    confirmReport(store, id, {})
    store.seedCatalogue(CATALOGUE)
    expect(store.listReportsWithWaitingRows(rami.id)).toEqual([])
  })
})

describe('fourth review: the scan check', () => {
  const line = (...parts: [string, number][]): PageReading => ({ page: 1, source: 'ocr', width: 1000, height: 1000, items: [item('Creatinine', 50, 160), ...parts.map(([t, x]) => item(t, x, x + 9 * t.length))] })
  const check = (value: string, unit: string, ...parts: [string, number][]) => ocrCheck({ ...vision('Creatinine', value, unit), valueBox: [300, 500, 340, 520] }, line(...parts), { decimalComma: false })

  it("R4-12: the unit of the result before it is not this result's", () => {
    expect(check('1.0', 'umol/L', ['88', 180], ['umol/L', 210], ['1.0', 310], ['mg/dL', 380]).loose).toBe(true)
    expect(check('1.0', 'mg/dL', ['88', 180], ['umol/L', 210], ['1.0', 310], ['mg/dL', 380]).loose).toBe(false)
    // A unit column printed before the results still counts.
    expect(check('1.0', 'mg/dL', ['mg/dL', 210], ['1.0', 310], ['0.7 - 1.3', 420]).loose).toBe(false)
    expect(check('1.0', 'mg/dL', ['mg/dL', 210], ['1.0', 310], ['H', 380], ['88', 420], ['umol/L', 460]).loose).toBe(false)
  })
  it('R4-13: a flag between the result and its power of ten hides nothing', () => {
    for (const flag of ['H', 'L', 'HH', '(H)', '*', '\u2191', 'High']) {
      expect(check('6.1', '/uL', ['6.1', 310], [flag, 360], ['10\u00b3', 420], ['/uL', 480]).loose, flag).toBe(true)
      expect(check('6.1', '10^3/uL', ['6.1', 310], [flag, 360], ['10^3/uL', 420]).loose, flag).toBe(false)
    }
  })
  it('R4-14: a range of counts read as separate words is not one number', () => {
    const far = (...parts: [string, number][]) => ocrCheck({ ...vision('Pus cells', '4', '/HPF'), valueBox: [300, 500, 312, 520] }, line(...parts), { decimalComma: false })
    expect(far(['4', 300], ['\u2013', 330], ['8', 350], ['/HPF', 400]).loose).toBe(true)
    expect(far(['4', 300], ['-8', 330], ['/HPF', 400]).loose).toBe(true)
    expect(far(['4', 300], ['/HPF', 340], ['0', 420], ['-', 440], ['5', 460]).loose).toBe(false)
  })
  it('R4-15: a doubt about the unit is asked about the unit, not the value', async () => {
    const pages: PageReading[] = [{ page: 1, source: 'ocr', width: 1000, height: 1400, items: [
      item('Test', 100, 160, 300), item('Result', 400, 470, 300), item('Unit', 560, 610, 300),
      item('Creatinine', 100, 260, 360), item('1.0', 400, 430, 360), item('mg/dL', 560, 620, 360), item('88', 720, 740, 360), item('umol/L', 760, 820, 360)
    ] }]
    const provider = { kind: 'anthropic', model: 'fake', status: async () => ({ state: 'ready', provider: 'anthropic', model: 'fake' }), generate: async () => ({ kind: 'ok', model: 'fake', json: { details: { lab_name: null, collected: null, reported: null }, rows: [{ section: null, label: 'Creatinine', label_alt: null, value: '1.0', unit: 'umol/L', reference: null, flag: null, column: 'current', previous_date: null, row_box: [100, 358, 900, 382], value_box: [400, 360, 430, 380] }] } }) } as unknown as AiModelProvider
    const doc = { kind: 'scan-pdf' as const, pageCount: 1, pages, images: new Map([[1, new Uint8Array(PNG.sync.write(new PNG({ width: 1000, height: 1400 })))]]), failedPages: [] }
    const ext = (await aiFirstReport(doc, detailsOf(pages, { catalogue: CATALOGUE }), { catalogue: CATALOGUE }, { provider, identity: { names: [], birthDates: [] } } as unknown as Parameters<typeof aiFirstReport>[3]))!
    expect(ext.rows[0].issues.filter((i) => i.kind === 'low_confidence').map((i) => i.field)).toEqual(['unit'])
  })
})
