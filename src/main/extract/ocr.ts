// Local OCR with tesseract.js (WASM in Node worker threads), offline: language data comes from the bundled
// resources/tessdata folder, the worker script and core from node_modules.
//
// A page is not handed to tesseract whole. image/segment.ts cuts it into single lines of single cells; the
// pieces are scaled to one comfortable text size and stacked one under another, so tesseract reads clean
// lines and never guesses a table's layout. Words are then mapped back to the straightened page.
// Pieces Latin OCR reads poorly are read again with the Arabic model. Decimal points tesseract drops are
// caught by looking for the dot in the image; such words keep a low confidence so the row is checked.
import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { encodePng } from './image/decode'
import { charHeight, cleanForOcr } from './image/prepare'
import { components, crop, resize, type Raster } from './image/raster'
import { cutLines, type Box } from './image/segment'
import type { TextItem } from './page'

export type OcrLang = 'eng' | 'fra' | 'ara'

export interface OcrWord {
  text: string
  /** 0-1: the lower of the word's and its weakest character's confidence (lowered further by the checks below). */
  conf: number
  x0: number
  y0: number
  x1: number
  y1: number
  /** The word's text line: box and baseline y at the line's left and right ends. */
  line: { x0: number; y0: number; x1: number; y1: number; baseY0: number; baseY1: number }
}

const ARABIC = /[؀-ۿݐ-ݿﭐ-﷿ﹰ-﻿]/

// ---------------------------------------------------------------------------
// Workers

/** Folder holding {eng,fra,ara}.traineddata.gz: the packaged app's resources, else the project folder. */
export function tessdataDir(): string {
  const env = process.env.HEALTHLINE_TESSDATA
  if (env && existsSync(join(env, 'eng.traineddata.gz'))) return env
  const candidates: string[] = []
  const rp = (process as { resourcesPath?: string }).resourcesPath
  if (rp) candidates.push(join(rp, 'tessdata'))
  const starts = [typeof __dirname !== 'undefined' ? __dirname : null, process.cwd()].filter(Boolean) as string[]
  for (const s of starts) {
    let d = resolve(s)
    for (let i = 0; i < 8; i++) {
      candidates.push(join(d, 'resources', 'tessdata'))
      const up = dirname(d)
      if (up === d) break
      d = up
    }
  }
  const hit = candidates.find((c) => existsSync(join(c, 'eng.traineddata.gz')))
  if (!hit) throw new Error('The OCR language data (resources/tessdata) is missing.')
  return hit
}

/** In the packaged app the worker script loads from app.asar.unpacked (see electron-builder.yml asarUnpack). */
function workerPath(): string | undefined {
  const rp = (process as { resourcesPath?: string }).resourcesPath
  if (!rp) return undefined
  const p = join(rp, 'app.asar.unpacked', 'node_modules', 'tesseract.js', 'src', 'worker-script', 'node', 'index.js')
  return existsSync(p) ? p : undefined
}

type TWorker = Awaited<ReturnType<(typeof import('tesseract.js'))['createWorker']>>

const workers = new Map<string, Promise<TWorker>>()
let queue: Promise<unknown> = Promise.resolve()
let idleTimer: ReturnType<typeof setTimeout> | null = null

async function getWorker(langs: OcrLang[]): Promise<TWorker> {
  const key = langs.join('+')
  const existing = workers.get(key)
  if (existing) return existing
  const { createWorker } = await import('tesseract.js')
  const wp = workerPath()
  const worker = createWorker(langs, 1, { langPath: tessdataDir(), gzip: true, cacheMethod: 'none', ...(wp ? { workerPath: wp } : {}) } as never)
  workers.set(key, worker)
  try {
    return await worker
  } catch (err) {
    workers.delete(key)
    throw err
  }
}

/** Stop the OCR workers (tests, app exit). A later read starts new ones. */
export async function terminateOcr(): Promise<void> {
  if (idleTimer) clearTimeout(idleTimer)
  idleTimer = null
  const all = [...workers.values()]
  workers.clear()
  await Promise.all(all.map((w) => w.then((x) => x.terminate()).catch(() => undefined)))
}

