// The AI vision reading of one straightened page image (Stage 2 cross-check of scans and photos).
// The model returns every printed text line as cells with boxes (0-1000); this file validates that strictly and
// turns it into a 'vision' PageReading in the image's pixel space, read later by the same table reader as OCR.
// Before sending, every line with the patient's name, birth date or a phone number found by OCR is painted white.
// The model only copies printed text: it never calculates, converts or corrects.
import { PNG } from 'pngjs'
import { DATE_PATTERN } from '../../core/parse'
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
  // The same last check as the AI-first reading (A14): the image to send is read again by local OCR; anything
  // personal still visible is painted, or the page is not sent.
  redacted = await verifyPngBlanked(redacted, opts.identity)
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
// they are on the page. Every painted box is about one text line tall, also on a tilted or sideways page.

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
/** A phone number written in international form ("+961 3 123 456"): painted with or without a label. */
const PHONE = /(?:^|[\s(])\+\s?\d[\d\s().\-]{6,}\d/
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
  if (ALWAYS.some((re) => re.test(text)) || WITH_COLON.test(text) || PHONE.test(text)) return true
  const ws = new Set(text.split(/[\s:：.،]+/u).filter(Boolean))
  return ARABIC_LABELS.some((set) => set.every((w) => ws.has(w)))
}

interface OcrLine {
  items: TextItem[]
  /** The line's words printed together (see phrases), left to right. */
  phrases: TextItem[][]
}

const mid = (i: TextItem) => (i.top + i.bottom) / 2
const height = (i: TextItem) => i.bottom - i.top

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b)
  return s.length ? s[Math.floor(s.length / 2)] : 0
}

/**
 * Slope (dy/dx) of the text lines, from the items' centres: the slope within +-10 degrees at which they pile up
 * most sharply (items weighted by width, soft bins a third of a line high). Level unless a slope is clearly better.
 */
export function lineSlope(items: TextItem[]): number {
  if (items.length < 4) return 0
  const bin = Math.max(1, median(items.map(height)) / 3)
  const score = (t: number) => {
    const hist = new Map<number, number>()
    for (const it of items) {
      const v = (mid(it) - ((it.x0 + it.x1) / 2) * t) / bin
      const k = Math.floor(v)
      const f = v - k
      const w = Math.max(1, it.x1 - it.x0)
      hist.set(k, (hist.get(k) ?? 0) + w * (1 - f))
      hist.set(k + 1, (hist.get(k + 1) ?? 0) + w * f)
    }
    let s = 0
    for (const n of hist.values()) s += n * n
    return s
  }
  const level = score(0)
  let best = 0
  let bestScore = level
  for (let deg = -10; deg <= 10 + 1e-9; deg += 0.25) {
    const t = Math.tan((deg * Math.PI) / 180)
    const s = score(t)
    if (s > bestScore) {
      bestScore = s
      best = t
    }
  }
  return bestScore > 1.05 * level ? best : 0
}

/**
 * Words printed together: neighbours on the same text line (they overlap by most of their height) with a gap of
 * at most one and a half line heights. Table cells stay apart; "Né(e) le 12/03/1984" stays whole.
 */
function phrases(items: TextItem[]): TextItem[][] {
  const sorted = [...items].sort((a, b) => a.x0 - b.x0)
  const parent = sorted.map((_, i) => i)
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])))
  for (let i = 0; i < sorted.length; i++) {
    const a = sorted[i]
    for (let j = i + 1; j < sorted.length; j++) {
      const b = sorted[j]
      const hh = Math.max(height(a), height(b))
      if (b.x0 - a.x1 > 1.5 * hh) {
        if (b.x0 - a.x0 > 50 * hh) break
        continue
      }
      const overlap = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)
      if (overlap >= 0.6 * Math.min(height(a), height(b))) parent[find(j)] = find(i)
    }
  }
  const groups = new Map<number, TextItem[]>()
  sorted.forEach((it, i) => {
    const r = find(i)
    groups.set(r, [...(groups.get(r) ?? []), it])
  })
  return [...groups.values()]
}

/**
 * Groups OCR items into lines, tolerant of a tilted page: words printed together form phrases; a phrase's centre is
 * measured along the page's line slope, and it joins the line whose first phrase's centre is within half a line
 * height. The band never grows, so one "line" cannot chain down through the rows of a table. Lines top to bottom,
 * items and phrases left to right.
 */
