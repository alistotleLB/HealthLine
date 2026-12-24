// Local OCR with the PaddleOCR models run by onnxruntime-web (WASM, pure JS, no native module), offline. The
// default engine since Stage 2 (scan.ts ocrEngine; HEALTHLINE_OCR_ENGINE=tesseract picks tesseract.js instead).
//
// Pipeline, as PaddleOCR / RapidOCR do it:
//   1. detection (DB): the page is scaled to a multiple of 32, normalised, and the model returns a text
//      probability map; each blob above 0.3 becomes a rotated rectangle, scored, and grown back (unclip 1.6).
//   2. recognition (CTC): each rectangle is cut out upright at height 48, read in batches, and decoded
//      greedily with the dictionary; each character keeps its probability and its position along the line.
//   3. the line's text is split into words at spaces; a word's box comes from its characters' positions.
//      With HEALTHLINE_OCR_SPLIT=1 a word is also split where digits meet letters or signs across a blank gap in
//      the ink that the recogniser read no space in ("13.2Low", "5,9↑").
// paddleReadCells re-reads single table cells (HEALTHLINE_OCR_REREAD=1, scan.ts), numbers with the decoding
// restricted to digits and number signs.
// Models and their sources: resources/ocr-models/README.md. HEALTHLINE_PADDLE_MODELS=v5 (default) | server | server-rec | v6.
import { existsSync, readFileSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { OcrWord, PageOcr } from './ocr'
import { components, toGray, type Raster } from './image/raster'

type Ort = typeof import('onnxruntime-web')
type Session = import('onnxruntime-web').InferenceSession

interface ModelSet {
  det: string
  rec: string
  dict: string
}

const MODEL_SETS: Record<string, ModelSet> = {
  // PP-OCRv5 mobile detection + PP-OCRv5 Latin mobile recognition (English, French and other Latin languages).
  v5: { det: 'ch_PP-OCRv5_det_mobile.onnx', rec: 'latin_PP-OCRv5_rec_mobile.onnx', dict: 'ppocrv5_latin_dict.txt' },
  // PP-OCRv6 small detection + recognition (one multilingual model, Latin languages included).
  v6: { det: 'PP-OCRv6_det_small.onnx', rec: 'PP-OCRv6_rec_small.onnx', dict: 'ppocrv6_dict.txt' },
  // PP-OCRv5 server detection with the Latin mobile recogniser (no Latin server recogniser is published). Measured only.
  server: { det: 'ch_PP-OCRv5_det_server.onnx', rec: 'latin_PP-OCRv5_rec_mobile.onnx', dict: 'ppocrv5_latin_dict.txt' },
  // PP-OCRv5 server detection and server recognition (Chinese, English, Japanese; French accents mostly missing). Measured only.
  'server-rec': { det: 'ch_PP-OCRv5_det_server.onnx', rec: 'ch_PP-OCRv5_rec_server.onnx', dict: 'ppocrv5_dict.txt' }
}

function modelSet(): ModelSet {
  const key = (process.env.HEALTHLINE_PADDLE_MODELS ?? 'v5').toLowerCase()
  return MODEL_SETS[key] ?? MODEL_SETS.v5
}

/** Folder holding the ONNX models: the packaged app's resources, else the project folder. */
export function paddleModelDir(): string {
  const set = modelSet()
  const has = (dir: string) => [set.det, set.rec, set.dict].every((f) => existsSync(join(dir, f)))
  const env = process.env.HEALTHLINE_OCR_MODELS
  if (env && has(env)) return env
  const candidates: string[] = []
  const rp = (process as { resourcesPath?: string }).resourcesPath
  if (rp) candidates.push(join(rp, 'ocr-models'))
  const starts = [typeof __dirname !== 'undefined' ? __dirname : null, process.cwd()].filter(Boolean) as string[]
  for (const s of starts) {
    let d = resolve(s)
    for (let i = 0; i < 8; i++) {
      candidates.push(join(d, 'resources', 'ocr-models'))
      const up = dirname(d)
      if (up === d) break
      d = up
    }
  }
  const hit = candidates.find(has)
  if (!hit) throw new Error('The OCR models (resources/ocr-models) are missing.')
  return hit
}

// ---------------------------------------------------------------------------
// Runtime and sessions

interface Engine {
  ort: Ort
  det: Session
  rec: Session
  /** Index 0 is the CTC blank; the last index is the space. */
  chars: string[]
}

let engine: Promise<Engine> | null = null
let queue: Promise<unknown> = Promise.resolve()

async function loadEngine(): Promise<Engine> {
  const ort = (await import('onnxruntime-web')) as Ort & { default?: Ort }
  const o: Ort = (ort.InferenceSession ? ort : ort.default) as Ort
  // In the packaged app the runtime's WASM and its loader script are unpacked from app.asar
  // (electron-builder.yml asarUnpack); elsewhere onnxruntime-web finds them next to its own script.
  const rp = (process as { resourcesPath?: string }).resourcesPath
  const unpacked = rp ? join(rp, 'app.asar.unpacked', 'node_modules', 'onnxruntime-web', 'dist') : null
  if (unpacked && existsSync(join(unpacked, 'ort-wasm-simd-threaded.wasm'))) {
    o.env.wasm.wasmPaths = { mjs: pathToFileURL(join(unpacked, 'ort-wasm-simd-threaded.mjs')).href as never }
    o.env.wasm.wasmBinary = readFileSync(join(unpacked, 'ort-wasm-simd-threaded.wasm'))
  }
  // WASM threads (Node worker threads): 4 read a page about twice as fast as 1 on this PC.
  const threads = Number(process.env.HEALTHLINE_PADDLE_THREADS ?? Math.min(4, Math.floor(availableParallelism() / 2)))
  o.env.wasm.numThreads = Number.isFinite(threads) && threads > 0 ? Math.floor(threads) : 1
  const dir = paddleModelDir()
  const set = modelSet()
  const opts = { executionProviders: ['wasm'], graphOptimizationLevel: 'all' } as const
  const det = await o.InferenceSession.create(new Uint8Array(readFileSync(join(dir, set.det))), opts)
  let rec: Session | null = null
  try {
    rec = await o.InferenceSession.create(new Uint8Array(readFileSync(join(dir, set.rec))), opts)
    const dict = readFileSync(join(dir, set.dict), 'utf8').replace(/\r/g, '').split('\n')
    if (dict[dict.length - 1] === '') dict.pop()
    return { ort: o, det, rec, chars: ['', ...dict, ' '] }
  } catch (err) {
    // Failed halfway: what was loaded is released, or every later try would leave another copy behind (audit A45).
    await det.release().catch(() => undefined)
    await rec?.release().catch(() => undefined)
    throw err
  }
}

function getEngine(): Promise<Engine> {
  if (!engine) {
    engine = loadEngine()
    engine.catch(() => (engine = null))
  }
  return engine
}

/** Release the models (tests, app exit). A later read loads them again. */
export async function terminatePaddle(): Promise<void> {
  const e = engine
  engine = null
  if (!e) return
  try {
    const x = await e
    await x.det.release()
    await x.rec.release()
  } catch {
    // never loaded
  }
}

function serial<T>(job: () => Promise<T>): Promise<T> {
  const run = queue.then(job, job)
  queue = run.catch(() => undefined)
  return run
}

// ---------------------------------------------------------------------------
// Detection

/** DB post-processing settings: PaddleOCR / RapidOCR defaults, or the split settings (see splitOn). */
interface DetParams {
  thresh: number
  box: number
  unclip: number
}
const DET_DEFAULT: DetParams = { thresh: 0.3, box: 0.6, unclip: 1.6 }
// Tighter boxes (unclip 1.3, tuned on samples/tune): text fills more of the recogniser's height, so fewer low-confidence reads.
const DET_SPLIT: DetParams = { thresh: 0.3, box: 0.6, unclip: 1.3 }

/** HEALTHLINE_OCR_SPLIT=1: split run-together words at ink gaps (lineWords) with the split detection settings. */
export function splitOn(): boolean {
  return process.env.HEALTHLINE_OCR_SPLIT === '1'
}

function detParams(): DetParams {
  const base = splitOn() ? DET_SPLIT : DET_DEFAULT
  // Measurement only: HEALTHLINE_PADDLE_DET="thresh,box,unclip".
  const o = (process.env.HEALTHLINE_PADDLE_DET ?? '').split(',').map(Number)
  return o.length === 3 && o.every((n) => Number.isFinite(n) && n > 0) ? { thresh: o[0], box: o[1], unclip: o[2] } : base
}
const MAX_DET_SIDE = 4000
/** Text is detected at most this tall (character height in pixels); larger pages are scaled down for speed. */
const DET_CHAR_H = 28

interface Pt {
  x: number
  y: number
}

/** A rotated rectangle: corners clockwise from the top left of the text, in page pixels. */
interface Quad {
  p: [Pt, Pt, Pt, Pt]
  score: number
}

const MEAN = [0.485, 0.456, 0.406]
const STD = [0.229, 0.224, 0.225]

async function detect(e: Engine, gray: Raster, charH: number | null): Promise<Quad[]> {
  const { width: W0, height: H0 } = gray
  let s = 1
  if (charH && charH > DET_CHAR_H) s = DET_CHAR_H / charH
  s = Math.min(s, MAX_DET_SIDE / Math.max(W0, H0))
  const W = Math.max(32, Math.round((W0 * s) / 32) * 32)
  const H = Math.max(32, Math.round((H0 * s) / 32) * 32)
  const sx = W / W0
  const sy = H / H0
  const plane = W * H
  const input = new Float32Array(3 * plane)
  // Area-average resample to W x H, then the three (identical) channels normalised.
  const g = gray.data
  for (let y = 0; y < H; y++) {
    const ya = Math.floor(y / sy)
    const yb = Math.max(ya + 1, Math.min(H0, Math.floor((y + 1) / sy)))
    for (let x = 0; x < W; x++) {
      const xa = Math.floor(x / sx)
      const xb = Math.max(xa + 1, Math.min(W0, Math.floor((x + 1) / sx)))
      let acc = 0
      let n = 0
      for (let yy = ya; yy < yb; yy += yb - ya > 3 ? 2 : 1) for (let xx = xa; xx < xb; xx += xb - xa > 3 ? 2 : 1) (acc += g[yy * W0 + Math.min(W0 - 1, xx)]), n++
      const v = acc / n / 255
      const i = y * W + x
      input[i] = (v - MEAN[0]) / STD[0]
      input[plane + i] = (v - MEAN[1]) / STD[1]
      input[2 * plane + i] = (v - MEAN[2]) / STD[2]
    }
  }
  const out = await e.det.run({ [e.det.inputNames[0]]: new e.ort.Tensor('float32', input, [1, 3, H, W]) })
  const prob = out[e.det.outputNames[0]].data as Float32Array
  const { thresh: DB_THRESH, box: BOX_THRESH, unclip: UNCLIP } = detParams()
  const mask = new Uint8Array(plane)
  for (let i = 0; i < plane; i++) mask[i] = prob[i] > DB_THRESH ? 1 : 0
  const { labels, boxes } = components(mask, W, H)
  const quads: Quad[] = []
  for (let id = 1; id < boxes.length && quads.length < 3000; id++) {
    const b = boxes[id]
    if (b.area < 6) continue
    // Each row's leftmost and rightmost pixel of the blob: enough for its convex hull.
    const pts: Pt[] = []
    for (let y = b.y0; y <= b.y1; y++) {
      let l = -1
      let r = -1
      for (let x = b.x0; x <= b.x1; x++) {
        if (labels[y * W + x] !== id) continue
        if (l < 0) l = x
        r = x
      }
      if (l < 0) continue
      pts.push({ x: l, y }, { x: r + 1, y }, { x: l, y: y + 1 }, { x: r + 1, y: y + 1 })
    }
    const rect = minAreaRect(convexHull(pts))
    if (!rect || Math.min(rect.w, rect.h) < 3) continue
    const score = meanInRect(prob, W, H, rect)
    if (score < BOX_THRESH) continue
    const d = (rect.w * rect.h * UNCLIP) / (2 * (rect.w + rect.h))
    const grown = { ...rect, w: rect.w + 2 * d, h: rect.h + 2 * d }
    if (Math.min(grown.w, grown.h) < 5) continue
    const p = corners(grown).map((q) => ({ x: Math.min(W0, Math.max(0, q.x / sx)), y: Math.min(H0, Math.max(0, q.y / sy)) })) as Quad['p']
    quads.push({ p, score })
  }
  // Top to bottom, then left to right.
  quads.sort((a, b) => (Math.abs(a.p[0].y - b.p[0].y) < 10 ? a.p[0].x - b.p[0].x : a.p[0].y - b.p[0].y))
  return quads
}

function convexHull(pts: Pt[]): Pt[] {
  const p = [...pts].sort((a, b) => a.x - b.x || a.y - b.y)
  if (p.length < 3) return p
  const cross = (o: Pt, a: Pt, b: Pt) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x)
  const lower: Pt[] = []
  for (const q of p) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) lower.pop()
    lower.push(q)
  }
  const upper: Pt[] = []
  for (let i = p.length - 1; i >= 0; i--) {
    const q = p[i]
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 0) upper.pop()
    upper.push(q)
  }
  return lower.slice(0, -1).concat(upper.slice(0, -1))
}

