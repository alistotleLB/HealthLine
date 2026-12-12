// Straighten a scan or phone photo of a page before OCR: find the paper and undo the perspective,
// even out the lighting, turn sideways pages upright and remove the fine skew. Pure JS, no I/O.
import { components, fitWithin, inkMask, normalizeLighting, otsu, remap, resize, rotateDegrees, rotateQuarter, toGray, type Raster } from './raster'

export interface Pt {
  x: number
  y: number
}

/** Corners of the paper in the image, clockwise from top left. */
export interface Quad {
  tl: Pt
  tr: Pt
  br: Pt
  bl: Pt
}

// ---------------------------------------------------------------------------
// Perspective

/** Solve A x = b (n x n) by Gaussian elimination with partial pivoting. Returns null when singular. */
function solve(A: number[][], b: number[]): number[] | null {
  const n = b.length
  const M = A.map((row, i) => [...row, b[i]])
  for (let c = 0; c < n; c++) {
    let piv = c
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r
    if (Math.abs(M[piv][c]) < 1e-12) return null
    ;[M[c], M[piv]] = [M[piv], M[c]]
    for (let r = 0; r < n; r++) {
      if (r === c) continue
      const f = M[r][c] / M[c][c]
      if (f === 0) continue
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k]
    }
  }
  return M.map((row, i) => row[n] / row[i])
}

/** The 3x3 homography (row-major, h33 = 1) taking each `from` point to the matching `to` point. */
export function homography(from: Pt[], to: Pt[]): number[] | null {
  const A: number[][] = []
  const b: number[] = []
  for (let i = 0; i < 4; i++) {
    const { x, y } = from[i]
    const { x: u, y: v } = to[i]
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y])
    b.push(u)
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y])
    b.push(v)
  }
  const h = solve(A, b)
  return h ? [...h, 1] : null
}

export function applyHomography(H: number[], p: Pt): Pt {
  const w = H[6] * p.x + H[7] * p.y + H[8]
  return { x: (H[0] * p.x + H[1] * p.y + H[2]) / w, y: (H[3] * p.x + H[4] * p.y + H[5]) / w }
}

const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y)

/** Map the paper quadrilateral onto an upright rectangle (its size from the paper's longer edges). */
export function warpPerspective(img: Raster, q: Quad): Raster | null {
  const W = Math.round(Math.max(dist(q.tl, q.tr), dist(q.bl, q.br)))
  const H = Math.round(Math.max(dist(q.tl, q.bl), dist(q.tr, q.br)))
  if (W < 50 || H < 50) return null
  const M = homography(
    [
      { x: 0, y: 0 },
      { x: W, y: 0 },
      { x: W, y: H },
      { x: 0, y: H }
    ],
    [q.tl, q.tr, q.br, q.bl]
  )
  if (!M) return null
  return remap(img, W, H, (x, y, o) => {
    const w = M[6] * x + M[7] * y + M[8]
    o[0] = (M[0] * x + M[1] * y + M[2]) / w
    o[1] = (M[3] * x + M[4] * y + M[5]) / w
  })
}

/** Least-squares line v = m*u + c through points, dropping outliers twice. */
function fitLine(points: [number, number][]): { m: number; c: number } | null {
  let pts = points
  let fit: { m: number; c: number } | null = null
  for (let round = 0; round < 3; round++) {
    if (pts.length < 5) return fit
    let su = 0
    let sv = 0
    let suu = 0
    let suv = 0
    for (const [u, v] of pts) {
      su += u
      sv += v
      suu += u * u
      suv += u * v
    }
    const n = pts.length
    const den = n * suu - su * su
    if (Math.abs(den) < 1e-9) return fit
    const m = (n * suv - su * sv) / den
    const c = (sv - m * su) / n
    fit = { m, c }
    const res = pts.map(([u, v]) => Math.abs(v - (m * u + c)))
    const sorted = [...res].sort((a, b) => a - b)
    const limit = Math.max(1.5, 2.5 * sorted[Math.floor(sorted.length / 2)])
    pts = pts.filter((_, i) => res[i] <= limit)
  }
  return fit
}

