// Import batches: per-file progress, one failure never undoing the others, page failures kept with the rest of the
// report, Retry of only what failed, and batches interrupted by a closed app. The page reader, table reader and page
// store are replaced by small fakes, so these tests check the orchestration, not the reading.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CATALOGUE } from '../../src/main/db/catalogue'
import { Store } from '../../src/main/db/store'
import type { PageReading } from '../../src/main/extract/page'
import type { ExtractedReport, ExtractedRow } from '../../src/main/extract/types'
import { writeOriginal } from '../../src/main/files'
import { dismissBatch, recoverBatches, unfinishedBatches } from '../../src/main/services/batch'
import { importFiles, retryBatch, type ImportDeps, type ReadDocumentFn } from '../../src/main/services/import'
import { answerAmendQuestion } from '../../src/main/services/amend'
import { deleteReport } from '../../src/main/services/delete-report'
import { discardReport, getReview } from '../../src/main/services/review'
import { crossCheck } from '../../src/main/extract/compare'
import type { BatchProgress, ImportFile, Profile } from '../../src/shared/types'

const root = join(process.cwd(), '.test-data')
let store: Store
let dir: string
let rami: Profile

beforeEach(() => {
  mkdirSync(root, { recursive: true })
  dir = mkdtempSync(join(root, 'batch-'))
  store = Store.open(dir)
  store.seedCatalogue(CATALOGUE)
  rami = store.createProfile({ name: 'Rami Haddad', dateOfBirth: '1984-03-12', sex: 'male' })
})

afterEach(() => {
  store.close()
  rmSync(dir, { recursive: true, force: true })
})

// ---------- fakes ----------

/** A synthetic "PDF" whose bytes name it. */
const file = (name: string): ImportFile => ({ name, bytes: new TextEncoder().encode(`%PDF-1.7 synthetic ${name}`).buffer as ArrayBuffer })

/** Each page carries its rows as "label=value" items. */
type Doc = { pages: Record<number, string[]> }
const DOCS: Record<string, Doc> = {
  'one.pdf': { pages: { 1: ['TSH=2.10', 'Ferritin=88'] } },
  'two.pdf': { pages: { 1: ['Creatinine=0.92'] } },
  'three.pdf': { pages: { 1: ['Glucose=5.4'] } },
  'long.pdf': { pages: { 1: ['TSH=1.80'], 2: ['Ferritin=40', 'Creatinine=0.80'], 3: ['Glucose=5.9'] } }
}
const IDS: Record<string, string> = { TSH: 'tsh', Ferritin: 'ferritin', Creatinine: 'creatinine', Glucose: 'glucose-fasting' }

const page = (n: number, labels: string[]): PageReading => ({
  page: n,
  source: 'ocr',
  width: 1000,
  height: 1400,
  items: labels.map((str, i) => ({ str, x0: 100, x1: 400, top: 200 + i * 40, bottom: 230 + i * 40, h: 26, arabic: false, conf: 0.95 })),
  meanConf: 0.95
})

function fakeReader(failing: { file: Set<string>; pages: Map<string, Set<number>> }) {
  const readDocument = vi.fn<ReadDocumentFn>(async (bytes, _mime, opts) => {
    const name = Object.keys(DOCS).find((n) => Buffer.from(bytes).toString('latin1').endsWith(n))!
    if (failing.file.has(name)) throw new Error('worker crashed')
    const all = Object.keys(DOCS[name].pages).map(Number)
    const want = opts?.pages ?? all
    const pages: PageReading[] = []
    const failedPages: { page: number; message: string }[] = []
    want.forEach((n, i) => {
      if (failing.pages.get(name)?.has(n)) failedPages.push({ page: n, message: 'OCR failed' })
      else pages.push(page(n, DOCS[name].pages[n]))
      opts?.onPage?.(i + 1, want.length)
    })
    return { kind: 'scan-pdf', pageCount: all.length, pages, images: new Map(), failedPages }
  })
  const readReport = (pages: PageReading[]): ExtractedReport => {
    let position = 0
    const rows: ExtractedRow[] = pages.flatMap((p) =>
      p.items.map((it, i): ExtractedRow => {
        const [label, text] = it.str.split('=')
        return {
          position: position++, section: null, reportedName: label, labelAlt: null, reportedText: text, value: Number(text), comparator: null,
          decimals: text.split('.')[1]?.length ?? 0, qualitative: null, unit: null, refText: null, refLow: null, refHigh: null, labFlag: null,
          current: true, testId: IDS[label], candidates: [], box: { page: p.page, x: 0.1, y: 0.1 + i * 0.03, w: 0.8, h: 0.02 }, fieldBoxes: {}, issues: []
        }
      })
    )
    return {
      kind: 'scan-pdf', language: 'en', pageCount: pages.length, layoutKey: 'cedar', labName: 'Cedar Test Lab', labLocation: null, accession: null,
      amended: false, patient: { name: null, dateOfBirth: null, sex: null }, collected: { printed: '2025-03-01', iso: '2025-03-01', candidates: [] },
      reported: null, fasting: null, comments: [], rows
    }
  }
  const saved = new Map<string, PageReading[]>()
  const deps: ImportDeps = {
    readDocument,
    readReport,
    crossCheck: (ocr) => ocr,
    savePages: (_s, reportId, doc) => {
      const keep = (saved.get(reportId) ?? []).filter((p) => !doc.pages.some((q) => q.page === p.page))
      saved.set(reportId, [...keep, ...doc.pages].sort((a, b) => a.page - b.page))
    },
    pageReadings: (_s, reportId) => saved.get(reportId) ?? []
  }
  return { deps, readDocument }
}

