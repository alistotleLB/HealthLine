// readDocument: any supported file -> page readings. Text pages keep the PDF's own text; scans and photos are
// straightened and read by local OCR. The table reader (readReport in ./index.ts) then reads every page alike.
import { decodeImage, encodePng, ImageDecodeError, type ImageMime } from './image/decode'
import { fitWithin, type Raster } from './image/raster'
import { flip, straighten, type Straightened } from './image/straighten'
import { ocrPage, wordsToItems, type PageOcr } from './ocr'
import { charHeight } from './image/prepare'
import { paddleOcrPage, paddleReadCells, type CellBox } from './paddle'
import type { CellReread, PageReading } from './page'
import { readReport } from './index'
import { abortError, MAX_PAGE_SIDE, readPdfPages } from './pdf'
import type { ExtractedReport } from './types'

export type DocumentMime = 'application/pdf' | ImageMime

export interface ReadDocumentResult {
  kind: ExtractedReport['kind']
  pageCount: number
  /** Readable pages, source 'text' or 'ocr', in page order. */
  pages: PageReading[]
  /** page -> straightened page image (PNG) for OCR pages; the items' coordinates are its pixels. */
  images: Map<number, Uint8Array>
  /**
   * Pages that could not be read, each with one plain sentence. Retry reads only these (opts.pages).
   * retryable false: reading it again cannot help (a damaged or unsupported picture); the message says why.
   */
  failedPages: FailedPage[]
  /**
   * Dual reading (HEALTHLINE_OCR_DUAL=1): the other OCR engine's reading of the same straightened page images,
   * same coordinates, one per OCR page. The import compares the two reports (compare.ts crossCheck, reader 'ocr2').
   */
  second?: PageReading[]
}

export interface FailedPage {
  page: number
  message: string
  retryable?: boolean
}

export interface ReadDocumentOptions {
  /** Read only these pages (from 1), e.g. to retry failed ones. Default: all. */
  pages?: number[]
  /** Read only the first pages of a longer PDF; pageCount still tells how many it has. */
  maxPages?: number
  /** Called after each page: pages done so far and pages to read. */
  onPage?: (done: number, total: number) => void
  signal?: AbortSignal
}

const ARABIC_SCRIPT = /[\u0600-\u06FF\u0750-\u077F]/

export async function readDocument(bytes: Uint8Array, mime: DocumentMime, opts: ReadDocumentOptions = {}): Promise<ReadDocumentResult> {
  const pages: PageReading[] = []
  const images = new Map<number, Uint8Array>()
  const failedPages: FailedPage[] = []
  const kinds = new Set<'text' | 'image'>()
  const grays = new Map<number, Raster>()
  const second: PageReading[] = []

  if (mime !== 'application/pdf') {
    opts.onPage?.(0, 1)
    try {
      const raster = await decodeImage(bytes, mime)
      if (opts.signal?.aborted) throw abortError()
      const read = await readImagePage(raster, 1, opts.signal)
      pages.push(read.reading)
      images.set(1, read.png)
      if (rereadOn()) grays.set(1, read.gray)
      if (read.second) second.push(read.second)
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') throw err
      if (err instanceof ImageDecodeError) failedPages.push({ page: 1, message: err.message, retryable: false })
      else failedPages.push({ page: 1, message: 'This photo could not be read.', retryable: true })
    }
    await addRereads(pages, grays, opts.signal)
    opts.onPage?.(1, 1)
    return { kind: 'photo', pageCount: 1, pages, images, failedPages, ...(second.length ? { second } : {}) }
  }

  let done = 0
  let total = 0
  const { pageCount } = await readPdfPages(bytes, {
    pages: opts.pages,
    maxPages: opts.maxPages,
    signal: opts.signal,
    onStart: (n) => {
      total = n
      opts.onPage?.(0, n)
    },
    onPage: async (content) => {
      if (content.kind === 'text') {
        kinds.add('text')
        pages.push(content.reading)
      } else if (content.kind === 'image') {
        kinds.add('image')
        try {
          const read = await readImagePage(content.image, content.page, opts.signal)
          if (content.writing && read.reading.items.length === 0) throw new Error('No words were found on a page that has writing.')
          pages.push(read.reading)
          images.set(content.page, read.png)
          if (rereadOn()) grays.set(content.page, read.gray) // kept only when a second look needs it
          if (read.second) second.push(read.second)
        } catch (err) {
          if ((err as Error)?.name === 'AbortError') throw err
          failedPages.push({ page: content.page, message: `Page ${content.page} could not be read.`, retryable: true })
        }
      } else if (content.kind === 'failed') failedPages.push({ page: content.page, message: content.message, retryable: true })
      // An empty page (nothing to see on it) has no results: nothing failed and nothing to retry.
      done++
      opts.onPage?.(done, total)
    }
  })
  const kind: ExtractedReport['kind'] = kinds.has('image') ? (kinds.has('text') ? 'mixed-pdf' : 'scan-pdf') : 'text-pdf'
  pages.sort((a, b) => a.page - b.page)
  second.sort((a, b) => a.page - b.page)
  await addRereads(pages, grays, opts.signal)
  return { kind, pageCount, pages, images, failedPages, ...(second.length ? { second } : {}) }
}

