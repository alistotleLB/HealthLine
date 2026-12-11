// The AI vision reading of one straightened page image (Stage 2 cross-check of scans and photos).
// The model returns every printed text line as cells with boxes (0-1000); this file validates that strictly and
// turns it into a 'vision' PageReading in the image's pixel space, read later by the same table reader as OCR.
// Before sending, every line with the patient's name, birth date or a phone number found by OCR is painted white.
// The model only copies printed text: it never calculates, converts or corrects.
import { PNG } from 'pngjs'
import type { AiStatus } from '../../shared/types'
import type { PageReading, TextItem } from '../extract/page'
import { STANDIN_MODEL } from './providers'
import type { AiModelProvider } from './types'

export const VISION_SYSTEM_PROMPT = `You read one page of a medical laboratory report from an image, for a cross-check against another reader.
Return every line of printed text on the page, top to bottom. Split each line into cells wherever there is a visible gap or a column boundary (test name, value, unit, reference range and flag are separate cells).
For each cell give the text and its box [x0, y0, x1, y1], in units of 1/1000 of the image width (x) and height (y), origin top-left.
Copy the characters exactly as printed: keep decimal commas, signs such as < and >, spaces inside numbers, unit spellings such as µmol/L, flags such as H or L, and Arabic or French text as printed.
Never calculate, convert units, round, correct spelling or fill in anything that is not printed. If a character cannot be read, write ? for it.
White painted areas were hidden for privacy; ignore them.
Answer with JSON only, following the schema.`

export const VISION_OUTPUT_SCHEMA: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  required: ['lines'],
  properties: {
    lines: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['cells'],
        properties: {
          cells: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['text', 'box'],
              properties: {
                text: { type: 'string' },
                box: { type: 'array', items: { type: 'number' } }
              }
            }
          }
        }
      }
    }
  }
}

const MAX_LINES = 400
const MAX_CELLS = 60
const MAX_TEXT = 300

export const VISION_MESSAGES = {
  badAnswer: 'The AI reading of this page could not be used. Try again.',
  badImage: 'This page image could not be prepared for the AI check.'
} as const

/** A failed vision reading: the plain AI status to show. Never a partial reading. */
export class VisionError extends Error {
  constructor(readonly status: AiStatus) {
    super(status.state === 'ready' ? 'The AI check failed.' : status.message)
  }
}

export interface VisionOptions {
  provider: AiModelProvider
  /** Defaults to HEALTHLINE_AI_STANDIN=1 or the stand-in provider: a copy of the OCR items, no network. */
  standIn?: boolean
  signal?: AbortSignal
  /** The patient's known name and birth date: any line printing them is painted white before sending. */
  identity?: PatientIdentity
}

/** Reads one straightened page PNG with the AI model. Throws VisionError on any failure. */
export async function visionRead(png: Uint8Array, ocr: PageReading, opts: VisionOptions): Promise<PageReading> {
  const standIn = opts.standIn ?? (process.env.HEALTHLINE_AI_STANDIN === '1' || opts.provider.model === STANDIN_MODEL)
  if (standIn) return { ...ocr, source: 'vision', items: ocr.items.map((i) => ({ ...i })) }

  const st = await opts.provider.status()
  if (st.state !== 'ready') throw new VisionError(st)
  if (opts.signal?.aborted) throw new VisionError({ state: 'unavailable', message: 'The AI check was stopped.' })

  let redacted: Uint8Array
  try {
    redacted = redactPng(png, ocr, opts.identity)
  } catch {
    // Never send an unredacted page because redaction failed.
    throw new VisionError({ state: 'unavailable', message: VISION_MESSAGES.badImage })
  }
  const res = await opts.provider.generate({
    system: VISION_SYSTEM_PROMPT,
    user: 'Read every line of printed text on this page as cells with boxes.',
    input: { page: ocr.page },
    schema: VISION_OUTPUT_SCHEMA,
    images: [{ mediaType: 'image/png', data: Buffer.from(redacted).toString('base64') }],
    maxTokens: 32000
  })
  if (res.kind === 'failed') throw new VisionError(res.status)
  const lines = parseVisionJson(res.json)
  if (!lines) throw new VisionError({ state: 'unavailable', message: VISION_MESSAGES.badAnswer })
  return toPageReading(lines, ocr)
}

export interface VisionCell {
  text: string
  box: [number, number, number, number]
}

