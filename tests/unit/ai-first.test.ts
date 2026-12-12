// AI-first reading of scans and photos with automatic adding (N-018), against a fake model: the AI rows become
// the report's rows; the silent OCR check flags a row whose value OCR does not see; clear rows are added at
// once and flagged ones wait on Review; a report needing an answer waits whole; AI off keeps the OCR path.
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { PNG } from 'pngjs'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { OCR_CHECK_MESSAGES } from '../../src/main/services/airead'
import { answerDate } from '../../src/main/services/review'
import type { AiModelProvider, ModelRequest, ModelResponse } from '../../src/main/ai/types'
import { CATALOGUE } from '../../src/main/db/catalogue'
import { Store } from '../../src/main/db/store'
import { checkReadRows, readReport } from '../../src/main/extract'
import type { PageReading } from '../../src/main/extract/page'
import { readPdf } from '../../src/main/extract/pdf'
import type { ReadDocumentResult } from '../../src/main/extract/scan'
import type { ExtractedRow } from '../../src/main/extract/types'
import { importFiles, type ImportDeps } from '../../src/main/services/import'
import { buildLatest } from '../../src/main/services/latest'
import { acceptRows, confirmReport, correctRow, getReview, removeRow } from '../../src/main/services/review'
import type { AiStatus, Profile } from '../../src/shared/types'

const root = join(process.cwd(), '.test-data')
const T01 = join(__dirname, '..', '..', 'samples', 'tune', 't01-qadisha-en-text.pdf')
let store: Store
let dir: string
let rami: Profile
let readings: PageReading[]
let png: Uint8Array
let rows: ExtractedRow[]

beforeAll(async () => {
  // A synthetic report's printed text stands in for the OCR reading of its page picture.
  const pages = await readPdf(new Uint8Array(readFileSync(T01)))
  readings = pages.map((p) => ({ ...p, width: Math.ceil(p.width), height: Math.ceil(p.height), source: 'ocr' as const, items: p.items.map((i) => ({ ...i, conf: 0.95 })) }))
  const img = new PNG({ width: readings[0].width, height: readings[0].height })
  img.data.fill(255)
  png = new Uint8Array(PNG.sync.write(img))
  rows = readReport(readings, { catalogue: CATALOGUE }).rows
})

beforeEach(() => {
  mkdirSync(root, { recursive: true })
  dir = mkdtempSync(join(root, 'aifirst-'))
  store = Store.open(dir)
  store.seedCatalogue(CATALOGUE)
  rami = store.createProfile({ name: 'Rami Haddad', dateOfBirth: '1984-03-12', sex: 'male' })
})

afterEach(() => {
  ocrMissesDates = false
  store.close()
  rmSync(dir, { recursive: true, force: true })
})

/** A model that reads the page as the printed rows, in pixels; `change` alters one row's printed value. */
class FakeRowsModel implements AiModelProvider {
  readonly kind = 'anthropic' as const
  readonly model = 'fake-rows'
  calls = 0
  /** The report details the model "reads" (lab_name, collected, reported), or none. */
  details: Record<string, string | null> | null = null
  constructor(
    private readonly state: AiStatus = { state: 'ready', provider: 'anthropic', model: 'fake-rows' },
    private readonly change: Record<string, string> = {}
  ) {}
  async status(): Promise<AiStatus> {
    return this.state
  }
  async generate(_req: ModelRequest): Promise<ModelResponse> {
    this.calls++
    const w = readings[0].width
    const h = readings[0].height
    const px = (b: { x: number; y: number; w: number; h: number } | null | undefined) => (b ? [b.x * w, b.y * h, (b.x + b.w) * w, (b.y + b.h) * h] : [0, 0, w, h])
    return {
      kind: 'ok',
      model: this.model,
      json: {
        ...(this.details ? { details: this.details } : {}),
        rows: rows.map((r) => ({
          section: r.section,
          label: r.reportedName,
          label_alt: r.labelAlt,
          value: r.current ? (this.change[r.reportedName] ?? r.reportedText) : r.reportedText,
          unit: r.unit,
          reference: r.refText,
          flag: r.labFlag,
          column: r.current ? 'current' : 'previous',
          previous_date: null,
          row_box: px(r.box),
          value_box: px(r.fieldBoxes.value ?? r.box)
        }))
      }
    }
  }
}

/** When set, the OCR reading misses every printed date (as on h12, "OBTAINED Nov 20, 2026"). */
let ocrMissesDates = false

function doc(): ReadDocumentResult {
  const keep = (s: string) => !ocrMissesDates || !/\d{1,2}\/\d{1,2}\/\d{4}|^\d{1,2}:\d{2}$/.test(s)
  return { kind: 'scan-pdf', pageCount: 1, pages: readings.map((p) => ({ ...p, items: p.items.filter((i) => keep(i.str)).map((i) => ({ ...i })) })), images: new Map([[1, png]]), failedPages: [] }
}

