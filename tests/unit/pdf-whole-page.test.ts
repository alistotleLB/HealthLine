// Audit A25: a page without usable text is read whole. Two half-page pictures, text drawn as shapes and one-colour
// masks all count; only a page with nothing to see on it is empty; a picture that cannot be decoded fails its page.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { readDocument } from '../../src/main/extract/scan'
import { readPdfPages, type PdfPageContent } from '../../src/main/extract/pdf'
import { crop, toGray, type Raster } from '../../src/main/extract/image/raster'

interface Pic {
  dict: string
  data: Buffer
}

/** A one-page PDF (612 x 792) with pictures /Im0, /Im1... and the given drawing. */
function onePage(content: string, pics: Pic[] = []): Uint8Array {
  const first = 6
  const objs: Buffer[] = [
    Buffer.from('<< /Type /Catalog /Pages 2 0 R >>'),
    Buffer.from('<< /Type /Pages /Kids [3 0 R] /Count 1 >>'),
    Buffer.from(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /XObject << ${pics.map((_, i) => `/Im${i} ${first + i} 0 R`).join(' ')} >> /Font << /F1 5 0 R >> >> /Contents 4 0 R >>`
    ),
    Buffer.from(`<< /Length ${Buffer.byteLength(content)} >>\nstream\n${content}\nendstream`),
    Buffer.from('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'),
    ...pics.map((p) => Buffer.concat([Buffer.from(`<< /Type /XObject /Subtype /Image ${p.dict} /Length ${p.data.length} >>\nstream\n`), p.data, Buffer.from('\nendstream')]))
  ]
  const parts: Buffer[] = [Buffer.from('%PDF-1.4\n')]
  const offsets: number[] = []
  let at = parts[0].length
  objs.forEach((o, i) => {
    offsets.push(at)
    const b = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`), o, Buffer.from('\nendobj\n')])
    parts.push(b)
    at += b.length
  })
  parts.push(
    Buffer.from(`xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((n) => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${at}\n%%EOF\n`)
  )
  return new Uint8Array(Buffer.concat(parts))
}

const flat = (w: number, h: number, v: number): Pic => ({ dict: `/Width ${w} /Height ${h} /ColorSpace /DeviceGray /BitsPerComponent 8`, data: Buffer.alloc(w * h, v) })

async function read(bytes: Uint8Array): Promise<PdfPageContent> {
  const out: PdfPageContent[] = []
  await readPdfPages(bytes, { onPage: (c) => void out.push(c) })
  expect(out).toHaveLength(1)
  return out[0]
}
/** Grey value at a place on the page, as fractions of its width and height from the top left. */
const at = (img: Raster, x: number, y: number): number => img.data[(Math.floor(y * img.height) * img.width + Math.floor(x * img.width)) * 4]
function image(c: PdfPageContent): Raster {
  expect(c.kind).toBe('image')
  return (c as { image: Raster }).image
}
/** A small round shape, about the size of a printed letter. */
const letter = (x: number, y: number): string => `${x} ${y} m ${x + 8} ${y} ${x + 8} ${y + 10} ${x} ${y + 10} c ${x - 4} ${y + 6} ${x - 4} ${y + 4} ${x} ${y} c f`

const HALVES = 'q 612 0 0 396 0 396 cm /Im0 Do Q q 612 0 0 396 0 0 cm /Im1 Do Q'