export function ocrLines(items: TextItem[]): OcrLine[] {
  const t = lineSlope(items)
  const at = (p: TextItem[]) => p.reduce((s, i) => s + mid(i) - ((i.x0 + i.x1) / 2) * t, 0) / p.length
  const ps = phrases(items).map((p) => ({ c: at(p), h: Math.max(...p.map(height)), items: p }))
  ps.sort((a, b) => a.c - b.c || a.items[0].x0 - b.items[0].x0)
  const lines: { c: number; h: number; phrases: TextItem[][] }[] = []
  for (const p of ps) {
    let line: (typeof lines)[number] | undefined
    for (let k = lines.length - 1; k >= 0 && k >= lines.length - 8; k--) {
      const l = lines[k]
      if (Math.abs(p.c - l.c) <= 0.5 * Math.max(l.h, p.h) && (!line || Math.abs(p.c - l.c) < Math.abs(p.c - line.c))) line = l
    }
    if (line) line.phrases.push(p.items)
    else lines.push({ c: p.c, h: p.h, phrases: [p.items] })
  }
  return lines
    .sort((a, b) => a.c - b.c)
    .map((l) => ({ items: l.phrases.flat().sort((a, b) => a.x0 - b.x0), phrases: l.phrases.sort((a, b) => a[0].x0 - b[0].x0) }))
}

type Box = { x0: number; y0: number; x1: number; y1: number }

/**
 * The white boxes over one line, each about one text line tall. A level line is one box from its first to its
 * last item. On a tilted line the items are taken in runs that stay within one and a half line heights, and the
 * gaps between runs are filled with narrow steps that follow the slope, so no box reaches into the rows above
 * or below.
 */
function lineBoxes(items: TextItem[], pad: number, W: number, H: number): Box[] {
  const hMax = Math.max(...items.map(height))
  const limit = 1.5 * hMax
  const out: Box[] = []
  const push = (x0: number, y0: number, x1: number, y1: number) =>
    out.push({ x0: Math.max(0, x0 - pad), y0: Math.max(0, y0 - pad), x1: Math.min(W, x1 + pad), y1: Math.min(H, y1 + pad) })
  const runs: TextItem[][] = []
  for (const it of items) {
    const run = runs[runs.length - 1]
    if (run && Math.max(it.bottom, ...run.map((i) => i.bottom)) - Math.min(it.top, ...run.map((i) => i.top)) <= limit) run.push(it)
    else runs.push([it])
  }
  runs.forEach((run, k) => {
    push(Math.min(...run.map((i) => i.x0)), Math.min(...run.map((i) => i.top)), Math.max(...run.map((i) => i.x1)), Math.max(...run.map((i) => i.bottom)))
    const next = runs[k + 1]
    if (!next) return
    // Fill the gap to the next run in steps, each drifting at most a quarter of a line.
    const a = run[run.length - 1]
    const b = next[0]
    const gx0 = Math.max(...run.map((i) => i.x1))
    const gx1 = Math.min(...next.map((i) => i.x0))
    if (gx1 <= gx0) return
    const steps = Math.max(1, Math.ceil(Math.max(Math.abs(b.top - a.top), Math.abs(b.bottom - a.bottom)) / (0.25 * hMax)))
    for (let s = 0; s < steps; s++) {
      const f0 = s / steps
      const f1 = (s + 1) / steps
      const top = Math.min(a.top + (b.top - a.top) * f0, a.top + (b.top - a.top) * f1)
      const bottom = Math.max(a.bottom + (b.bottom - a.bottom) * f0, a.bottom + (b.bottom - a.bottom) * f1)
      push(gx0 + (gx1 - gx0) * f0, top, gx0 + (gx1 - gx0) * f1, bottom)
    }
  })
  return out
}

/**
 * Boxes (image pixels) to paint white: every line with personal details, whole. Each box is about one text line
 * tall; a box that would still cover the centre of a word of a line left unpainted (OCR boxes that overlap) is
 * replaced by the painted line's own word boxes, so blanking never spreads over the results table.
 */
