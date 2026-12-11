// Plain pixel buffers and the geometric operations the straightening step needs. Pure JS, no I/O.
// A Raster is 1 channel (grey) or 4 channels (RGBA), 8 bits per channel, rows top to bottom.

export interface Raster {
  width: number
  height: number
  channels: 1 | 4
  data: Uint8Array
}

export function makeRaster(width: number, height: number, channels: 1 | 4, fill = 255): Raster {
  const data = new Uint8Array(width * height * channels)
  data.fill(fill)
  if (channels === 4 && fill !== 255) for (let i = 3; i < data.length; i += 4) data[i] = 255
  return { width, height, channels, data }
}

/** Luminance (Rec. 601), with any transparency composited on white paper. */
export function toGray(img: Raster): Raster {
  if (img.channels === 1) return img
  const n = img.width * img.height
  const out = new Uint8Array(n)
  const d = img.data
  for (let p = 0, q = 0; p < n; p++, q += 4) {
    const a = d[q + 3]
    let y = (299 * d[q] + 587 * d[q + 1] + 114 * d[q + 2]) / 1000
    if (a < 255) y = (y * a + 255 * (255 - a)) / 255
    out[p] = y
  }
  return { width: img.width, height: img.height, channels: 1, data: out }
}

/** Rotate by a multiple of 90 degrees clockwise. */
export function rotateQuarter(img: Raster, quarters: number): Raster {
  const q = ((quarters % 4) + 4) % 4
  if (q === 0) return img
  const { width: w, height: h, channels: c, data } = img
  const W = q === 2 ? w : h
  const H = q === 2 ? h : w
  const out = new Uint8Array(W * H * c)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let X: number
      let Y: number
      if (q === 1) {
        X = h - 1 - y
        Y = x
      } else if (q === 2) {
        X = w - 1 - x
        Y = h - 1 - y
      } else {
        X = y
        Y = w - 1 - x
      }
      const s = (y * w + x) * c
      const t = (Y * W + X) * c
      for (let k = 0; k < c; k++) out[t + k] = data[s + k]
    }
  }
  return { width: W, height: H, channels: c, data: out }
}

/** Mirror left to right (EXIF orientations 2, 4, 5, 7). */
export function mirror(img: Raster): Raster {
  const { width: w, height: h, channels: c, data } = img
  const out = new Uint8Array(data.length)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let k = 0; k < c; k++) out[(y * w + (w - 1 - x)) * c + k] = data[(y * w + x) * c + k]
  return { width: w, height: h, channels: c, data: out }
}

/**
 * Inverse mapping with bilinear sampling: for each output pixel, map(x, y) gives the source point.
 * Points outside the source take `fill` (white paper by default).
 */
export function remap(src: Raster, W: number, H: number, map: (x: number, y: number, out: Float64Array) => void, fill = 255): Raster {
  const { width: w, height: h, channels: c, data } = src
  const out = new Uint8Array(W * H * c)
  const pt = new Float64Array(2)
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      map(x + 0.5, y + 0.5, pt)
      const sx = pt[0] - 0.5
      const sy = pt[1] - 0.5
      const t = (y * W + x) * c
      if (sx < -0.5 || sy < -0.5 || sx > w - 0.5 || sy > h - 0.5) {
        for (let k = 0; k < c; k++) out[t + k] = k === 3 ? 255 : fill
        continue
      }
      let x0 = Math.floor(sx)
      let y0 = Math.floor(sy)
      let fx = sx - x0
      let fy = sy - y0
      if (x0 < 0) {
        x0 = 0
        fx = 0
      }
      if (y0 < 0) {
        y0 = 0
        fy = 0
      }
      const x1 = Math.min(x0 + 1, w - 1)
      const y1 = Math.min(y0 + 1, h - 1)
      const a = (y0 * w + x0) * c
      const b = (y0 * w + x1) * c
      const d = (y1 * w + x0) * c
      const e = (y1 * w + x1) * c
      for (let k = 0; k < c; k++) {
        const top = data[a + k] + (data[b + k] - data[a + k]) * fx
        const bot = data[d + k] + (data[e + k] - data[d + k]) * fx
        out[t + k] = top + (bot - top) * fy + 0.5
      }
    }
  }
  return { width: W, height: H, channels: c, data: out }
}