/**
 * The local OCR engine: the PaddleOCR models in onnxruntime-web (default, paddle.ts) or tesseract.js
 * (HEALTHLINE_OCR_ENGINE=tesseract, ocr.ts). Both return words in the straightened page's pixels.
 */
export function ocrEngine(): 'tesseract' | 'paddle' {
  return (process.env.HEALTHLINE_OCR_ENGINE ?? '').trim().toLowerCase() === 'tesseract' ? 'tesseract' : 'paddle'
}

/** HEALTHLINE_OCR_DUAL=1: every OCR page is also read by the other engine, for the import's cross-check. */
export function dualOn(): boolean {
  return process.env.HEALTHLINE_OCR_DUAL === '1'
}

/** HEALTHLINE_OCR_REREAD=1: value and unit cells of OCR pages are read again on their own (paddle only). */
export function rereadOn(): boolean {
  return process.env.HEALTHLINE_OCR_REREAD === '1'
}

/** The two OCR engines; replaceable in tests (e.g. a PaddleOCR that fails to load). */
export const ocrEngines: Record<'paddle' | 'tesseract', (gray: Raster, opts: { signal?: AbortSignal; charH?: number | null }) => Promise<PageOcr>> = {
  paddle: (gray, opts) => paddleOcrPage(gray, opts),
  tesseract: (gray, opts) => ocrPage(gray, { signal: opts.signal })
}

/**
 * One OCR reading of a page picture. When PaddleOCR fails (its models could not load, or it broke on this page),
 * the page is read by tesseract instead and the reason is logged; onFallback lets the caller read the rest of
 * the page with tesseract too. A cancelled reading is never retried.
 */
async function readPicture(gray: Raster, signal?: AbortSignal, engine = ocrEngine(), onFallback?: () => void): Promise<PageOcr> {
  if (engine !== 'paddle') return ocrEngines.tesseract(gray, { signal })
  try {
    return await ocrEngines.paddle(gray, { signal, charH: charHeight(gray) })
  } catch (err) {
    if ((err as Error)?.name === 'AbortError' || signal?.aborted || !onFallback) throw err
    console.warn(`HealthLine: PaddleOCR could not read this page (${(err as Error)?.message ?? String(err)}); reading it with tesseract instead.`)
    onFallback()
    return ocrEngines.tesseract(gray, { signal })
  }
}

/**
 * Straighten and OCR one page picture. When the reading is poor the page is tried the other way up (and
 * sideways), keeping the orientation OCR reads best.
 */
