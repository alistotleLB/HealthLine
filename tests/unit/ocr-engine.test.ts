// The OCR engine choices and the checks around them, on synthetic readings (no OCR run): the default engine,
// cell re-reads compared with the first reading, a confidently read but unparsable previous value, the dual
// reading's cross-check (reader 'ocr2'), splitting run-together words at ink gaps, and scans or photos with no
// results table imported with their lines to add by hand.
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CATALOGUE } from '../../src/main/db/catalogue'
import { Store } from '../../src/main/db/store'
import { readReport } from '../../src/main/extract'
import { crossCheck } from '../../src/main/extract/compare'
import type { CellReread, PageReading, TextItem } from '../../src/main/extract/page'
import { splitAtInkGaps } from '../../src/main/extract/paddle'
import { reportOfReadings } from '../../src/main/extract/report'
import { makeRaster } from '../../src/main/extract/image/raster'
import { ocrEngine, ocrEngines, readImagePage } from '../../src/main/extract/scan'
import { unfinishedBatches } from '../../src/main/services/batch'
import { importFiles, retryBatch, type ReadDocumentFn } from '../../src/main/services/import'
import { getReview, NO_TABLE_NOTE } from '../../src/main/services/review'
import type { Profile } from '../../src/shared/types'

/** One OCR word: x from x0 to x1 on the line centred at y. */
const w = (str: string, x0: number, x1: number, y: number, conf = 0.95, h = 14): TextItem => ({ str, x0, x1, top: y - 0.6 * h, bottom: y + 0.4 * h, h, arabic: false, conf })
const page = (items: TextItem[], rereads?: CellReread[]): PageReading => ({ page: 1, source: 'ocr', width: 1400, height: 1000, items, meanConf: 0.9, ...(rereads ? { rereads } : {}) })
const header = [w('Test', 60, 100, 100), w('Result', 600, 660, 100), w('Units', 800, 850, 100), w('Reference', 950, 1040, 100), w('range', 1047, 1095, 100)]
const glucose = (value: string, unit = 'mmol/L') => [w('Glucose', 60, 140, 150), w(value, 600, 640, 150), w(unit, 800, 870, 150), w('3.9', 950, 980, 150), w('-', 986, 992, 150), w('5.6', 1000, 1030, 150)]
/** A second reading of the cell over an item. */
const again = (field: CellReread['field'], it: TextItem, text: string): CellReread => ({ field, x0: it.x0, x1: it.x1, top: it.top, bottom: it.bottom, text, conf: 0.95 })

describe('OCR engine', () => {
  it('is PaddleOCR unless HEALTHLINE_OCR_ENGINE=tesseract', () => {
    const before = process.env.HEALTHLINE_OCR_ENGINE
    try {
      delete process.env.HEALTHLINE_OCR_ENGINE
      expect(ocrEngine()).toBe('paddle')
      process.env.HEALTHLINE_OCR_ENGINE = 'tesseract'
      expect(ocrEngine()).toBe('tesseract')
    } finally {
      if (before === undefined) delete process.env.HEALTHLINE_OCR_ENGINE
      else process.env.HEALTHLINE_OCR_ENGINE = before
    }
  })
})

describe('cells read a second time', () => {
  it('asks for a check when the closer reading of the value differs, and keeps the first reading', () => {
    const row = glucose('5.4')
    const r = readReport([page([...header, ...row], [again('value', row[1], '5.1')])], { catalogue: CATALOGUE }).rows[0]
    expect(r.reportedText).toBe('5.4')
    expect(r.value).toBe(5.4)
    expect(r.issues).toContainEqual(expect.objectContaining({ field: 'value', kind: 'low_confidence', message: expect.stringContaining('"5.1"') }))
  })

  it('stays quiet when both readings agree on the number (a flag glued to it is not part of the number)', () => {
    const row = glucose('5.4')
    const r = readReport([page([...header, ...row], [again('value', row[1], '5.4'), again('unit', row[2], 'mmol/L.')])], { catalogue: CATALOGUE }).rows[0]
    expect(r.issues.filter((i) => i.message.includes('second, closer reading'))).toEqual([])
  })

  it('compares units on their whole text', () => {
    const row = glucose('5.4', 'mmo/L')
    const r = readReport([page([...header, ...row], [again('unit', row[2], 'mmol/L')])], { catalogue: CATALOGUE }).rows[0]
    expect(r.unit).toBe('mmo/L')
    expect(r.issues).toContainEqual(expect.objectContaining({ field: 'unit', kind: 'low_confidence', message: expect.stringContaining('"mmol/L"') }))
  })
})