/** Rotate the content by `degrees` (positive = clockwise on screen) about the centre; same canvas size. */
export function rotateDegrees(img: Raster, degrees: number, fill = 255): Raster {
  if (Math.abs(degrees) < 0.01) return img
  const r = (degrees * Math.PI) / 180
  const cos = Math.cos(r)
  const sin = Math.sin(r)
  const cx = img.width / 2
  const cy = img.height / 2
  // Output point p' comes from p = R(-θ)(p' - c) + c.
  return remap(
    img,
    img.width,
    img.height,
    (x, y, o) => {
      const dx = x - cx
      const dy = y - cy
      o[0] = cos * dx + sin * dy + cx
      o[1] = -sin * dx + cos * dy + cy
    },
    fill
  )
}

/** Resize to W x H. Downscaling averages the covered pixels (box filter); upscaling is bilinear. */
export function resize(img: Raster, W: number, H: number): Raster {
  W = Math.max(1, Math.round(W))
  H = Math.max(1, Math.round(H))
  if (W === img.width && H === img.height) return img
  const sx = img.width / W
  const sy = img.height / H
  if (sx <= 1 && sy <= 1) return remap(img, W, H, (x, y, o) => ((o[0] = x * sx), (o[1] = y * sy)))
  const { width: w, channels: c, data } = img
  const out = new Uint8Array(W * H * c)
  const acc = new Float64Array(c)
  for (let y = 0; y < H; y++) {
    const ya = Math.floor(y * sy)
    const yb = Math.max(ya + 1, Math.floor((y + 1) * sy))
    for (let x = 0; x < W; x++) {
      const xa = Math.floor(x * sx)
      const xb = Math.max(xa + 1, Math.floor((x + 1) * sx))
      acc.fill(0)
      for (let yy = ya; yy < yb; yy++) for (let xx = xa; xx < xb; xx++) for (let k = 0; k < c; k++) acc[k] += data[(yy * w + xx) * c + k]
      const n = (yb - ya) * (xb - xa)
      for (let k = 0; k < c; k++) out[(y * W + x) * c + k] = acc[k] / n + 0.5
    }
  }
  return { width: W, height: H, channels: c, data: out }
}

/** Scale so the longer side is at most `maxSide` (never enlarges). Returns the factor applied. */
export function fitWithin(img: Raster, maxSide: number): { img: Raster; scale: number } {
  const long = Math.max(img.width, img.height)
  if (long <= maxSide) return { img, scale: 1 }
  const scale = maxSide / long
  return { img: resize(img, img.width * scale, img.height * scale), scale }
}

export function crop(img: Raster, x: number, y: number, w: number, h: number): Raster {
  x = Math.max(0, Math.floor(x))
  y = Math.max(0, Math.floor(y))
  w = Math.min(img.width - x, Math.ceil(w))
  h = Math.min(img.height - y, Math.ceil(h))
  const c = img.channels
  const out = new Uint8Array(Math.max(0, w * h * c))
  for (let yy = 0; yy < h; yy++) out.set(img.data.subarray(((y + yy) * img.width + x) * c, ((y + yy) * img.width + x + w) * c), yy * w * c)
  return { width: Math.max(0, w), height: Math.max(0, h), channels: c, data: out }
}

/** Otsu's threshold over a grey image's histogram (ink is at or below it). */
export function otsu(gray: Raster): number {
  const hist = new Float64Array(256)
  for (let i = 0; i < gray.data.length; i++) hist[gray.data[i]]++
  const total = gray.data.length
  let sum = 0
  for (let i = 0; i < 256; i++) sum += i * hist[i]
  let sumB = 0
  let wB = 0
  let best = 0
  let threshold = 127
  for (let t = 0; t < 256; t++) {
    wB += hist[t]
    if (wB === 0) continue
    const wF = total - wB
    if (wF === 0) break
    sumB += t * hist[t]
    const mB = sumB / wB
    const mF = (sum - sumB) / wF
    const between = wB * wF * (mB - mF) * (mB - mF)
    if (between > best) {
      best = between
      threshold = t
    }
  }
  return threshold
}

/** 1 = ink (darker than the threshold), 0 = paper. */
export function inkMask(gray: Raster, threshold: number): Uint8Array {
  const m = new Uint8Array(gray.width * gray.height)
  for (let i = 0; i < m.length; i++) m[i] = gray.data[i] <= threshold ? 1 : 0
  return m
}