/** Run OCR jobs one at a time; stop the workers after a minute without work. */
function serial<T>(job: () => Promise<T>): Promise<T> {
  const run = queue.then(job, job)
  queue = run.catch(() => undefined)
  if (idleTimer) clearTimeout(idleTimer)
  idleTimer = null
  void run
    .finally(() => {
      if (idleTimer) clearTimeout(idleTimer)
      idleTimer = setTimeout(() => void terminateOcr(), 60_000)
      ;(idleTimer as { unref?: () => void }).unref?.()
    })
    .catch(() => undefined)
  return run
}

interface TBox {
  x0: number
  y0: number
  x1: number
  y1: number
}
interface TSymbol {
  text: string
  confidence: number
  bbox: TBox
}
interface TWord {
  text: string
  confidence: number
  bbox: TBox
  symbols?: TSymbol[]
}
interface TLine {
  bbox: TBox
  baseline?: { x0: number; y0: number; x1: number; y1: number; has_baseline?: boolean }
  words: TWord[]
}

interface RawWord {
  text: string
  conf: number
  bbox: TBox
  symbols: TSymbol[]
  line: OcrWord['line']
}

/** OCR one grey image; boxes in its own pixels. psm 6 = one block of lines, 7 = one line. */
export function recognize(gray: Raster, opts: { langs: OcrLang[]; psm?: number; whitelist?: string }): Promise<RawWord[]> {
  return serial(async () => {
    const worker = await getWorker(opts.langs)
    await worker.setParameters({
      tessedit_pageseg_mode: String(opts.psm ?? 6),
      preserve_interword_spaces: '1',
      user_defined_dpi: '300',
      tessedit_char_whitelist: opts.whitelist ?? ''
    } as never)
    const png = encodePng(gray, { fast: true })
    const { data } = await worker.recognize(Buffer.from(png.buffer, png.byteOffset, png.byteLength), {}, { blocks: true, text: false } as never)
    const out: RawWord[] = []
    const blocks = ((data as { blocks?: unknown }).blocks ?? []) as { paragraphs: { lines: TLine[] }[] }[]
    for (const b of blocks) {
      for (const p of b.paragraphs) {
        for (const l of p.lines) {
          const bl = l.baseline
          const fallback = l.bbox.y1 - 0.2 * (l.bbox.y1 - l.bbox.y0)
          const line = { x0: l.bbox.x0, y0: l.bbox.y0, x1: l.bbox.x1, y1: l.bbox.y1, baseY0: fallback, baseY1: fallback }
          if (bl && bl.has_baseline !== false && bl.x1 > bl.x0) {
            const m = (bl.y1 - bl.y0) / (bl.x1 - bl.x0)
            line.baseY0 = bl.y0 + m * (l.bbox.x0 - bl.x0)
            line.baseY1 = bl.y0 + m * (l.bbox.x1 - bl.x0)
          }
          for (const w of l.words) {
            // Direction marks tesseract adds around Latin words in Arabic lines are not printed text.
            const text = (w.text ?? '').replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '').trim()
            if (!text) continue
            const symbols = (w.symbols ?? []).filter((s) => s.text)
            const conf = Math.min(w.confidence, ...symbols.map((s) => s.confidence)) / 100
            out.push({ text, conf: Math.max(0, Math.min(1, conf)), bbox: w.bbox, symbols, line })
          }
        }
      }
    }
    return out
  })
}

// ---------------------------------------------------------------------------
// Stacking line pieces

/** Text size the pieces are scaled to (character height in pixels) before tesseract reads them. */
export const TARGET_CHAR_H = 32
const MAX_STACK_H = 5000

interface Piece {
  id: number
  box: Box
  /** Crop origin on the page and scale applied. */
  ox: number
  oy: number
  scale: number
  img: Raster
  /** Where the piece sits in its stack. */
  stack: number
  sx: number
  sy: number
}

/** Stretch a piece's contrast: its darkest ink becomes black, its paper white (light grey print reads better). */
function stretch(img: Raster): Raster {
  const hist = new Uint32Array(256)
  for (let i = 0; i < img.data.length; i++) hist[img.data[i]]++
  const n = img.data.length
  let lo = 0
  for (let seen = 0; lo < 255 && seen + hist[lo] < 0.01 * n; lo++) seen += hist[lo]
  let hi = 255
  for (let seen = 0; hi > 0 && seen + hist[hi] < 0.4 * n; hi--) seen += hist[hi]
  if (hi - lo < 40) return img
  const out = new Uint8Array(n)
  for (let i = 0; i < n; i++) out[i] = Math.max(0, Math.min(255, Math.round(((img.data[i] - lo) * 255) / (hi - lo))))
  return { ...img, data: out }
}

