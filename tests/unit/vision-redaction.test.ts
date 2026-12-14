// Redaction on the real tune scans and photos: after OCR, no word of the patient's name or birth date may be
// left unpainted on a page that would go to the AI model, in English, French and Arabic.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PNG } from 'pngjs'
import { describe, expect, it } from 'vitest'
import { redactionBoxes, type PatientIdentity } from '../../src/main/ai/vision'
import { prepareRowsImage, prepareSentImage } from '../../src/main/ai/vision-rows'
import { decodeImage, encodePng } from '../../src/main/extract/image/decode'
import { charHeight } from '../../src/main/extract/image/prepare'
import { rotateQuarter, toGray, type Raster } from '../../src/main/extract/image/raster'
import { wordsToItems } from '../../src/main/extract/ocr'
import type { PageReading } from '../../src/main/extract/page'
import { paddleOcrPage } from '../../src/main/extract/paddle'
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

// ---------------------------------------------------------------------------
// Blanking on every scanned or photographed sample (tune and holdout), and on the shadowed h11 photo turned
// sideways and left tilted: the image actually sent to the model (vision-rows prepareRowsImage) is read again by
// OCR and must show neither the patient's name nor birth date, and no result value from samples/truth (current or
// previous) may be painted over.

const SAMPLES = [
  'tune/t03-qadisha-en-scan-si.pdf',
  'tune/t06-sindyan-ar-photo-critical.jpg',
  'tune/t08-zeitoun-fr-photo.png',
  'tune/t11-qadisha-en-mixed.pdf',
  'tune/t12-hillside-en-photo-heic.heic',
  'tune/t13-zeitoun-fr-photo-tilted.jpg',
  'tune/t14-sindyan-ar-scan-arabic.pdf',
  'tune/t15-qadisha-en-photo-amended.jpg',
  'holdout/h02-corniche-en-photo.jpg',
  'holdout/h03-pins-fr-scan.pdf',
  'holdout/h04-tallet-ar-scan-si.pdf',
  'holdout/h05-tallet-ar-photo-family.png',
  'holdout/h07-arz-en-photo-prevfirst.jpg',
  'holdout/h08-mimosa-fr-scan-twocol.pdf',
  'holdout/h09-nakhla-ar-photo-cumulative.jpg',
  'holdout/h10-cedarvale-en-scan-unitcell.pdf',
  'holdout/h11-glycines-fr-photo-cumul.png',
  'holdout/h12-northgate-en-scan-panels.pdf'
]

interface Truth {
  pageCount: number
  patient: { name: string; nameAr?: string; printedName?: string; dob: string }
  rows: { page: number; label: string; value: string; current: boolean }[]
}

const truthOf = (f: string): Truth => {
  const id = f.split('/')[1].split('-')[0]
  const dir = join(process.cwd(), 'samples', 'truth')
  return JSON.parse(readFileSync(join(dir, readdirSync(dir).find((x) => x.startsWith(`${id}-`))!), 'utf8'))
}
const identityOf = (t: Truth): PatientIdentity => ({ names: [t.patient.name, t.patient.nameAr, t.patient.printedName].filter((n): n is string => !!n), birthDates: [t.patient.dob] })

const MONTHS = [
  ['jan', 'janv'], ['feb', 'fev', 'fév'], ['mar', 'mars'], ['apr', 'avr'], ['may', 'mai'], ['jun', 'juin'],
  ['jul', 'juil'], ['aug', 'aou', 'aoû'], ['sep', 'sept'], ['oct'], ['nov'], ['dec', 'déc']
]
/** The patient's name words and birth date as printed in any of the samples' styles. */
function personal(t: Truth): RegExp {
  const [y, m, d] = t.patient.dob.split('-')
  const names = t.patient.name.split(/\s+/).filter((w) => w.length >= 3)
  const sep = '\\s*[/.\\-]?\\s*'
  const month = `(?:0?${+m}|${MONTHS[+m - 1].join('|')})[a-zé]*\\.?`
  return new RegExp(`${names.join('|')}|0?${+d}${sep}${month}${sep}(?:${y}|${y.slice(2)}\\b)|${y}${sep}${m}${sep}${d}`, 'iu')
}

/** Painted share of each item's box, from a mask of the painted boxes. */
function painted(page: PageReading, boxes: ReturnType<typeof redactionBoxes>): (b: { x0: number; x1: number; top: number; bottom: number }) => number {
  const W = Math.ceil(page.width)
  const H = Math.ceil(page.height)
  const mask = new Uint8Array(W * H)
  for (const b of boxes) for (let y = Math.max(0, Math.floor(b.y0)); y < Math.min(H, Math.ceil(b.y1)); y++) mask.fill(1, y * W + Math.max(0, Math.floor(b.x0)), y * W + Math.min(W, Math.ceil(b.x1)))
  return (b) => {
    let n = 0
    let k = 0
    for (let y = Math.max(0, Math.floor(b.top)); y < Math.min(H, Math.ceil(b.bottom)); y++) for (let x = Math.max(0, Math.floor(b.x0)); x < Math.min(W, Math.ceil(b.x1)); x++) (n++, (k += mask[y * W + x]))
    return n ? k / n : 0
  }
}

