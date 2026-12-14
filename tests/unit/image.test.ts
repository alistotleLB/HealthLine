// Image decoding and straightening (pure JS): decode, EXIF orientation, rotation and skew detection, perspective.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import jpeg from 'jpeg-js'
import { describe, expect, it } from 'vitest'
import { applyExifOrientation, decodeImage, encodePng, exifOrientation, ImageDecodeError } from '../../src/main/extract/image/decode'
import { makeRaster, rotateDegrees, rotateQuarter, toGray, type Raster } from '../../src/main/extract/image/raster'
import { estimateSkew, findPaper, looksSideways, straighten, warpPerspective } from '../../src/main/extract/image/straighten'
import { cutLines, dropSpecks } from '../../src/main/extract/image/segment'

const px = (img: Raster, x: number, y: number) => img.data[(y * img.width + x) * img.channels]

/** A page-like grey picture: rows of word-sized dark blocks (text lines) on white, with a table rule. */
function fakePage(w = 600, h = 800, opts: { rule?: boolean } = {}): Raster {
  const img = makeRaster(w, h, 1, 255)
  let seed = 7
  const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)
  for (let y = 60; y < h - 60; y += 34) {
    let x = 50
    while (x < w - 80) {
      const ww = 20 + Math.floor(rand() * 60)
      // a "word": letter-sized blocks with small gaps
      for (let lx = x; lx < Math.min(x + ww, w - 50); lx += 9) {
        const lh = rand() < 0.3 ? 16 : 11
        for (let yy = y + 16 - lh; yy < y + 16; yy++) for (let xx = lx; xx < lx + 6; xx++) img.data[yy * w + xx] = 20
      }
      x += ww + 18
    }
  }
  if (opts.rule) for (let y = 40; y < h - 40; y++) for (const x of [45, 300]) img.data[y * w + x] = 0
  return img
}

describe('decode', () => {
  it('decodes PNG and JPEG to RGBA', async () => {
    const src = makeRaster(40, 30, 4, 255)
    for (let i = 0; i < 40 * 10; i++) src.data.set([200, 10, 10, 255], i * 4) // red top third
    const png = await decodeImage(encodePng(src), 'image/png')
    expect([png.width, png.height, png.channels]).toEqual([40, 30, 4])
    expect(Array.from(png.data.subarray(0, 3))).toEqual([200, 10, 10])
    const jpg = jpeg.encode({ width: 40, height: 30, data: Buffer.from(src.data) }, 95).data
    const dj = await decodeImage(new Uint8Array(jpg), 'image/jpeg')
    expect([dj.width, dj.height, dj.channels]).toEqual([40, 30, 4])
    expect(dj.data[0]).toBeGreaterThan(150)
    expect(px(dj, 5, 25)).toBeGreaterThan(240)
  })

  it('decodes the HEIC sample photo', async () => {
    const bytes = new Uint8Array(readFileSync(join(__dirname, '..', '..', 'samples', 'tune', 't12-hillside-en-photo-heic.heic')))
    const img = await decodeImage(bytes, 'image/heic')
    expect(img.channels).toBe(4)
    expect(img.width).toBeGreaterThan(1000)
    expect(img.height).toBeGreaterThan(img.width) // a portrait page
  }, 30_000)

  it('refuses damaged files with one plain sentence', async () => {
    await expect(decodeImage(new Uint8Array([1, 2, 3, 4]), 'image/png')).rejects.toBeInstanceOf(ImageDecodeError)
    await expect(decodeImage(new Uint8Array([0xff, 0xd8, 0xff, 0, 1]), 'image/jpeg')).rejects.toBeInstanceOf(ImageDecodeError)
  })

  it('refuses an oversized PNG from its header, before decoding it (A28)', async () => {
    const png = encodePng(makeRaster(1, 1, 1, 255))
    // IHDR: width and height at bytes 16-23, its CRC over type + data at 29-32. Claim 100000 x 100000 pixels: decoding first would try to allocate 40 GB.
    const big = new Uint8Array(png)
    const view = new DataView(big.buffer)
    view.setUint32(16, 100000)
    view.setUint32(20, 100000)
    let c = ~0 >>> 0
    for (const b of big.subarray(12, 29)) {
      c ^= b
      for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1
    }
    view.setUint32(29, ~c >>> 0)
    await expect(decodeImage(big, 'image/png')).rejects.toThrow('This image is too large to read.')
  })

  it('reads the EXIF orientation of a JPEG and turns the picture upright', async () => {
    const src = makeRaster(20, 10, 4, 255)
    src.data.set([0, 0, 0, 255], 0) // black top-left pixel
    const jpg = new Uint8Array(jpeg.encode({ width: 20, height: 10, data: Buffer.from(src.data) }, 100).data)
    // APP1 "Exif" with a big-endian TIFF header and one IFD entry: orientation (0x0112) = 6 (turn 90 clockwise).
    const tiff = [0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 0, 0, 0, 0, 0, 0]
    const payload = [0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff]
    const app1 = [0xff, 0xe1, (payload.length + 2) >> 8, (payload.length + 2) & 0xff, ...payload]
    const withExif = new Uint8Array([...jpg.subarray(0, 2), ...app1, ...jpg.subarray(2)])
    expect(exifOrientation(withExif)).toBe(6)
    expect(exifOrientation(jpg)).toBe(1)
    const img = await decodeImage(withExif, 'image/jpeg')
    expect([img.width, img.height]).toEqual([10, 20])
    // After a quarter turn clockwise the old top-left corner is at the top right.
    expect(px(img, 9, 0)).toBeLessThan(80)
    expect(applyExifOrientation(src, 3).data[(9 * 20 + 19) * 4]).toBe(0)
  })
})