/** Crop each line piece from the page, stretch its contrast and scale it to the target text size (x `mul`). */
function makePieces(clean: Raster, boxes: Box[], ids: number[], ch: number, mul: number): Piece[] {
  const base = TARGET_CHAR_H / ch
  return ids.map((id) => {
    const box = boxes[id]
    const bh = box.y1 - box.y0
    // A line with ascenders and descenders is ~1.35 character heights tall; scale each piece to the target.
    const own = (1.35 * TARGET_CHAR_H) / Math.max(1, bh)
    const scale = mul * Math.min(Math.max(own, 0.75 * base), 2.2 * base, 5)
    const pad = Math.max(2, Math.round(0.35 * ch))
    const ox = Math.max(0, box.x0 - pad)
    const oy = Math.max(0, box.y0 - pad)
    const c = stretch(crop(clean, ox, oy, box.x1 - box.x0 + 2 * pad, bh + 2 * pad))
    const img = Math.abs(scale - 1) > 0.03 ? resize(c, c.width * scale, c.height * scale) : c
    return { id, box, ox, oy, scale: img.width / c.width, img, stack: 0, sx: 0, sy: 0 }
  })
}

/** Stack pieces one per row (left aligned, a blank line between) into images of bounded height. */
function stackPieces(pieces: Piece[]): Raster[] {
  const gap = Math.round(1.2 * TARGET_CHAR_H)
  const margin = Math.round(TARGET_CHAR_H)
  const stacks: Piece[][] = []
  let cur: Piece[] = []
  let h = margin
  for (const p of pieces) {
    if (cur.length && h + p.img.height + gap > MAX_STACK_H) {
      stacks.push(cur)
      cur = []
      h = margin
    }
    cur.push(p)
    h += p.img.height + gap
  }
  if (cur.length) stacks.push(cur)
  return stacks.map((group, si) => {
    const W = Math.max(...group.map((p) => p.img.width)) + 2 * margin
    const H = group.reduce((n, p) => n + p.img.height + gap, margin) + margin
    const data = new Uint8Array(W * H).fill(255)
    let y = margin
    for (const p of group) {
      p.stack = si
      p.sx = margin
      p.sy = y
      for (let r = 0; r < p.img.height; r++) data.set(p.img.data.subarray(r * p.img.width, (r + 1) * p.img.width), (y + r) * W + margin)
      y += p.img.height + gap
    }
    return { width: W, height: H, channels: 1, data }
  })
}

// ---------------------------------------------------------------------------
// Checks on what tesseract returned

/**
 * Decimal separators printed between digits that the text lacks. Looks at the word's ink in the stacked
 * image: a small blob sitting on the baseline between two digit-sized blobs is a point (or a comma when it
 * hangs below the baseline). Returns the separators found, left to right, with their x positions.
 */
function separatorsInInk(img: Raster, b: TBox): { x: number; ch: '.' | ',' }[] {
  // In blurred bold print a comma runs into the digits beside it; at a darker threshold it stands apart.
  let best: { x: number; ch: '.' | ',' }[] = []
  for (const t of [140, 100, 70]) {
    const found = separatorsAt(img, b, t)
    if (found.length > best.length) best = found
  }
  return best
}