/** Strict check of the model's JSON. Any malformed part makes the whole answer unusable (null). */
export function parseVisionJson(json: unknown): VisionCell[][] | null {
  if (!json || typeof json !== 'object' || Array.isArray(json)) return null
  const keys = Object.keys(json)
  if (keys.length !== 1 || keys[0] !== 'lines') return null
  const lines = (json as { lines: unknown }).lines
  if (!Array.isArray(lines) || lines.length > MAX_LINES) return null
  const out: VisionCell[][] = []
  for (const line of lines) {
    if (!line || typeof line !== 'object' || Array.isArray(line)) return null
    if (Object.keys(line).some((k) => k !== 'cells')) return null
    const cells = (line as { cells: unknown }).cells
    if (!Array.isArray(cells) || cells.length > MAX_CELLS) return null
    const row: VisionCell[] = []
    for (const c of cells) {
      if (!c || typeof c !== 'object' || Array.isArray(c)) return null
      if (Object.keys(c).some((k) => k !== 'text' && k !== 'box')) return null
      const { text, box } = c as { text: unknown; box: unknown }
      if (typeof text !== 'string' || text.length > MAX_TEXT) return null
      if (!Array.isArray(box) || box.length !== 4) return null
      if (!box.every((n) => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 1000)) return null
      const [x0, y0, x1, y1] = box as number[]
      if (x1 <= x0 || y1 <= y0) return null
      if (text.trim() === '') continue // an empty cell carries nothing
      row.push({ text: text.trim(), box: [x0, y0, x1, y1] })
    }
    if (row.length) out.push(row)
  }
  return out
}

const ARABIC = /[؀-ۿݐ-ݿﭐ-﷿ﹰ-﻿]/

/** Model cells -> 'vision' PageReading in the straightened image's pixels (h = line height / 1.15 for the whole line). */
export function toPageReading(lines: VisionCell[][], ocr: PageReading): PageReading {
  const W = ocr.width
  const H = ocr.height
  const items: TextItem[] = []
  for (const cells of lines) {
    const top = Math.min(...cells.map((c) => c.box[1])) * (H / 1000)
    const bottom = Math.max(...cells.map((c) => c.box[3])) * (H / 1000)
    const h = (bottom - top) / 1.15
    for (const c of cells) {
      items.push({
        str: c.text,
        x0: (c.box[0] * W) / 1000,
        x1: (c.box[2] * W) / 1000,
        top: (c.box[1] * H) / 1000,
        bottom: (c.box[3] * H) / 1000,
        h,
        arabic: ARABIC.test(c.text)
      })
    }
  }
  return { page: ocr.page, source: 'vision', width: W, height: H, items, ...(ocr.image ? { image: { ...ocr.image } } : {}) }
}

// ---------------------------------------------------------------------------
// Redaction: every line that carries the patient's name, birth date or a phone number is painted white.
// Whole lines are painted (a name can sit before or after its label, and Arabic lines run right to left), plus
// the line under a label that stands alone. Lines repeating the known name or birth date are painted wherever
// they are on the page.

/** What is known about the patient: the profile's name and birth date, and what OCR read as printed. */
export interface PatientIdentity {
  names: string[]
  /** Birth dates as yyyy-mm-dd. */
  birthDates: string[]
}

/** Labels that are only ever personal details (on the line's text as joined left to right). */
const ALWAYS = [
  /date\s*of\s*birth/i,
  /\bd\.?\s*o\.?\s*b\b/i,
  /\bborn\b/i,
  /n[ée]e?\s*\(?e?\)?\s*le\b/i,
  /date\s*de\s*naissance/i,
  /\bpatient\b/i,
  /\bnom\s*(?:du\s*patient|et\s*pr[ée]nom)?\s*[:：.]/i,
  /^\s*(?:name|nom|pr[ée]nom)\b/i,
  // A title before a capitalised name at the start of a line: "M. Rami HADDAD", "Mrs Nour Haddad".
  /^\s*[Mm](?:r|rs|s|me|lle|iss)?\.?\s+\p{Lu}/u
]
/** Labels that could also be a table header ("Test name"), so they count only next to a colon. */
const WITH_COLON = /(?:\b(?:name|nom|pr[ée]nom|tel|t[ée]l|phone|mobile|portable)\b)\s*[:：]/i
/** Arabic labels, matched as words in any order (OCR joins right-to-left words in screen order). */
const ARABIC_LABELS: string[][] = [['المريض'], ['الاسم'], ['تاريخ', 'الميلاد'], ['تاريخ', 'الولادة'], ['الميلاد'], ['الولادة'], ['هاتف'], ['الهاتف']]
/** Words of a results-table header: the line under a label is never painted when it is the table header. */
const TABLE_WORDS = /\b(?:test|result|results|unit|units|range|flag|analyse|r[ée]sultat|unit[ée]s|valeurs|r[ée]f[ée]rence)\b|الفحص|النتيجة|الوحدة/giu

const TITLE_WORDS = new Set(['m', 'mr', 'mrs', 'ms', 'mme', 'mlle', 'miss', 'mx', 'dr', 'السيد', 'السيدة'])

function fold(s: string): string {
  return s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
}

function words(s: string): string[] {
  return fold(s)
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
}

/** Name words worth looking for: three letters or more, titles left out. */
function nameWords(identity: PatientIdentity | undefined): Set<string> {
  const out = new Set<string>()
  for (const n of identity?.names ?? []) for (const w of words(n)) if (w.length >= 3 && !TITLE_WORDS.has(w) && !/^\d+$/.test(w)) out.add(w)
  return out
}

