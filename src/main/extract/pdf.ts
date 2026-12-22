// Loads a PDF with pdf.js: positioned text items page by page, and for scanned pages the page's picture.
// Coordinates are in PDF points on the rendered page, origin top-left (pdf.js viewport space).
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import type { PageReading, TextItem } from './page'
import { mirror, rotateQuarter, type Raster } from './image/raster'
import { ExtractError } from './types'

export type { PdfPage, TextItem } from './page'

type PdfJs = typeof import('pdfjs-dist/legacy/build/pdf.mjs')
type PdfDoc = Awaited<ReturnType<PdfJs['getDocument']>['promise']>
type PdfPageProxy = Awaited<ReturnType<PdfDoc['getPage']>>
let pdfjsPromise: Promise<PdfJs> | null = null

function loadPdfJs(): Promise<PdfJs> {
  pdfjsPromise ??= import('pdfjs-dist/legacy/build/pdf.mjs')
  return pdfjsPromise
}

/** pdf.js's WASM decoders (JPEG 2000, JBIG2 images in scans) load from its own folder, offline. */
function wasmDir(): string | undefined {
  try {
    const req = createRequire(typeof __filename !== 'undefined' ? __filename : join(process.cwd(), 'index.js'))
    return join(dirname(req.resolve('pdfjs-dist/package.json')), 'wasm') + '/'
  } catch {
    return undefined
  }
}

/**
 * Arabic presentation forms (one code point per glyph shape) and Latin ligatures become ordinary letters;
 * everything else stays exactly as printed (µ, ³, ² are kept).
 */
export function normalizeGlyphs(s: string): string {
  return s
    .replace(/[ﬀ-ﬆﭐ-﷿ﹰ-﻿]+/g, (m) => m.normalize('NFKC'))
    .replace(/ی/g, 'ي') // Farsi yeh -> Arabic yeh
    .replace(/ھ/g, 'ه') // heh doachashmee -> heh
    .replace(/ک/g, 'ك') // keheh -> kaf
}

const ARABIC = /[؀-ۿݐ-ݿﭐ-﷿ﹰ-﻿]/

async function openPdf(bytes: Uint8Array): Promise<{ pdfjs: PdfJs; doc: PdfDoc; destroy: () => void }> {
  const pdfjs = await loadPdfJs()
  let task: ReturnType<PdfJs['getDocument']> | null = null
  try {
    task = pdfjs.getDocument({
      data: new Uint8Array(bytes), // pdf.js may transfer the buffer; never hand over the caller's
      disableFontFace: true,
      useSystemFonts: false,
      isOffscreenCanvasSupported: false,
      isImageDecoderSupported: false,
      wasmUrl: wasmDir(),
      verbosity: 0
    } as never)
    const doc = await task.promise
    const t = task
    return { pdfjs, doc, destroy: () => void t.destroy() }
  } catch (err) {
    void task?.destroy()
    const name = (err as { name?: string })?.name ?? ''
    if (name === 'PasswordException') throw new ExtractError('This PDF is protected by a password, so it cannot be read.', 'failed')
    throw new ExtractError('This file could not be opened as a PDF; it may be damaged.', 'failed')
  }
}

async function textItemsOf(page: PdfPageProxy): Promise<{ items: TextItem[]; width: number; height: number }> {
  const viewport = page.getViewport({ scale: 1 })
  const content = await page.getTextContent()
  const items: TextItem[] = []
  for (const raw of content.items) {
    if (!('str' in raw)) continue
    const str = normalizeGlyphs(raw.str)
    if (!str.trim()) continue
    const [a, b, c, d, e, f] = raw.transform as number[]
    const h = Math.hypot(c, d) || Math.hypot(a, b) || raw.height || 10
    const w = raw.width
    const p1 = viewport.convertToViewportPoint(e, f - 0.25 * h)
    const p2 = viewport.convertToViewportPoint(e + w, f + 0.85 * h)
    items.push({
      str,
      x0: Math.min(p1[0], p2[0]),
      x1: Math.max(p1[0], p2[0]),
      top: Math.min(p1[1], p2[1]),
      bottom: Math.max(p1[1], p2[1]),
      h,
      arabic: ARABIC.test(str)
    })
  }
  return { items: dropOverprints(items), width: viewport.width, height: viewport.height }
}

/**
 * Some labs draw the same text twice, a fraction of a point apart, to make it look bold ("40 - 65" over
 * "40 - 65"): the reader would see "40 - 6540 - 65". A second copy of the same text at (almost) the same place
 * and size is dropped. The tolerance is a small part of the text height, so identical values in different cells
 * or rows (always at least a character apart) are never touched.
 */