describe('a page without usable text is read whole (audit A25)', () => {
  it('keeps both halves of a page scanned as two pictures', async () => {
    const img = image(await read(onePage(HALVES, [flat(1224, 792, 60), flat(1224, 792, 180)])))
    expect(Math.abs(at(img, 0.5, 0.25) - 60)).toBeLessThan(6)
    expect(Math.abs(at(img, 0.5, 0.75) - 180)).toBeLessThan(6)
    // At the pictures' own sharpness (2 pixels a point).
    expect(Math.abs(img.height - 1650)).toBeLessThan(70)
  })

  it('keeps both halves when a page number is typed beside them', async () => {
    const img = image(await read(onePage(`${HALVES.replaceAll('396 0', '300 0')} BT /F1 10 Tf 280 20 Td (Page 1) Tj ET`, [flat(100, 50, 60), flat(100, 50, 180)])))
    expect(img.width).toBeGreaterThan(1000)
  })

  it('reads text drawn as shapes, with or without a typed word', async () => {
    const shapes = Array.from({ length: 60 }, (_, i) => letter(60 + (i % 20) * 20, 700 - Math.floor(i / 20) * 30)).join('\n')
    const c = await read(onePage(shapes))
    const img = image(c)
    expect(c).toMatchObject({ writing: true })
    expect(img.data.some((v, i) => i % 4 === 0 && v < 60)).toBe(true)
    expect((await read(onePage(`${shapes} BT /F1 10 Tf 280 20 Td (Page 1) Tj ET`))).kind).toBe('image')
  })

  it('reads a scan stored as a one-colour mask', async () => {
    const W = 64
    const mask: Pic = { dict: `/Width ${W} /Height ${W} /ImageMask true /BitsPerComponent 1`, data: Buffer.alloc((W / 8) * W, 0x0f) }
    const img = image(await read(onePage('0 g q 612 0 0 792 0 0 cm /Im0 Do Q', [mask])))
    const row = Array.from({ length: 200 }, (_, i) => at(img, i / 200, 0.5))
    expect(Math.min(...row)).toBeLessThan(60)
    expect(Math.max(...row)).toBeGreaterThan(200)
  })

  it('keeps an ordinary one-picture scan as its own pixels', async () => {
    const img = image(await read(onePage('q 612 0 0 792 0 0 cm /Im0 Do Q', [flat(16, 20, 200)])))
    expect([img.width, img.height]).toEqual([16, 20])
  })

  it('stays silent about a blank page, a white box included', async () => {
    expect((await read(onePage(' '))).kind).toBe('empty')
    expect((await read(onePage('1 g 0 0 612 792 re f'))).kind).toBe('empty')
    expect((await read(onePage('1 g 0 0 612 792 re f BT /F1 10 Tf 72 700 Td ( ) Tj ET'))).kind).toBe('empty')
  })

  it('keeps a short typed page with a small logo as text', async () => {
    expect((await read(onePage(`${letter(60, 740)} BT /F1 10 Tf 72 700 Td (Glucose 5.4 mmol/L) Tj ET`))).kind).toBe('text')
  })

  /** A picture of printed lines: short strokes, `n` lines from `top` (in pixels) on white. */
  const written = (w: number, h: number, n: number, top: number): Pic => {
    const p = flat(w, h, 255)
    for (let l = 0; l < n; l++) for (let y = top + l * 24; y < top + l * 24 + 10; y++) for (let x = 40; x < w - 40; x++) if (x % 8 < 4) p.data[y * w + x] = 20
    return p
  }
  const typed = (n: number): string => `BT /F1 10 Tf ${Array.from({ length: n }, (_, i) => `1 0 0 1 ${60 + (i % 3) * 180} ${760 - Math.floor(i / 3) * 14} Tm (Label${i}) Tj`).join(' ')} ET`

  it('reads the scanned table under a typed heading', async () => {
    const table = 'q 612 0 0 600 0 60 cm /Im0 Do Q'
    expect((await read(onePage(`${table} ${typed(13)}`, [written(612, 600, 12, 100)])))).toMatchObject({ kind: 'image', writing: true })
  })

  /** A typed heading: patient, dates and numbers, but no result. */
  const heading = ['Cedar Test Lab', 'Patient: Rami Haddad   Born: 12/03/1984', 'Collected: 04/11/2025 08:00   No. QR-25-04418', 'Tel: 961 1 234567', 'Phone: 01 234-567   Fax 01 234-568']
  const lines = (list: string[]): string => `BT /F1 10 Tf ${list.map((t, i) => `1 0 0 1 60 ${760 - i * 14} Tm (${t.replace(/[()]/g, '\\$&')}) Tj`).join(' ')} ET`

  it('reads a short scanned table under a typed heading (audit of 1.4.0, round 3)', async () => {
    for (const rows of [3, 2]) {
      // A picture 80 points high, a tenth of the page, with a header line and one or two results.
      const table = `q 612 0 0 80 0 480 cm /Im0 Do Q ${lines(heading)}`
      expect(await read(onePage(table, [written(612, 80, rows, 4)])), String(rows)).toMatchObject({ kind: 'image', writing: true })
    }
  })

  it('keeps the exact text of a page with typed results, or with only a logo or a stamp under its heading (round 3)', async () => {
    const small = `q 612 0 0 80 0 480 cm /Im0 Do Q`
    expect((await read(onePage(`${small} ${lines([...heading, 'Glucose 5.4 mmol/L 3.9 - 5.5'])}`, [written(612, 80, 3, 4)]))).kind).toBe('text')
    expect((await read(onePage(`${small} ${lines([...heading, 'Nitrite Negative'])}`, [written(612, 80, 3, 4)]))).kind).toBe('text')
    // A banner at the head of the page, and a stamp of one line in the middle.
    expect((await read(onePage(`q 612 0 0 90 0 700 cm /Im0 Do Q ${lines(heading)}`, [written(612, 90, 3, 4)]))).kind).toBe('text')
    expect((await read(onePage(`${small} ${lines(heading)}`, [written(612, 80, 1, 30)]))).kind).toBe('text')
  })

  it('keeps the exact text of a page printed over a letterhead or a watermark', async () => {
    const letterhead = written(612, 792, 3, 10)
    for (let y = 330; y < 470; y++) for (let x = 200; x < 400; x++) letterhead.data[y * 612 + x] = 120
    expect((await read(onePage(`q 612 0 0 792 0 0 cm /Im0 Do Q ${typed(60)}`, [letterhead]))).kind).toBe('text')
  })

  it('fails a page when one of its pictures cannot be decoded', async () => {
    const broken: Pic = { dict: '/Width 100 /Height 100 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode', data: Buffer.from('not a jpeg at all') }
    expect((await read(onePage(HALVES, [flat(100, 50, 60), broken]))).kind).toBe('failed')
    expect((await read(onePage('q 612 0 0 792 0 0 cm /Im0 Do Q', [broken]))).kind).toBe('failed')
  })
})

