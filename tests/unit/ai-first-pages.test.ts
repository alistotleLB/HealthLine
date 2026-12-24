// Two-page scans read by a fake model (N-018), where the second page needs what the first one printed: whose report
// it is, which sample it is about, and what a failed safety check must do. Synthetic pages only.
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { PNG } from 'pngjs'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AiModelProvider, ModelRequest, ModelResponse } from '../../src/main/ai/types'
import { CATALOGUE } from '../../src/main/db/catalogue'
import { Store } from '../../src/main/db/store'
import type { PageReading, TextItem } from '../../src/main/extract/page'
import type { ReadDocumentResult } from '../../src/main/extract/scan'
import { unfinishedBatches } from '../../src/main/services/batch'
import { importFiles, retryBatch, type ImportDeps } from '../../src/main/services/import'
import { confirmReport, discardReport, getReview, otherPeople, rematchSamples } from '../../src/main/services/review'
import type { Profile } from '../../src/shared/types'

const root = join(process.cwd(), '.test-data')
const W = 1400
const H = 1000

interface PrintedRow {
  name: string
  value: string
  unit: string
  ref: string
}
interface PrintedPage {
  title: string
  patient: string | null
  dob?: string | null
  /** Any other printed line above the table (a signature, a doctor). */
  extra?: string
  rows: PrintedRow[]
  /** Rows printed on the page that the model does not return. */
  missed?: PrintedRow[]
}

const GLUCOSE: PrintedRow = { name: 'Glucose (fasting)', value: '92', unit: 'mg/dL', ref: '70 - 100' }
const TSH: PrintedRow = { name: 'TSH', value: '1.80', unit: 'mIU/L', ref: '0.27 - 4.20' }
const FERRITIN: PrintedRow = { name: 'Ferritin', value: '84', unit: 'ng/mL', ref: '30 - 400' }
const CREATININE: PrintedRow = { name: 'Creatinine', value: '1.02', unit: 'mg/dL', ref: '0.70 - 1.30' }
const URINE_CREATININE: PrintedRow = { name: 'Creatinine', value: '110', unit: 'mg/dL', ref: '20 - 320' }
const URINE_SODIUM: PrintedRow = { name: 'Sodium', value: '95', unit: 'mmol/L', ref: '40 - 220' }

let store: Store
let dir: string
let rami: Profile
let png: Uint8Array

beforeAll(() => {
  const img = new PNG({ width: W, height: H })
  img.data.fill(255)
  png = new Uint8Array(PNG.sync.write(img))
})

beforeEach(() => {
  mkdirSync(root, { recursive: true })
  dir = mkdtempSync(join(root, 'aipages-'))
  store = Store.open(dir)
  store.seedCatalogue(CATALOGUE)
  rami = store.createProfile({ name: 'Rami Haddad', dateOfBirth: '1984-03-12', sex: 'male' })
})

afterEach(() => {
  store.close()
  rmSync(dir, { recursive: true, force: true })
})

const at = (str: string, x: number, y: number, h = 14): TextItem => ({ str, x0: x, x1: x + 8 * str.length, top: y, bottom: y + h, h, arabic: false, conf: 0.96 })

function reading(page: number, p: PrintedPage): PageReading {
  const items: TextItem[] = [at(p.title, 60, 20, 22), at('Cedar Laboratory', 60, 40, 16)]
  if (p.patient) items.push(at(`Patient: ${p.patient}`, 60, 70))
  if (p.dob) items.push(at(`Date of birth: ${p.dob}`, 60, 95))
  if (p.extra) items.push(at(p.extra, 60, 120))
  items.push(at('Collected: 26/10/2026', 700, 70))
  items.push(at('Test', 60, 150), at('Result', 500, 150), at('Unit', 650, 150), at('Reference range', 800, 150))
  ;[...p.rows, ...(p.missed ?? [])].forEach((r, i) => {
    const y = 200 + 40 * i
    items.push(at(r.name, 60, y), at(r.value, 500, y), at(r.unit, 650, y), at(r.ref, 800, y))
  })
  return { page, width: W, height: H, source: 'ocr', items }
}

/** Answers each page asked for, in order, with the rows printed on it. */
class PagesModel implements AiModelProvider {
  readonly kind = 'anthropic' as const
  readonly model = 'fake-pages'
  constructor(private readonly queue: PrintedPage[]) {}
  async status() {
    return { state: 'ready' as const, provider: 'anthropic' as const, model: this.model }
  }
  async generate(_req: ModelRequest): Promise<ModelResponse> {
    const p = this.queue.shift()!
    return {
      kind: 'ok',
      model: this.model,
      json: {
        rows: p.rows.map((r, i) => ({
          section: null,
          label: r.name,
          label_alt: null,
          value: r.value,
          unit: r.unit,
          reference: r.ref,
          flag: null,
          column: 'current',
          previous_date: null,
          row_box: [55, 188 + 40 * i, 1000, 226 + 40 * i],
          value_box: [495, 188 + 40 * i, 600, 226 + 40 * i]
        }))
      }
    }
  }
}