export function dropOverprints(items: TextItem[]): TextItem[] {
  const kept: TextItem[] = []
  for (const it of items) {
    const tol = Math.min(0.75, 0.12 * it.h)
    const copy = kept.some(
      (k) =>
        k.str === it.str &&
        Math.abs(k.h - it.h) < 0.05 * it.h &&
        Math.abs(k.x0 - it.x0) <= tol &&
        // A bold copy can end a point or so later than the plain one; its start and line are the same.
        Math.abs(k.x1 - it.x1) <= Math.max(tol, 1.5) &&
        Math.abs(k.top - it.top) <= tol
    )
    if (!copy) kept.push(it)
  }
  return kept
}

/** Read every page's text items. Throws ExtractError for encrypted, corrupt or image-only files. */
export async function readPdf(bytes: Uint8Array): Promise<PageReading[]> {
  const { doc, destroy } = await openPdf(bytes)
  const pages: PageReading[] = []
  try {
    for (let p = 1; p <= doc.numPages; p++) {
      const page = await doc.getPage(p)
      const { items, width, height } = await textItemsOf(page)
      if (items.length === 0) {
        throw new ExtractError(`Page ${p} is a scanned image with no readable text.`, 'unsupported')
      }
      pages.push({ page: p, source: 'text', width, height, items })
      page.cleanup()
    }
  } catch (err) {
    if (err instanceof ExtractError) throw err
    throw new ExtractError('Part of this PDF could not be read; it may be damaged.', 'failed')
  } finally {
    destroy()
  }
  return pages
}

// ---------------------------------------------------------------------------
// Page by page, with the pictures of scanned pages

export type PdfPageContent =
  | { page: number; kind: 'text'; reading: PageReading }
  | { page: number; kind: 'image'; image: Raster }
  | { page: number; kind: 'failed'; message: string }
  /** A page with no text and no picture: nothing to read, and nothing a retry would change. */
  | { page: number; kind: 'empty' }

type Matrix = [number, number, number, number, number, number]
const mul = (m: Matrix, n: Matrix): Matrix => [
  m[0] * n[0] + m[2] * n[1],
  m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3],
  m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4],
  m[1] * n[4] + m[3] * n[5] + m[5]
]
const apply = (m: Matrix, x: number, y: number) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]

interface PdfImageData {
  width: number
  height: number
  kind: number // 1 = 1-bit grey, 2 = RGB, 3 = RGBA
  data: Uint8Array | Uint8ClampedArray
}

function toRaster(img: PdfImageData): Raster {
  const { width: w, height: h, data } = img
  const out = new Uint8Array(w * h * 4)
  if (img.kind === 3) out.set(data.subarray(0, w * h * 4))
  else if (img.kind === 2) {
    for (let p = 0, q = 0; p < w * h; p++, q += 3) {
      out[p * 4] = data[q]
      out[p * 4 + 1] = data[q + 1]
      out[p * 4 + 2] = data[q + 2]
      out[p * 4 + 3] = 255
    }
  } else {
    const rowBytes = (w + 7) >> 3
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const v = data[y * rowBytes + (x >> 3)] & (128 >> (x & 7)) ? 255 : 0
        const p = (y * w + x) * 4
        out[p] = out[p + 1] = out[p + 2] = v
        out[p + 3] = 255
      }
    }
  }
  return { width: w, height: h, channels: 4, data: out }
}

interface PageOps {
  /** The largest picture painted on the page, and the share of the page it covers (0-1). */
  best: { name: string; m: Matrix; area: number } | null
  coverage: number
  /** Text-drawing operations painted invisibly (render mode 3, a scan's hidden OCR layer) and visibly. */
  hiddenText: number
  visibleText: number
}

/** One pass over the page's drawing operations: its largest picture and whether its text is a hidden layer. */
async function pageOps(pdfjs: PdfJs, page: PdfPageProxy): Promise<PageOps> {
  const viewport = page.getViewport({ scale: 1 })
  const ops = await page.getOperatorList()
  let ctm: Matrix = [1, 0, 0, 1, 0, 0]
  let mode = 0
  const stack: { ctm: Matrix; mode: number }[] = []
  let best: PageOps['best'] = null
  let hiddenText = 0
  let visibleText = 0
  const SHOW = new Set([pdfjs.OPS.showText, pdfjs.OPS.showSpacedText, pdfjs.OPS.nextLineShowText, pdfjs.OPS.nextLineSetSpacingShowText])
  for (let i = 0; i < ops.fnArray.length; i++) {
    const fn = ops.fnArray[i]
    const args = ops.argsArray[i] as unknown[]
    if (fn === pdfjs.OPS.save) stack.push({ ctm, mode })
    else if (fn === pdfjs.OPS.restore) {
      const top = stack.pop()
      if (top) ({ ctm, mode } = top)
    } else if (fn === pdfjs.OPS.transform) ctm = mul(ctm, args as Matrix)
    else if (fn === pdfjs.OPS.setTextRenderingMode) mode = Number(args?.[0]) || 0
    else if (SHOW.has(fn)) {
      if (mode === 3 || mode === 7) hiddenText++
      else visibleText++
    } else if (fn === pdfjs.OPS.paintImageXObject || fn === pdfjs.OPS.paintInlineImageXObject) {
      const m = mul(viewport.transform as Matrix, ctm)
      const area = Math.abs(m[0] * m[3] - m[1] * m[2])
      const name = typeof args[0] === 'string' ? args[0] : ''
      if (name && (!best || area > best.area)) best = { name, m, area }
    }
  }
  const pageArea = viewport.width * viewport.height
  return { best, coverage: best && pageArea > 0 ? best.area / pageArea : 0, hiddenText, visibleText }
}