describe('reading a scan cut in two', () => {
  it('finds the words of both halves, as on the page in one piece', async () => {
    const whole = new Uint8Array(readFileSync(join(process.cwd(), 'samples', 'tune', 't03-qadisha-en-scan-si.pdf')))
    let scan: Raster | null = null
    await readPdfPages(whole, { pages: [1], onPage: (c) => void (scan = toGray(image(c))) })
    const g = scan as unknown as Raster
    const h = Math.floor(g.height / 2)
    const pic = (r: Raster): Pic => ({ dict: `/Width ${r.width} /Height ${r.height} /ColorSpace /DeviceGray /BitsPerComponent 8`, data: Buffer.from(r.data) })
    const cut = onePage(HALVES, [pic(crop(g, 0, 0, g.width, h)), pic(crop(g, 0, h, g.width, g.height - h))])
    const words = async (b: Uint8Array): Promise<string[]> => (await readDocument(b, 'application/pdf', { pages: [1] })).pages[0].items.map((i) => i.str).filter((s) => s.length > 2)
    const before = await words(whole)
    const after = new Set(await words(cut))
    expect(before.length).toBeGreaterThan(40)
    const kept = before.filter((w) => after.has(w)).length / before.length
    expect(kept).toBeGreaterThan(0.9)
  }, 120_000)
})