/** Does the line print one of these birth dates, in any order of day, month and year? */
function hasBirthDate(text: string, dates: string[]): boolean {
  if (dates.length === 0) return false
  const want = dates
    .map((d) => /^(\d{4})-(\d{2})-(\d{2})/.exec(d))
    .filter((m): m is RegExpExecArray => m !== null)
    .map((m) => ({ y: Number(m[1]), m: Number(m[2]), d: Number(m[3]) }))
  const re = /(\d{1,4})\s*[/.\-]\s*(\d{1,2})\s*[/.\-]\s*(\d{2,4})/g
  for (const m of text.matchAll(re)) {
    const [a, b, c] = [Number(m[1]), Number(m[2]), Number(m[3])]
    for (const w of want) {
      const yy = (n: number) => n === w.y || (n < 100 && n === w.y % 100)
      if ((a === w.d && b === w.m && yy(c)) || (a === w.m && b === w.d && yy(c)) || (m[1].length === 4 && a === w.y && b === w.m && c === w.d)) return true
    }
  }
  return false
}

function isLabelLine(text: string): boolean {
  if (ALWAYS.some((re) => re.test(text)) || WITH_COLON.test(text)) return true
  const ws = new Set(text.split(/[\s:：.،]+/u).filter(Boolean))
  return ARABIC_LABELS.some((set) => set.every((w) => ws.has(w)))
}

interface OcrLine {
  items: TextItem[]
}

/** Groups OCR items into lines by vertical overlap. */
export function ocrLines(items: TextItem[]): OcrLine[] {
  const sorted = [...items].sort((a, b) => a.top - b.top || a.x0 - b.x0)
  const lines: { top: number; bottom: number; items: TextItem[] }[] = []
  for (const it of sorted) {
    const mid = (it.top + it.bottom) / 2
    const line = lines.find((l) => mid >= l.top && mid <= l.bottom)
    if (line) {
      line.items.push(it)
      line.top = Math.min(line.top, it.top)
      line.bottom = Math.max(line.bottom, it.bottom)
    } else lines.push({ top: it.top, bottom: it.bottom, items: [it] })
  }
  return lines.map((l) => ({ items: l.items.sort((a, b) => a.x0 - b.x0) }))
}

/** Boxes (image pixels) to paint white: every line with personal details, whole. */
export function redactionBoxes(ocr: PageReading, identity?: PatientIdentity): { x0: number; y0: number; x1: number; y1: number }[] {
  const lines = ocrLines(ocr.items)
  const names = nameWords(identity)
  const dates = identity?.birthDates ?? []
  const paint = new Set<number>()
  lines.forEach((line, li) => {
    const text = line.items.map((i) => i.str).join(' ')
    const lineWords = words(text)
    const known = lineWords.some((w) => names.has(w)) || hasBirthDate(text, dates)
    if (known) paint.add(li)
    if (!isLabelLine(text)) return
    paint.add(li)
    // A label with its value printed below it ("PATIENT NAME" over "Rami Haddad", "Patient ......"): the next line too.
    const next = lines[li + 1]
    if (!next || /\d/.test(text) || (known && lineWords.some((w) => names.has(w)))) return
    const nextText = next.items.map((i) => i.str).join(' ')
    if ((nextText.match(TABLE_WORDS) ?? []).length >= 2) return
    paint.add(li + 1)
  })
  const out: { x0: number; y0: number; x1: number; y1: number }[] = []
  for (const li of [...paint].sort((a, b) => a - b)) {
    const part = lines[li].items
    const pad = Math.max(2, Math.max(...part.map((i) => i.bottom - i.top)) * 0.25)
    out.push({
      x0: Math.max(0, Math.min(...part.map((i) => i.x0)) - pad),
      y0: Math.max(0, Math.min(...part.map((i) => i.top)) - pad),
      x1: Math.min(ocr.width, Math.max(...part.map((i) => i.x1)) + pad),
      y1: Math.min(ocr.height, Math.max(...part.map((i) => i.bottom)) + pad)
    })
  }
  return out
}

/** A copy of the PNG with the personal-detail lines painted white. Throws if the PNG cannot be read. */
export function redactPng(png: Uint8Array, ocr: PageReading, identity?: PatientIdentity): Uint8Array {
  const boxes = redactionBoxes(ocr, identity)
  if (boxes.length === 0) return png
  const img = PNG.sync.read(Buffer.from(png))
  // OCR boxes are in the straightened image's pixels; scale in case the stored PNG differs in size.
  const sx = img.width / (ocr.width || img.width)
  const sy = img.height / (ocr.height || img.height)
  for (const b of boxes) {
    const x0 = Math.max(0, Math.floor(b.x0 * sx))
    const x1 = Math.min(img.width, Math.ceil(b.x1 * sx))
    const y0 = Math.max(0, Math.floor(b.y0 * sy))
    const y1 = Math.min(img.height, Math.ceil(b.y1 * sy))
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const i = (y * img.width + x) * 4
        img.data[i] = 255
        img.data[i + 1] = 255
        img.data[i + 2] = 255
        img.data[i + 3] = 255
      }
    }
  }
  return new Uint8Array(PNG.sync.write(img))
}