/** Import deps for these pages; `fail` lists the pages that cannot be read the first time. */
function depsFor(pages: PrintedPage[], opts: { ai?: boolean; fail?: number[] } = {}): ImportDeps {
  const failing = new Set(opts.fail ?? [])
  const queue: PrintedPage[] = []
  const model = new PagesModel(queue)
  return {
    readDocument: async (_b, _m, o) => {
      const want = o?.pages ?? pages.map((_, i) => i + 1)
      const ok = o?.pages ? want : want.filter((n) => !failing.has(n))
      queue.push(...ok.map((n) => pages[n - 1]))
      return {
        kind: 'scan-pdf',
        pageCount: pages.length,
        pages: ok.map((n) => reading(n, pages[n - 1])),
        images: new Map(ok.map((n) => [n, png])),
        failedPages: want.filter((n) => !ok.includes(n)).map((page) => ({ page, message: 'This page could not be read.' }))
      } as ReadDocumentResult
    },
    ...(opts.ai === false ? {} : { aiRows: { provider: () => model } }),
    aiCheck: async () => undefined
  }
}

async function importPages(pages: PrintedPage[], opts: { ai?: boolean; fail?: number[] } = {}): Promise<{ reportId: string; deps: ImportDeps }> {
  const deps = depsFor(pages, opts)
  const bytes = new TextEncoder().encode(`%PDF-1.7 ${JSON.stringify(pages)}`).buffer as ArrayBuffer
  const [o] = await importFiles(store, rami.id, [{ name: 'scan.pdf', bytes }], deps)
  if (o.kind !== 'imported') throw new Error(`expected imported, got ${o.kind}: ${'message' in o ? o.message : ''}`)
  return { reportId: o.reportId, deps }
}

async function retryAll(deps: ImportDeps): Promise<void> {
  for (const b of unfinishedBatches(store, rami.id)) await retryBatch(store, b.batchId, deps)
}

const testIds = (reportId: string) => store.listReportResults(reportId).map((r) => r.testId)
const statuses = (reportId: string) => store.listReportResults(reportId).map((r) => r.status)

const RAMI = { patient: 'Rami Haddad', dob: '12/03/1984' }
const MAYA = { patient: 'Maya Khalil', dob: '05/09/1991' }

