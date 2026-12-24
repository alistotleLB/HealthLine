// Loads a PDF with pdf.js: positioned text items page by page, and for scanned pages the page's picture.
// Coordinates are in PDF points on the rendered page, origin top-left (pdf.js viewport space).
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { isQualitativeWord } from '../../core/parse'
import { normaliseUnit } from '../../core/units'
import { joinItems, toLines } from './layout'
import type { PageReading, TextItem } from './page'
import { mirror, rotateQuarter, toGray, type Raster } from './image/raster'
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

/**
 * A folder pdf.js ships and loads from offline: its WASM decoders (JPEG 2000, JBIG2 images in scans) and the
 * standard fonts (Helvetica and the like, for drawing pages whose file does not carry them).
 */
function pdfjsDir(sub: 'wasm' | 'standard_fonts'): string | undefined {
  try {
    const req = createRequire(typeof __filename !== 'undefined' ? __filename : join(process.cwd(), 'index.js'))
    return join(dirname(req.resolve('pdfjs-dist/package.json')), sub) + '/'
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
      wasmUrl: pdfjsDir('wasm'),
      standardFontDataUrl: pdfjsDir('standard_fonts'),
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
  /** writing: the page draws text or letter shapes, so a reading without a single word is a failure, not a blank page. */
  | { page: number; kind: 'image'; image: Raster; writing: boolean }
  | { page: number; kind: 'failed'; message: string }
  /** A blank page: nothing drawn, or nothing that can be seen. Nothing to read, and nothing a retry would change. */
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

interface Picture {
  /** pdf.js's id of the picture's pixels; null when they are written into the page itself. */
  name: string | null
  m: Matrix
  area: number
  /** The picture's own size in pixels (0 when not told). */
  width: number
  height: number
  /** A plain picture whose pixels can be read directly (not a one-colour mask or a group of small ones). */
  plain: boolean
}

interface PageOps {
  /** Every picture painted on the page. */
  pictures: Picture[]
  /** The share of the page the pictures cover together (0-1; overlaps count twice). */
  coverage: number
  /** Text-drawing operations painted invisibly (render mode 3, a scan's hidden OCR layer) and visibly. */
  hiddenText: number
  visibleText: number
  /** Shapes the size of printed characters that are not plain boxes or lines: text drawn as outlines. */
  letterShapes: number
  /** Any drawing at all, boxes and lines included. */
  painted: boolean
}

/** How many letter-sized outlines are in a pdf.js path ([op, x, y, ...] with its DrawOPS codes). */
function letterShapesIn(path: ArrayLike<number>, m: Matrix): number {
  let count = 0
  let segments = 0
  let curved = false
  let top = Infinity
  let bottom = -Infinity
  const end = () => {
    const h = bottom - top
    // A box has four sides; a letter has curves or more corners. Printed text is about 3 to 40 points tall.
    if ((curved || segments >= 6) && h >= 3 && h <= 40) count++
    segments = 0
    curved = false
    top = Infinity
    bottom = -Infinity
  }
  for (let i = 0; i < path.length; ) {
    const op = path[i++]
    const coords = op === 0 || op === 1 ? 2 : op === 2 ? 6 : op === 3 ? 4 : 0 // move, line, curve, quadratic, close
    if (op === 0) end()
    else if (coords) segments++
    if (op === 2 || op === 3) curved = true
    for (let k = 0; k < coords; k += 2) {
      const y = apply(m, path[i + k], path[i + k + 1])[1]
      top = Math.min(top, y)
      bottom = Math.max(bottom, y)
    }
    i += coords
  }
  end()
  return count
}

/** One pass over the page's drawing operations: its pictures, its shapes and whether its text is a hidden layer. */
async function pageOps(pdfjs: PdfJs, page: PdfPageProxy): Promise<PageOps> {
  const viewport = page.getViewport({ scale: 1 })
  const base = viewport.transform as Matrix
  const ops = await page.getOperatorList()
  const O = pdfjs.OPS
  let ctm: Matrix = [1, 0, 0, 1, 0, 0]
  let mode = 0
  const stack: { ctm: Matrix; mode: number }[] = []
  const pictures: Picture[] = []
  let hiddenText = 0
  let visibleText = 0
  let letterShapes = 0
  let painted = false
  const SHOW = new Set<number>([O.showText, O.showSpacedText, O.nextLineShowText, O.nextLineSetSpacingShowText])
  const PAINT = new Set<number>([O.stroke, O.closeStroke, O.fill, O.eoFill, O.fillStroke, O.eoFillStroke, O.closeFillStroke, O.closeEOFillStroke])
  const picture = (img: unknown, own: Matrix, plain: boolean, w?: unknown, h?: unknown) => {
    const m = mul(base, own)
    const o = (img && typeof img === 'object' ? img : {}) as { data?: unknown; width?: number; height?: number }
    const name = typeof img === 'string' ? img : typeof o.data === 'string' ? o.data : null
    pictures.push({ name, m, area: Math.abs(m[0] * m[3] - m[1] * m[2]), width: Number(w ?? o.width) || 0, height: Number(h ?? o.height) || 0, plain })
  }
  for (let i = 0; i < ops.fnArray.length; i++) {
    const fn = ops.fnArray[i]
    const args = (ops.argsArray[i] ?? []) as unknown[]
    if (fn === O.save) stack.push({ ctm, mode })
    else if (fn === O.restore || fn === O.paintFormXObjectEnd) {
      const top = stack.pop()
      if (top) ({ ctm, mode } = top)
    } else if (fn === O.paintFormXObjectBegin) {
      stack.push({ ctm, mode })
      if (args[0]) ctm = mul(ctm, args[0] as Matrix)
    } else if (fn === O.transform) ctm = mul(ctm, args as unknown as Matrix)
    else if (fn === O.setTextRenderingMode) mode = Number(args[0]) || 0
    else if (SHOW.has(fn)) {
      if (mode === 3 || mode === 7) hiddenText++
      else if (!Array.isArray(args[0]) || args[0].some((g) => g && typeof g === 'object' && !(g as { isSpace?: boolean }).isSpace)) visibleText++
    } else if (fn === O.paintImageXObject) picture(args[0], ctm, true, args[1], args[2])
    else if (fn === O.paintInlineImageXObject || fn === O.paintImageMaskXObject) picture(args[0], ctm, false)
    else if (fn === O.paintImageXObjectRepeat || fn === O.paintImageMaskXObjectRepeat) {
      // The same picture several times: [picture, scale x, (skew x, skew y,) scale y, positions].
      const [sx, kx, ky, sy, at] = (fn === O.paintImageMaskXObjectRepeat ? args.slice(1) : [args[1], 0, 0, args[2], args[3]]) as [number, number, number, number, ArrayLike<number>]
      for (let k = 0; k + 1 < (at?.length ?? 0); k += 2) picture(args[0], mul(ctm, [sx, kx || 0, ky || 0, sy, at[k], at[k + 1]]), false)
    } else if (fn === O.paintImageMaskXObjectGroup) {
      for (const img of (args[0] ?? []) as { transform: Matrix }[]) picture(img, mul(ctm, img.transform), false)
    } else if (fn === O.paintInlineImageXObjectGroup) {
      for (const part of (args[1] ?? []) as { transform: Matrix; w: number; h: number }[]) picture(null, mul(ctm, part.transform), false, part.w, part.h)
    } else if (fn === O.paintSolidColorImageMask || fn === O.shadingFill || fn === O.rawFillPath) painted = true
    else if (fn === O.constructPath && PAINT.has(Number(args[0]))) {
      painted = true
      const path = (args[1] as unknown[] | undefined)?.[0]
      if (path && typeof path === 'object' && 'length' in path) letterShapes += letterShapesIn(path as ArrayLike<number>, mul(base, ctm))
    }
  }
  const pageArea = viewport.width * viewport.height
  const area = pictures.reduce((n, p) => n + p.area, 0)
  return { pictures, coverage: pageArea > 0 ? Math.min(1, area / pageArea) : 0, hiddenText, visibleText, letterShapes, painted: painted || pictures.length > 0 || visibleText > 0 }
}

/** A picture's pixels from pdf.js; null when it could not be decoded. */
function pictureData(page: PdfPageProxy, name: string): Promise<PdfImageData | null> {
  return new Promise((resolve) => {
    const objs = (name.startsWith('g_') ? page.commonObjs : page.objs) as { get(name: string, cb: (v: unknown) => void): void }
    try {
      objs.get(name, (v) => resolve((v as PdfImageData) ?? null))
    } catch {
      resolve(null)
    }
  })
}

/** The long side, in pixels, page pictures are read at: plenty for print, and bounded memory and time. */
export const MAX_PAGE_SIDE = 3200

/** The whole page drawn as one picture, everything on it included (audit A25). Null when nothing can be seen on it. */
async function drawPage(doc: PdfDoc, page: PdfPageProxy, found: PageOps): Promise<Raster | null> {
  // pdf.js skips a picture it cannot decode without a word: such a page must fail, not lose a part.
  for (const name of new Set(found.pictures.map((p) => p.name))) {
    if (name && !(await pictureData(page, name))) throw new Error('A picture on this page could not be decoded.')
  }
  const base = page.getViewport({ scale: 1 })
  // Pictures at their own sharpness (150 dpi at least); text and shapes at 300 dpi.
  let scale = found.visibleText || found.letterShapes ? 300 / 72 : 150 / 72
  for (const p of found.pictures) {
    const w = Math.hypot(p.m[0], p.m[1])
    const h = Math.hypot(p.m[2], p.m[3])
    if (w > 0 && h > 0) scale = Math.max(scale, p.width / w, p.height / h)
  }
  scale = Math.min(scale, MAX_PAGE_SIDE / Math.max(base.width, base.height))
  const viewport = page.getViewport({ scale })
  const W = Math.max(1, Math.ceil(viewport.width))
  const H = Math.max(1, Math.ceil(viewport.height))
  const factory = doc.canvasFactory as { create(w: number, h: number): { canvas: HTMLCanvasElement; context: CanvasRenderingContext2D }; destroy(c: unknown): void }
  const drawn = factory.create(W, H)
  try {
    await page.render({ canvas: drawn.canvas, viewport, background: '#ffffff' }).promise
    const px = drawn.context.getImageData(0, 0, W, H).data
    const image: Raster = { width: W, height: H, channels: 4, data: new Uint8Array(px.buffer, px.byteOffset, px.byteLength) }
    return isBlank(image) ? null : image
  } finally {
    factory.destroy(drawn)
  }
}

/** One even colour all over (a few stray pixels aside). */
function isBlank(img: Raster): boolean {
  const d = toGray(img).data
  const counts = new Uint32Array(256)
  for (let i = 0; i < d.length; i++) counts[d[i]]++
  const paper = counts.indexOf(Math.max(...counts))
  let ink = 0
  for (let v = 0; v < 256; v++) if (Math.abs(v - paper) > 24) ink += counts[v]
  return ink < 20
}

/** One picture's own pixels, turned the way it appears on the page. */
async function pageImage(page: PdfPageProxy, b: Picture): Promise<Raster> {
  const data = await pictureData(page, b.name!)
  if (!data || !data.data || !data.width || !data.height) throw new Error('The picture on this page could not be decoded.')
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
  return image
}

/**
 * With fewer letter shapes than this, a page's few printed words are its text and the shapes a logo; from here on
 * the page is text drawn as outlines.
 */
const OUTLINED_TEXT = 40

/** This many lines of writing that are not the page's own text make it a page to read as a picture. */
const HIDDEN_LINES = 4
/** The share of the page its pictures cover before they are looked at: less is a logo. */
const PICTURE_AREA = 0.15
/** The same two when the page's own text holds no result at all: a short table then shows as little as a header and one row. */
const SHORT_TABLE = { lines: 2, area: 0.04 }

/** Does the page's own text hold a result: a number with a unit or a range after it, or a word result ending its line? */
function holdsResults(reading: PageReading): boolean {
  return toLines(reading).some((l) => {
    const text = joinItems(l.items).trim()
    // Dates, times, phone and report numbers are no results ("Phone: 01 234-567" is not a range).
    if (/^\W*(?:tel|t[ée]l[ée]?phone|phone|fax|mobile|mob|gsm|whatsapp|hotline|p\.?\s?o\.?\s?box)(?!\p{L})/iu.test(text)) return false
    const after = /^.*?\p{L}.*?(?:\s|(?<!\d):)[<>≤≥]?\s*\d+(?:[.,]\d+)*(?=\s|\p{L}|%|$)\s*(.*)$/u.exec(text)?.[1] ?? ''
    if (/(?<![\p{L}\d/-])\d+(?:[.,]\d+)?\s*[-–]\s*\d+(?:[.,]\d+)?(?![\d/-])/u.test(after) || after.split(/\s+/).some((w) => normaliseUnit(w) !== null)) return true
    return isQualitativeWord(/^\p{L}.*[\s:](\p{L}+)$/u.exec(text)?.[1] ?? '')
  })
}

/**
 * Lines of writing seen on the drawn page, away from its edges, where the page has no text of its own: the rows of a
 * scanned or outlined table. The head and foot of the page are left out (a letterhead's address), and so are tall marks
 * (a watermark, a photo) and thin rules.
 */
export function linesBesideText(img: Raster, items: TextItem[], width: number, height: number): number {
  const grey = toGray(img)
  const d = grey.data.slice()
  const { width: W, height: H } = grey
  const counts = new Uint32Array(256)
  for (let i = 0; i < d.length; i++) counts[d[i]]++
  const paper = counts.indexOf(Math.max(...counts))
  for (const it of items) {
    const x0 = Math.max(0, Math.floor((Math.min(it.x0, it.x1) / width) * W) - 3)
    const x1 = Math.min(W, Math.ceil((Math.max(it.x0, it.x1) / width) * W) + 3)
    const pad = 0.35 * (it.bottom - it.top)
    const y1 = Math.min(H, Math.ceil(((it.bottom + pad) / height) * H))
    for (let y = Math.max(0, Math.floor(((it.top - pad) / height) * H)); y < y1; y++) d.fill(paper, y * W + x0, y * W + x1)
  }
  const [top, bottom] = [Math.floor(0.15 * H), Math.ceil(0.9 * H)]
  // Upright rules of a table would join its lines into one block.
  const column = new Uint32Array(W)
  const ink = (v: number): boolean => Math.abs(v - paper) > 70
  for (let y = top; y < bottom; y++) for (let x = 0; x < W; x++) if (ink(d[y * W + x])) column[x]++
  const rule = (x: number): boolean => column[x] > 0.4 * (bottom - top)
  let lines = 0
  let run = 0
  for (let y = top; y <= bottom; y++) {
    let dark = 0
    let turns = 0
    let was = false
    if (y < bottom)
      for (let x = 0; x < W; x++) {
        const on = !rule(x) && ink(d[y * W + x])
        if (on) dark++
        if (on !== was) turns++
        was = on
      }
    // A row of writing has several separate strokes; a rule or a box is one long one.
    if (dark >= 0.004 * W && turns >= 12) {
      run++
    } else {
      if (run >= 0.004 * H && run <= 0.035 * H) lines++
      run = 0
    }
  }
  return lines
}

/** What one page holds, for the readers (see PdfPageContent). Throws when the page cannot be read. */
async function pageContent(pdfjs: PdfJs, doc: PdfDoc, page: PdfPageProxy, p: number): Promise<PdfPageContent> {
  const { items, width, height } = await textItemsOf(page)
  const letters = items.filter((i) => /[\p{L}\p{N}]/u.test(i.str)).length
  const found = await pageOps(pdfjs, page)
  // A scan that comes with its own hidden text layer (scanner apps, office copiers): the pictures cover the
  // page and the text is painted invisibly. That text is the scanner's OCR, so the pictures are read instead.
  const hiddenLayer = found.coverage >= 0.8 && found.hiddenText > 0 && found.hiddenText >= 4 * found.visibleText
  const reading: PageReading = { page: p, source: 'text', width, height, items }
  const text: PdfPageContent = { page: p, kind: 'text', reading }
  if (!hiddenLayer && (letters >= 12 || (letters > 0 && found.coverage < 0.4 && found.letterShapes < OUTLINED_TEXT))) {
    // A typed heading can stand over a scanned or outlined table, which the text alone would leave out without a word.
    // A logo or a letterhead behind printed text holds no such lines, and that page keeps its exact text (A25).
    // A short table counts too when the page's own text holds no result: its rows would be missing with nothing said.
    const need = holdsResults(reading) ? { lines: HIDDEN_LINES, area: PICTURE_AREA } : SHORT_TABLE
    if (found.coverage < need.area && found.letterShapes < OUTLINED_TEXT) return text
    // A picture that cannot be decoded must not cost the page its printed text.
    const whole = await drawPage(doc, page, found).catch(() => null)
    return whole && linesBesideText(whole, items, width, height) >= need.lines ? { page: p, kind: 'image', image: whole, writing: true } : text
  }
  const nothing: PdfPageContent = letters > 0 ? text : { page: p, kind: 'empty' }
  if (!found.painted) return nothing
  // The usual scan, one picture and nothing else to read: its own pixels, untouched. Anything more (a page in
  // two halves or strips, a one-colour mask, text drawn as shapes, a typed line over a scan) is read whole (A25).
  const [only] = found.pictures
  const direct = found.pictures.length === 1 && only.plain && only.name && !found.visibleText && !found.letterShapes
  const image = direct ? await pageImage(page, only) : await drawPage(doc, page, found)
  return image ? { page: p, kind: 'image', image, writing: found.visibleText > 0 || found.letterShapes >= OUTLINED_TEXT } : nothing
}

/**
 * Read a PDF page by page: pages with text keep the PDF's own text; pages that are pictures (scans) or shapes give
 * one picture of the page for OCR. maxPages reads only the first pages of a long file. A page that cannot be read is
 * reported on its own and never fails the whole file.
 */
export async function readPdfPages(
  bytes: Uint8Array,
  opts: { pages?: number[]; maxPages?: number; onStart?: (total: number) => void; onPage?: (page: PdfPageContent) => Promise<void> | void; signal?: AbortSignal } = {}
): Promise<{ pageCount: number }> {
  const { pdfjs, doc, destroy } = await openPdf(bytes)
  try {
    const wanted = [...new Set(opts.pages?.length ? opts.pages : Array.from({ length: doc.numPages }, (_, i) => i + 1))].filter((p) => p >= 1 && p <= Math.min(doc.numPages, opts.maxPages ?? Infinity)).sort((a, b) => a - b)
    opts.onStart?.(wanted.length)
    for (const p of wanted) {
      if (opts.signal?.aborted) throw abortError()
      let content: PdfPageContent
      let page: PdfPageProxy | null = null
      try {
        page = await doc.getPage(p)
        content = await pageContent(pdfjs, doc, page, p)
      } catch {
        content = { page: p, kind: 'failed', message: `Page ${p} could not be read; it may be damaged.` }
      } finally {
        page?.cleanup() // its pictures leave memory before the reading starts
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