function separatorsAt(img: Raster, b: TBox, threshold: number): { x: number; ch: '.' | ',' }[] {
  const x0 = Math.max(0, Math.floor(b.x0) - 2)
  const y0 = Math.max(0, Math.floor(b.y0) - 2)
  const w = Math.min(img.width, Math.ceil(b.x1) + 3) - x0
  const h = Math.min(img.height, Math.ceil(b.y1) + 3) - y0
  if (w <= 2 || h <= 2) return []
  const mask = new Uint8Array(w * h)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) mask[y * w + x] = img.data[(y0 + y) * img.width + x0 + x] < threshold ? 1 : 0
  const { boxes } = components(mask, w, h)
  const parts = boxes.slice(1).map((c) => ({ ...c, w: c.x1 - c.x0 + 1, h: c.y1 - c.y0 + 1 }))
  if (!parts.length) return []
  const H = Math.max(...parts.map((p) => p.h))
  const tall = parts.filter((p) => p.h >= 0.55 * H)
  if (tall.length < 2) return []
  // The digits' vertical span; old-style figures (some descending) make a single baseline unreliable.
  const top = Math.min(...tall.map((p) => p.y0))
  const bottom = Math.max(...tall.map((p) => p.y1))
  const base = tall.map((p) => p.y1).sort((a, b) => a - b)[Math.floor(tall.length / 2)]
  const out: { x: number; ch: '.' | ',' }[] = []
  for (const p of parts) {
    if (p.h >= 0.55 * H) continue
    if (p.w > 0.36 * H || p.h > 0.5 * H || p.area < 0.004 * H * H) continue
    if (p.w > 1.6 * p.h) continue // flat: a hyphen or a minus
    if (p.area < 0.6 * p.w * p.h) continue // a thin curve (a broken-off stroke), not a solid dot
    const cy = (p.y0 + p.y1) / 2
    if (cy < top + 0.5 * (bottom - top)) continue // in the upper half: the top of a colon, an apostrophe
    const cx = (p.x0 + p.x1) / 2
    const left = tall.some((t) => t.x1 <= cx + 1 && cx - t.x1 < 0.6 * H)
    const right = tall.some((t) => t.x0 >= cx - 1 && t.x0 - cx < 0.6 * H)
    if (!left || !right) continue
    // A colon has a second dot straight above.
    if (parts.some((q) => q !== p && q.h < 0.5 * H && Math.abs((q.x0 + q.x1) / 2 - cx) < 0.25 * H && q.y1 < p.y0)) continue
    const hangs = p.y1 > base + 0.08 * H && p.h > 1.25 * p.w
    out.push({ x: x0 + cx, ch: hangs ? ',' : '.' })
  }
  return out.sort((a, b) => a.x - b.x)
}

const DOT = '\u0001'
const HANGING = '\u0002'

/**
 * Separators put back from the image become the page's own decimal mark (the one read directly by OCR more
 * often), else the shape seen in the image (a comma hangs below the line).
 */
function settleSeparators(words: OcrWord[]): OcrWord[] {
  let comma = 0
  let point = 0
  for (const w of words) {
    if (/[\u0001\u0002]/.test(w.text)) continue
    comma += (w.text.match(/\d,\d{1,2}(?!\d)/g) ?? []).length
    point += (w.text.match(/\d\.\d/g) ?? []).length
  }
  // The mark the page uses more often (OCR also reads some blurred commas as points).
  const mark = comma >= 2 && comma > point ? ',' : point >= 2 && point > comma ? '.' : null
  return words.map((w) => (/[\u0001\u0002]/.test(w.text) ? { ...w, text: w.text.replace(/[\u0001\u0002]/g, (c) => mark ?? (c === HANGING ? ',' : '.')) } : w))
}

/** Put a missing separator back where the image shows one; lower the confidence either way. */
function checkSeparators(img: Raster, w: RawWord): RawWord {
  // Numbers only ("5.4", "<0.01", "3.9-5.6", "7,100"), not codes like "QR-25-02210" or dates.
  if ((w.text.match(/\d/g) ?? []).length < 2 || !/^[<>≤≥=+-]?[\d.,:\s–-]+%?$/.test(w.text)) return w
  const seps = separatorsInInk(img, w.bbox)
  // "5:9" where the image shows one dot, not a colon's two: tesseract misread a decimal comma or point.
  const colons = (w.text.match(/\d:\d/g) ?? []).length
  if (colons) {
    if (colons !== 1 || seps.length !== 1 || /[.,]/.test(w.text)) return w
    return { ...w, text: w.text.replace(':', seps[0].ch === ',' ? HANGING : DOT), conf: Math.min(w.conf, 0.5) }
  }
  const inText = (w.text.match(/\d[.,]\d/g) ?? []).length
  if (seps.length === inText) return w
  if (seps.length < inText) return { ...w, conf: Math.min(w.conf, 0.4) }
  // More printed separators than read: try to place each between the two digit symbols around it.
  const sym = w.symbols
  if (sym.length === [...w.text.replace(/\s/g, '')].length) {
    const insertAfter = new Map<number, '.' | ','>()
    let ok = true
    for (const s of seps) {
      let at = -1
      for (let i = 0; i + 1 < sym.length; i++) {
        const c0 = (sym[i].bbox.x0 + sym[i].bbox.x1) / 2
        const c1 = (sym[i + 1].bbox.x0 + sym[i + 1].bbox.x1) / 2
        if (/\d/.test(sym[i].text) && /\d/.test(sym[i + 1].text) && c0 < s.x && s.x < c1) at = i
      }
      if (at < 0 || insertAfter.has(at)) ok = false
      else insertAfter.set(at, s.ch)
    }
    // Only when every separator the text lacks has exactly one place (separators already read are skipped).
    if (ok && insertAfter.size === seps.length) {
      let text = ''
      let added = 0
      sym.forEach((s, i) => {
        text += s.text
        const c = insertAfter.get(i)
        if (c && !/[.,:]/.test(sym[i + 1]?.text ?? '')) {
          // The comma-or-point choice is settled for the whole page later (see settleSeparators).
          text += c === ',' ? HANGING : DOT
          added++
        }
      })
      if (added === seps.length - inText) return { ...w, text, conf: Math.min(w.conf, 0.5) }
    }
  }
  return { ...w, conf: Math.min(w.conf, 0.3) }
}