interface RRect {
  cx: number
  cy: number
  /** Long side along the text direction (unit vector ux, uy), short side across it. */
  w: number
  h: number
  ux: number
  uy: number
}

/** Smallest rectangle around a convex hull (rotating calipers over the hull's edges). */
function minAreaRect(hull: Pt[]): RRect | null {
  if (hull.length < 3) return null
  let best: RRect | null = null
  let bestArea = Infinity
  for (let i = 0; i < hull.length; i++) {
    const a = hull[i]
    const b = hull[(i + 1) % hull.length]
    const len = Math.hypot(b.x - a.x, b.y - a.y)
    if (len < 1e-9) continue
    const ux = (b.x - a.x) / len
    const uy = (b.y - a.y) / len
    let minU = Infinity
    let maxU = -Infinity
    let minV = Infinity
    let maxV = -Infinity
    for (const q of hull) {
      const u = q.x * ux + q.y * uy
      const v = -q.x * uy + q.y * ux
      if (u < minU) minU = u
      if (u > maxU) maxU = u
      if (v < minV) minV = v
      if (v > maxV) maxV = v
    }
    const area = (maxU - minU) * (maxV - minV)
    if (area < bestArea) {
      bestArea = area
      const cu = (minU + maxU) / 2
      const cv = (minV + maxV) / 2
      best = { cx: cu * ux - cv * uy, cy: cu * uy + cv * ux, w: maxU - minU, h: maxV - minV, ux, uy }
    }
  }
  if (!best) return null
  // The text runs along the long side, left to right.
  if (best.h > best.w) best = { ...best, w: best.h, h: best.w, ux: -best.uy, uy: best.ux }
  if (best.ux < 0) best = { ...best, ux: -best.ux, uy: -best.uy }
  return best
}