/** OCR items printing a truth value as a word of their own (a flag such as ↑ or H after it allowed). */
function valueItems(page: PageReading, t: Truth): { key: string; box: { x0: number; x1: number; top: number; bottom: number } }[] {
  const out: { key: string; box: { x0: number; x1: number; top: number; bottom: number } }[] = []
  const words = (s: string) => s.split(/\s+/).map((w) => w.replace(/[↑↓*]+$/u, '').replace(/^(.*\d)[HL]$/, '$1'))
  for (const r of t.rows.filter((r) => t.pageCount === 1 || r.page === page.page)) {
    const v = r.value.replace(/\s+/g, '')
    for (const i of page.items) if (words(i.str).includes(v)) out.push({ key: `${r.label} ${r.current ? 'current' : 'previous'} ${r.value}`, box: i })
  }
  return out
}

async function sentWords(png: Uint8Array, page: PageReading, identity: PatientIdentity): Promise<string[]> {
  const sent = await prepareSentImage(png, page, identity)
  return pngWords(sent.png)
}

async function pngWords(png: Uint8Array): Promise<string[]> {
  return (await paddleOcrPage(toGray(await decodeImage(png, 'image/png')))).words.map((w) => w.text)
}

async function ocrReading(img: Raster): Promise<PageReading> {
  const gray = toGray(img)
  const ocr = await paddleOcrPage(gray, { charH: charHeight(gray) })
  return { page: 1, source: 'ocr', width: img.width, height: img.height, items: wordsToItems(ocr.words) }
}

describe('blanking on the scanned and photographed samples', () => {
  it('hides the name and birth date in the image sent and never paints over a result value', async () => {
    const leaks: string[] = []
    const hidden: string[] = []
    let personalSeen = 0
    let valuesSeen = 0
    const check = async (label: string, page: PageReading, png: Uint8Array, t: Truth, values = valueItems(page, t)) => {
      const id = identityOf(t)
      const re = personal(t)
      personalSeen += page.items.filter((i) => re.test(i.str)).length
      const sent = await sentWords(png, page, id)
      for (const w of sent) if (re.test(w)) leaks.push(`${label}: ${w}`)
      // The final check (stillPersonal) must not paint a value the first pass left readable (1.1.2).
      const before = await pngWords(prepareRowsImage(png, page, id).png)
      const count = (ws: string[], v: string) => ws.filter((w) => w.replace(/\s+/g, '').includes(v)).length
      for (const v of new Set(t.rows.filter((r) => t.pageCount === 1 || r.page === page.page).map((r) => r.value.replace(/\s+/g, ''))))
        if (count(sent, v) < count(before, v)) hidden.push(`${label}: value ${v} lost in the final check`)
      const share = painted(page, redactionBoxes(page, id))
      valuesSeen += values.length
      for (const v of values) if (share(v.box) > 0.1) hidden.push(`${label}: ${v.key}`)
    }
    let h11: { page: PageReading; img: Raster } | null = null
    for (const f of SAMPLES) {
      const t = truthOf(f)
      const doc = await readDocument(new Uint8Array(readFileSync(join(process.cwd(), 'samples', f))), mime(f))
      for (const p of doc.pages.filter((x) => x.source === 'ocr')) {
        const png = doc.images.get(p.page)!
        await check(`${f} p${p.page}`, p, png, t)
        if (f.includes('h11')) {
          const img = PNG.sync.read(Buffer.from(png))
          h11 = { page: p, img: { width: img.width, height: img.height, channels: 4, data: new Uint8Array(img.data) } }
        }
      }
    }
    // h11 turned sideways (as straightening left it before 0.3.x): the upright page's value boxes, turned with it.
    const t11 = truthOf('holdout/h11')
    const side = rotateQuarter(h11!.img, 1)
    const H = h11!.page.height
    const turned = valueItems(h11!.page, t11).map((v) => ({ key: v.key, box: { x0: H - v.box.bottom, x1: H - v.box.top, top: v.box.x0, bottom: v.box.x1 } }))
    await check('h11 sideways', await ocrReading(side), encodePng(side), t11, turned)
    // h11 as photographed: tilted about 6 degrees on a dark table, not straightened.
    const raw = await decodeImage(new Uint8Array(readFileSync(join(process.cwd(), 'samples', 'holdout', 'h11-glycines-fr-photo-cumul.png'))), 'image/png')
    await check('h11 tilted photo', await ocrReading(raw), encodePng(raw), t11)
    expect(personalSeen).toBeGreaterThan(40)
    expect(valuesSeen).toBeGreaterThan(200)
    expect(leaks).toEqual([])
    expect(hidden).toEqual([])
  }, 900_000)
})