/**
 * The straight edge v = m*u + c (|m| <= maxSlope) that runs through the most points, within `tol`, then refined
 * by least squares on those points. A shadow that cuts off a corner of the paper bends the outline: the long
 * straight part of each side still wins, and the corner is found where the sides meet. Deterministic.
 */
function dominantLine(points: [number, number][], tol: number, maxSlope = 0.6): { m: number; c: number } | null {
  const n = points.length
  if (n < 10) return null
  let lo = Infinity
  let hi = -Infinity
  for (const [u] of points) (lo = Math.min(lo, u)), (hi = Math.max(hi, u))
  const minDu = 0.15 * (hi - lo)
  let seed = 2024
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  let best: { m: number; c: number } | null = null
  let bestN = 0
  for (let it = 0; it < 500; it++) {
    const a = points[Math.floor(rand() * n)]
    const b = points[Math.floor(rand() * n)]
    const du = b[0] - a[0]
    if (Math.abs(du) < Math.max(1, minDu)) continue
    const m = (b[1] - a[1]) / du
    if (Math.abs(m) > maxSlope) continue
    const c = a[1] - m * a[0]
    let k = 0
    for (const [u, v] of points) if (Math.abs(v - (m * u + c)) <= tol) k++
    if (k > bestN) {
      bestN = k
      best = { m, c }
    }
  }
  if (!best || bestN < 0.25 * n) return null
  const { m, c } = best
  return fitLine(points.filter(([u, v]) => Math.abs(v - (m * u + c)) <= tol)) ?? best
}

/**
 * A dark printed area of the page (a coloured header or footer band, a logo, a shaded table header) is as dark as
 * the table, so brightness alone takes it for background and the page's edge is fitted inside it (t12 lost its lab
 * name this way). Its colour tells it apart: the background's chromaticity is measured on the frame's border, and
 * dark pixels clearly off it (well beyond the border's own spread), in areas that do not reach the frame's border,
 * are added to the paper mask. Shadows and a darker part of the same table keep the table's colour and stay out;
 * a grey band on a grey table cannot be told this way and stays as before. `small` is the RGBA picture at the
 * mask's size; `ring` the border width in pixels.
 */
function addColouredPrint(mask: Uint8Array, small: Raster, t: number, ring: number): void {
  const { width: w, height: h, data } = small
  if (w * h !== mask.length) return
  // Chromaticity (r, g share of the sum) is unreliable in near-black pixels: those are never counted as print.
  const minSum = 60
  const rs: number[] = []
  const gs: number[] = []
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!(x < ring || y < ring || x >= w - ring || y >= h - ring) || mask[y * w + x]) continue
      const p = (y * w + x) * 4
      const s = data[p] + data[p + 1] + data[p + 2]
      if (s < minSum) continue
      rs.push(data[p] / s)
      gs.push(data[p + 1] / s)
    }
  }
  if (rs.length < 50) return
  const median = (a: number[]) => [...a].sort((p, q) => p - q)[Math.floor(a.length / 2)]
  const r0 = median(rs)
  const g0 = median(gs)
  const d = rs.map((r, i) => Math.hypot(r - r0, gs[i] - g0)).sort((p, q) => p - q)
  const limit = Math.max(0.08, 2.5 * d[Math.floor(0.99 * (d.length - 1))])
  const coloured = new Uint8Array(w * h)
  for (let i = 0; i < coloured.length; i++) {
    if (mask[i]) continue
    const p = i * 4
    const s = data[p] + data[p + 1] + data[p + 2]
    if (s < minSum) continue
    if (Math.hypot(data[p] / s - r0, data[p + 1] / s - g0) > limit) coloured[i] = 1
  }
  // Print lies on the paper: an area that reaches the frame's border is something else on the table.
  const { labels, boxes } = components(coloured, w, h)
  const keep = boxes.map((b, i) => i > 0 && b.x0 >= ring && b.y0 >= ring && b.x1 < w - ring && b.y1 < h - ring && b.area >= 4)
  for (let i = 0; i < coloured.length; i++) if (coloured[i] && keep[labels[i]]) mask[i] = 1
}