export function redactionBoxes(ocr: PageReading, identity?: PatientIdentity): Box[] {
  // A page still sideways: its words stand up and down. Lines are then worked out with x and y swapped, so a
  // painted line is a narrow upright strip, not a band across the whole page.
  if (!uprightText(ocr.items)) {
    const swap = (i: TextItem): TextItem => ({ ...i, x0: i.top, x1: i.bottom, top: i.x0, bottom: i.x1, h: (i.x1 - i.x0) / 1.15 })
    const boxes = paintBoxes({ ...ocr, width: ocr.height, height: ocr.width, items: ocr.items.map(swap) }, identity)
    return boxes.map((b) => ({ x0: b.y0, x1: b.y1, y0: b.x0, y1: b.x1 }))
  }
  return paintBoxes(ocr, identity)
}

/** Most words of three or more letters or digits are wider than tall (text runs across the page). */
function uprightText(items: TextItem[]): boolean {
  const long = items.filter((i) => (i.str.match(/[\p{L}\p{N}]/gu) ?? []).length >= 3)
  if (long.length < 5) return true
  return long.filter((i) => i.bottom - i.top > 1.5 * (i.x1 - i.x0)).length < 0.6 * long.length
}

function paintBoxes(ocr: PageReading, identity?: PatientIdentity): Box[] {
  const lines = ocrLines(ocr.items)
  const names = nameWords(identity)
  const dates = identity?.birthDates ?? []
  const paint = new Set<number>()
  lines.forEach((line, li) => {
    const text = line.items.map((i) => i.str).join(' ')
    const lineWords = words(text)
    const known = lineWords.some((w) => names.has(w)) || hasBirthDate(text, dates)
    if (known) paint.add(li)
    // A label can also start a phrase in the middle of the line ("Dossier n° ...    M. Rami HADDAD").
    if (!isLabelLine(text) && !(line.phrases.length > 1 && line.phrases.some((p) => isLabelLine(p.map((i) => i.str).join(' '))))) return
    paint.add(li)
    // A label with its value printed below it ("PATIENT NAME" over "Rami Haddad", "Patient ......"): the next line too.
    const next = lines[li + 1]
    if (!next || /\d/.test(text) || (known && lineWords.some((w) => names.has(w)))) return
    const nextText = next.items.map((i) => i.str).join(' ')
    if ((nextText.match(TABLE_WORDS) ?? []).length >= 2) return
    paint.add(li + 1)
  })
  // A painted line printing the patient beside the report's own dates in separate columns ("CLIENT Rami Haddad
  // ... OBTAINED Nov 20, 2026 09:12"): a column that only prints a date that is not a birth date stays visible.
  const spared = new Set<TextItem>()
  for (const li of paint) for (const p of lines[li].phrases) if (lines[li].phrases.length > 1 && reportDatePhrase(p, lines[li].phrases, names, dates)) p.forEach((i) => spared.add(i))
  const kept = [...lines.filter((_, li) => !paint.has(li)).flatMap((l) => l.items), ...spared]
  const out: Box[] = []
  // Runs of a painted line's words between spared columns are painted one by one.
  const runs = [...paint].sort((a, b) => a - b).flatMap((li) => {
    const rs: TextItem[][] = [[]]
    for (const i of lines[li].items) {
      if (spared.has(i)) rs.push([])
      else rs[rs.length - 1].push(i)
    }
    return rs.filter((r) => r.length > 0)
  })
  for (const part of runs) {
    const pad = Math.max(2, Math.max(...part.map(height)) * 0.25)
    for (const b of lineBoxes(part, pad, ocr.width, ocr.height)) {
      const hits = kept.some((i) => {
        const x = (i.x0 + i.x1) / 2
        const y = mid(i)
        return x > b.x0 && x < b.x1 && y > b.y0 && y < b.y1
      })
      if (!hits) {
        out.push(b)
        continue
      }
      // Guard: only the painted line's own words inside this box.
      for (const i of part) {
        if (i.x1 < b.x0 || i.x0 > b.x1) continue
        out.push({ x0: Math.max(0, i.x0 - pad), y0: Math.max(0, i.top - pad), x1: Math.min(ocr.width, i.x1 + pad), y1: Math.min(ocr.height, i.bottom + pad) })
      }
    }
  }
  return out
}

/**
 * A column of a painted line that prints only a report date ("OBTAINED Nov 20, 2026 09:12"): a date, no name word,
 * no birth date or birth year, no personal label, and not the value of a label printed just before it.
 */
