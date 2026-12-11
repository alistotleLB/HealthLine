// Page layout for OCR: erase table rules, then cut the page into single text lines of single cells
// (a recursive X-Y cut on blank rows and blank columns). Each piece is read as one line of text, so
// tesseract never has to guess the layout of a table. Pure JS, no I/O.
import { components, inkMask, otsu, type Raster } from './raster'

export interface Box {
  x0: number
  y0: number
  x1: number // exclusive
  y1: number // exclusive
}

/**
 * Erase long thin horizontal and vertical rules (table lines, underlines, borders). Text strokes are
 * never several characters long and thin at once. Returns a new grey image.
 */
export function eraseRules(gray: Raster, charH: number): Raster {
  const { width: w, height: h, data } = gray
  const t = Math.min(otsu(gray), 200)
  const ink = inkMask(gray, t)
  const out = new Uint8Array(data)
  const thick = Math.max(2, Math.round(0.3 * charH))
  // Length of the ink run through each pixel, vertically and horizontally.
  const vlen = new Uint16Array(w * h)
  const hlen = new Uint16Array(w * h)
  for (let x = 0; x < w; x++) {
    let y = 0
    while (y < h) {
      if (!ink[y * w + x]) {
        y++
        continue
      }
      let e = y
      while (e < h && ink[e * w + x]) e++
      const n = Math.min(65535, e - y)
      for (let k = y; k < e; k++) vlen[k * w + x] = n
      y = e
    }
  }
  for (let y = 0; y < h; y++) {
    let x = 0
    while (x < w) {
      if (!ink[y * w + x]) {
        x++
        continue
      }
      let e = x
      while (e < w && ink[y * w + e]) e++
      const n = Math.min(65535, e - x)
      for (let k = x; k < e; k++) hlen[y * w + k] = n
      x = e
    }
  }
  // A rule: a run several characters long that is thin along almost all of its length. Blurred words can
  // join into long runs too, but their letters' stems make many columns thick.
  const longH = Math.max(20, Math.round(4 * charH))
  for (let y = 0; y < h; y++) {
    let x = 0
    while (x < w) {
      const n = hlen[y * w + x]
      if (!n) {
        x++
        continue
      }
      if (n >= longH) {
        let thin = 0
        for (let k = x; k < x + n; k++) if (vlen[y * w + k] <= thick) thin++
        if (thin >= 0.85 * n) {
          for (let k = x; k < x + n; k++) {
            if (vlen[y * w + k] > thick) continue
            for (let yy = Math.max(0, y - 1); yy <= Math.min(h - 1, y + 1); yy++) out[yy * w + k] = 255
          }
        }
      }
      x += n
    }
  }
  const longV = Math.max(20, Math.round(3 * charH))
  for (let x = 0; x < w; x++) {
    let y = 0
    while (y < h) {
      const n = vlen[y * w + x]
      if (!n) {
        y++
        continue
      }
      if (n >= longV) {
        let thin = 0
        for (let k = y; k < y + n; k++) if (hlen[k * w + x] <= thick) thin++
        if (thin >= 0.85 * n) {
          for (let k = y; k < y + n; k++) {
            if (hlen[k * w + x] > thick) continue
            for (let xx = Math.max(0, x - 1); xx <= Math.min(w - 1, x + 1); xx++) out[k * w + xx] = 255
          }
        }
      }
      y += n
    }
  }
  return { width: w, height: h, channels: 1, data: out }
}

/**
 * Erase dotted and dashed rules (leader dots running from a test name to its value, dotted underlines). They
 * are not one long run like a solid rule, so eraseRules leaves them; joined to the text line above, they hide
 * the label from OCR. A dotted rule is a row of many small, flat marks at one height, close together, with
 * no other ink in their band: dots in words (i-dots, Arabic letter dots, decimal points) never line up like
 * that with nothing between them. Returns a new grey image, or the same one when there is none.
 */
