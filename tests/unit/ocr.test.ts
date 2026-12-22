// Local OCR and readDocument on small synthetic pictures, and the stored pages of a report (services/pages.ts).
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { Store } from '../../src/main/db/store'
import { readReport } from '../../src/main/extract'
import { decodeImage, encodePng } from '../../src/main/extract/image/decode'
import { crop, rotateQuarter, type Raster } from '../../src/main/extract/image/raster'
import { terminateOcr, tessdataDir } from '../../src/main/extract/ocr'
import type { PageReading } from '../../src/main/extract/page'
import { readPdfPages } from '../../src/main/extract/pdf'
import { readDocument, type ReadDocumentResult } from '../../src/main/extract/scan'
import { CATALOGUE } from '../../src/main/db/catalogue'
import { discardReport } from '../../src/main/services/review'
import { listPages, pageImagePng, pageReadings, readPageImage, savePages } from '../../src/main/services/pages'

const SAMPLES = join(__dirname, '..', '..', 'samples', 'tune')
const root = join(process.cwd(), '.test-data')

afterAll(async () => {
  await terminateOcr()
})

/** The results table of the synthetic scan t03 (tune), as a small picture. */
async function tablePicture(): Promise<Raster> {
  let image: Raster | null = null
  await readPdfPages(new Uint8Array(readFileSync(join(SAMPLES, 't03-qadisha-en-scan-si.pdf'))), {
    onPage: (c) => {
      if (c.kind === 'image') image = c.image
    }
  })
  expect(image).not.toBeNull()
  const img = image as unknown as Raster
  // Header row to Potassium, full width (the page picture is 1588 x 2244).
  const s = img.width / 1588
  return crop(img, 0, Math.round(350 * s), img.width, Math.round(380 * s))
}

describe('OCR', () => {
  it('finds the bundled language data', () => {
    const dir = tessdataDir()
    for (const lang of ['eng', 'fra', 'ara']) expect(existsSync(join(dir, `${lang}.traineddata.gz`))).toBe(true)
  })

  it('reads an upside-down picture of a results table, turned upright', async () => {
    const table = await tablePicture()
    const png = encodePng(rotateQuarter(table, 2))
    const progress: [number, number][] = []
    const doc = await readDocument(png, 'image/png', { onPage: (d, t) => progress.push([d, t]) })
    expect(doc.kind).toBe('photo')
    expect(doc.pageCount).toBe(1)
    expect(doc.failedPages).toEqual([])
    expect(progress).toEqual([
      [0, 1],
      [1, 1]
    ])
    const page = doc.pages[0]
    expect(page.source).toBe('ocr')
    expect(page.image?.rotation).toBe(180)
    const words = page.items.map((i) => i.str)
    for (const w of ['Glucose', 'Urea', 'Potassium', 'mmol/L']) expect(words).toContain(w)
    for (const i of page.items) {
      expect(i.conf).toBeGreaterThanOrEqual(0)
      expect(i.conf).toBeLessThanOrEqual(1)
      expect(i.h).toBeGreaterThan(5)
      expect(i.x0).toBeLessThanOrEqual(i.x1)
      expect(i.arabic).toBe(false)
    }
    // The stored picture is the straightened page the boxes refer to.
    const stored = await decodeImage(doc.images.get(1)!, 'image/png')
    expect([stored.width, stored.height]).toEqual([page.width, page.height])
    // The table reader reads OCR pages like printed ones.
    const report = readReport(doc.pages, { catalogue: CATALOGUE })
    const potassium = report.rows.find((r) => r.reportedName === 'Potassium')
    expect(potassium?.value).toBe(4.1)
    expect(potassium?.unit).toBe('mmol/L')
    expect(potassium?.confidence).toBeGreaterThan(0)
  }, 60_000)

  it('reports a damaged picture as a failed page, never a thrown error', async () => {
    const doc = await readDocument(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]), 'image/png')
    expect(doc.pages).toEqual([])
    expect(doc.failedPages).toHaveLength(1)
    expect(doc.failedPages[0].page).toBe(1)
    expect(doc.failedPages[0].message).toMatch(/could not be opened/)
  })

  it('reads only the pages asked for (retry), with progress', async () => {
    const bytes = new Uint8Array(readFileSync(join(SAMPLES, 't11-qadisha-en-mixed.pdf')))
    const progress: [number, number][] = []
    const doc = await readDocument(bytes, 'application/pdf', { pages: [1], onPage: (d, t) => progress.push([d, t]) })
    expect(doc.pageCount).toBe(2)
    expect(doc.pages.map((p) => [p.page, p.source])).toEqual([[1, 'text']])
    expect(doc.images.size).toBe(0)
    expect(progress).toEqual([
      [0, 1],
      [1, 1]
    ])
  })

  it('stops when asked', async () => {
    const ctl = new AbortController()
    ctl.abort()
    await expect(readDocument(new Uint8Array(readFileSync(join(SAMPLES, 't03-qadisha-en-scan-si.pdf'))), 'application/pdf', { signal: ctl.signal })).rejects.toMatchObject({
      name: 'AbortError'
    })
  })
})

