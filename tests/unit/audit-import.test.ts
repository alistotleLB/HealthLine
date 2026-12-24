// Audit of 1.4.0 (December 2026): ways wrong data could get into the record, findings A4 to A9, A12, A27 to A39 and A80.
// Page and table readers are small fakes; everything after them is the real import, Review and store.
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { decimalStyleOf, parseDate, parseNumber } from '../../src/core/parse'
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
import { anyImportRunning, dismissBatch, unfinishedBatches } from '../../src/main/services/batch'
import { derivedOf } from '../../src/main/services/derived'
import { deleteReport } from '../../src/main/services/delete-report'
import { answerDuplicate } from '../../src/main/services/duplicates'
import { importFiles, retryBatch, withPrintedTime, type ImportDeps } from '../../src/main/services/import'
import { savePages } from '../../src/main/services/pages'
import { answerUnread } from '../../src/main/services/unread'
import { acceptRows, answerDate, confirmReport, correctRow, getReview, removeRow } from '../../src/main/services/review'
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
    const arrow = rowsToExtracted([vision('Glucose', '5,9↑', 'mmol/L')], 1)[0]
    expect([arrow.value, arrow.reportedText, arrow.labFlag]).toEqual([5.9, '5,9', '↑']) // the lab's arrow is a flag, not a digit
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
    expect(() => confirmReport(store, id, {})).toThrow(/needs checking/)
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
