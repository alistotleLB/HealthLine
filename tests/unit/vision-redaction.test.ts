// Redaction on the real tune scans and photos: after OCR, no word of the patient's name or birth date may be
// left unpainted on a page that would go to the AI model, in English, French and Arabic.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { redactionBoxes, type PatientIdentity } from '../../src/main/ai/vision'
import type { PageReading } from '../../src/main/extract/page'
import { readDocument } from '../../src/main/extract/scan'

const SCANS = [
  't03-qadisha-en-scan-si.pdf',
  't06-sindyan-ar-photo-critical.jpg',
  't08-zeitoun-fr-photo.png',
  't11-qadisha-en-mixed.pdf',
  't12-hillside-en-photo-heic.heic',
  't13-zeitoun-fr-photo-tilted.jpg',
  't14-sindyan-ar-scan-arabic.pdf',
  't15-qadisha-en-photo-amended.jpg'
]
const mime = (f: string) => (f.endsWith('.pdf') ? 'application/pdf' : f.endsWith('.png') ? 'image/png' : f.endsWith('.heic') ? 'image/heic' : 'image/jpeg') as never
const IDENTITY: PatientIdentity = { names: ['Rami Haddad'], birthDates: ['1984-03-12'] }
const PERSONAL = /rami|haddad|رامي|حداد|12\/03\/1984/i

function unpainted(page: PageReading, identity?: PatientIdentity): string[] {
  const boxes = redactionBoxes(page, identity)
  return page.items
    .filter((i) => PERSONAL.test(i.str))
    .filter((i) => {
      const x = (i.x0 + i.x1) / 2
      const y = (i.top + i.bottom) / 2
      return !boxes.some((b) => x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1)
    })
    .map((i) => i.str)
}

describe('redaction of the tune scans and photos', () => {
  it('leaves no word of the name or birth date unpainted, with and without the known identity', async () => {
    const left: string[] = []
    let checked = 0
    for (const f of SCANS) {
      const doc = await readDocument(new Uint8Array(readFileSync(join(process.cwd(), 'samples', 'tune', f))), mime(f))
      for (const p of doc.pages.filter((x) => x.source === 'ocr')) {
        checked += p.items.filter((i) => PERSONAL.test(i.str)).length
        for (const s of unpainted(p, IDENTITY)) left.push(`${f} p${p.page} (known identity): ${s}`)
        for (const s of unpainted(p)) left.push(`${f} p${p.page} (labels only): ${s}`)
      }
    }
    expect(checked).toBeGreaterThan(10)
    expect(left).toEqual([])
  }, 300_000)
})