export function eraseDottedRules(gray: Raster, charH: number): Raster {
  const { width: w, height: h, data } = gray
  const mask = inkMask(gray, Math.min(otsu(gray), 200))
  const { labels, boxes } = components(mask, w, h)
  const flat = Math.max(2, 0.3 * charH)
  type Mark = { id: number; x0: number; x1: number; y0: number; y1: number; cy: number }
  const marks: Mark[] = []
  for (let id = 1; id < boxes.length; id++) {
    const b = boxes[id]
    const bh = b.y1 - b.y0 + 1
    const bw = b.x1 - b.x0 + 1
    if (bh > flat || bw > 4 * charH) continue
    marks.push({ id, x0: b.x0, x1: b.x1, y0: b.y0, y1: b.y1, cy: (b.y0 + b.y1) / 2 })
  }
  if (marks.length < 5) return gray
  marks.sort((a, b) => a.x0 - b.x0)
  // Marks by row bucket, for finding the next mark to the right at the same height.
  const bucket = Math.max(1, 0.15 * charH)
  const rows = new Map<number, Mark[]>()
  for (const m of marks) {
    const k = Math.floor(m.cy / bucket)
    let list = rows.get(k)
    if (!list) rows.set(k, (list = []))
    list.push(m)
  }
  const used = new Set<number>()
  const maxGap = 0.6 * charH
  let out: Uint8Array | null = null
  for (const start of marks) {
    if (used.has(start.id)) continue
    const chain: Mark[] = [start]
    let cur = start
    for (;;) {
      const k = Math.floor(cur.cy / bucket)
      let next: Mark | null = null
      for (const kk of [k - 1, k, k + 1]) {
        for (const m of rows.get(kk) ?? []) {
          if (used.has(m.id) || m === cur || m.x0 <= cur.x1 || m.x0 - cur.x1 > maxGap || Math.abs(m.cy - cur.cy) > bucket) continue
          if (!next || m.x0 < next.x0) next = m
        }
      }
      if (!next) break
      chain.push(next)
      cur = next
    }
    if (chain.length < 5) continue
    const x0 = chain[0].x0
    const x1 = chain[chain.length - 1].x1
    const span = x1 - x0 + 1
    if (span < 4 * charH) continue
    const inked = chain.reduce((n, m) => n + m.x1 - m.x0 + 1, 0)
    if (inked < 0.25 * span) continue
    // Nothing else in the band: other ink there means these are marks inside text.
    const y0 = Math.min(...chain.map((m) => m.y0))
    const y1 = Math.max(...chain.map((m) => m.y1))
    const ids = new Set(chain.map((m) => m.id))
    let other = 0
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (labels[y * w + x] && !ids.has(labels[y * w + x])) other++
    if (other > 0.1 * inked) continue
    for (const m of chain) used.add(m.id)
    out ??= new Uint8Array(data)
    // Paint the marks and their soft edge (unlabelled grey around them) paper-white; other ink stays.
    for (let y = Math.max(0, y0 - 1); y <= Math.min(h - 1, y1 + 1); y++) {
      for (let x = Math.max(0, x0 - 1); x <= Math.min(w - 1, x1 + 1); x++) {
        const l = labels[y * w + x]
        if (!l || ids.has(l)) out[y * w + x] = 255
      }
    }
  }
  return out ? { width: w, height: h, channels: 1, data: out } : gray
}

/** Clear small ink blobs with no other ink nearby from a mask (decimal points and dots next to letters stay). */
export function dropSpecks(mask: Uint8Array, w: number, h: number, charH: number): void {
  const { labels, boxes } = components(mask, w, h)
  const small = Math.max(2, 0.3 * charH)
  const reach = Math.max(3, Math.round(0.6 * charH))
  for (let id = 1; id < boxes.length; id++) {
    const b = boxes[id]
    if (b.x1 - b.x0 + 1 > small || b.y1 - b.y0 + 1 > small) continue
    let alone = true
    for (let y = Math.max(0, b.y0 - reach); y <= Math.min(h - 1, b.y1 + reach) && alone; y++) {
      for (let x = Math.max(0, b.x0 - reach); x <= Math.min(w - 1, b.x1 + reach); x++) {
        const l = labels[y * w + x]
        if (l && l !== id) {
          alone = false
          break
        }
      }
    }
    if (!alone) continue
    for (let y = b.y0; y <= b.y1; y++) for (let x = b.x0; x <= b.x1; x++) if (labels[y * w + x] === id) mask[y * w + x] = 0
  }
}

/** Ink runs along one axis of a box: [start, end) intervals separated by blank gaps of at least `minGap`. */
function runs(profile: Uint32Array, from: number, to: number, minGap: number): [number, number][] {
  const out: [number, number][] = []
  let start = -1
  let lastInk = -1
  for (let i = from; i < to; i++) {
    if (profile[i]) {
      if (start < 0) start = i
      else if (i - lastInk - 1 >= minGap) {
        out.push([start, lastInk + 1])
        start = i
      }
      lastInk = i
    }
  }
  if (start >= 0) out.push([start, lastInk + 1])
  return out
}

/**
 * Cut the page into text pieces: blank rows split bands, wide blank columns split cells, and each cell is
 * split again into its own lines. Accents and i-dots (thin bands right above or below a line) stay with it.
 */