export async function readImagePage(
  input: Raster,
  page: number,
  signal?: AbortSignal
): Promise<{ reading: PageReading; png: Uint8Array; gray: Raster; second?: PageReading }> {
  const { img } = fitWithin(input, MAX_PAGE_SIDE)
  const first = straighten(img)
  // The engine reading this page: tesseract from the moment PaddleOCR fails on it.
  let engine = ocrEngine()
  const read = (g: Raster) =>
    readPicture(g, signal, engine, () => {
      engine = 'tesseract'
    })
  let best: { s: Straightened; ocr: PageOcr } = { s: first, ocr: await read(first.gray) }
  // Confidently read words of three or more letters or digits: page-wide garbage is mostly short marks.
  const score = (o: PageOcr) => o.words.filter((w) => w.conf >= 0.75 && (w.text.match(/[\p{L}\p{N}]/gu) ?? []).length >= 3).reduce((n, w) => n + w.conf * w.text.length, 0)
  // Read well: mostly confident, with real words (a page read sideways gives confident single marks).
  const words3 = (o: PageOcr) => o.words.filter((w) => w.conf >= 0.75 && (w.text.match(/[\p{L}\p{N}]/gu) ?? []).length >= 3).length
  const good = (o: PageOcr) => (o.meanConf ?? 0) >= 0.7 && words3(o) >= 8 && words3(o) >= 0.25 * o.words.length
  const tried = new Set<number>([first.rotation])
  // The sideways test can take a table's columns for text lines: a page it turned is also read as it came, and
  // OCR decides (one extra reading, only for pages judged sideways).
  if (first.rotation === 90 || first.rotation === 270) {
    if (signal?.aborted) throw abortError()
    const s = straighten(img, { quarter: 0 })
    const ocr = await read(s.gray)
    tried.add(0)
    if (score(ocr) > score(best.ocr)) best = { s, ocr }
  }
  if (!good(best.ocr)) {
    // The other way up first, then both sideways turns (each orientation read once).
    const base = best.s
    const q = (base.rotation / 90) as 0 | 1 | 2 | 3
    const tries: [number, () => Straightened][] = [
      [(base.rotation + 180) % 360, () => flip(base)],
      [((q + 1) % 4) * 90, () => straighten(img, { quarter: ((q + 1) % 4) as 0 | 1 | 2 | 3 })],
      [((q + 3) % 4) * 90, () => straighten(img, { quarter: ((q + 3) % 4) as 0 | 1 | 2 | 3 })]
    ]
    for (const [rotation, make] of tries) {
      if (tried.has(rotation)) continue
      tried.add(rotation)
      if (signal?.aborted) throw abortError()
      const s = make()
      const ocr = await read(s.gray)
      if (score(ocr) > score(best.ocr) * 1.15) best = { s, ocr }
      if (good(best.ocr)) break
    }
  }
  let { s, ocr } = best
  // PaddleOCR's Latin recogniser cannot read Arabic script: a page it reads poorly (a quarter or more of its words
  // under 0.6 confidence; Latin pages measure 0.02-0.12, Arabic ones 0.35-0.46 on samples/tune) is read by
  // tesseract too, and tesseract's reading is kept when it finds Arabic words.
  if (engine === 'paddle' && ocr.words.length && ocr.words.filter((w) => w.conf < 0.6).length >= 0.25 * ocr.words.length) {
    if (signal?.aborted) throw abortError()
    const tess = await readPicture(s.gray, signal, 'tesseract')
    if (tess.words.filter((w) => ARABIC_SCRIPT.test(w.text) && w.conf >= 0.6).length >= 3) {
      ocr = tess
      engine = 'tesseract'
    }
  }
  const toReading = (o: PageOcr): PageReading => ({
    page,
    source: 'ocr',
    width: s.image.width,
    height: s.image.height,
    items: wordsToItems(o.words),
    image: { imageId: null, rotation: s.rotation, deskewDegrees: Math.round(s.deskewDegrees * 100) / 100, perspective: s.perspective },
    meanConf: o.meanConf ?? 0
  })
  // Dual reading: the other engine reads the same straightened picture, so both readings share coordinates.
  let second: PageReading | undefined
  if (dualOn() && engine === ocrEngine()) {
    try {
      second = toReading(await readPicture(s.gray, signal, engine === 'paddle' ? 'tesseract' : 'paddle'))
    } catch (err) {
      if ((err as Error)?.name === 'AbortError' || signal?.aborted) throw err
      second = undefined // the second reading is a check only: its failure never fails the page
    }
  }
  return { reading: toReading(ocr), png: encodePng(s.image), gray: s.gray, ...(second ? { second } : {}) }
}

// ---------------------------------------------------------------------------
// Re-reading value and unit cells

/**
 * Re-read each row's value and unit cell on OCR pages (HEALTHLINE_OCR_REREAD=1, paddle engine): the table is
 * read once to find the cells, then each is cut tightly from the straightened page and read again, value
 * cells with digits and number signs only. The readings are stored on the page (PageReading.rereads); the
 * table reader compares them with the first reading and asks for a check where they differ.
 */
