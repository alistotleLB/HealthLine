// Make a straightened grey page easy for OCR: light-on-dark fills turned round, isolated specks and rules removed.
import { components, inkMask, otsu, type Raster } from './raster'
import { eraseDottedRules, eraseRules } from './segment'

/** Typical character height in pixels (median of letter-sized ink blobs), or null when there is no text. */
export function charHeight(gray: Raster): number | null {
  const mask = inkMask(gray, Math.min(otsu(gray), 200))
  const { boxes } = components(mask, gray.width, gray.height)
  const hs: number[] = []
  const maxH = 0.08 * gray.height
  for (let i = 1; i < boxes.length; i++) {
    const b = boxes[i]
    const bh = b.y1 - b.y0 + 1
    const bw = b.x1 - b.x0 + 1
    if (bh < 4 || bh > maxH || bw > 3 * bh || b.area < 0.12 * bw * bh) continue
    hs.push(bh)
  }
  if (hs.length < 10) return null
  hs.sort((a, b) => a - b)
  return hs[Math.floor(hs.length / 2)]
}

/**
 * White out small ink specks with no other ink nearby (scanner dust, paper grain). Decimal points,
 * i-dots and colons sit close to other characters and are kept.
 */
export function despeckle(gray: Raster, charH: number): Raster {
  const { width: w, height: h } = gray
  const mask = inkMask(gray, Math.min(otsu(gray), 200))
  const { labels, boxes } = components(mask, w, h)
  const small = Math.max(2, 0.3 * charH)
  const reach = Math.max(3, Math.round(0.6 * charH))
  const out = new Uint8Array(gray.data)
  for (let id = 1; id < boxes.length; id++) {
    const b = boxes[id]
    if (b.x1 - b.x0 + 1 > small || b.y1 - b.y0 + 1 > small) continue
    let alone = true
    const ya = Math.max(0, b.y0 - reach)
    const yb = Math.min(h - 1, b.y1 + reach)
    const xa = Math.max(0, b.x0 - reach)
    const xb = Math.min(w - 1, b.x1 + reach)
    for (let y = ya; y <= yb && alone; y++) {
      for (let x = xa; x <= xb; x++) {
        const l = labels[y * w + x]
        if (l && l !== id) {
          alone = false
          break
        }
      }
    }
    if (!alone) continue
    // Paint the speck (and its soft edge) paper-white.
    for (let y = Math.max(0, b.y0 - 1); y <= Math.min(h - 1, b.y1 + 1); y++) {
      for (let x = Math.max(0, b.x0 - 1); x <= Math.min(w - 1, b.x1 + 1); x++) out[y * w + x] = 255
    }
  }
  return { width: w, height: h, channels: 1, data: out }
}

/**
 * Light print on a dark filled box (a coloured table header with white column names): turn the box into
 * dark print on white like the rest of the page, so OCR reads it. Boxes are large dark areas, far wider
 * than a character and at least a line tall; letters, rules and logos are left alone.
 */
export function invertFills(gray: Raster, charH: number): Raster {
  const { width: w, height: h, data } = gray
  const dark = new Uint8Array(w * h)
  for (let i = 0; i < dark.length; i++) dark[i] = data[i] < 170 ? 1 : 0
  const { boxes, labels } = components(dark, w, h)
  let out: Uint8Array | null = null
  for (let id = 1; id < boxes.length; id++) {
    const b = boxes[id]
    const bw = b.x1 - b.x0 + 1
    const bh = b.y1 - b.y0 + 1
    if (bw < 8 * charH || bh < 1.3 * charH || b.area < 0.5 * bw * bh) continue
    // The fill's own level: the median of its pixels.
    const hist = new Uint32Array(256)
    for (let y = b.y0; y <= b.y1; y++) for (let x = b.x0; x <= b.x1; x++) if (labels[y * w + x] === id) hist[data[y * w + x]]++
    let k = 0
    for (let seen = 0; k < 255 && seen + hist[k] < b.area / 2; k++) seen += hist[k]
    const level = Math.min(k + 10, 200)
    out ??= new Uint8Array(data)
    for (let y = b.y0; y <= b.y1; y++) {
      for (let x = b.x0; x <= b.x1; x++) {
        const v = data[y * w + x]
        out[y * w + x] = v <= level ? 255 : Math.max(0, Math.round(255 - ((v - level) * 255) / (255 - level)))
      }
    }
  }
  return out ? { width: w, height: h, channels: 1, data: out } : gray
}

/** The page as OCR should see it: fills inverted, specks removed, table rules (solid and dotted) erased. */
export function cleanForOcr(gray: Raster, charH: number): Raster {
  return eraseDottedRules(eraseRules(despeckle(invertFills(gray, charH), charH), charH), charH)
}
