// A scan that comes with its own hidden text layer (scanner apps, office copiers) is read from its picture,
// not from the scanner's invisible OCR text; the same page with visible text over a picture stays a text page.
import { describe, expect, it } from 'vitest'
import { readPdfPages, type PdfPageContent } from '../../src/main/extract/pdf'

/** A one-page PDF: a picture covering the page, and 15 lines of text drawn with the given render mode. */
function scanPdf(renderMode: 0 | 3): Uint8Array {
  const W = 16
  const H = 20
  const pixels = Buffer.alloc(W * H * 3, 0xee)
  const lines = Array.from({ length: 15 }, (_, i) => `BT /F1 12 Tf ${renderMode} Tr 72 ${740 - i * 20} Td (Glucose fasting ${i + 1} mmol/L) Tj ET`)
  const content = `q 612 0 0 792 0 0 cm /Im1 Do Q\n${lines.join('\n')}\n`
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /XObject << /Im1 4 0 R >> /Font << /F1 5 0 R >> >> /Contents 6 0 R >>',
    null, // the picture, binary
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${Buffer.byteLength(content)} >>\nstream\n${content}endstream`
  ]
  const parts: Buffer[] = [Buffer.from('%PDF-1.4\n')]
  const offsets: number[] = []
  let at = parts[0].length
  objs.forEach((o, i) => {
    offsets.push(at)
    const body =
      o === null
        ? Buffer.concat([
            Buffer.from(`${i + 1} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${W} /Height ${H} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Length ${pixels.length} >>\nstream\n`),
            pixels,
            Buffer.from('\nendstream\nendobj\n')
          ])
        : Buffer.from(`${i + 1} 0 obj\n${o}\nendobj\n`)
    parts.push(body)
    at += body.length
  })
  const xref = `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((n) => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${at}\n%%EOF\n`
  parts.push(Buffer.from(xref))
  return new Uint8Array(Buffer.concat(parts))
}

async function kinds(bytes: Uint8Array): Promise<PdfPageContent['kind'][]> {
  const out: PdfPageContent['kind'][] = []
  await readPdfPages(bytes, { onPage: (c) => void out.push(c.kind) })
  return out
}

describe('scans with a hidden text layer', () => {
  it('reads the picture of a page whose text is invisible over a full-page picture', async () => {
    expect(await kinds(scanPdf(3))).toEqual(['image'])
  })
  it('keeps visible text over a picture as a text page', async () => {
    expect(await kinds(scanPdf(0))).toEqual(['text'])
  })
})