/** Box blur of a float field, in place, `passes` times (approximates a Gaussian). */
function boxBlur(f: Float64Array, w: number, h: number, r: number, passes: number): void {
  const tmp = new Float64Array(f.length)
  for (let p = 0; p < passes; p++) {
    for (let y = 0; y < h; y++) {
      let acc = 0
      let n = 0
      for (let x = -r; x < w; x++) {
        const add = x + r
        if (add < w) {
          acc += f[y * w + add]
          n++
        }
        const rem = x - r - 1
        if (rem >= 0) {
          acc -= f[y * w + rem]
          n--
        }
        if (x >= 0) tmp[y * w + x] = acc / n
      }
    }
    for (let x = 0; x < w; x++) {
      let acc = 0
      let n = 0
      for (let y = -r; y < h; y++) {
        const add = y + r
        if (add < h) {
          acc += tmp[add * w + x]
          n++
        }
        const rem = y - r - 1
        if (rem >= 0) {
          acc -= tmp[rem * w + x]
          n--
        }
        if (y >= 0) f[y * w + x] = acc / n
      }
    }
  }
}

/**
 * Even out uneven lighting: estimate the paper's brightness over the page (a high percentile in coarse
 * blocks, smoothed) and divide it out, so the paper becomes white everywhere. Coloured printing keeps its hue.
 * Only slow changes are removed: a filled table header or a logo is much smaller than a block.
 */
export function normalizeLighting(img: Raster): Raster {
  const gray = toGray(img)
  const { width: w, height: h } = gray
  const block = Math.max(16, Math.round(Math.max(w, h) / 24))
  const bw = Math.ceil(w / block)
  const bh = Math.ceil(h / block)
  const bg = new Float64Array(bw * bh)
  const hist = new Uint32Array(256)
  for (let by = 0; by < bh; by++) {
    for (let bx = 0; bx < bw; bx++) {
      hist.fill(0)
      let n = 0
      const x1 = Math.min(w, (bx + 1) * block)
      const y1 = Math.min(h, (by + 1) * block)
      for (let y = by * block; y < y1; y += 2) for (let x = bx * block; x < x1; x += 2) (hist[gray.data[y * w + x]]++, n++)
      // 85th percentile: the paper, even where a block holds a fair amount of print.
      let k = 255
      let seen = 0
      while (k > 0 && seen + hist[k] < 0.15 * n) seen += hist[k--]
      bg[by * bw + bx] = Math.max(k, 24)
    }
  }
  boxBlur(bg, bw, bh, 1, 2)
  const c = img.channels
  const out = new Uint8Array(img.data.length)
  for (let y = 0; y < h; y++) {
    const fy = Math.min(bh - 1, Math.max(0, (y + 0.5) / block - 0.5))
    const y0 = Math.floor(fy)
    const y1 = Math.min(bh - 1, y0 + 1)
    const ty = fy - y0
    for (let x = 0; x < w; x++) {
      const fx = Math.min(bw - 1, Math.max(0, (x + 0.5) / block - 0.5))
      const x0 = Math.floor(fx)
      const x1 = Math.min(bw - 1, x0 + 1)
      const tx = fx - x0
      const b = (bg[y0 * bw + x0] * (1 - tx) + bg[y0 * bw + x1] * tx) * (1 - ty) + (bg[y1 * bw + x0] * (1 - tx) + bg[y1 * bw + x1] * tx) * ty
      const gain = 255 / b
      const p = (y * w + x) * c
      for (let k = 0; k < c; k++) out[p + k] = k === 3 ? 255 : Math.min(255, img.data[p + k] * gain)
    }
  }
  return { width: w, height: h, channels: c, data: out }
}

/** Connected components (8-connected) of a 0/1 mask. Returns labels (0 = none) and per-label boxes and areas. */
export function components(mask: Uint8Array, w: number, h: number): { labels: Int32Array; boxes: { x0: number; y0: number; x1: number; y1: number; area: number }[] } {
  const labels = new Int32Array(w * h)
  const boxes: { x0: number; y0: number; x1: number; y1: number; area: number }[] = [{ x0: 0, y0: 0, x1: 0, y1: 0, area: 0 }]
  const stack: number[] = []
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i] || labels[i]) continue
    const id = boxes.length
    const b = { x0: w, y0: h, x1: -1, y1: -1, area: 0 }
    labels[i] = id
    stack.push(i)
    while (stack.length) {
      const p = stack.pop()!
      const x = p % w
      const y = (p - x) / w
      b.area++
      if (x < b.x0) b.x0 = x
      if (x > b.x1) b.x1 = x
      if (y < b.y0) b.y0 = y
      if (y > b.y1) b.y1 = y
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy
        if (yy < 0 || yy >= h) continue
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx
          if (xx < 0 || xx >= w) continue
          const q = yy * w + xx
          if (mask[q] && !labels[q]) {
            labels[q] = id
            stack.push(q)
          }
        }
      }
    }
    boxes.push(b)
  }
  return { labels, boxes }
}