/** Corners clockwise from the top left: along the text (u), then down across it (v). */
function corners(r: RRect): Pt[] {
  const vx = -r.uy
  const vy = r.ux
  const hw = r.w / 2
  const hh = r.h / 2
  const at = (a: number, b: number) => ({ x: r.cx + a * r.ux + b * vx, y: r.cy + a * r.uy + b * vy })
  return [at(-hw, -hh), at(hw, -hh), at(hw, hh), at(-hw, hh)]
}

function meanInRect(prob: Float32Array, W: number, H: number, r: RRect): number {
  const c = corners(r)
  const x0 = Math.max(0, Math.floor(Math.min(...c.map((p) => p.x))))
  const x1 = Math.min(W - 1, Math.ceil(Math.max(...c.map((p) => p.x))))
  const y0 = Math.max(0, Math.floor(Math.min(...c.map((p) => p.y))))
  const y1 = Math.min(H - 1, Math.ceil(Math.max(...c.map((p) => p.y))))
  let acc = 0
  let n = 0
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const dx = x + 0.5 - r.cx
      const dy = y + 0.5 - r.cy
      if (Math.abs(dx * r.ux + dy * r.uy) > r.w / 2 || Math.abs(-dx * r.uy + dy * r.ux) > r.h / 2) continue
      acc += prob[y * W + x]
      n++
    }
  }
  return n ? acc / n : 0
}