async function addRereads(pages: PageReading[], grays: Map<number, Raster>, signal?: AbortSignal): Promise<void> {
  if (!rereadOn() || ocrEngine() !== 'paddle' || !pages.some((p) => p.source === 'ocr' && grays.has(p.page))) return
  let rows
  try {
    // Columns do not depend on the catalogue: an empty one is enough to find the cells.
    rows = readReport(pages, { catalogue: [] }).rows
  } catch {
    return // no results table: nothing to re-read
  }
  for (const p of pages) {
    const gray = grays.get(p.page)
    if (p.source !== 'ocr' || !gray) continue
    const cells: { field: CellReread['field']; box: { x0: number; x1: number; top: number; bottom: number } }[] = []
    const seen = new Set<string>()
    for (const r of rows) {
      for (const field of ['value', 'unit'] as const) {
        if (field === 'unit' && !r.current) continue // a previous value shares its row's unit cell
        const b = r.fieldBoxes[field]
        if (!b || b.page !== p.page) continue
        const box = { x0: b.x * p.width, x1: (b.x + b.w) * p.width, top: b.y * p.height, bottom: (b.y + b.h) * p.height }
        const key = `${field}|${Math.round(box.x0)}|${Math.round(box.top)}`
        if (seen.has(key)) continue
        seen.add(key)
        cells.push({ field, box })
      }
    }
    if (!cells.length) continue
    const crops: CellBox[] = cells.map(({ field, box }) => ({ ...padCell(box, p, gray), numbers: field === 'value' }))
    let read: Awaited<ReturnType<typeof paddleReadCells>>
    try {
      read = await paddleReadCells(gray, crops, { signal })
    } catch (err) {
      if (signal?.aborted) throw abortError()
      void err
      continue // a re-read is a check only: if it fails, the page keeps its first reading unchecked
    }
    p.rereads = cells
      .map((c, i) => ({ field: c.field, ...c.box, text: read[i].text, conf: Math.round(read[i].conf * 1000) / 1000 }))
      .filter((r) => r.text !== '')
  }
}

/**
 * A cell's crop, cut to its ink: within the cell's box (widened at most half-way to the next word on the line,
 * so a neighbouring flag or unit stays out), the band of inked rows holding most ink and the inked columns in it,
 * then a margin of a quarter of the ink's height, as the recogniser expects. The box itself when its ink cannot
 * be told from the paper.
 */
function padCell(b: { x0: number; x1: number; top: number; bottom: number }, p: PageReading, gray: Raster): { x0: number; x1: number; top: number; bottom: number } {
  const h = b.bottom - b.top
  const onLine = p.items.filter((i) => Math.min(i.bottom, b.bottom) - Math.max(i.top, b.top) > 0.3 * h && (i.x1 <= b.x0 + 1 || i.x0 >= b.x1 - 1))
  const left = Math.max(b.x0 - 0.5 * h, ...onLine.filter((i) => i.x1 <= b.x0 + 1).map((i) => (i.x1 + b.x0) / 2))
  const right = Math.min(b.x1 + 0.5 * h, ...onLine.filter((i) => i.x0 >= b.x1 - 1).map((i) => (i.x0 + b.x1) / 2))
  const X0 = Math.max(0, Math.floor(left))
  const X1 = Math.min(gray.width, Math.ceil(right))
  const Y0 = Math.max(0, Math.floor(b.top))
  const Y1 = Math.min(gray.height, Math.ceil(b.bottom))
  const loose = { x0: left, x1: right, top: b.top, bottom: b.bottom }
  if (X1 - X0 < 2 || Y1 - Y0 < 2) return loose
  const d = gray.data
  const W = gray.width
  let lo = 255
  let hi = 0
  for (let y = Y0; y < Y1; y++) for (let x = X0; x < X1; x++) (lo = Math.min(lo, d[y * W + x])), (hi = Math.max(hi, d[y * W + x]))
  if (hi - lo < 40) return loose
  const t = (lo + hi) / 2
  const rows = new Array<number>(Y1 - Y0).fill(0)
  for (let y = Y0; y < Y1; y++) for (let x = X0; x < X1; x++) if (d[y * W + x] < t) rows[y - Y0]++
  // The band of consecutive inked rows with the most ink (a stray stroke of the line above is left out).
  let best: [number, number, number] | null = null
  for (let y = 0; y < rows.length; ) {
    if (!rows[y]) {
      y++
      continue
    }
    let e = y
    let sum = 0
    while (e < rows.length && rows[e]) sum += rows[e++]
    if (!best || sum > best[2]) best = [y, e, sum]
    y = e
  }
  if (!best) return loose
  const iy0 = Y0 + best[0]
  const iy1 = Y0 + best[1]
  let ix0 = X1
  let ix1 = X0
  for (let y = iy0; y < iy1; y++) for (let x = X0; x < X1; x++) if (d[y * W + x] < t) (ix0 = Math.min(ix0, x)), (ix1 = Math.max(ix1, x + 1))
  if (ix1 <= ix0) return loose
  const m = CELL_MARGIN * (iy1 - iy0)
  return { x0: Math.max(left, ix0 - m), x1: Math.min(right, ix1 + m), top: iy0 - m, bottom: iy1 + m }
}

/** Margin around a cell's ink, as a share of the ink's height. */
const CELL_MARGIN = Number(process.env.HEALTHLINE_CELL_MARGIN ?? 0.25)