describe('stored pages', () => {
  const dirs: string[] = []
  afterAll(() => {
    for (const d of dirs) rmSync(d, { recursive: true, force: true })
  })

  const reading = (page: number, source: 'text' | 'ocr'): PageReading => ({
    page,
    source,
    width: 100,
    height: 140,
    items: [{ str: 'Glucose', x0: 1, x1: 30, top: 5, bottom: 15, h: 9, arabic: false, ...(source === 'ocr' ? { conf: 0.9 } : {}) }],
    ...(source === 'ocr' ? { image: { imageId: null, rotation: 0 as const, deskewDegrees: 0, perspective: false }, meanConf: 0.9 } : {})
  })

  it('saves pages, pictures and readings, and replaces only the pages read again', () => {
    mkdirSync(root, { recursive: true })
    const dir = mkdtempSync(join(root, 'pages-'))
    dirs.push(dir)
    const store = Store.open(dir)
    try {
      const p = store.createProfile({ name: 'Test A.', dateOfBirth: '1990-01-01', sex: 'female' })
      const reportId = store.createReport({ profileId: p.id, labName: 'Invented Lab', collectedAt: '2026-01-10T08:00:00', status: 'pending_review', sourceKind: 'scan', pages: 3 })
      const png = encodePng({ width: 2, height: 2, channels: 1, data: new Uint8Array([0, 255, 255, 0]) })
      const first: ReadDocumentResult = {
        kind: 'mixed-pdf',
        pageCount: 3,
        pages: [reading(1, 'text'), reading(2, 'ocr')],
        images: new Map([[2, png]]),
        failedPages: [{ page: 3, message: 'Page 3 could not be read.' }]
      }
      savePages(store, reportId, first)
      const pages = listPages(store, reportId)
      expect(pages.map((x) => [x.page, x.view, x.reader, x.failed])).toEqual([
        [1, 'pdf', 'text', null],
        [2, 'image', 'ocr', null],
        [3, 'pdf', 'ocr', 'Page 3 could not be read.']
      ])
      const imageId = pages[1].imageId!
      expect(imageId).toBeTruthy()
      expect(pages[0].imageId).toBeNull()
      expect(Array.from(pageImagePng(store, reportId, 2)!)).toEqual(Array.from(png))
      expect(pageImagePng(store, reportId, 1)).toBeNull()
      const img = readPageImage(store, imageId)
      expect(img.mime).toBe('image/png')
      expect(new Uint8Array(img.bytes)).toEqual(png)
      expect(() => readPageImage(store, 'nope')).toThrow(/not in HealthLine/)
      // Readings come back for readable pages, the OCR page carrying its stored picture's id.
      const back = pageReadings(store, reportId)
      expect(back.map((r) => r.page)).toEqual([1, 2])
      expect(back[1].image?.imageId).toBe(imageId)

      // Retry: page 3 read now; pages 1 and 2 stay as they were.
      savePages(store, reportId, { kind: 'scan-pdf', pageCount: 3, pages: [reading(3, 'ocr')], images: new Map([[3, png]]), failedPages: [] })
      const after = listPages(store, reportId)
      expect(after.map((x) => [x.page, x.view, x.failed])).toEqual([
        [1, 'pdf', null],
        [2, 'image', null],
        [3, 'image', null]
      ])
      expect(after[1].imageId).toBe(imageId)
      expect(pageReadings(store, reportId).map((r) => r.page)).toEqual([1, 2, 3])

      // Discarding removes the pictures; the rows go with the report.
      const files = after.filter((x) => x.imageId).map((x) => join(store.filesDir, `page-${x.imageId}.png`))
      for (const f of files) expect(existsSync(f)).toBe(true)
      discardReport(store, reportId)
      for (const f of files) expect(existsSync(f)).toBe(false)
      expect(listPages(store, reportId)).toEqual([])
    } finally {
      store.close()
    }
  })

  it('shows a photo that could not be read as an image page', () => {
    mkdirSync(root, { recursive: true })
    const dir = mkdtempSync(join(root, 'pages-'))
    dirs.push(dir)
    const store = Store.open(dir)
    try {
      const p = store.createProfile({ name: 'Test B.', dateOfBirth: '1990-01-01', sex: 'male' })
      const reportId = store.createReport({ profileId: p.id, labName: 'Invented Lab', collectedAt: '2026-01-10T08:00:00', status: 'pending_review', sourceKind: 'photo' })
      savePages(store, reportId, { kind: 'photo', pageCount: 1, pages: [], images: new Map(), failedPages: [{ page: 1, message: 'This photo could not be read.' }] })
      expect(listPages(store, reportId)).toEqual([{ page: 1, view: 'image', imageId: null, reader: 'ocr', failed: 'This photo could not be read.' }])
      expect(pageReadings(store, reportId)).toEqual([])
    } finally {
      store.close()
    }
  })
})