// ---------------------------------------------------------------------------
// Recognition

const REC_H = 48
const REC_BATCH = 6
const MAX_REC_W = 3200

interface Crop {
  quad: Quad
  /** Rectangle length along the text and height across it, page pixels. */
  len: number
  thick: number
  /** Width of the crop at recognition height (pixels before padding). */
  w: number
}

/**
 * Cut a rectangle out upright at height REC_H straight into the normalised input (area-averaged when shrinking).
 * Returns where the crop has ink: dark pixels per column and the height of the inked rows, for word splitting.
 */
function sampleCrop(gray: Raster, c: Crop, dst: Float32Array, dstW: number, offset: number): Ink {
  const [p0, p1, , p3] = c.quad.p
  const ux = (p1.x - p0.x) / c.w
  const uy = (p1.y - p0.y) / c.w
  const vx = (p3.x - p0.x) / REC_H
  const vy = (p3.y - p0.y) / REC_H
  const step = c.thick / REC_H
  const k = step > 1.5 ? Math.min(4, Math.round(step)) : 1
  const { width: W, height: H, data } = gray
  const at = (x: number, y: number) => {
    x = Math.min(W - 1, Math.max(0, x))
    y = Math.min(H - 1, Math.max(0, y))
    const x0 = Math.floor(x)
    const y0 = Math.floor(y)
    const x1 = Math.min(W - 1, x0 + 1)
    const y1 = Math.min(H - 1, y0 + 1)
    const tx = x - x0
    const ty = y - y0
    return (data[y0 * W + x0] * (1 - tx) + data[y0 * W + x1] * tx) * (1 - ty) + (data[y1 * W + x0] * (1 - tx) + data[y1 * W + x1] * tx) * ty
  }
  const px = new Float32Array(REC_H * c.w)
  let lo = 255
  let hi = 0
  for (let v = 0; v < REC_H; v++) {
    for (let u = 0; u < c.w; u++) {
      let acc = 0
      for (let a = 0; a < k; a++) {
        for (let b = 0; b < k; b++) {
          const fu = u + (a + 0.5) / k
          const fv = v + (b + 0.5) / k
          acc += at(p0.x + fu * ux + fv * vx - 0.5, p0.y + fu * uy + fv * vy - 0.5)
        }
      }
      const g = acc / (k * k)
      px[v * c.w + u] = g
      if (g < lo) lo = g
      if (g > hi) hi = g
    }
  }
  const plane = REC_H * dstW
  const cols = new Uint16Array(c.w)
  const rows = new Uint16Array(REC_H)
  const t = hi - lo >= 40 ? (lo + hi) / 2 : -1
  for (let v = 0; v < REC_H; v++) {
    for (let u = 0; u < c.w; u++) {
      const g = px[v * c.w + u]
      const val = (g / 255 - 0.5) / 0.5
      const i = offset + v * dstW + u
      dst[i] = val
      dst[i + plane] = val
      dst[i + 2 * plane] = val
      if (g < t) {
        cols[u]++
        rows[v]++
      }
    }
  }
  const inked = [...rows.keys()].filter((v) => rows[v] > 0)
  return { cols, height: inked.length ? inked[inked.length - 1] - inked[0] + 1 : 0 }
}