describe('previous values read by OCR', () => {
  it('keeps a confidently read previous value that does not make a number, to be checked', () => {
    const items = [
      w('Test', 60, 100, 100),
      w('Result', 600, 660, 100),
      w('Units', 800, 850, 100),
      w('Reference', 950, 1040, 100),
      w('Previous', 1200, 1290, 100),
      w('Cholesterol', 60, 160, 150),
      w('1.94', 600, 640, 150),
      w('g/L', 800, 840, 150),
      w('<', 950, 960, 150),
      w('2.00', 966, 1010, 150),
      w('2.08-', 1200, 1250, 150, 0.9)
    ]
    const rows = readReport([page(items)], { catalogue: CATALOGUE }).rows
    const prev = rows.find((r) => !r.current)
    expect(prev?.reportedText).toBe('2.08-')
    expect(prev?.issues).toContainEqual(expect.objectContaining({ field: 'value', kind: 'unparsed', severity: 'meaning' }))
  })
})

describe('dual reading (two OCR engines)', () => {
  const opts = { catalogue: CATALOGUE }
  it('marks fields the second engine read differently, and rows only one engine found', () => {
    const first = page([...header, ...glucose('5.4'), w('Urea', 60, 110, 190), w('4.1', 600, 630, 190), w('mmol/L', 800, 870, 190)])
    const second = page([...header, ...glucose('5.1')])
    const r = reportOfReadings([first], opts, [second])
    const g = r.rows.find((x) => x.reportedName === 'Glucose')!
    expect(g.reportedText).toBe('5.4')
    expect(g.readBy).toEqual(['ocr', 'ocr2'])
    expect(g.otherReading).toEqual({ reader: 'ocr2', fields: { value: '5.1' } })
    expect(g.issues).toContainEqual(expect.objectContaining({ field: 'value', kind: 'readers_disagree', message: expect.stringContaining('second scan reading read "5.1"') }))
    const u = r.rows.find((x) => x.reportedName === 'Urea')!
    expect(u.readBy).toEqual(['ocr'])
    expect(u.issues).toContainEqual(expect.objectContaining({ kind: 'read_by_one', message: 'Only one of the two scan readings found this row. Check it against the page.' }))
  })

  it('reads once when there is no second reading, or when the second engine found no table', () => {
    const first = page([...header, ...glucose('5.4')])
    expect(reportOfReadings([first], opts).rows[0].readBy).toEqual(['ocr'])
    expect(reportOfReadings([first], opts, [page([w('blurred', 60, 120, 150)])]).rows[0].readBy).toEqual(['ocr'])
  })

  it('crossCheck keeps the AI wording for the vision reader', () => {
    const a = readReport([page([...header, ...glucose('5.4')])], opts)
    const b = readReport([page([...header, ...glucose('5.1')])], opts)
    const r = crossCheck(a, b, [1])
    expect(r.rows[0].otherReading?.reader).toBe('vision')
    expect(r.rows[0].issues.find((i) => i.kind === 'readers_disagree')?.message).toContain('the AI read "5.1"')
  })
})

describe('splitting run-together words at ink gaps', () => {
  const chars = (text: string, step = 10) => [...text].map((ch, i) => ({ ch, prob: 0.9, u: 5 + i * step }))
  /** Ink columns: every column inked except the given blank ranges. */
  const ink = (width: number, blanks: [number, number][]) => {
    const cols = new Uint16Array(width).fill(5)
    for (const [a, b] of blanks) for (let u = a; u < b; u++) cols[u] = 0
    return { cols, height: 30 }
  }
  const words = (g: ReturnType<typeof chars>, i: ReturnType<typeof ink>) => splitAtInkGaps(g, i).map((x) => x.map((c) => c.ch).join(''))

  it('parts a number from a word or sign after a blank gap', () => {
    expect(words(chars('13.2Low'), ink(80, [[36, 45]]))).toEqual(['13.2', 'Low'])
    expect(words(chars('5,9↑'), ink(50, [[26, 35]]))).toEqual(['5,9', '↑'])
  })

  it('never splits between digits, at a decimal mark, a dash, or inside names such as A1c', () => {
    expect(words(chars('104'), ink(40, [[6, 15]]))).toEqual(['104'])
    expect(words(chars('3.9'), ink(40, [[6, 24]]))).toEqual(['3.9'])
    expect(words(chars('25-OH'), ink(60, [[16, 24], [26, 34]]))).toEqual(['25-OH'])
    expect(words(chars('A1c'), ink(40, [[16, 24]]))).toEqual(['A1c'])
  })

  it('keeps a word whole when the gap is narrow', () => {
    expect(words(chars('13.2Low'), ink(80, [[38, 42]]))).toEqual(['13.2Low'])
  })
})