/**
 * Find the paper's four corners when it lies on a darker background (a phone photo). Returns null for scans
 * and photos where the paper fills the frame or cannot be told apart from the background.
 */
export function findPaper(img: Raster): Quad | null {
  const { img: small, scale } = fitWithin(toGray(img), 700)
  const { width: w, height: h, data } = small
  const t = otsu(small)
  // A photo of paper on a table: the frame's border is mostly the darker background.
  let border = 0
  let dark = 0
  const ring = Math.max(2, Math.round(0.02 * Math.min(w, h)))
  let sumDark = 0
  let sumBright = 0
  let nBright = 0
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const v = data[y * w + x]
      if (v <= t) sumDark += v
      else {
        sumBright += v
        nBright++
      }
      if (x < ring || y < ring || x >= w - ring || y >= h - ring) {
        border++
        if (v <= t) dark++
      }
    }
  }
  const nDark = w * h - nBright
  if (dark < 0.5 * border || nBright < 0.2 * w * h || nDark === 0) return null
  if (sumBright / nBright - sumDark / nDark < 40) return null

  const bright = new Uint8Array(w * h)
  for (let i = 0; i < bright.length; i++) bright[i] = data[i] > t ? 1 : 0
  if (img.channels === 4) addColouredPrint(bright, fitWithin(img, 700).img, t, ring)
  const { labels, boxes } = components(bright, w, h)
  let id = 0
  for (let i = 1; i < boxes.length; i++) if (!id || boxes[i].area > boxes[id].area) id = i
  if (!id || boxes[id].area < 0.2 * w * h) return null
  const box = boxes[id]

  // Outline: per column the topmost and bottommost paper pixel, per row the leftmost and rightmost.
  const top: [number, number][] = []
  const bottom: [number, number][] = []
  const left: [number, number][] = []
  const right: [number, number][] = []
  for (let x = box.x0; x <= box.x1; x++) {
    let a = -1
    let b = -1
    for (let y = box.y0; y <= box.y1; y++) if (labels[y * w + x] === id) (a < 0 && (a = y), (b = y))
    if (a >= 0) {
      top.push([x, a])
      bottom.push([x, b])
    }
  }
  for (let y = box.y0; y <= box.y1; y++) {
    let a = -1
    let b = -1
    for (let x = box.x0; x <= box.x1; x++) if (labels[y * w + x] === id) (a < 0 && (a = x), (b = x))
    if (a >= 0) {
      left.push([y, a])
      right.push([y, b])
    }
  }
  // Rough corners from the extremes of x+y and x-y, then straight edges fitted between them.
  const outline = [...top.map(([x, y]) => ({ x, y })), ...bottom.map(([x, y]) => ({ x, y }))]
  const pick = (f: (p: Pt) => number) => outline.reduce((best, p) => (f(p) > f(best) ? p : best), outline[0])
  const tl0 = pick((p) => -(p.x + p.y))
  const br0 = pick((p) => p.x + p.y)
  const tr0 = pick((p) => p.x - p.y)
  const bl0 = pick((p) => p.y - p.x)
  const inner = (pts: [number, number][], a: number, b: number) => {
    const lo = Math.min(a, b)
    const hi = Math.max(a, b)
    const m = 0.12 * (hi - lo)
    return pts.filter(([u]) => u >= lo + m && u <= hi - m)
  }
  const sides = [inner(top, tl0.x, tr0.x), inner(bottom, bl0.x, br0.x), inner(left, tl0.y, bl0.y), inner(right, tr0.y, br0.y)]
  let [topL, botL, leftL, rightL] = sides.map((pts) => fitLine(pts))
  // A shadow across a corner bends the outline: the rough corner lands on the shadow's edge and a side's fit no
  // longer follows its outline. Then each side is the straight line through most of its outline points (sides
  // within about 30 degrees of the frame's axes), and the corners are where the sides meet.
  const tol = Math.max(1.5, 0.004 * Math.max(w, h))
  const follows = (pts: [number, number][], l: { m: number; c: number } | null) =>
    !!l && pts.length >= 5 && pts.filter(([u, v]) => Math.abs(v - (l.m * u + l.c)) <= tol).length >= 0.8 * pts.length
  if (![topL, botL, leftL, rightL].every((l, i) => follows(sides[i], l))) {
    ;[topL, botL, leftL, rightL] = [top, bottom, left, right].map((pts) => dominantLine(pts, tol))
  }
  if (!topL || !botL || !leftL || !rightL) return null
  // Horizontal edge y = m x + c meets vertical edge x = m' y + c'.
  const meet = (hz: { m: number; c: number }, vt: { m: number; c: number }): Pt | null => {
    const den = 1 - hz.m * vt.m
    if (Math.abs(den) < 1e-6) return null
    const y = (hz.m * vt.c + hz.c) / den
    return { x: vt.m * y + vt.c, y }
  }
  const corners = [meet(topL, leftL), meet(topL, rightL), meet(botL, rightL), meet(botL, leftL)]
  if (corners.some((c) => !c)) return null
  const [tl, tr, br, bl] = corners as Pt[]
  // Sanity: inside the frame (a little slack), convex, large, and not simply the whole frame.
  const slack = 0.05 * Math.max(w, h)
  if ([tl, tr, br, bl].some((p) => p.x < -slack || p.y < -slack || p.x > w + slack || p.y > h + slack)) return null
  const quad = [tl, tr, br, bl]
  let sign = 0
  for (let i = 0; i < 4; i++) {
    const a = quad[i]
    const b = quad[(i + 1) % 4]
    const c = quad[(i + 2) % 4]
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x)
    if (sign === 0) sign = Math.sign(cross)
    else if (Math.sign(cross) !== sign) return null
  }
  let area = 0
  for (let i = 0; i < 4; i++) area += quad[i].x * quad[(i + 1) % 4].y - quad[(i + 1) % 4].x * quad[i].y
  if (Math.abs(area) / 2 < 0.2 * w * h) return null
  const near = 0.01 * Math.max(w, h)
  const frame = [
    { x: 0, y: 0 },
    { x: w, y: 0 },
    { x: w, y: h },
    { x: 0, y: h }
  ]
  if (quad.every((p, i) => dist(p, frame[i]) < near)) return null
  const up = (p: Pt) => ({ x: p.x / scale, y: p.y / scale })
  return { tl: up(tl), tr: up(tr), br: up(br), bl: up(bl) }
}