interface Ink {
  /** Dark pixels per column of the crop (at recognition scale). */
  cols: Uint16Array
  /** Height of the inked rows, pixels at recognition scale. */
  height: number
}

interface Decoded {
  chars: { ch: string; prob: number; t: number }[]
  /** Timesteps of the output and the padded input width they span. */
  steps: number
  inputW: number
  ink: Ink
}

/**
 * Read crops in batches. allowed (optional, per crop): the dictionary indices the decoding may choose from
 * (the CTC blank always may); null reads with the whole dictionary.
 */
async function recognize(e: Engine, gray: Raster, crops: Crop[], allowed?: (Uint8Array | null)[]): Promise<Decoded[]> {
  const order = crops.map((_, i) => i).sort((a, b) => crops[a].w - crops[b].w)
  const out: Decoded[] = new Array(crops.length)
  for (let s = 0; s < order.length; s += REC_BATCH) {
    const ids = order.slice(s, s + REC_BATCH)
    const maxW = Math.max(Math.ceil((REC_H * 320) / 48), ...ids.map((i) => crops[i].w))
    const n = ids.length
    const input = new Float32Array(n * 3 * REC_H * maxW) // zero = mid grey padding, as PaddleOCR pads
    const inks = ids.map((id, j) => sampleCrop(gray, crops[id], input, maxW, j * 3 * REC_H * maxW))
    const res = await e.rec.run({ [e.rec.inputNames[0]]: new e.ort.Tensor('float32', input, [n, 3, REC_H, maxW]) })
    const t = res[e.rec.outputNames[0]]
    const [, T, C] = t.dims as number[]
    const data = t.data as Float32Array
    ids.forEach((id, j) => {
      const chars: Decoded['chars'] = []
      const only = allowed?.[id] ?? null
      let prev = -1
      for (let k = 0; k < T; k++) {
        const base = (j * T + k) * C
        let arg = 0
        let max = -Infinity
        for (let c = 0; c < C; c++) {
          if (only && c !== 0 && !only[c]) continue
          if (data[base + c] > max) {
            max = data[base + c]
            arg = c
          }
        }
        if (arg !== 0 && arg !== prev) chars.push({ ch: e.chars[arg] ?? '', prob: max, t: k })
        prev = arg
      }
      out[id] = { chars, steps: T, inputW: maxW, ink: inks[j] }
    })
  }
  return out
}