function deps(model: AiModelProvider | null): ImportDeps {
  return {
    readDocument: async () => doc(),
    ...(model ? { aiRows: { provider: () => model } } : {}),
    // Pages are kept in memory here: nothing to store.
    savePages: () => {}
  }
}

async function importT01(model: AiModelProvider | null, profile = rami) {
  const [o] = await importFiles(store, profile.id, [{ name: 't01-scan.pdf', bytes: readFileSync(T01).buffer.slice(0) as ArrayBuffer }], deps(model))
  if (o.kind !== 'imported') throw new Error(`expected imported, got ${o.kind}: ${'message' in o ? o.message : ''}`)
  return o
}

describe('checkReadRows', () => {
  it('flags "?" in a name or value, unknown tests and missing units; leaves clear rows clear', () => {
    const base = rows.find((r) => r.current && r.testId && r.issues.length === 0)!
    const mk = (patch: Partial<ExtractedRow>): ExtractedRow => ({ ...base, testId: null, candidates: [], issues: [], readBy: ['vision'], ...patch })
    const out = checkReadRows([mk({}), mk({ reportedName: 'Gluc?se' }), mk({ reportedText: '5,?', value: null }), mk({ reportedName: 'Zorblase' })], { catalogue: CATALOGUE }, { labName: null, fasting: null, decimalComma: null })
    expect(out[0].testId).toBe(base.testId)
    expect(out[0].issues).toEqual([])
    expect(out[1].issues.some((i) => i.field === 'test')).toBe(true)
    expect(out[2].issues.some((i) => i.kind === 'unparsed' && i.severity === 'meaning')).toBe(true)
    expect(out[3].issues.some((i) => i.kind === 'unknown_test')).toBe(true)
  })
})

describe('AI-first import with automatic adding', () => {
  it('adds the clear rows at once, keeps the flagged ones waiting, and links every row to its page', async () => {
    const changed = rows.find((r) => r.current && r.testId && r.issues.length === 0)!
    // The model "misreads" one value: the OCR check does not find it on the line, so that row waits.
    const wrong = changed.reportedText.replace(/\d(?=\D*$)/, (d) => String((Number(d) + 3) % 10))
    const model = new FakeRowsModel(undefined, { [changed.reportedName]: wrong })
    const o = await importT01(model)
    expect(model.calls).toBe(1)
    const report = store.getReport(o.reportId)!
    expect(report.status).toBe('confirmed')
    expect(report.extract?.aiFirst).toBe(true)
    const results = store.listReportResults(o.reportId)
    const flagged = results.find((r) => r.reportedName === changed.reportedName)!
    expect(flagged.status).toBe('pending')
    expect(flagged.review?.issues.some((i) => i.message === OCR_CHECK_MESSAGES.value)).toBe(true)
    const added = results.filter((r) => r.status === 'confirmed')
    expect(added.length).toBeGreaterThan(5)
    expect(added.every((r) => (r.review?.issues.length ?? 0) === 0 && r.testId && r.page === 1 && r.bbox)).toBe(true)
    expect(o.added).toBe(added.length)
    expect(report.extract?.autoAdded).toBe(added.length)

    // Latest shows the added rows and lists the report as waiting for the rest.
    const latest = buildLatest(store, rami.id)
    expect(latest.kind).toBe('report')
    if (latest.kind !== 'report') return
    expect(latest.view.rows.filter((r) => !r.calculated)).toHaveLength(added.length)
    expect(latest.view.pending.map((p) => p.id)).toContain(o.reportId)
    expect(latest.view.report.addedAutomatically).toBe(true)

    // Review: added rows marked, no unread lines, AI state done (nothing to "check with AI").
    let v = getReview(store, o.reportId)
    expect(v.aiFirst).toBe(true)
    expect(v.autoAdded).toBe(added.length)
    expect(v.aiCheck.state).toBe('done')
    expect(v.unreadLines).toEqual([])
    expect(v.rows.filter((r) => r.added)).toHaveLength(added.length)
    expect(v.rows.every((r) => !r.readOnce)).toBe(true)
    expect(v.blockers.length).toBe(1)
    expect(() => confirmReport(store, o.reportId, {})).toThrow(/still need/)

    // An added result can be corrected and removed.
    const someAdded = v.rows.find((r) => r.added && r.resultId !== flagged.id)!
    correctRow(store, { resultId: someAdded.resultId, field: 'value', value: someAdded.reportedText })
    v = removeRow(store, o.reportId, someAdded.resultId)
    expect(v.rows.find((r) => r.resultId === someAdded.resultId)).toBeUndefined()

    // The waiting row: accepted, then added; the report leaves the waiting list.
    const waitingIds = v.rows.filter((r) => !r.added).map((r) => r.resultId)
    acceptRows(store, o.reportId, waitingIds)
    expect(confirmReport(store, o.reportId, {}).confirmed).toBe(waitingIds.length)
    expect(store.listReportResults(o.reportId).every((r) => r.status === 'confirmed')).toBe(true)
    const after = buildLatest(store, rami.id)
    expect(after.kind === 'report' && after.view.pending.map((p) => p.id)).not.toContain(o.reportId)
  })

  it('waits whole when the report may be someone else\'s, with its clear rows already accepted', async () => {
    const nour = store.createProfile({ name: 'Nour Khoury', dateOfBirth: '1990-01-01', sex: 'female' })
    const o = await importT01(new FakeRowsModel(), nour)
    expect(store.getReport(o.reportId)!.status).toBe('pending_review')
    expect(o.added ?? 0).toBe(0)
    const v = getReview(store, o.reportId)
    expect(v.patientWarning).not.toBeNull()
    expect(v.rows.filter((r) => r.issues.length === 0).every((r) => r.accepted)).toBe(true)
    expect(v.rows.some((r) => r.added)).toBe(false)
  })

  it('keeps the OCR path when AI is off or the answer cannot be used', async () => {
    const off = await importT01(new FakeRowsModel({ state: 'off', reason: 'no_key', message: 'No key.' }))
    expect(store.getReport(off.reportId)!.status).toBe('pending_review')
    expect(store.getReport(off.reportId)!.extract?.aiFirst).toBeUndefined()

    class Broken extends FakeRowsModel {
      async generate(): Promise<ModelResponse> {
        return { kind: 'ok', model: 'broken', json: { rows: [{ label: 'x' }] } }
      }
    }
    store.close()
    rmSync(dir, { recursive: true, force: true })
    dir = mkdtempSync(join(root, 'aifirst-'))
    store = Store.open(dir)
    store.seedCatalogue(CATALOGUE)
    rami = store.createProfile({ name: 'Rami Haddad', dateOfBirth: '1984-03-12', sex: 'male' })
    const broken = await importT01(new Broken())
    expect(store.getReport(broken.reportId)!.extract?.aiFirst).toBeUndefined()
    expect(store.listReportResults(broken.reportId).length).toBe(rows.filter((r) => r.current).length)
  })
})