// ---------------------------------------------------------------------------
// Orientation and skew

interface InkPoints {
  xs: Float64Array
  ys: Float64Array
  w: number
  h: number
}

/**
 * Ink pixel positions of a working copy (long side <= 1400), sampled to at most ~200k points. With `lettersOnly`,
 * only character-sized blobs count: table rules and grids (long in one direction) would otherwise make a
 * table's columns look like text lines.
 */
function inkPoints(gray: Raster, lettersOnly = false): InkPoints | null {
  const { img } = fitWithin(gray, 1400)
  const t = Math.min(otsu(img), 200)
  const mask = inkMask(img, t)
  if (lettersOnly) {
    const { labels, boxes } = components(mask, img.width, img.height)
    const max = 0.03 * Math.max(img.width, img.height)
    const keep = new Uint8Array(boxes.length)
    for (let i = 1; i < boxes.length; i++) {
      const b = boxes[i]
      const bw = b.x1 - b.x0 + 1
      const bh = b.y1 - b.y0 + 1
      keep[i] = bw <= max && bh <= max && bw <= 4 * bh && bh <= 4 * bw && b.area >= 3 ? 1 : 0
    }
    for (let i = 0; i < mask.length; i++) if (mask[i] && !keep[labels[i]]) mask[i] = 0
  }
  let n = 0
  for (let i = 0; i < mask.length; i++) n += mask[i]
  if (n < 50 || n > 0.5 * mask.length) return null
  const step = Math.max(1, Math.ceil(n / 200_000))
  const xs = new Float64Array(Math.ceil(n / step))
  const ys = new Float64Array(xs.length)
  let k = 0
  let seen = 0
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue
    if (seen++ % step) continue
    xs[k] = i % img.width
    ys[k] = Math.floor(i / img.width)
    k++
  }
  return { xs: xs.subarray(0, k), ys: ys.subarray(0, k), w: img.width, h: img.height }
}