// ---------------------------------------------------------------------------
// Lines -> words

interface CharAt {
  ch: string
  prob: number
  /** Centre along the crop, pixels at recognition scale. */
  u: number
}

/** What a character is, for splitting: digit, letter, decimal mark, comparison sign, or another sign. */
function charKind(ch: string): 'digit' | 'letter' | 'mark' | 'comparison' | 'dash' | 'sign' {
  if (/\p{N}/u.test(ch)) return 'digit'
  if (/\p{L}/u.test(ch)) return 'letter'
  if (/^[.,]$/.test(ch)) return 'mark'
  if (/^[<>≤≥]$/.test(ch)) return 'comparison'
  if (/^[-–‐−]$/.test(ch)) return 'dash'
  return 'sign'
}

/** Blank gap, as a share of the line's ink height, that parts a number from a word or sign beside it ("13.2Low", "5,9↑"). */
const KIND_GAP = 0.25

/**
 * Split one recognised word where a plain number meets letters or signs with a blank gap between them in the ink
 * (never between two digits, at a decimal mark, a dash or a comparison sign: faint strokes can leave gaps inside
 * a number, and ranges and names such as "25-OH" or "A1c" stay whole).
 * The text is kept as read; only where one word ends and the next starts changes.
 */
export function splitAtInkGaps(g: CharAt[], ink: Ink): CharAt[][] {
  if (g.length < 2) return [g]
  const out: CharAt[][] = []
  let cur: CharAt[] = [g[0]]
  for (let i = 1; i < g.length; i++) {
    const a = g[i - 1]
    const b = g[i]
    let run = 0
    let widest = 0
    for (let u = Math.ceil(a.u); u <= Math.floor(b.u) && u < ink.cols.length; u++) {
      run = ink.cols[u] === 0 ? run + 1 : 0
      if (run > widest) widest = run
    }
    const ka = charKind(a.ch)
    const kb = charKind(b.ch)
    const kindChange = ka !== kb && (ka === 'digit' || kb === 'digit') && ![ka, kb].some((k) => k === 'mark' || k === 'comparison' || k === 'dash')
    // Only beside a plain number (no letters on its side): "A1c" and "B12" stay whole.
    const numberSide = ka === 'digit' ? !cur.some((x) => /\p{L}/u.test(x.ch)) : !g.slice(i).some((x) => /\p{L}/u.test(x.ch))
    if (kindChange && numberSide && widest >= KIND_GAP * ink.height) {
      out.push(cur)
      cur = []
    }
    cur.push(b)
  }
  out.push(cur)
  return out
}