/**
 * Split a word where its characters are spaced like separate words ("3.9 - 5.6" read as one word "3.9-5.6"):
 * the printed spacing is kept, as in PDF text.
 */
function splitAtGaps(w: RawWord): RawWord[] {
  const sym = w.symbols
  if (sym.length < 2 || sym.length !== [...w.text].length || !/\d/.test(w.text)) return [w]
  const H = Math.max(...sym.map((s) => s.bbox.y1 - s.bbox.y0))
  // Only around signs and between digit groups; never next to a decimal point (its box is narrow).
  const splittable = (a: string, b: string) => !/[.,]/.test(a + b) && (/[-–<>≤≥]/.test(a + b) || (/\d/.test(a) && /\d/.test(b)))
  const out: RawWord[] = []
  let start = 0
  const flush = (end: number) => {
    const part = sym.slice(start, end)
    out.push({
      text: part.map((s) => s.text).join(''),
      conf: Math.min(...part.map((s) => s.confidence / 100)),
      bbox: { x0: Math.min(...part.map((s) => s.bbox.x0)), y0: w.bbox.y0, x1: Math.max(...part.map((s) => s.bbox.x1)), y1: w.bbox.y1 },
      symbols: part,
      line: w.line
    })
  }
  for (let i = 1; i < sym.length; i++) {
    if (sym[i].bbox.x0 - sym[i - 1].bbox.x1 > 0.35 * H && splittable(sym[i - 1].text, sym[i].text)) {
      flush(i)
      start = i
    }
  }
  if (start === 0) return [w]
  flush(sym.length)
  return out
}