function reportDatePhrase(p: TextItem[], all: TextItem[][], names: Set<string>, birthDates: string[]): boolean {
  // Without the patient's birth date a date cannot be told from it: nothing is spared.
  if (birthDates.length === 0) return false
  const text = p.map((i) => i.str).join(' ')
  if (!DATE_PATTERN.test(text) || isLabelLine(text) || hasBirthDate(text, birthDates)) return false
  if (words(text).some((w) => names.has(w))) return false
  const years = birthDates.map((d) => d.slice(0, 4)).filter((y) => /^\d{4}$/.test(y))
  if (years.some((y) => text.includes(y))) return false
  const k = all.indexOf(p)
  if (k > 0) {
    const before = all[k - 1].map((i) => i.str).join(' ')
    if (isLabelLine(before) && !/\p{N}/u.test(before) && words(before).every((w) => !names.has(w))) return false
  }
  return true
}

/**
 * Words of an OCR reading that print the patient's name, or sit on a line printing the birth date: the check of
 * the image actually sent (verifyPngBlanked). Empty when nothing personal is visible.
 */
export function personalItems(items: TextItem[], identity?: PatientIdentity): TextItem[] {
  const names = nameWords(identity)
  const dates = identity?.birthDates ?? []
  const out = new Set<TextItem>()
  for (const i of items) if (words(i.str).some((w) => names.has(w))) out.add(i)
  for (const line of ocrLines(items)) {
    if (!hasBirthDate(line.items.map((i) => i.str).join(' '), dates)) continue
    for (const i of line.items) if (/\d/.test(i.str)) out.add(i)
  }
  return [...out]
}

/**
 * What a fresh reading of the image to send still shows that is personal: every word printing the patient's name or
 * on a line with the birth date, and every line the first pass would paint (personal labels such as "Patient",
 * "Date of birth", "Tel:", the value printed under such a label, a phone number). The same rules as the first pass,
 * so a line it missed (a different OCR reading, a scaled image) is still caught (Sol review, 1.1.2).
 */
export function stillPersonal(reading: { width: number; height: number; items: TextItem[] }, identity?: PatientIdentity): Box[] {
  const words = personalItems(reading.items, identity).map((i) => {
    const pad = Math.max(2, 0.3 * (i.bottom - i.top))
    return { x0: i.x0 - pad, y0: i.top - pad, x1: i.x1 + pad, y1: i.bottom + pad }
  })
  const lines = redactionBoxes({ page: 1, source: 'ocr', width: reading.width, height: reading.height, items: reading.items }, identity)
  return [...words, ...lines]
}

/**
 * The last guard before a page leaves the computer, for both AI readings (visionRead here and vision-rows.ts): the
 * exact PNG to send is read again by local OCR, and anything personal still visible (stillPersonal: the name, the
 * birth date, a personal label line, a phone number) is painted white; checked again after painting. Runs even
 * when the profile has no name or birth date, since labels and phone numbers need neither. Throws VisionError when
 * it cannot be read or made clean, so the page is never sent.
 */
export async function verifyPngBlanked(png: Uint8Array, identity: PatientIdentity | undefined): Promise<Uint8Array> {
  const [{ paddleOcrPage }, { decodeImage }, { wordsToItems }] = await Promise.all([import('../extract/paddle'), import('../extract/image/decode'), import('../extract/ocr')])
  for (let round = 0; round < 3; round++) {
    let left: Box[]
    try {
      const raster = await decodeImage(png, 'image/png')
      left = stillPersonal({ width: raster.width, height: raster.height, items: wordsToItems((await paddleOcrPage(raster)).words) }, identity)
    } catch {
      throw new VisionError({ state: 'unavailable', message: VISION_MESSAGES.badImage })
    }
    if (left.length === 0) return png
    if (round === 2) break
    png = paintPng(png, left)
  }
  throw new VisionError({ state: 'unavailable', message: VISION_MESSAGES.badImage })
}

/** A copy of the PNG with these boxes (pixels of the PNG) painted white. */
export function paintPng(png: Uint8Array, boxes: { x0: number; y0: number; x1: number; y1: number }[]): Uint8Array {
  if (boxes.length === 0) return png
  const img = PNG.sync.read(Buffer.from(png))
  for (const b of boxes) {
    for (let y = Math.max(0, Math.floor(b.y0)); y < Math.min(img.height, Math.ceil(b.y1)); y++) {
      for (let x = Math.max(0, Math.floor(b.x0)); x < Math.min(img.width, Math.ceil(b.x1)); x++) img.data.fill(255, (y * img.width + x) * 4, (y * img.width + x) * 4 + 4)
    }
  }
  return new Uint8Array(PNG.sync.write(img))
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