export function cutLines(gray: Raster, charH: number): Box[] {
  const { width: w, height: h } = gray
  // Lenient: faint marks (a light hyphen in "3.5 - 5.0") must keep a piece together.
  const t0 = otsu(gray)
  const ink = inkMask(gray, Math.min(220, t0 + 0.4 * (255 - t0)))
  // Faint grain this lenient threshold sees (scanner noise between lines) must not join lines together.
  dropSpecks(ink, w, h, charH)
  const rowP = new Uint32Array(h)
  const colP = new Uint32Array(w)
  const out: Box[] = []
  const colGap = Math.max(4, Math.round(1.1 * charH))
  const thin = 0.45 * charH

  const rowsOf = (b: Box): [number, number][] => {
    rowP.fill(0, b.y0, b.y1)
    for (let y = b.y0; y < b.y1; y++) {
      let n = 0
      for (let x = b.x0; x < b.x1; x++) n += ink[y * w + x]
      rowP[y] = n
    }
    const bands = runs(rowP, b.y0, b.y1, 1)
    // Merge thin bands (accents, dots, a stray speck) into the nearest neighbouring band.
    let changed = true
    while (changed && bands.length > 1) {
      changed = false
      for (let i = 0; i < bands.length; i++) {
        const [a, e] = bands[i]
        if (e - a >= thin) continue
        const prevGap = i > 0 ? a - bands[i - 1][1] : Infinity
        const nextGap = i < bands.length - 1 ? bands[i + 1][0] - e : Infinity
        if (Math.min(prevGap, nextGap) > 0.6 * charH) continue
        if (prevGap <= nextGap) {
          bands[i - 1] = [bands[i - 1][0], e]
        } else {
          bands[i + 1] = [a, bands[i + 1][1]]
        }
        bands.splice(i, 1)
        changed = true
        break
      }
    }
    return bands
  }
  const colsOf = (b: Box): [number, number][] => {
    colP.fill(0, b.x0, b.x1)
    for (let y = b.y0; y < b.y1; y++) for (let x = b.x0; x < b.x1; x++) colP[x] += ink[y * w + x]
    return runs(colP, b.x0, b.x1, colGap)
  }

  // A dash standing apart in a band ("7,0 - 12,0" in a wide monospaced font) is too flat to be kept as a
  // piece of its own: it joins the text beside it, so a range keeps its dash.
  const joinDashes = (band: Box, cells: [number, number][]): [number, number][] => {
    if (cells.length < 2) return cells
    const reach = 2.5 * charH
    const dash = cells.map(([x0, x1]) => {
      if (x1 - x0 > 1.5 * charH) return false
      const inner = rowsOf({ x0, y0: band.y0, x1, y1: band.y1 })
      return inner.length === 1 && inner[0][1] - inner[0][0] < 0.3 * charH
    })
    const out: [number, number][] = []
    for (let i = 0; i < cells.length; i++) {
      const [x0, x1] = cells[i]
      const last = out[out.length - 1]
      const joinLeft = last && x0 - last[1] <= reach && (dash[i] || dash[i - 1])
      if (joinLeft) last[1] = x1
      else out.push([x0, x1])
    }
    return out
  }

  const visit = (b: Box, depth: number) => {
    const bands = rowsOf(b)
    for (const [y0, y1] of bands) {
      const band = { x0: b.x0, y0, x1: b.x1, y1 }
      const cells = joinDashes(band, colsOf(band))
      for (const [x0, x1] of cells) {
        const cell = { x0, y0, x1, y1 }
        // A cell narrower than its band may hold several lines (a two-line label beside a one-line value).
        const inner = depth < 6 ? rowsOf(cell) : [[y0, y1] as [number, number]]
        if (inner.length > 1) visit(cell, depth + 1)
        else if (inner.length === 1) keep({ x0, y0: inner[0][0], x1, y1: inner[0][1] })
      }
    }
  }
  const keep = (b: Box) => {
    const bw = b.x1 - b.x0
    const bh = b.y1 - b.y0
    if (bh < 0.3 * charH || bw < 2) return // a rule remnant or a speck
    if (bw < 0.35 * charH && bh > 3 * charH) return // a vertical border
    if (bh > 4.5 * charH) return // not a line of text: a scanner's dark edge, a picture, a logo
    let n = 0
    for (let y = b.y0; y < b.y1; y++) for (let x = b.x0; x < b.x1; x++) n += ink[y * w + x]
    if (n < 0.02 * charH * charH) return
    out.push(b)
  }
  visit({ x0: 0, y0: 0, x1: w, y1: h }, 0)
  return out
}