/** How sharply ink piles up in lines at slope `deg` (text lines give tall, separated peaks). */
function sharpness(p: InkPoints, deg: number, transpose = false): number {
  const a = (deg * Math.PI) / 180
  const sin = Math.sin(a)
  const cos = Math.cos(a)
  const span = p.w + p.h
  const hist = new Float64Array(2 * span + 2)
  for (let i = 0; i < p.xs.length; i++) {
    const x = transpose ? p.ys[i] : p.xs[i]
    const y = transpose ? p.xs[i] : p.ys[i]
    hist[Math.round(-x * sin + y * cos) + span]++
  }
  let s = 0
  for (let i = 1; i < hist.length; i++) {
    const d = hist[i] - hist[i - 1]
    s += d * d
  }
  return s
}

/**
 * Slope of the text lines in degrees (positive = lines run down to the right). Rotating the image by
 * minus this angle levels them. Searches +-15 degrees, then refines to 0.05 degrees.
 */
export function estimateSkew(gray: Raster): number {
  const p = inkPoints(gray)
  if (!p) return 0
  let best = 0
  let bestScore = -1
  for (let d = -15; d <= 15; d += 0.5) {
    const s = sharpness(p, d)
    if (s > bestScore) {
      bestScore = s
      best = d
    }
  }
  const coarse = best
  for (let d = coarse - 0.5; d <= coarse + 0.5 + 1e-9; d += 0.05) {
    const s = sharpness(p, d)
    if (s > bestScore) {
      bestScore = s
      best = d
    }
  }
  return Math.round(best * 100) / 100
}

/** True when the text lines run up and down the image (the page is turned 90 or 270 degrees). */
export function looksSideways(gray: Raster): boolean {
  const p = inkPoints(gray, true)
  if (!p) return false
  let rows = 0
  let cols = 0
  for (let d = -6; d <= 6; d += 1) {
    rows = Math.max(rows, sharpness(p, d))
    cols = Math.max(cols, sharpness(p, d, true))
  }
  return cols > 1.4 * rows
}

// ---------------------------------------------------------------------------

export interface Straightened {
  /** The upright page in colour (RGBA), lighting evened out: what is stored and shown on Review. */
  image: Raster
  /** The same page in grey, for OCR. */
  gray: Raster
  rotation: 0 | 90 | 180 | 270
  deskewDegrees: number
  perspective: boolean
}

/** Perspective, lighting, quarter turns (sideways only; upside-down is decided by OCR) and fine deskew. */
export function straighten(input: Raster, opts: { quarter?: 0 | 1 | 2 | 3 } = {}): Straightened {
  let img = input
  let perspective = false
  const quad = findPaper(img)
  if (quad) {
    const warped = warpPerspective(img, quad)
    if (warped) {
      img = warped
      perspective = true
    }
  }
  img = normalizeLighting(img)
  let gray = toGray(img)
  let quarters = opts.quarter ?? (looksSideways(gray) ? 1 : 0)
  if (quarters) {
    img = rotateQuarter(img, quarters)
    gray = rotateQuarter(gray, quarters)
  }
  const skew = estimateSkew(gray)
  if (Math.abs(skew) >= 0.1) {
    img = rotateDegrees(img, -skew)
    gray = rotateDegrees(gray, -skew)
  }
  return { image: img, gray, rotation: ((quarters * 90) % 360) as Straightened['rotation'], deskewDegrees: Math.abs(skew) >= 0.1 ? -skew : 0, perspective }
}

/** Turn an already straightened page half way round (used when OCR reads it better upside down). */
export function flip(s: Straightened): Straightened {
  return { ...s, image: rotateQuarter(s.image, 2), gray: rotateQuarter(s.gray, 2), rotation: ((s.rotation + 180) % 360) as Straightened['rotation'] }
}

export { resize }