const names = (reportId: string): string[] => store.listReportResults(reportId).sort((a, b) => a.position - b.position).map((r) => r.reportedName)

// ---------- tests ----------

describe('import batches', () => {
  it('keeps files 1 and 3 when file 2 fails, shows progress per file, and Retry redoes only file 2', async () => {
    const failing = { file: new Set(['two.pdf']), pages: new Map<string, Set<number>>() }
    const { deps, readDocument } = fakeReader(failing)
    const events: BatchProgress[] = []
    deps.emit = (b) => events.push(structuredClone(b))

    const out = await importFiles(store, rami.id, [file('one.pdf'), file('two.pdf'), file('three.pdf')], deps)
    expect(out.map((o) => o.kind)).toEqual(['imported', 'failed', 'imported'])
    expect(out[1]).toMatchObject({ retryable: true })
    expect(store.listReports(rami.id)).toHaveLength(2)

    // Progress went through the files in turn and ended with every file's final state.
    expect(events.some((e) => e.files[0].state === 'reading' && e.files[1].state === 'waiting')).toBe(true)
    const last = events[events.length - 1]
    expect(last.done).toBe(true)
    expect(last.files.map((f) => f.state)).toEqual(['done', 'failed', 'done'])
    expect(last.files[1].message).toMatch(/could not read this file/)

    // Kept across restarts until retried or dismissed.
    const [batch] = unfinishedBatches(store, rami.id)
    expect(batch.files.map((f) => f.state)).toEqual(['done', 'failed', 'done'])

    failing.file.clear()
    readDocument.mockClear()
    const again = await retryBatch(store, batch.batchId, deps)
    expect(again).toEqual([{ index: 1, outcome: expect.objectContaining({ kind: 'imported', fileName: 'two.pdf', rows: 1 }) }])
    expect(readDocument).toHaveBeenCalledTimes(1)
    expect(store.listReports(rami.id)).toHaveLength(3)
    expect(unfinishedBatches(store, rami.id)).toEqual([])
  })

  it('keeps the rest of a report when a page fails, then Retry reads only that page into the same report', async () => {
    const failing = { file: new Set<string>(), pages: new Map([['long.pdf', new Set([2])]]) }
    const { deps, readDocument } = fakeReader(failing)
    const events: BatchProgress[] = []
    deps.emit = (b) => events.push(structuredClone(b))

    const [o] = await importFiles(store, rami.id, [file('long.pdf')], deps)
    expect(o).toMatchObject({ kind: 'imported', rows: 2, failedPages: [2] })
    if (o.kind !== 'imported') return
    expect(names(o.reportId)).toEqual(['TSH', 'Glucose'])
    expect(events.some((e) => e.files[0].state === 'reading' && e.files[0].pagesDone === 2 && e.files[0].pageCount === 3)).toBe(true)

    const [batch] = unfinishedBatches(store, rami.id)
    expect(batch.files[0]).toMatchObject({ state: 'done', failedPages: [2], reportId: o.reportId, message: 'Page 2 could not be read. Retry reads it again.' })

    failing.pages.clear()
    readDocument.mockClear()
    const [{ outcome: again }] = await retryBatch(store, batch.batchId, deps)
    expect(readDocument).toHaveBeenCalledTimes(1)
    expect(readDocument.mock.calls[0][2]?.pages).toEqual([2])
    expect(again).toMatchObject({ kind: 'imported', reportId: o.reportId, rows: 4 })
    expect(again).not.toHaveProperty('failedPages')
    // Same pending report, rows in page order, nothing duplicated.
    expect(store.listReports(rami.id)).toHaveLength(1)
    expect(names(o.reportId)).toEqual(['TSH', 'Ferritin', 'Creatinine', 'Glucose'])
    expect(unfinishedBatches(store, rami.id)).toEqual([])
  })

  it('shows a batch interrupted by a closed app as interrupted on the next start, and Retry imports it', async () => {
    const { deps } = fakeReader({ file: new Set(), pages: new Map() })
    // Simulate a crash: the batch was registered and its originals stored, but files never finished.
    const { id } = store.createBatch(rami.id)
    const bytes = new Uint8Array(file('one.pdf').bytes)
    const storedPath = writeOriginal(store, bytes, 'application/pdf', 'one.pdf')
    store.addBatchFile({ batchId: id, idx: 0, fileName: 'one.pdf', storedPath, mime: 'application/pdf', sha256: 'abc', sizeBytes: bytes.byteLength, state: 'reading', message: null, retryable: false })
    store.addBatchFile({ batchId: id, idx: 1, fileName: 'notes.txt', storedPath: null, mime: null, sha256: null, sizeBytes: 5, state: 'unsupported', message: 'Not a report.', retryable: false })

    expect(recoverBatches(store)).toBe(1)
    const [batch] = unfinishedBatches(store, rami.id)
    expect(batch).toMatchObject({ batchId: id, done: true })
    expect(batch.files[0]).toMatchObject({ state: 'interrupted', message: expect.stringContaining('closed before') })

    const out = await retryBatch(store, id, deps)
    expect(out).toEqual([{ index: 0, outcome: expect.objectContaining({ kind: 'imported', fileName: 'one.pdf', rows: 2 }) }])
    expect(store.getBatch(id)!.files.map((f) => f.state)).toEqual(['done', 'unsupported'])
    expect(unfinishedBatches(store, rami.id)).toEqual([])
  })

  it('dismiss clears a batch from the list and removes the copy kept for a failed file', async () => {
    const { deps } = fakeReader({ file: new Set(['two.pdf']), pages: new Map() })
    await importFiles(store, rami.id, [file('one.pdf'), file('two.pdf')], deps)
    expect(readdirSync(join(dir, 'files'))).toHaveLength(2)
    const [batch] = unfinishedBatches(store, rami.id)
    const kept = store.getBatch(batch.batchId)!.files[1].storedPath!
    dismissBatch(store, batch.batchId)
    expect(unfinishedBatches(store, rami.id)).toEqual([])
    expect(existsSync(join(dir, 'files', kept))).toBe(false)
    // The imported report keeps its original.
    expect(readdirSync(join(dir, 'files'))).toHaveLength(1)
  })

  it('a recovered header page fills in the patient, lab, accession and collection date (patient check runs)', async () => {
    const failing = { file: new Set<string>(), pages: new Map([['long.pdf', new Set([1])]]) }
    const { deps } = fakeReader(failing)
    // Header facts are printed on page 1 only.
    const base = deps.readReport!
    deps.readReport = (pages, opts) => {
      const ext = base(pages, opts)
      const header = pages.some((p) => p.page === 1)
      return header
        ? { ...ext, accession: 'CT-1', patient: { name: 'Nour Khalil', dateOfBirth: null, sex: null } }
        : { ...ext, labName: null, layoutKey: null, collected: null, patient: { name: null, dateOfBirth: null, sex: null } }
    }
    const [o] = await importFiles(store, rami.id, [file('long.pdf')], deps)
    if (o.kind !== 'imported') throw new Error('expected imported')
    let view = getReview(store, o.reportId)
    expect(view.patientWarning).toBeNull()
    expect(view.blockers.some((b) => /Enter the collection date/.test(b))).toBe(true)
    expect(store.getReport(o.reportId)).toMatchObject({ labName: 'Unknown lab', accession: null })

    failing.pages.clear()
    const [batch] = unfinishedBatches(store, rami.id)
    await retryBatch(store, batch.batchId, deps)
    view = getReview(store, o.reportId)
    expect(view.patientWarning).toMatch(/name/)
    expect(view.blockers.some((b) => /collection date/.test(b))).toBe(false)
    expect(store.getReport(o.reportId)).toMatchObject({ labName: 'Cedar Test Lab', accession: 'CT-1', collectedAt: '2025-03-01' })
  })

  /** 'one.pdf' is confirmed first; then 'long.pdf' arrives without page 1, which Retry reads. Both print CT-9. */
  async function recoverFirstPage(one: { amended: boolean }, long: { numberOnEveryPage: boolean; amended: boolean }): Promise<[string, string]> {
    const failing = { file: new Set<string>(), pages: new Map([['long.pdf', new Set([1])]]) }
    const { deps } = fakeReader(failing)
    const base = deps.readReport!
    deps.readReport = (pages, opts) => {
      const ext = base(pages, opts)
      if (!pages.some((p) => p.items.some((i) => i.str === 'Creatinine=0.80'))) return { ...ext, accession: 'CT-9', amended: one.amended }
      const first = pages.some((p) => p.page === 1)
      return { ...ext, accession: first || long.numberOnEveryPage ? 'CT-9' : null, amended: first && long.amended }
    }
    const [a] = await importFiles(store, rami.id, [file('one.pdf')], deps)
    if (a.kind !== 'imported') throw new Error('expected imported')
    store.confirmReport(a.reportId)
    const [b] = await importFiles(store, rami.id, [file('long.pdf')], deps)
    if (b.kind !== 'imported') throw new Error('expected imported')
    expect(store.getReport(b.reportId)).toMatchObject({ status: 'pending_review', supersedesReportId: null })
    failing.pages.clear()
    const [batch] = unfinishedBatches(store, rami.id)
    await retryBatch(store, batch.batchId, deps)
    return [a.reportId, b.reportId]
  }

  it('A10: Retry finds the "amended" mark of a report whose number was already known', async () => {
    const [original, amended] = await recoverFirstPage({ amended: false }, { numberOnEveryPage: true, amended: true })
    expect(store.getReport(amended)!.supersedesReportId).toBe(original)
    store.confirmReport(amended)
    expect(store.getReport(original)!.status).toBe('superseded')
  })

  it('A10: Retry finds that the report is the original of an amendment already confirmed', async () => {
    const [amended, original] = await recoverFirstPage({ amended: true }, { numberOnEveryPage: false, amended: false })
    expect(store.getReport(original)).toMatchObject({ status: 'superseded', pendingNote: null })
    expect(store.getReport(amended)).toMatchObject({ status: 'confirmed', supersedesReportId: original })
  })

  it('round 3: Retry never goes against "Different reports"', async () => {
    const failing = { file: new Set<string>(), pages: new Map([['long.pdf', new Set([1])]]) }
    const { deps } = fakeReader(failing)
    const base = deps.readReport!
    deps.readReport = (pages, opts) => {
      const ext = { ...base(pages, opts), accession: 'CT-9' }
      if (!pages.some((p) => p.items.some((i) => i.str === 'Creatinine=0.80'))) return ext
      return { ...ext, amended: true, labName: pages.some((p) => p.page === 1) ? ext.labName : null }
    }
    const ids: string[] = []
    for (const f of ['one.pdf', 'long.pdf']) {
      const [o] = await importFiles(store, rami.id, [file(f)], deps)
      if (o.kind !== 'imported') throw new Error('expected imported')
      ids.push(o.reportId)
      if (f === 'one.pdf') store.confirmReport(o.reportId)
    }
    const [original, amended] = ids
    expect(getReview(store, amended).amendQuestion).toMatchObject({ reportId: original })
    answerAmendQuestion(store, amended, false)
    failing.pages.clear()
    await retryBatch(store, unfinishedBatches(store, rami.id)[0].batchId, deps)
    expect(store.getReport(amended)).toMatchObject({ labName: 'Cedar Test Lab', supersedesReportId: null })
    expect(getReview(store, amended).amendQuestion).toBeNull()
    store.confirmReport(amended)
    expect(store.getReport(original)!.status).toBe('confirmed')
  })

  it('round 3: clearing an import whose Retry was cut off or failed keeps Retry for the pages the report misses', async () => {
    for (const [end, status] of [['reading', 'pending_review'], ['reading', 'confirmed'], ['failed', 'pending_review']] as const) {
      const failing = { file: new Set<string>(), pages: new Map([['long.pdf', new Set([2])]]) }
      const { deps } = fakeReader(failing)
      const [o] = await importFiles(store, rami.id, [file('long.pdf')], deps)
      if (o.kind !== 'imported') throw new Error('expected imported')
      if (status === 'confirmed') store.confirmReport(o.reportId)
      const id = getReview(store, o.reportId).retryBatchId!
      store.updateBatchFile(id, 0, { state: end, ...(end === 'failed' ? { retryable: true } : {}) }) // Retry stopped here
      recoverBatches(store)
      dismissBatch(store, id)
      expect(unfinishedBatches(store, rami.id), `${end} ${status}`).toEqual([])
      expect(getReview(store, o.reportId).retryBatchId, `${end} ${status}`).toBe(id)
      failing.pages.clear()
      await retryBatch(store, id, deps)
      expect(names(o.reportId)).toContain('Creatinine')
      if (status === 'confirmed') deleteReport(store, o.reportId)
      else discardReport(store, o.reportId)
    }
  })

  it('round 3: clearing an import cut off before its lines were checked checks them now', async () => {
    const { deps } = fakeReader({ file: new Set(), pages: new Map() })
    const [o] = await importFiles(store, rami.id, [file('one.pdf')], deps)
    if (o.kind !== 'imported') throw new Error('expected imported')
    const [id] = store.listBatchIds(rami.id)
    store.updateReportHeader(o.reportId, { extract: { ...store.getReport(o.reportId)!.extract!, linesUnchecked: true } })
    store.updateBatchFile(id, 0, { state: 'checking' })
    recoverBatches(store)
    dismissBatch(store, id)
    expect(getReview(store, o.reportId).linesUnchecked).toBe(false)
    expect(store.getBatch(id)).toBeNull()
  })

  it('a photo that can never be decoded fails for good with the reason, keeps no original and offers no Retry', async () => {
    const { deps } = fakeReader({ file: new Set(), pages: new Map() })
    const real = deps.readDocument!
    deps.readDocument = async (bytes, mime, opts) => {
      const r = await real(bytes, mime, opts)
      return Buffer.from(bytes).toString('latin1').endsWith('three.pdf')
        ? { ...r, pages: [], failedPages: [{ page: 1, message: 'This image is too large to read.', retryable: false }] }
        : r
    }
    const out = await importFiles(store, rami.id, [file('one.pdf'), file('three.pdf')], deps)
    expect(out[1]).toMatchObject({ kind: 'failed', retryable: false, message: 'This image is too large to read.' })
    expect(store.getBatch(store.listBatchIds(rami.id)[0])!.files[1].storedPath).toBeNull()
    expect(unfinishedBatches(store, rami.id)).toEqual([])
  })

  it('rows read from a picture are stored as read once from the moment they are saved; confirming waits for a running check', async () => {
    const { deps } = fakeReader({ file: new Set(), pages: new Map() })
    deps.crossCheck = crossCheck
    const [o] = await importFiles(store, rami.id, [file('one.pdf')], deps)
    if (o.kind !== 'imported') throw new Error('expected imported')
    const readings = [...store.listResultReadings(o.reportId).values()]
    expect(readings).toHaveLength(2)
    for (const x of readings) expect(x).toMatchObject({ readBy: ['ocr'], readOnce: true })
    for (const r of getReview(store, o.reportId).rows) expect(r).toMatchObject({ readBy: ['ocr'], readOnce: true })

    store.setAiCheck(o.reportId, 'running', null)
    expect(getReview(store, o.reportId).blockers.some((b) => /AI check is still/.test(b))).toBe(true)
  })

  it('progress says exactly which files Retry redoes', async () => {
    const { deps } = fakeReader({ file: new Set(['two.pdf']), pages: new Map() })
    const real = deps.readDocument!
    deps.readDocument = async (bytes, mime, opts) => {
      if (Buffer.from(bytes).toString('latin1').endsWith('one.pdf')) return { kind: 'photo', pageCount: 1, pages: [], images: new Map(), failedPages: [{ page: 1, message: 'Damaged.', retryable: false }] }
      return real(bytes, mime, opts)
    }
    await importFiles(store, rami.id, [file('one.pdf'), file('two.pdf'), file('three.pdf')], deps)
    const [batch] = unfinishedBatches(store, rami.id)
    expect(batch.files.map((f) => f.canRetry)).toEqual([false, true, false])
  })
})
