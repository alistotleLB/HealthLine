// DEV ONLY. Writes small, real text PDFs of invented lab reports for the browser preview, and the
// source boxes of every printed row and field, so the page viewer can be checked without the app.
// Everything printed here is made up.
import type { ReviewField, SourceBox } from '../../../shared/types'

const PAGE_W = 595
const PAGE_H = 842

export interface FixtureRow {
  name: string
  value: string
  unit: string
  ref: string
  flag: string
}

export interface FixtureReport {
  lab: string
  address: string
  patientLine: string
  dateLine: string
  heading: [string, string, string, string, string]
  rows: FixtureRow[]
  comments?: string[] // printed on page 2 when present
}

export interface FixtureLayout {
  pages: Line[][]
  rows: { box: SourceBox; fields: Partial<Record<ReviewField, SourceBox>> }[]
}

interface Line {
  x: number
  y: number // baseline, PDF points from the bottom
  size: number
  bold: boolean
  text: string
}

const COLS = { test: 50, value: 250, unit: 318, ref: 400, labFlag: 515 } as const

/** Rough Helvetica width; boxes only need to cover the printed text. */
const textWidth = (text: string, size: number): number => text.length * size * 0.55

function box(page: number, x: number, baseline: number, w: number, size: number): SourceBox {
  const top = PAGE_H - (baseline + size + 3)
  return { page, x: (x - 4) / PAGE_W, y: top / PAGE_H, w: (w + 8) / PAGE_W, h: (size + 8) / PAGE_H }
}

export function layoutReport(r: FixtureReport): FixtureLayout {
  const p1: Line[] = [
    { x: 50, y: 790, size: 16, bold: true, text: r.lab },
    { x: 50, y: 772, size: 10, bold: false, text: r.address },
    { x: 50, y: 740, size: 10, bold: false, text: r.patientLine },
    { x: 50, y: 724, size: 10, bold: false, text: r.dateLine }
  ]
  const headY = 690
  const keys = ['test', 'value', 'unit', 'ref', 'labFlag'] as const
  keys.forEach((k, i) => p1.push({ x: COLS[k], y: headY, size: 9, bold: true, text: r.heading[i] }))
  const rows: FixtureLayout['rows'] = []
  r.rows.forEach((row, i) => {
    const y = headY - 26 - i * 24
    const size = 10
    const texts: Record<(typeof keys)[number], string> = { test: row.name, value: row.value, unit: row.unit, ref: row.ref, labFlag: row.flag }
    const fields: Partial<Record<ReviewField, SourceBox>> = {}
    for (const k of keys) {
      if (!texts[k]) continue
      p1.push({ x: COLS[k], y, size, bold: k === 'value', text: texts[k] })
      fields[k] = box(1, COLS[k], y, textWidth(texts[k], size), size)
    }
    rows.push({ box: box(1, 46, y, 520, size), fields })
  })
  const pages = [p1]
  if (r.comments?.length) {
    const p2: Line[] = [{ x: 50, y: 790, size: 12, bold: true, text: 'Comments' }]
    r.comments.forEach((c, i) => p2.push({ x: 50, y: 764 - i * 18, size: 10, bold: false, text: c }))
    pages.push(p2)
  }
  return { pages, rows }
}

// Latin-1 text only (WinAnsi covers é, è, µ, °). Other characters become '?'.
function pdfString(text: string): string {
  let out = ''
  for (const ch of text) {
    const code = ch.codePointAt(0)!
    const c = code === 0x2013 || code === 0x2212 ? '-' : code < 256 ? ch : '?'
    out += c === '\\' || c === '(' || c === ')' ? '\\' + c : c
  }
  return `(${out})`
}

/** Bytes of a valid PDF 1.4 file with the laid-out lines. */
export function pdfBytes(pages: Line[][]): ArrayBuffer {
  const objects: string[] = []
  const pageIds = pages.map((_, i) => 5 + i * 2)
  objects[1] = '<< /Type /Catalog /Pages 2 0 R >>'
  objects[2] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pages.length} >>`
  objects[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'
  objects[4] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>'
  pages.forEach((lines, i) => {
    const content = lines.map((l) => `BT /${l.bold ? 'F2' : 'F1'} ${l.size} Tf ${l.x} ${l.y} Td ${pdfString(l.text)} Tj ET`).join('\n')
    objects[pageIds[i]] =
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${pageIds[i] + 1} 0 R >>`
    objects[pageIds[i] + 1] = `<< /Length ${content.length} >>\nstream\n${content}\nendstream`
  })
  let out = '%PDF-1.4\n'
  const offsets: number[] = []
  for (let id = 1; id < objects.length; id++) {
    offsets[id] = out.length
    out += `${id} 0 obj\n${objects[id]}\nendobj\n`
  }
  const xref = out.length
  out += `xref\n0 ${objects.length}\n0000000000 65535 f \n`
  for (let id = 1; id < objects.length; id++) out += `${String(offsets[id]).padStart(10, '0')} 00000 n \n`
  out += `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  const bytes = new Uint8Array(out.length)
  for (let i = 0; i < out.length; i++) bytes[i] = out.charCodeAt(i) & 0xff
  return bytes.buffer
}
