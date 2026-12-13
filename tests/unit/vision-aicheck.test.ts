import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { PNG } from 'pngjs'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { ocrLines } from '../../src/main/ai/vision'
import type { AiModelProvider, ModelRequest, ModelResponse } from '../../src/main/ai/types'
import { CATALOGUE } from '../../src/main/db/catalogue'
import { Store } from '../../src/main/db/store'
import { readReport } from '../../src/main/extract'
import type { PageReading } from '../../src/main/extract/page'
import { readPdf } from '../../src/main/extract/pdf'
import { type AiCheckDeps, recoverAiChecks, runAiCheck } from '../../src/main/services/aicheck'
import { normaliseUnit } from '../../src/core/units'
import { correctRow, needsChecking } from '../../src/main/services/review'
import { readingChoiceOpen } from '../../src/renderer/src/lib/review'
import type { AiStatus } from '../../src/shared/types'

const root = join(process.cwd(), '.test-data')
let store: Store
let dir: string
let readings: PageReading[]
let png: Uint8Array

beforeAll(async () => {
  // A synthetic report's printed text stands in for an OCR reading of its page image.
  const pages = await readPdf(new Uint8Array(readFileSync(join(__dirname, '..', '..', 'samples', 'tune', 't01-qadisha-en-text.pdf'))))
  readings = pages.map((p) => ({ ...p, source: 'ocr' as const, items: p.items.map((i) => ({ ...i, conf: 0.9 })) }))
  const img = new PNG({ width: Math.ceil(readings[0].width), height: Math.ceil(readings[0].height) })
  img.data.fill(255)
  png = new Uint8Array(PNG.sync.write(img))
})

beforeEach(() => {
  mkdirSync(root, { recursive: true })
  dir = mkdtempSync(join(root, 'aicheck-'))
  store = Store.open(dir)
  store.seedCatalogue(CATALOGUE)
})

afterEach(() => {
  store.close()
  rmSync(dir, { recursive: true, force: true })
})

/** Saves the OCR reading the way import does (positions and printed text). */
function saveOcrReport(): string {
  const profile = store.createProfile({ name: 'Rami Haddad', dateOfBirth: '1984-03-12', sex: 'male' })
  const ext = readReport(readings, { catalogue: CATALOGUE })
  const reportId = store.createReport({
    profileId: profile.id,
    sourceFileId: null,
    labName: ext.labName ?? 'Lab',
    labLocation: null,
    collectedAt: '2025-02-14',
    reportDate: null,
    fasting: null,
    pages: 1,
    status: 'pending_review',
    supersedesReportId: null,
    accession: null,
    sourceKind: 'scan',
    layoutKey: null,
    extract: null
  } as Parameters<Store['createReport']>[0])
  for (const r of ext.rows.filter((x) => x.current)) {
    store.addResult({ reportId, testId: r.testId, position: r.position, reportedName: r.reportedName, reportedText: r.reportedText, value: r.value, unit: r.unit, status: 'pending', accepted: true })
  }
  return reportId
}

/** The model's answer: the page's lines as cells, with an optional edit. */
function visionJson(edit: (text: string) => string | null = (t) => t): unknown {
  const p = readings[0]
  const lines = ocrLines(p.items)
    .map((l) => ({
      cells: l.items
        .map((i) => ({ text: edit(i.str), box: [i.x0, i.top, i.x1, i.bottom].map((n, k) => Math.min(1000, (n / (k % 2 === 0 ? p.width : p.height)) * 1000)) }))
        .filter((c) => c.text !== null)
    }))
    .filter((l) => l.cells.length > 0)
  return { lines }
}

class FakeProvider implements AiModelProvider {
  readonly kind = 'anthropic' as const
  readonly model = 'fake-model'
  calls = 0
  constructor(
    private readonly answer: (req: ModelRequest) => ModelResponse,
    private readonly st: AiStatus = { state: 'ready', provider: 'anthropic', model: 'fake-model' }
  ) {}
  async status() {
    return this.st
  }
  async generate(req: ModelRequest) {
    this.calls++
    return this.answer(req)
  }
}