function lineWords(c: Crop, d: Decoded): OcrWord[] {
  const [p0, p1, p2, p3] = c.quad.p
  const xs = c.quad.p.map((p) => p.x)
  const ys = c.quad.p.map((p) => p.y)
  const step = d.inputW / d.steps
  // The baseline sits a fifth of the box height above its bottom edge (as tesseract's fallback assumes).
  const baseAt = (f: number) => ({ x: p3.x + (p2.x - p3.x) * f + (p0.x - p3.x) * 0.2, y: p3.y + (p2.y - p3.y) * f + (p0.y - p3.y) * 0.2 })
  const b0 = baseAt(0)
  const b1 = baseAt(1)
  const line: OcrWord['line'] = { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys), baseY0: b0.y, baseY1: b1.y }
  // Characters with their centres along the line (crop pixels).
  const ink = d.ink
  const chars = d.chars.map((ch) => ({ ch: ch.ch, prob: ch.prob, u: Math.min(c.w - 1, (ch.t + 0.5) * step), space: ch.ch === ' ' || !ch.ch.trim() }))
  // A point or comma closing the line with no ink of its own is not printed: the recogniser sometimes adds one
  // after the last letter ("mg/dL."). It has ink of its own when the last run of inked columns starts after the
  // previous character.
  const last = chars[chars.length - 1]
  const prev = chars[chars.length - 2]
  if (last && prev && /^[.,]$/.test(last.ch) && ink.height > 0) {
    let e = c.w - 1
    while (e > 0 && ink.cols[e] === 0) e--
    let st = e
    while (st > 0 && ink.cols[st - 1] > 0) st--
    if (st <= prev.u) chars.pop()
  }
  let groups: CharAt[][] = []
  let cur: CharAt[] = []
  for (const ch of chars) {
    if (ch.space) {
      if (cur.length) groups.push(cur)
      cur = []
      continue
    }
    cur.push({ ch: ch.ch, prob: ch.prob, u: ch.u })
  }
  if (cur.length) groups.push(cur)
  if (splitOn() && ink.height > 0) groups = groups.flatMap((g) => splitAtInkGaps(g, ink))
  if (!groups.length) return []
  // A character's width: the usual distance between neighbouring characters of a word.
  const gaps: number[] = []
  for (const g of groups) for (let i = 1; i < g.length; i++) gaps.push(g[i].u - g[i - 1].u)
  gaps.sort((a, b) => a - b)
  const total = groups.reduce((n, g) => n + g.length, 0)
  const cw = gaps.length ? gaps[Math.floor(gaps.length / 2)] : c.w / Math.max(1, total)
  const toPage = (u: number, v: number) => ({ x: p0.x + (p1.x - p0.x) * (u / c.w) + (p3.x - p0.x) * v, y: p0.y + (p1.y - p0.y) * (u / c.w) + (p3.y - p0.y) * v })
  // A word's extent: the ink between the midpoints to its neighbouring words (else its characters' positions).
  const inkExtent = (lo: number, hi: number, u0: number, u1: number): [number, number] => {
    let a = -1
    let b = -1
    for (let u = Math.max(0, Math.floor(lo)); u <= Math.min(c.w - 1, Math.ceil(hi)); u++) {
      if (ink.cols[u] === 0) continue
      if (a < 0) a = u
      b = u + 1
    }
    if (a < 0) return [u0, u1]
    const r: [number, number] = [Math.max(a, u0 - cw), Math.min(b, u1 + cw)]
    // Faint or coloured text can fall under the line's ink threshold: keep the characters' own span then.
    return r[1] - r[0] < 0.5 * (u1 - u0) ? [u0, u1] : r
  }
  return groups.map((g, gi) => {
    const lo = gi > 0 ? (groups[gi - 1][groups[gi - 1].length - 1].u + g[0].u) / 2 : 0
    const hi = gi + 1 < groups.length ? (g[g.length - 1].u + groups[gi + 1][0].u) / 2 : c.w
    const guess0 = Math.max(0, g[0].u - 0.6 * cw)
    const guess1 = Math.min(c.w, g[g.length - 1].u + 0.6 * cw)
    const [u0, u1] = ink.height > 0 ? inkExtent(lo, hi, guess0, guess1) : [guess0, guess1]
    const a = toPage(u0, 0)
    const b = toPage(u1, 1)
    const conf = Math.min(...g.map((x) => x.prob))
    return {
      text: g.map((x) => x.ch).join(''),
      conf: Math.max(0, Math.min(1, conf)),
      x0: Math.min(a.x, b.x),
      x1: Math.max(a.x, b.x),
      y0: Math.min(a.y, b.y),
      y1: Math.max(a.y, b.y),
      line
    }
  })
}

/**
 * The recogniser confuses a decimal comma and a point with high confidence. On a page that mostly uses one
 * mark, a number printed with the other is kept as read but given a low confidence, so the row is checked.
 */