describe('AI-first import: report details read by the model', () => {
  it('uses the model\'s lab name and keeps the date both readers agree on', async () => {
    const model = new FakeRowsModel()
    model.details = { lab_name: 'Qadisha Ridge Laboratories', collected: '14/02/2025 08:10', reported: '14/02/2025 13:40' }
    const o = await importT01(model)
    const report = store.getReport(o.reportId)!
    expect(report.labName).toBe('Qadisha Ridge Laboratories')
    expect(report.collectedAt).toBe('2025-02-14T08:10')
    expect(report.status).toBe('confirmed')
    expect(store.listDateQuestions(o.reportId)).toEqual([])
  })

  it('takes the collection date from the model when OCR finds none; without it the report waits for a date', async () => {
    ocrMissesDates = true
    const before = await importT01(new FakeRowsModel())
    expect(store.getReport(before.reportId)!.status).toBe('pending_review')
    expect(store.listDateQuestions(before.reportId).some((q) => q.field === 'collectedAt')).toBe(true)

    const model = new FakeRowsModel()
    model.details = { lab_name: null, collected: 'Feb 14, 2025 08:10', reported: null }
    const [o] = await importFiles(store, rami.id, [{ name: 'again.pdf', bytes: new Uint8Array([...readFileSync(T01), 32]).buffer as ArrayBuffer }], deps(model))
    if (o.kind !== 'imported') throw new Error(o.kind)
    const report = store.getReport(o.reportId)!
    expect(report.collectedAt).toBe('2025-02-14T08:10')
    expect(store.listDateQuestions(o.reportId)).toEqual([])
  })

  it('asks when the readers disagree, names each reading, and learns no date format from the answer', async () => {
    const model = new FakeRowsModel()
    model.details = { lab_name: null, collected: '15/02/2025 08:10', reported: null }
    const o = await importT01(model)
    const report = store.getReport(o.reportId)!
    expect(report.status).toBe('pending_review')
    const q = store.listDateQuestions(o.reportId).find((x) => x.field === 'collectedAt')!
    expect(q.options.map((x) => [x.iso, x.printed])).toEqual([
      ['2025-02-14', '14/02/2025 08:10'],
      ['2025-02-15', '15/02/2025 08:10']
    ])
    const v = answerDate(store, o.reportId, 'collectedAt', '2025-02-14')
    expect(v.blockers.some((b) => /date/.test(b))).toBe(false)
    expect(store.getReport(o.reportId)!.collectedAt).toBe('2025-02-14T08:10')
    expect(report.layoutKey ? (store.getLabLayout(report.layoutKey)?.dateFormat ?? null) : null).toBeNull()
  })
})