const deps = (): AiCheckDeps => ({ pageReadings: () => readings, pageImagePng: () => png, standIn: false })
const ai = (p: AiModelProvider) => ({ provider: () => p })
const ok = (json: unknown): ModelResponse => ({ kind: 'ok', json, model: 'fake-model' })

function info(reportId: string) {
  const readingsById = store.listResultReadings(reportId)
  return store.listReportResults(reportId).map((r) => ({ r, x: readingsById.get(r.id)! }))
}

describe('runAiCheck', () => {
  it('one check per report at a time: a second request joins the running one and pays nothing more (audit A17)', async () => {
    const id = saveOcrReport()
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    class Slow extends FakeProvider {
      async generate(req: ModelRequest) {
        await gate
        return super.generate(req)
      }
    }
    const p = new Slow(() => ok(visionJson()))
    const first = runAiCheck(store, ai(p), id, deps())
    const second = runAiCheck(store, ai(p), id, deps())
    release()
    await Promise.all([first, second])
    expect(p.calls).toBe(1)
    expect(store.getAiCheck(id)).toEqual({ state: 'done', message: null })
    // Once it has finished, a new check runs again.
    await runAiCheck(store, ai(p), id, deps())
    expect(p.calls).toBe(2)
  })

  it('agreement: every row read by both, state done, no reader issues', async () => {
    const id = saveOcrReport()
    await runAiCheck(store, ai(new FakeProvider(() => ok(visionJson()))), id, deps())
    expect(store.getAiCheck(id)).toEqual({ state: 'done', message: null })
    const rows = info(id)
    expect(rows.length).toBeGreaterThan(5)
    for (const { r, x } of rows) {
      expect(x).toMatchObject({ readBy: ['ocr', 'vision'], readOnce: false, otherReading: null })
      expect(r.review?.issues.some((i) => i.kind === 'readers_disagree' || i.kind === 'read_by_one')).toBe(false)
    }
  })

  it('one changed digit: readers_disagree on that value, row no longer accepted', async () => {
    const id = saveOcrReport()
    await runAiCheck(store, ai(new FakeProvider(() => ok(visionJson((t) => (t === '98' ? '96' : t))))), id, deps())
    const g = info(id).find(({ r }) => r.reportedText === '98')!
    expect(g.x.otherReading).toEqual({ reader: 'vision', fields: { value: '96' } })
    expect(g.r.review?.issues[0]).toMatchObject({ field: 'value', kind: 'readers_disagree' })
    expect(g.r.accepted).toBe(false)
    expect(info(id).filter(({ x }) => x.otherReading !== null)).toHaveLength(1)
  })

  it('a row only OCR found is read_by_one; a row only vision found is added', async () => {
    const id = saveOcrReport()
    const before = store.listReportResults(id).length
    // Vision misses the glucose row's label and value entirely.
    await runAiCheck(store, ai(new FakeProvider(() => ok(visionJson((t) => (t === 'Glucose (fasting)' || t === '98' ? null : t))))), id, deps())
    const g = info(id).find(({ r }) => r.reportedText === '98')!
    expect(g.x.readBy).toEqual(['ocr'])
    expect(g.r.review?.issues.some((i) => i.kind === 'read_by_one')).toBe(true)
    expect(store.listReportResults(id)).toHaveLength(before)
  })

  it('a row only vision found becomes a new pending result read by vision', async () => {
    const id = saveOcrReport()
    const firstRow = store.listReportResults(id)[0]
    store.db.prepare('DELETE FROM results WHERE id = ?').run(firstRow.id)
    // Reading the OCR side without the first row: drop its text from the OCR page so OCR "missed" it.
    const missed = new Set([firstRow.reportedName, firstRow.reportedText])
    const ocrMissing = readings.map((p) => ({ ...p, items: p.items.filter((i) => !missed.has(i.str)) }))
    const d: AiCheckDeps = { ...deps(), pageReadings: () => ocrMissing }
    // Re-save so positions follow the OCR reading without that row.
    store.db.prepare('DELETE FROM results WHERE report_id = ?').run(id)
    const ext = readReport(ocrMissing, { catalogue: CATALOGUE })
    for (const r of ext.rows.filter((x) => x.current))
      store.addResult({ reportId: id, testId: r.testId, position: r.position, reportedName: r.reportedName, reportedText: r.reportedText, status: 'pending' })
    await runAiCheck(store, ai(new FakeProvider(() => ok(visionJson()))), id, d)
    const added = info(id).filter(({ x }) => x.readBy.join() === 'vision')
    expect(added).toHaveLength(1)
    expect(added[0].r).toMatchObject({ reportedName: firstRow.reportedName, reportedText: firstRow.reportedText, status: 'pending', accepted: false })
    expect(added[0].r.review?.issues[0]).toMatchObject({ kind: 'read_by_one', severity: 'meaning' })
  })

  it('a row only vision found is added once: a re-run after its position moved (Retry) finds it by page and text', async () => {
    const id = saveOcrReport()
    const firstRow = store.listReportResults(id)[0]
    const missed = new Set([firstRow.reportedName, firstRow.reportedText])
    const ocrMissing = readings.map((p) => ({ ...p, items: p.items.filter((i) => !missed.has(i.str)) }))
    store.db.prepare('DELETE FROM results WHERE report_id = ?').run(id)
    const ext = readReport(ocrMissing, { catalogue: CATALOGUE })
    for (const r of ext.rows.filter((x) => x.current))
      store.addResult({ reportId: id, testId: r.testId, position: r.position, reportedName: r.reportedName, reportedText: r.reportedText, status: 'pending', page: 1 })
    const d: AiCheckDeps = { ...deps(), pageReadings: () => ocrMissing }
    await runAiCheck(store, ai(new FakeProvider(() => ok(visionJson()))), id, d)
    const added = info(id).filter(({ x }) => x.readBy.join() === 'vision')
    expect(added).toHaveLength(1)
    // Its unit is stored the way every imported row's is.
    expect(added[0].r.unit).toBe(added[0].r.review?.printedUnit ? (normaliseUnit(added[0].r.review.printedUnit) ?? added[0].r.review.printedUnit) : null)
    // Retry renumbers rows: the AI-only row moves to the end.
    store.setResultPosition(added[0].r.id, 500)
    await runAiCheck(store, ai(new FakeProvider(() => ok(visionJson()))), id, d)
    expect(info(id).filter(({ x }) => x.readBy.join() === 'vision')).toHaveLength(1)
  })

  it('never changes a confirmed report, and a check left running by a closed app becomes failed at start', async () => {
    const id = saveOcrReport()
    store.confirmReport(id)
    const before = JSON.stringify(store.listReportResults(id))
    const p = new FakeProvider(() => ok(visionJson((t) => (t === '98' ? '96' : t))))
    await expect(runAiCheck(store, ai(p), id, deps())).rejects.toThrow(/waiting for review/)
    expect(p.calls).toBe(0)
    expect(JSON.stringify(store.listReportResults(id))).toBe(before)

    const other = saveOcrReport()
    store.setAiCheck(other, 'running', null)
    expect(recoverAiChecks(store)).toBe(1)
    expect(store.getAiCheck(other)?.state).toBe('failed')
  })

  it('an unexpected error while storing never leaves the check running', async () => {
    const id = saveOcrReport()
    const real = store.setResultReading.bind(store)
    store.setResultReading = () => {
      throw new Error('disk full')
    }
    await expect(runAiCheck(store, ai(new FakeProvider(() => ok(visionJson()))), id, deps())).rejects.toThrow()
    store.setResultReading = real
    expect(store.getAiCheck(id)?.state).toBe('failed')
  })

  it('keeping the shown reading settles the field: recorded as checked, the choice does not open again', async () => {
    const id = saveOcrReport()
    await runAiCheck(store, ai(new FakeProvider(() => ok(visionJson((t) => (t === '98' ? '96' : t))))), id, deps())
    const g = store.listReportResults(id).find((r) => r.reportedText === '98')!
    const view = correctRow(store, { resultId: g.id, field: 'value', value: '98', reason: 'Kept the Scan reading' })
    const row = view.rows.find((r) => r.resultId === g.id)!
    expect(row.corrected).toContain('value')
    expect(row.issues.some((i) => i.kind === 'readers_disagree')).toBe(false)
    expect(readingChoiceOpen(row, 'value')).toBe(false)
    expect(store.getResult(g.id)!.value).toBe(98)
    // Settled by a decision: it no longer needs accepting.
    expect(needsChecking(row)).toBe(false)
  })

  it('malformed JSON: state failed with one sentence, rows read once, nothing guessed', async () => {
    const id = saveOcrReport()
    const n = store.listReportResults(id).length
    await runAiCheck(store, ai(new FakeProvider(() => ok({ lines: [{ cells: [{ text: '98', box: [5, 5] }] }] }))), id, deps())
    const st = store.getAiCheck(id)!
    expect(st.state).toBe('failed')
    expect(st.message).toMatch(/^[A-Z][^\n]+\.$/)
    expect(store.listReportResults(id)).toHaveLength(n)
    for (const { x } of info(id)) expect(x).toMatchObject({ readBy: ['ocr'], readOnce: true, otherReading: null })
  })

  it('offline: state failed with the plain provider message; AI off: not_run without calling the model', async () => {
    const id = saveOcrReport()
    const offline = new FakeProvider(() => ({ kind: 'failed', status: { state: 'unavailable', message: 'No internet connection.' } }))
    await runAiCheck(store, ai(offline), id, deps())
    expect(store.getAiCheck(id)).toEqual({ state: 'failed', message: 'No internet connection.' })

    const off = new FakeProvider(() => ok(visionJson()), { state: 'off', reason: 'no_key', message: 'AI is off.' })
    await runAiCheck(store, ai(off), id, deps())
    expect(store.getAiCheck(id)).toEqual({ state: 'not_run', message: 'AI is off.' })
    expect(off.calls).toBe(0)
    for (const { x } of info(id)) expect(x.readOnce).toBe(true)
  })

  it('a row Ali added from an unread line is paired with the AI reading of that line, not added twice', async () => {
    const id = saveOcrReport()
    const full = readReport(readings, { catalogue: CATALOGUE })
    const firstRow = store.listReportResults(id).sort((a, b) => a.position - b.position)[0]
    const printed = full.rows.find((r) => r.current && r.reportedName === firstRow.reportedName && r.reportedText === firstRow.reportedText)!
    // OCR missed the first row; Ali added it from the unread line (box = the printed line), as answerUnread does.
    const missed = new Set([firstRow.reportedName, firstRow.reportedText])
    const ocrMissing = readings.map((p) => ({ ...p, items: p.items.filter((i) => !missed.has(i.str)) }))
    store.db.prepare('DELETE FROM results WHERE report_id = ?').run(id)
    const ext = readReport(ocrMissing, { catalogue: CATALOGUE })
    for (const r of ext.rows.filter((x) => x.current))
      store.addResult({ reportId: id, testId: r.testId, position: r.position, reportedName: r.reportedName, reportedText: r.reportedText, status: 'pending', page: 1 })
    const box = { ...printed.box!, x: Math.max(0, printed.box!.x - 0.01), w: printed.box!.w + 0.02 }
    const mine = store.addResult({
      reportId: id,
      testId: null,
      position: 900,
      reportedName: firstRow.reportedName,
      reportedText: `${firstRow.reportedText} as read`,
      status: 'pending',
      page: box.page,
      bbox: { x: box.x, y: box.y, w: box.w, h: box.h },
      review: { section: null, labelAlt: null, printedUnit: null, printedRef: null, printedFlag: null, issues: [], fieldBoxes: {}, candidates: [], box }
    })
    store.replaceUnreadLines(id, [{ id: 'line-1', reportId: id, page: box.page, box, text: 'as printed', answer: 'added', resultId: mine }])
    const n = store.listReportResults(id).length
    const d: AiCheckDeps = { ...deps(), pageReadings: () => ocrMissing }
    await runAiCheck(store, ai(new FakeProvider(() => ok(visionJson()))), id, d)
    expect(store.getAiCheck(id)?.state).toBe('done')
    expect(store.listReportResults(id)).toHaveLength(n)
    expect(info(id).filter(({ x }) => x?.readBy.join() === 'vision')).toHaveLength(0)
    // A re-run pairs it again.
    await runAiCheck(store, ai(new FakeProvider(() => ok(visionJson()))), id, d)
    expect(store.listReportResults(id)).toHaveLength(n)
  })

  it('dual reading with AI off: the second scan reader\'s disagreements and readBy are kept', async () => {
    const id = saveOcrReport()
    const g = store.listReportResults(id).find((r) => r.reportedText === '98')!
    const issue = { field: 'value' as const, kind: 'readers_disagree' as const, severity: 'meaning' as const, message: 'The two readings of the value differ.' }
    store.setReviewIssues(g.id, [issue], g)
    store.setResultReading(g.id, { readBy: ['ocr', 'ocr2'], readOnce: false, otherReading: { reader: 'ocr2', fields: { value: '96' } }, confidence: 0.8 })
    const off = new FakeProvider(() => ok(visionJson()), { state: 'off', reason: 'no_key', message: 'AI is off.' })
    await runAiCheck(store, ai(off), id, deps())
    expect(store.getAiCheck(id)?.state).toBe('not_run')
    const after = info(id).find(({ r }) => r.id === g.id)!
    expect(after.x).toMatchObject({ readBy: ['ocr', 'ocr2'], readOnce: false, otherReading: { reader: 'ocr2', fields: { value: '96' } } })
    expect(after.r.review?.issues).toEqual([issue])
  })

  it('no results table on the scan: the AI reading still runs and its rows are added; with AI off, Check with AI is offered', async () => {
    const id = saveOcrReport()
    store.db.prepare('DELETE FROM results WHERE report_id = ?').run(id)
    // The OCR side holds only a few words: no table.
    const bare = readings.map((p) => ({ ...p, items: p.items.slice(0, 3) }))
    expect(() => readReport(bare, { catalogue: CATALOGUE })).toThrow()
    const d: AiCheckDeps = { ...deps(), pageReadings: () => bare }
    const off = new FakeProvider(() => ok(visionJson()), { state: 'off', reason: 'no_key', message: 'AI is off.' })
    await runAiCheck(store, ai(off), id, d)
    expect(store.getAiCheck(id)).toEqual({ state: 'not_run', message: 'AI is off.' })
    await runAiCheck(store, ai(new FakeProvider(() => ok(visionJson()))), id, d)
    expect(store.getAiCheck(id)).toEqual({ state: 'done', message: null })
    const added = info(id)
    expect(added.length).toBeGreaterThan(5)
    for (const { x, r } of added) {
      expect(x.readBy).toEqual(['vision'])
      expect(r.review?.issues.some((i) => i.kind === 'read_by_one')).toBe(true)
    }
  })

  it('a report without OCR pages does not need the check', async () => {
    const id = saveOcrReport()
    await runAiCheck(store, ai(new FakeProvider(() => ok(visionJson()))), id, { ...deps(), pageReadings: () => readings.map((p) => ({ ...p, source: 'text' as const })) })
    expect(store.getAiCheck(id)).toEqual({ state: 'not_needed', message: null })
  })
})