/** Tidy what tesseract returned without changing what was read: drop specks read as marks, strip stray quotes. */
function tidy(words: OcrWord[]): OcrWord[] {
  // A lone "|" right after a word is a capital I in sans-serif fonts ("Troponin |").
  const fixed = words.map((w, i) => {
    const prev = words[i - 1]
    if (w.text === '|' && prev && prev.line === w.line && /\p{L}$/u.test(prev.text) && w.x0 - prev.x1 < 0.8 * (w.line.y1 - w.line.y0)) return { ...w, text: 'I' }
    return w
  })
  const out: OcrWord[] = []
  for (const w of fixed) {
    let text = w.text
    // Specks read as punctuation on their own.
    if (/^[.,:;'"`’‘“”·•_~^*°|\\/-]+$/.test(text) && !(text === '-' || text === '–')) continue
    if ((text === '-' || text === '–') && w.x1 - w.x0 < 0.25 * (w.line.y1 - w.line.y0)) continue
    // A mark with no letter or digit that is not a sign a report uses ("©" read from a speck).
    if (!/[\p{L}\p{N}]/u.test(text) && !/^[-–<>≤≥%+*=↑↓▲▼()/]+$/.test(text)) continue
    // A quote or dot glued to the start of a word by a speck ("“Uric", "·Glucose").
    text = text.replace(/^[“”"'‘’`·•,.:;_~]+(?=\p{L})/u, '')
    if (!text) continue
    out.push({ ...w, text })
  }
  return out
}

// ---------------------------------------------------------------------------

export interface PageOcr {
  words: OcrWord[]
  /** Mean word confidence 0-1 (null when nothing was read). */
  meanConf: number | null
}

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0)

/** Read a straightened grey page. Word boxes are in that page's pixels. */
export async function ocrPage(gray: Raster, opts: { signal?: AbortSignal } = {}): Promise<PageOcr> {
  const ch = charHeight(gray)
  if (!ch) return { words: [], meanConf: null }
  const clean = cleanForOcr(gray, ch)
  const boxes = cutLines(clean, ch)
  if (!boxes.length) return { words: [], meanConf: null }

  const readAll = async (ids: number[], langs: OcrLang[], mul: number, whitelist?: string): Promise<Map<number, OcrWord[]>> => {
    const pieces = makePieces(clean, boxes, ids, ch, mul)
    const result = new Map<number, OcrWord[]>(ids.map((id) => [id, []]))
    const stacks = stackPieces(pieces)
    for (let si = 0; si < stacks.length; si++) {
      if (opts.signal?.aborted) throw new Error('aborted')
      const raw = await recognize(stacks[si], { langs, psm: 6, whitelist })
      const inStack = pieces.filter((p) => p.stack === si)
      for (const r0 of raw) {
        const cy = (r0.bbox.y0 + r0.bbox.y1) / 2
        const p = inStack.find((q) => cy >= q.sy && cy < q.sy + q.img.height)
        if (!p) continue
        const X = (x: number) => p.ox + (x - p.sx) / p.scale
        const Y = (y: number) => p.oy + (y - p.sy) / p.scale
        const lx0 = Math.max(r0.line.x0, p.sx)
        const lx1 = Math.min(r0.line.x1, p.sx + p.img.width)
        const slope = r0.line.x1 > r0.line.x0 ? (r0.line.baseY1 - r0.line.baseY0) / (r0.line.x1 - r0.line.x0) : 0
        const baseAt = (x: number) => r0.line.baseY0 + slope * (x - r0.line.x0)
        const line = {
          x0: X(lx0),
          x1: X(lx1),
          y0: Y(Math.max(r0.line.y0, p.sy)),
          y1: Y(Math.min(r0.line.y1, p.sy + p.img.height)),
          baseY0: Y(baseAt(lx0)),
          baseY1: Y(baseAt(lx1))
        }
        for (const r of splitAtGaps(r0)) {
          const c = checkSeparators(stacks[si], r)
          result.get(p.id)!.push({ text: c.text, conf: c.conf, x0: X(c.bbox.x0), y0: Y(c.bbox.y0), x1: X(c.bbox.x1), y1: Y(c.bbox.y1), line })
        }
      }
    }
    // Words of one piece share one line object, so they line up exactly.
    for (const ws of result.values()) {
      if (ws.length < 2) continue
      const line = { ...ws[0].line }
      line.x0 = Math.min(...ws.map((w) => w.line.x0))
      line.x1 = Math.max(...ws.map((w) => w.line.x1))
      line.y0 = Math.min(...ws.map((w) => w.line.y0))
      line.y1 = Math.max(...ws.map((w) => w.line.y1))
      for (const w of ws) w.line = line
    }
    return result
  }

  const all = boxes.map((_, i) => i)
  const conf = (ws: OcrWord[] | undefined) => (ws?.length ? mean(ws.map((w) => w.conf)) : 0)
  const chosen = await readAll(all, ['eng', 'fra'], 1)
  // Pieces read poorly get a second look at a smaller size (blurred photos often read better smaller).
  const weak = all.filter((id) => conf(chosen.get(id)) < 0.8)
  if (weak.length) {
    const again = await readAll(weak, ['eng', 'fra'], 0.7)
    for (const id of weak) if (conf(again.get(id)) > conf(chosen.get(id)) + 0.03) chosen.set(id, again.get(id)!)
  }
  // Pieces still read poorly may be Arabic: read them with the Arabic model and keep the better reading.
  // On a page with Arabic already found, Arabic wins ties (Latin OCR of Arabic script looks like short words).
  // Arabic script reads best smaller than Latin (its letters are measured taller than they read); a lone short
  // word is sometimes not read at all at one size, so pieces still weak are read at a second size.
  const stillWeak = all.filter((id) => conf(chosen.get(id)) < 0.75)
  if (stillWeak.length) {
    const arabic = await readAll(stillWeak, ['ara', 'eng'], 0.5)
    const again = stillWeak.filter((id) => conf(arabic.get(id)) < 0.8)
    if (again.length) {
      const larger = await readAll(again, ['ara', 'eng'], 1)
      // A reading in Arabic script beats one without (the Arabic model reads Latin and digits poorly).
      const rank = (ws: OcrWord[] | undefined) => conf(ws) + (ws?.some((w) => ARABIC.test(w.text)) ? 0.4 : 0)
      for (const id of again) if (rank(larger.get(id)) > rank(arabic.get(id))) arabic.set(id, larger.get(id)!)
    }
    const pageHasArabic = [...arabic.values()].flat().filter((w) => ARABIC.test(w.text) && w.conf >= 0.8).length >= 3
    for (const id of stillWeak) {
      const a = arabic.get(id)!
      if (!a.length) continue
      if (a.some((w) => ARABIC.test(w.text))) {
        const margin = pageHasArabic ? -0.1 : 0.02
        if (conf(a) > conf(chosen.get(id)) + margin) chosen.set(id, a)
        continue
      }
      // Otherwise the Latin model's reading stays, except a number it read as letters ("117" as "ns" in heavy,
      // blurred print): the other model's number is kept, always sent to review.
      const latin = chosen.get(id) ?? []
      const numberLike = a.every((w) => /^[<>≤≥]?[\d.,]+$|^[-–]$|^(?:H|L|HH|LL|\*)$/.test(w.text)) && a.some((w) => /\d/.test(w.text))
      if (numberLike && !latin.some((w) => /\d/.test(w.text)) && conf(a) > conf(latin) + 0.15) {
        chosen.set(
          id,
          a.map((w) => ({ ...w, conf: Math.min(w.conf, 0.5) }))
        )
      }
    }
    // Latin words inside Arabic text ("HbA1c" after an Arabic name) read poorly with the Arabic model: read
    // each such word again on its own with the Latin model and keep the better reading.
    const mixed: { id: number; w: OcrWord }[] = []
    for (const id of stillWeak) {
      const ws = chosen.get(id) ?? []
      if (!ws.some((w) => ARABIC.test(w.text))) continue
      for (const w of ws) if (!ARABIC.test(w.text) && w.conf < 0.85 && w.x1 - w.x0 >= ch) mixed.push({ id, w })
    }
    if (mixed.length) {
      const first = boxes.length
      for (const { w } of mixed) boxes.push({ x0: Math.floor(w.x0), y0: Math.floor(w.line.y0), x1: Math.ceil(w.x1), y1: Math.ceil(w.line.y1) })
      const ids = mixed.map((_, i) => first + i)
      const latin = await readAll(ids, ['eng', 'fra'], 1)
      mixed.forEach(({ id, w }, i) => {
        const l = latin.get(first + i) ?? []
        if (l.length !== 1 || ARABIC.test(l[0].text) || l[0].conf <= w.conf) return
        const ws = chosen.get(id)!
        chosen.set(
          id,
          ws.map((x) => (x === w ? { ...l[0], line: w.line } : x))
        )
      })
    }
  }
  const words = tidy(settleSeparators(all.flatMap((id) => chosen.get(id) ?? [])))
  return { words, meanConf: words.length ? mean(words.map((w) => w.conf)) : null }
}

/**
 * OCR words -> TextItems. Every word of a line gets the line's size (line height / 1.15) and sits on the
 * line's baseline, like PDF text, so the table reader groups them exactly as it groups printed text.
 */
export function wordsToItems(words: OcrWord[]): TextItem[] {
  return words.map((w) => {
    const h = (w.line.y1 - w.line.y0) / 1.15
    const cx = (w.x0 + w.x1) / 2
    const span = w.line.x1 - w.line.x0
    const t = span > 0 ? (cx - w.line.x0) / span : 0
    const base = w.line.baseY0 + (w.line.baseY1 - w.line.baseY0) * t
    return {
      str: w.text,
      x0: w.x0,
      x1: w.x1,
      top: base - 0.85 * h,
      bottom: base + 0.25 * h,
      h,
      arabic: ARABIC.test(w.text),
      conf: Math.round(w.conf * 1000) / 1000
    }
  })
}