describe('one file with two people in it', () => {
  const pages: PrintedPage[] = [
    { title: 'Laboratory results', ...RAMI, rows: [GLUCOSE, TSH] },
    { title: 'Laboratory results', ...MAYA, rows: [FERRITIN, CREATININE] }
  ]

  it('adds nothing by itself and names the other person and page', async () => {
    const { reportId } = await importPages(pages)
    expect(store.getReport(reportId)!.status).toBe('pending_review')
    expect(statuses(reportId)).toEqual(['pending', 'pending', 'pending', 'pending'])
    const v = getReview(store, reportId)
    expect(v.patientWarning).toMatch(/page 2/i)
    expect(v.patientWarning).toContain('Maya Khalil')
    expect(() => confirmReport(store, reportId, {})).toThrow(/Maya Khalil/)
  })

  it('waits for Ali when a page names someone who cannot be compared with him (V3)', async () => {
    const { reportId } = await importPages([
      { title: 'Laboratory results', ...RAMI, rows: [GLUCOSE, TSH] },
      { title: 'Laboratory results', patient: 'مايا خليل', rows: [FERRITIN, CREATININE] }
    ])
    expect(store.getReport(reportId)!.extract!.pagePatients!.map((p) => p.name)).toContain('مايا خليل')
    expect(statuses(reportId)).toEqual(['pending', 'pending', 'pending', 'pending'])
  })

  it('names the other person when only the birth date is missing (V3)', async () => {
    const { reportId } = await importPages([pages[0], { ...pages[1], dob: undefined }])
    expect(getReview(store, reportId).patientWarning).toContain('Maya Khalil')
  })

  it('warns with AI off too', async () => {
    const { reportId } = await importPages(pages, { ai: false })
    expect(getReview(store, reportId).patientWarning).toContain('Maya Khalil')
  })

  it('warns when the other person\'s page is only read by Retry', async () => {
    const { reportId, deps } = await importPages(pages, { fail: [2] })
    expect(getReview(store, reportId).patientWarning).toBeNull()
    await retryAll(deps)
    expect(store.listReportResults(reportId)).toHaveLength(4)
    expect(store.getReport(reportId)!.status).toBe('pending_review')
    expect(getReview(store, reportId).patientWarning).toContain('Maya Khalil')
  })

  it('warns when only the later page prints a name, and it is not this profile\'s', async () => {
    const { reportId } = await importPages([{ ...pages[0], patient: null, dob: null }, pages[1]])
    expect(getReview(store, reportId).patientWarning).toContain('Maya Khalil')
  })

  it("warns for the profile's own name with another birth date, and for an initial with another surname", async () => {
    const first = { ...pages[0], dob: null }
    for (const other of [{ patient: 'Rami Haddad', dob: '05/09/1991' }, { patient: 'J. Smith', dob: null }]) {
      const { reportId } = await importPages([first, { ...pages[1], ...other }])
      expect(store.getReport(reportId)!.status, other.patient).toBe('pending_review')
      expect(getReview(store, reportId).patientWarning).toMatch(/page 2/)
      discardReport(store, reportId)
    }
  })

  it('warns when a short profile name fits both pages but the pages name different people', async () => {
    const short = store.createProfile({ name: 'Rami', dateOfBirth: '1984-03-12', sex: 'male' })
    const extract = (second: string) => ({ printedPatient: { name: 'Rami Haddad', dateOfBirth: null, dobIso: null, dobCandidates: [], sex: null }, pagePatients: [{ page: 1, name: 'Rami Haddad', dateOfBirth: null, days: [] }, { page: 2, name: second, dateOfBirth: null, days: [] }] }) as never
    expect(otherPeople(short, extract('Rami Khalil')).map((p) => p.page)).toEqual([2])
    expect(otherPeople(short, extract('HADDAD RAMI'))).toEqual([])
    expect(otherPeople(short, extract('Rami'))).toEqual([])
  })

  it('never warns for the same person: a slip in the name, capitals, no name, or a doctor named on page 2', async () => {
    const second: Partial<PrintedPage>[] = [
      { patient: 'RAMI HADDAD', dob: '12/03/1984' },
      { patient: 'Rarni Hadad', dob: '12/03/1984' },
      { patient: 'Haddad Rami', dob: null },
      { patient: null, dob: null, extra: 'Mrs Rana Khoury, laboratory director' }
    ]
    for (const [i, s] of second.entries()) {
      // A different value each time, so no file is taken for a copy of the one before.
      const { reportId } = await importPages([{ ...pages[0], rows: [{ ...GLUCOSE, value: String(80 + i) }] }, { ...pages[1], patient: null, dob: null, rows: [{ ...FERRITIN, value: String(60 + i) }], ...s }])
      expect(otherPeople(rami, store.getReport(reportId)!.extract), JSON.stringify(s)).toEqual([])
      expect(statuses(reportId), JSON.stringify(s)).toEqual(['confirmed', 'confirmed'])
      store.deleteConfirmedReport(reportId)
    }
  })
})

describe('a urine report whose first page is read by Retry', () => {
  const pages: PrintedPage[] = [
    { title: 'Urinalysis', ...RAMI, rows: [{ name: 'pH', value: '6.0', unit: '', ref: '5.0 - 8.0' }] },
    { title: 'Results (continued)', ...RAMI, rows: [URINE_CREATININE, URINE_SODIUM] }
  ]

  it.each([['with AI', true], ['without AI', false]])('the rows read before it stop being blood tests (%s)', async (_n, ai) => {
    const { reportId, deps } = await importPages(pages, { fail: [1], ai })
    const rows = store.listReportResults(reportId)
    expect(rows.map((r) => r.testId)).toEqual(['creatinine', 'sodium'])
    store.setAccepted(reportId, rows.map((r) => r.id))
    await retryAll(deps)
    const after = store.listReportResults(reportId)
    expect(rows.map((x) => after.find((r) => r.id === x.id)!.testId)).toEqual(['urine-creatinine', 'urine-sodium'])
    expect(after.some((r) => r.testId === 'creatinine' || r.testId === 'sodium')).toBe(false)
  })
})