function markOddSeparators(words: OcrWord[]): OcrWord[] {
  const comma = /\d,\d{1,2}(?!\d)/
  const point = /\d\.\d/
  const nComma = words.filter((w) => comma.test(w.text)).length
  const nPoint = words.filter((w) => point.test(w.text)).length
  const odd = nComma >= 2 && nComma > nPoint ? point : nPoint >= 2 && nPoint > nComma ? comma : null
  return odd ? words.map((w) => (odd.test(w.text) ? { ...w, conf: Math.min(w.conf, 0.5) } : w)) : words
}

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0)

/** Read a straightened page with the PaddleOCR models. Word boxes are in that page's pixels. */
export async function paddleOcrPage(page: Raster, opts: { signal?: AbortSignal; charH?: number | null } = {}): Promise<PageOcr> {
  return serial(async () => {
    const e = await getEngine()
    const gray = toGray(page)
    const quads = await detect(e, gray, opts.charH ?? null)
    if (opts.signal?.aborted) throw new Error('aborted')
    const crops: Crop[] = []
    for (const quad of quads) {
      const [p0, p1, , p3] = quad.p
      const len = Math.hypot(p1.x - p0.x, p1.y - p0.y)
      const thick = Math.hypot(p3.x - p0.x, p3.y - p0.y)
      if (len < 2 || thick < 2) continue
      crops.push({ quad, len, thick, w: Math.max(1, Math.min(MAX_REC_W, Math.round((REC_H * len) / thick))) })
    }
    const decoded = crops.length ? await recognize(e, gray, crops) : []
    const words = markOddSeparators(crops.flatMap((c, i) => lineWords(c, decoded[i])))
    return { words, meanConf: words.length ? mean(words.map((w) => w.conf)) : null }
  })
}

// ---------------------------------------------------------------------------
// Re-reading single cells

/** A table cell to read again, in the straightened page's pixels (already padded by the caller). */
export interface CellBox {
  x0: number
  x1: number
  top: number
  bottom: number
  /** Decode with digits and number signs only (value cells); false reads with the whole dictionary (units). */
  numbers: boolean
}

export interface CellReading {
  text: string
  /** Lowest character probability, 0-1 (1 for an empty reading). */
  conf: number
}

/** What a number cell can hold: digits, decimal marks, comparison signs, a dash and spaces. */
const NUMBER_CHARS = new Set([...'0123456789,.<>≤≥-', ' '])

/**
 * Read each cell again on its own, cut tightly so its text fills the recogniser's height. Number cells are
 * decoded with the dictionary restricted to NUMBER_CHARS. Returns one reading per cell (in order).
 */
export async function paddleReadCells(page: Raster, cells: CellBox[], opts: { signal?: AbortSignal } = {}): Promise<CellReading[]> {
  if (!cells.length) return []
  return serial(async () => {
    const e = await getEngine()
    if (opts.signal?.aborted) throw new Error('aborted')
    const gray = toGray(page)
    const numbers = new Uint8Array(e.chars.length)
    e.chars.forEach((ch, i) => (numbers[i] = i > 0 && NUMBER_CHARS.has(ch) ? 1 : 0))
    const crops: Crop[] = cells.map((b) => {
      const x0 = Math.max(0, b.x0)
      const x1 = Math.min(gray.width, Math.max(x0 + 1, b.x1))
      const y0 = Math.max(0, b.top)
      const y1 = Math.min(gray.height, Math.max(y0 + 1, b.bottom))
      const len = x1 - x0
      const thick = y1 - y0
      const quad: Quad = { p: [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }], score: 1 }
      return { quad, len, thick, w: Math.max(1, Math.min(MAX_REC_W, Math.round((REC_H * len) / thick))) }
    })
    const decoded = await recognize(
      e,
      gray,
      crops,
      cells.map((c) => (c.numbers ? numbers : null))
    )
    return decoded.map((d) => ({
      text: d.chars
        .map((c) => c.ch)
        .join('')
        .replace(/\s+/g, ' ')
        .trim(),
      conf: d.chars.length ? Math.max(0, Math.min(1, Math.min(...d.chars.map((c) => c.prob)))) : 1
    }))
  })
}