/** The largest picture painted on a page, turned the way it appears on the page. Null when there is none. */
async function pageImage(page: PdfPageProxy, found: PageOps): Promise<{ image: Raster; coverage: number } | null> {
  if (!found.best) return null
  const b = found.best
  const data = await new Promise<PdfImageData | null>((resolve) => {
    const objs = (b.name.startsWith('g_') ? page.commonObjs : page.objs) as { get(name: string, cb: (v: unknown) => void): void }
    try {
      objs.get(b.name, (v) => resolve((v as PdfImageData) ?? null))
    } catch {
      resolve(null)
    }
  })
  if (!data || !data.data || !data.width || !data.height) return null
  let image = toRaster(data)
  // Image space: data row 0 is the top (y = 1). Where do the data's x and y axes point on the page?
  const [ox, oy] = apply(b.m, 0, 1)
  const [rx, ry] = apply(b.m, 1, 1)
  const [dx, dy] = apply(b.m, 0, 0)
  const ax = [rx - ox, ry - oy]
  const ay = [dx - ox, dy - oy]
  const dir = (v: number[]) => (Math.abs(v[0]) >= Math.abs(v[1]) ? (v[0] >= 0 ? 'right' : 'left') : v[1] >= 0 ? 'down' : 'up')
  const key = `${dir(ax)}-${dir(ay)}`
  const turns: Record<string, [number, boolean]> = {
    'right-down': [0, false],
    'down-left': [1, false],
    'left-up': [2, false],
    'up-right': [3, false],
    'left-down': [0, true],
    'down-right': [1, true],
    'right-up': [2, true],
    'up-left': [3, true]
  }
  const [q, flip] = turns[key] ?? [0, false]
  if (flip) image = mirror(image)
  image = rotateQuarter(image, q)
  return { image, coverage: found.coverage }
}

/**
 * Read a PDF page by page: pages with text keep the PDF's own text; pages that are pictures (scans) give their
 * picture for OCR. A page that cannot be read is reported on its own and never fails the whole file.
 */
export async function readPdfPages(
  bytes: Uint8Array,
  opts: { pages?: number[]; onStart?: (total: number) => void; onPage?: (page: PdfPageContent) => Promise<void> | void; signal?: AbortSignal } = {}
): Promise<{ pageCount: number }> {
  const { pdfjs, doc, destroy } = await openPdf(bytes)
  try {
    const wanted = [...new Set(opts.pages?.length ? opts.pages : Array.from({ length: doc.numPages }, (_, i) => i + 1))].filter((p) => p >= 1 && p <= doc.numPages).sort((a, b) => a - b)
    opts.onStart?.(wanted.length)
    for (const p of wanted) {
      if (opts.signal?.aborted) throw abortError()
      let content: PdfPageContent
      try {
        const page = await doc.getPage(p)
        const { items, width, height } = await textItemsOf(page)
        const letters = items.filter((i) => /[\p{L}\p{N}]/u.test(i.str)).length
        const found = await pageOps(pdfjs, page)
        // A scan that comes with its own hidden text layer (scanner apps, office copiers): the picture covers the
        // page and the text is painted invisibly. That text is the scanner's OCR, so the picture is read instead.
        const hiddenLayer = found.coverage >= 0.8 && found.hiddenText > 0 && found.hiddenText >= 4 * found.visibleText
        const textPage = !hiddenLayer && (letters >= 12 || (letters > 0 && found.coverage < 0.4))
        const img = textPage ? null : await pageImage(page, found)
        if (textPage || (letters > 0 && !img)) content = { page: p, kind: 'text', reading: { page: p, source: 'text', width, height, items } }
        else if (img) content = { page: p, kind: 'image', image: img.image }
        else content = { page: p, kind: 'empty' }
        page.cleanup()
      } catch {
        content = { page: p, kind: 'failed', message: `Page ${p} could not be read; it may be damaged.` }
      }
      await opts.onPage?.(content)
    }
    return { pageCount: doc.numPages }
  } finally {
    destroy()
  }
}

export function abortError(): Error {
  const e = new Error('The reading was stopped.')
  e.name = 'AbortError'
  return e
}