describe('PaddleOCR that fails to load', () => {
  it('reads the page with tesseract instead, says why in the log, and never tries PaddleOCR again on that page', async () => {
    const before = { ...ocrEngines, env: process.env.HEALTHLINE_OCR_ENGINE }
    delete process.env.HEALTHLINE_OCR_ENGINE
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const paddle = vi.fn(async () => {
      throw new Error('onnx model missing')
    })
    const word = { text: 'Glucose', conf: 0.95, x0: 10, y0: 10, x1: 80, y1: 24, line: { x0: 10, y0: 10, x1: 80, y1: 24, baseL: 24, baseR: 24 } }
    const tesseract = vi.fn(async () => ({ words: [word] as never[], meanConf: 0.95 }))
    try {
      ocrEngines.paddle = paddle
      ocrEngines.tesseract = tesseract
      const out = await readImagePage(makeRaster(200, 100, 1), 1)
      expect(out.reading.items.map((i) => i.str)).toEqual(['Glucose'])
      expect(paddle).toHaveBeenCalledTimes(1)
      expect(tesseract).toHaveBeenCalled()
      expect(warn.mock.calls[0][0]).toMatch(/PaddleOCR could not read this page \(onnx model missing\).*tesseract/)
    } finally {
      ocrEngines.paddle = before.paddle
      ocrEngines.tesseract = before.tesseract
      if (before.env !== undefined) process.env.HEALTHLINE_OCR_ENGINE = before.env
      warn.mockRestore()
    }
  })
})

describe('scans and photos with no results table', () => {
  const root = join(process.cwd(), '.test-data')
  let store: Store
  let dir: string
  let rami: Profile
  beforeEach(() => {
    mkdirSync(root, { recursive: true })
    dir = mkdtempSync(join(root, 'notable-'))
    store = Store.open(dir)
    store.seedCatalogue(CATALOGUE)
    rami = store.createProfile({ name: 'Rami Haddad', dateOfBirth: '1984-03-12', sex: 'male' })
  })
  afterEach(() => {
    store.close()
    rmSync(dir, { recursive: true, force: true })
  })
  // A PNG signature is enough for the type check; the reading itself is a stand-in.
  const png = { name: 'photo.png', bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]).buffer as ArrayBuffer }
  const reader = (items: TextItem[]): ReadDocumentFn => async () => ({ kind: 'photo', pageCount: 1, pages: [page(items)], images: new Map(), failedPages: [] })

  it('imports the photo with no rows and offers each line holding a number to add or dismiss', async () => {
    const lines = [w('Glucose', 60, 140, 150), w('5.4', 400, 430, 150), w('mmol/L', 450, 520, 150), w('Urea', 60, 110, 200), w('4.1', 400, 430, 200), w('mmol/L', 450, 520, 200)]
    const [out] = await importFiles(store, rami.id, [png], { readDocument: reader(lines) })
    expect(out.kind).toBe('imported')
    const reportId = (out as { reportId: string }).reportId
    const view = getReview(store, reportId)
    expect(view.rows).toEqual([])
    expect(view.unreadLines.map((l) => l.text)).toEqual(['Glucose 5.4 mmol/L', 'Urea 4.1 mmol/L'])
    expect(view.blockers).toContain(NO_TABLE_NOTE)
  })

  it('Retry of a failed page with still no table keeps the page and offers its lines (no Retry loop)', async () => {
    const p1 = [w('Glucose', 60, 140, 150), w('5.4', 400, 430, 150), w('mmol/L', 450, 520, 150)]
    const p2 = [w('Urea', 60, 110, 150), w('4.1', 400, 430, 150), w('mmol/L', 450, 520, 150)]
    let pageTwoFails = true
    const scan: ReadDocumentFn = async (_bytes, _mime, opts) => {
      const want = opts?.pages ?? [1, 2]
      const pages = want.filter((n) => n === 1 || !pageTwoFails).map((n) => ({ ...page(n === 1 ? p1 : p2), page: n }))
      const failedPages = want.includes(2) && pageTwoFails ? [{ page: 2, message: 'Page 2 could not be read.' }] : []
      return { kind: 'scan-pdf', pageCount: 2, pages, images: new Map(), failedPages }
    }
    const pdf = { name: 'scan.pdf', bytes: new TextEncoder().encode('%PDF-1.4 synthetic').buffer as ArrayBuffer }
    const [out] = await importFiles(store, rami.id, [pdf], { readDocument: scan })
    expect(out).toMatchObject({ kind: 'imported', failedPages: [2] })
    const reportId = (out as { reportId: string }).reportId
    pageTwoFails = false
    const [batch] = unfinishedBatches(store, rami.id)
    const [{ outcome: again }] = await retryBatch(store, batch.batchId, { readDocument: scan })
    expect(again).toMatchObject({ kind: 'imported', reportId })
    expect(again).not.toHaveProperty('failedPages')
    expect(getReview(store, reportId).unreadLines.map((l) => [l.page, l.text])).toEqual([
      [1, 'Glucose 5.4 mmol/L'],
      [2, 'Urea 4.1 mmol/L']
    ])
    expect(unfinishedBatches(store, rami.id)).toEqual([])
  })

  it('fails a photo with no table and no line holding a number, naming it a photo', async () => {
    const [out] = await importFiles(store, rami.id, [png], { readDocument: reader([w('Blurred', 60, 140, 150), w('words', 160, 220, 150)]) })
    expect(out).toMatchObject({ kind: 'failed', message: 'No results table was found in this photo.' })
  })
})