describe('rows matched again after Retry', () => {
  it('keeps a test Ali accepted from the AI but asks about it, keeps his own choice, and keeps reading warnings', () => {
    const reportId = store.createReport({ profileId: rami.id, labName: 'Cedar Laboratory', collectedAt: '2026-10-26', status: 'pending_review', sourceKind: 'scan', pages: 2 } as never)
    const row = (name: string, issues: never[] = [], aiSuggested?: string) =>
      store.addResult({ reportId, testId: 'creatinine', reportedName: name, reportedText: '110', value: 110, unit: 'mg/dL', status: 'pending', accepted: true, review: { section: null, labelAlt: null, printedUnit: 'mg/dL', printedRef: null, printedFlag: null, issues, fieldBoxes: {}, candidates: [], box: null, ...(aiSuggested ? { aiSuggested } : {}) } } as never)
    const suggested = row('Creatinine', [], 'creatinine')
    const chosen = row('Creatinine')
    store.correctResult(chosen, 'testId', 'creatinine')
    const unsure = row('Creatinine', [{ field: 'test', kind: 'low_confidence', severity: 'check', message: 'Not read clearly.' }] as never)
    const plain = row('Creatinine')
    rematchSamples(store, reportId, 'Urinalysis\nCreatinine 110 mg/dL')
    // A row already accepted never changes test without a question (audit A31).
    expect(store.getResult(plain)).toMatchObject({ testId: 'urine-creatinine', accepted: false })
    expect(store.getResult(plain)!.review!.issues.map((i) => i.message).join()).toMatch(/no longer read as Creatinine/)
    expect(store.getResult(suggested)).toMatchObject({ testId: 'creatinine', accepted: false })
    expect(store.getResult(suggested)!.review!.issues[0].message).toMatch(/urine test/)
    expect(store.getResult(chosen)).toMatchObject({ testId: 'creatinine', accepted: true })
    expect(store.getResult(unsure)).toMatchObject({ testId: 'urine-creatinine', accepted: false })
    expect(store.getResult(unsure)!.review!.issues.map((i) => i.kind)).toContain('low_confidence')
  })
})

describe('a urine report whose second page is read by Retry', () => {
  const pages: PrintedPage[] = [
    { title: 'Urinalysis', ...RAMI, rows: [{ name: 'pH', value: '6.0', unit: '', ref: '5.0 - 8.0' }] },
    { title: 'Results (continued)', ...RAMI, rows: [URINE_CREATININE, URINE_SODIUM] }
  ]

  it('files page 2 as urine tests, exactly as when both pages are read at once', async () => {
    const once = await importPages(pages)
    const together = testIds(once.reportId).slice(1)
    expect(together).toEqual(['urine-creatinine', 'urine-sodium'])
    store.close()
    rmSync(dir, { recursive: true, force: true })
    dir = mkdtempSync(join(root, 'aipages-'))
    store = Store.open(dir)
    store.seedCatalogue(CATALOGUE)
    rami = store.createProfile({ name: 'Rami Haddad', dateOfBirth: '1984-03-12', sex: 'male' })
    const { reportId, deps } = await importPages(pages, { fail: [2] })
    await retryAll(deps)
    expect(testIds(reportId).slice(1)).toEqual(together)
  })
})

describe('a stop halfway', () => {
  it('right after the report was saved: Retry continues it, and never adds a page twice', async () => {
    const pages: PrintedPage[] = [
      { title: 'Laboratory results', ...RAMI, rows: [GLUCOSE, TSH] },
      { title: 'Laboratory results', ...RAMI, rows: [FERRITIN] }
    ]
    const { reportId, deps } = await importPages(pages, { fail: [2] })
    const [batch] = unfinishedBatches(store, rami.id)
    expect(store.getBatch(batch.batchId)!.files[0]).toMatchObject({ reportId, failedPages: [2] })
    // The pages are saved, then everything after that fails.
    store.db.exec("CREATE TRIGGER boom BEFORE INSERT ON report_unread_lines BEGIN SELECT RAISE(ABORT, 'disk'); END")
    const stop = vi.spyOn(store, 'confirmReportRows').mockImplementation(() => {
      throw new Error('stopped')
    })
    await retryAll(deps).catch(() => undefined)
    stop.mockRestore()
    store.db.exec('DROP TRIGGER boom')
    expect(store.getBatch(batch.batchId)!.files[0].failedPages).toEqual([])
    store.updateBatchFile(batch.batchId, 0, { state: 'interrupted', retryable: true } as never)
    await retryAll(deps)
    expect(testIds(reportId)).toEqual(['glucose-fasting', 'tsh', 'ferritin'])
  })
})

describe('the check for missed lines fails', () => {
  const page: PrintedPage = { title: 'Laboratory results', ...RAMI, rows: [GLUCOSE, TSH], missed: [CREATININE] }

  it('keeps the report, adds nothing by itself and says so', async () => {
    store.db.exec("CREATE TRIGGER boom BEFORE INSERT ON report_unread_lines BEGIN SELECT RAISE(ABORT, 'disk'); END")
    const { reportId } = await importPages([page])
    expect(store.getReport(reportId)!.status).toBe('pending_review')
    expect(statuses(reportId)).toEqual(['pending', 'pending'])
    expect(getReview(store, reportId).linesUnchecked).toBe(true)
  })

  it('says nothing when the check worked', async () => {
    const { reportId } = await importPages([page])
    const v = getReview(store, reportId)
    expect(v.unreadLines).toHaveLength(1)
    expect(v.linesUnchecked).toBe(false)
  })
})