describe('straighten', () => {
  it('measures the skew of text lines', () => {
    const page = fakePage()
    expect(Math.abs(estimateSkew(page))).toBeLessThan(0.3)
    expect(estimateSkew(rotateDegrees(page, 3))).toBeCloseTo(3, 0) // and straighten rotates by minus this
    expect(estimateSkew(rotateDegrees(page, -5))).toBeCloseTo(-5, 0)
  })

  it('tells a sideways page from an upright one, table rules included', () => {
    const page = fakePage(600, 800, { rule: true })
    expect(looksSideways(page)).toBe(false)
    expect(looksSideways(rotateQuarter(page, 1))).toBe(true)
    expect(looksSideways(rotateQuarter(page, 3))).toBe(true)
  })

  it('turns a sideways, tilted page upright and level', () => {
    const page = rotateDegrees(rotateQuarter(fakePage(), 1), 2)
    const rgba = makeRaster(page.width, page.height, 4, 255)
    for (let i = 0; i < page.data.length; i++) rgba.data.set([page.data[i], page.data[i], page.data[i], 255], i * 4)
    const s = straighten(rgba)
    expect(s.rotation === 90 || s.rotation === 270).toBe(true)
    expect(s.gray.height).toBeGreaterThan(s.gray.width)
    expect(Math.abs(estimateSkew(s.gray))).toBeLessThan(0.5)
  })

  it('finds the paper on a darker table and undoes the perspective', () => {
    const W = 800
    const H = 1000
    const photo = makeRaster(W, H, 4, 60)
    for (let i = 0; i < W * H; i++) photo.data[i * 4 + 3] = 255
    const corners = { tl: { x: 150, y: 120 }, tr: { x: 640, y: 160 }, br: { x: 700, y: 900 }, bl: { x: 90, y: 860 } }
    const quad = [corners.tl, corners.tr, corners.br, corners.bl]
    const inside = (x: number, y: number) => {
      for (let i = 0; i < 4; i++) {
        const a = quad[i]
        const b = quad[(i + 1) % 4]
        if ((b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x) < 0) return false
      }
      return true
    }
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (inside(x, y)) photo.data.set([235, 235, 228], (y * W + x) * 4)
    const found = findPaper(photo)
    expect(found).not.toBeNull()
    for (const k of ['tl', 'tr', 'br', 'bl'] as const) {
      expect(Math.abs(found![k].x - corners[k].x)).toBeLessThan(12)
      expect(Math.abs(found![k].y - corners[k].y)).toBeLessThan(12)
    }
    const flat = warpPerspective(photo, found!)!
    expect(flat.height).toBeGreaterThan(flat.width)
    // The background is gone: the corners of the result are paper.
    const g = toGray(flat)
    for (const [x, y] of [[3, 3], [g.width - 4, 3], [3, g.height - 4], [g.width - 4, g.height - 4]]) expect(px(g, x, y)).toBeGreaterThan(200)
    // A plain scan (paper fills the frame) has no paper to find.
    expect(findPaper(makeRaster(400, 500, 4, 250))).toBeNull()
  })

  it('keeps a dark coloured header band as part of the page, while a shadow on the table is cut', () => {
    const W = 800
    const H = 1000
    const photo = makeRaster(W, H, 4, 255)
    let seed = 11
    const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)
    const corners = { tl: { x: 140, y: 110 }, tr: { x: 650, y: 150 }, br: { x: 700, y: 900 }, bl: { x: 90, y: 860 } }
    const quad = [corners.tl, corners.tr, corners.br, corners.bl]
    const inside = (x: number, y: number) => {
      for (let i = 0; i < 4; i++) {
        const a = quad[i]
        const b = quad[(i + 1) % 4]
        if ((b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x) < 0) return false
      }
      return true
    }
    // Distance below the paper's top edge, as a share of the left side's height.
    const below = (x: number, y: number) => y - (corners.tl.y + ((corners.tr.y - corners.tl.y) * (x - corners.tl.x)) / (corners.tr.x - corners.tl.x))
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const n = Math.round((rand() - 0.5) * 10)
        let c: number[]
        if (inside(x, y)) c = below(x, y) < 90 ? [12 + n, 82 + n, 76 + n] : [232 + n, 230 + n, 220 + n] // teal band, then paper
        else if (x > 660 && x < 760 && y > 300 && y < 980) c = [38 + n, 30 + n, 24 + n] // shadow: the table, darker
        else c = [70 + n, 55 + n, 44 + n] // brown table
        photo.data.set(c.map((v) => Math.max(0, Math.min(255, v))), (y * W + x) * 4)
      }
    }
    const found = findPaper(photo)
    expect(found).not.toBeNull()
    for (const k of ['tl', 'tr', 'br', 'bl'] as const) {
      expect(Math.abs(found![k].x - corners[k].x)).toBeLessThan(12)
      expect(Math.abs(found![k].y - corners[k].y)).toBeLessThan(12)
    }
  })

  it('finds the paper when a shadow cuts off one of its corners', () => {
    const W = 800
    const H = 1000
    const photo = makeRaster(W, H, 4, 60)
    for (let i = 0; i < W * H; i++) photo.data[i * 4 + 3] = 255
    // Paper turned about 6 degrees, a soft-edged shadow across its lower left corner (paper there darker than
    // the global threshold, still brighter than the background).
    const corners = { tl: { x: 120, y: 130 }, tr: { x: 660, y: 75 }, br: { x: 720, y: 900 }, bl: { x: 180, y: 955 } }
    const quad = [corners.tl, corners.tr, corners.br, corners.bl]
    const inside = (x: number, y: number) => quad.every((a, i) => {
      const b = quad[(i + 1) % 4]
      return (b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x) >= 0
    })
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const shade = Math.min(1, Math.max(0, (y - x - 380) / 60)) // 0 outside the shadow, 1 deep inside
        const v = inside(x, y) ? 235 - 135 * shade : 60 - 35 * shade
        photo.data.set([v, v, v - 5], (y * W + x) * 4)
      }
    }
    const found = findPaper(photo)
    expect(found).not.toBeNull()
    for (const k of ['tl', 'tr', 'br', 'bl'] as const) {
      expect(Math.abs(found![k].x - corners[k].x)).toBeLessThan(12)
      expect(Math.abs(found![k].y - corners[k].y)).toBeLessThan(12)
    }
  })

  it('keeps the sample photos and scans upright, the shadowed h11 photo included', async () => {
    const files = ['holdout/h11-glycines-fr-photo-cumul.png', 'holdout/h02-corniche-en-photo.jpg', 'holdout/h07-arz-en-photo-prevfirst.jpg', 'holdout/h09-nakhla-ar-photo-cumulative.jpg', 'tune/t08-zeitoun-fr-photo.png', 'tune/t13-zeitoun-fr-photo-tilted.jpg', 'tune/t15-qadisha-en-photo-amended.jpg']
    for (const f of files) {
      const img = await decodeImage(new Uint8Array(readFileSync(join(__dirname, '..', '..', 'samples', f))), f.endsWith('.png') ? 'image/png' : 'image/jpeg')
      const s = straighten(img)
      expect([f, s.rotation, s.perspective]).toEqual([f, 0, true])
      // Level after straightening: what is left of the skew is small.
      expect(Math.abs(estimateSkew(s.gray))).toBeLessThan(0.5)
    }
  }, 60_000)

  it('cuts a page into one piece per line, ignoring isolated specks', () => {
    const page = fakePage(600, 300)
    for (let y = 5; y < 295; y += 7) page.data[y * 600 + 20] = 120 // faint grain down the margin
    const boxes = cutLines(page, 16)
    expect(boxes.length).toBeGreaterThanOrEqual(5)
    for (const b of boxes) expect(b.y1 - b.y0).toBeLessThan(30)
    const mask = new Uint8Array(100 * 100)
    mask[50 * 100 + 50] = 1
    for (let x = 10; x < 40; x++) for (let y = 10; y < 25; y++) mask[y * 100 + x] = 1
    dropSpecks(mask, 100, 100, 16)
    expect(mask[50 * 100 + 50]).toBe(0)
    expect(mask[15 * 100 + 15]).toBe(1)
  })
})
