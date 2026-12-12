// AI-first reading of one straightened page image as result rows: the main reading of scans and photos (N-018,
// services/airead.ts). The page is redacted exactly as for the vision cross-check (vision.ts), scaled
// to the size the model reads at, and the model returns one JSON row per printed result with boxes.
// The model only copies printed text: no arithmetic, unit conversion or correction. Numbers are parsed here,
// by src/core/parse, from the printed text the model copied.
import { PNG } from 'pngjs'
import { parseNumber, parseRange, isQualitativeWord, stripRangeBrackets, type NumberOptions } from '../../core/parse'
import { encodePng } from '../extract/image/decode'
import { resize, type Raster } from '../extract/image/raster'
import type { PageReading } from '../extract/page'
import type { ExtractedRow } from '../extract/types'
import { readReport } from '../extract/index'
import { STANDIN_MODEL } from './providers'
import { VisionError, VISION_MESSAGES, paintPng, personalItems, redactPng, type PatientIdentity, type VisionOptions } from './vision'

export const ROWS_SYSTEM_PROMPT = `You read one page of a medical laboratory report from an image and list its test results.
Return one entry per printed result value, top to bottom, for every results table on the page:
- section: the section or panel heading printed above the row, exactly as printed, or null.
- label: the test name exactly as printed. If a second-language name is printed with it, put that one in label_alt, otherwise null.
- value: the result itself exactly as printed: the number with any sign such as < or >, or the word result (e.g. Negative). Not the unit, not the flag.
- unit: the unit exactly as printed, even when it is printed in the same cell as the value, or null.
- reference: the reference range text exactly as printed, brackets included, or null.
- flag: the abnormal marker printed for this value exactly as printed (H, L, *, an arrow, or words such as "Above range"), or null.
- column: "current" for this report's result. When the page also prints earlier results in their own column, give each earlier value as a separate entry with column "previous", the same label, section and unit, reference null, and previous_date set to the date printed in that column's header exactly as printed. previous_date is null for current entries.
- row_box: [x0, y0, x1, y1] in pixels of this image, origin top-left, around the whole printed row.
- value_box: [x0, y0, x1, y1] in pixels of this image around the printed value only.
Copy the characters exactly as printed: keep decimal commas, spaces inside numbers, unit spellings such as µmol/L, and French or English words as printed.
Never calculate, convert units, round, correct spelling or fill in anything that is not printed. If a character cannot be read, write ? for it.
Leave patient details, report dates, comments and signatures out of rows. White painted areas were hidden for privacy; ignore them.
Also give the report's details in details, each exactly as printed on this page, or null when this page does not print it:
- lab_name: the name of the laboratory that issued the report, as printed in its heading. Not its address, and not a doctor or clinic that requested the tests.
- collected: the date the sample was collected (labels such as Collected, Sampled, Drawn, Obtained, Date of collection, Prélevé le, Prélèvement du, Échantillon recueilli le), with the time when one is printed with it. Only the date and time, without the label.
- reported: the date the report was issued or validated (labels such as Reported, Report date, Issued, Validated, Édité le, Compte rendu du), with the time when one is printed with it. Only the date and time, without the label.
Copy dates character for character: never reorder day and month, spell out a month, change the format or work a date out. Never give a date from a column of earlier results, a birth date or a received date.
Answer with JSON only, following the schema.`

const NULLABLE = { type: ['string', 'null'] }
const BOX = { type: 'array', items: { type: 'number' } }

export const ROWS_OUTPUT_SCHEMA: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  required: ['rows', 'details'],
  properties: {
    details: {
      type: 'object',
      additionalProperties: false,
      required: ['lab_name', 'collected', 'reported'],
      properties: { lab_name: NULLABLE, collected: NULLABLE, reported: NULLABLE }
    },
    rows: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['section', 'label', 'label_alt', 'value', 'unit', 'reference', 'flag', 'column', 'previous_date', 'row_box', 'value_box'],
        properties: {
          section: NULLABLE,
          label: { type: 'string' },
          label_alt: NULLABLE,
          value: { type: 'string' },
          unit: NULLABLE,
          reference: NULLABLE,
          flag: NULLABLE,
          column: { type: 'string', enum: ['current', 'previous'] },
          previous_date: NULLABLE,
          row_box: BOX,
          value_box: BOX
        }
      }
    }
  }
}

const ROW_KEYS = ['section', 'label', 'label_alt', 'value', 'unit', 'reference', 'flag', 'column', 'previous_date', 'row_box', 'value_box'] as const
const MAX_ROWS = 300
const MAX_TEXT = 200

/** One row as the model printed it. Boxes are 0-1000 of the page width (x) and height (y), origin top-left. */
export interface VisionRow {
  section: string | null
  label: string
  labelAlt: string | null
  value: string
  unit: string | null
  reference: string | null
  flag: string | null
  column: 'current' | 'previous'
  previousDate: string | null
  rowBox: [number, number, number, number]
  valueBox: [number, number, number, number]
}

/** The report details printed on the page, exactly as printed (services/airead.ts mergeDetails settles them). */
export interface VisionDetails {
  labName: string | null
  collected: string | null
  reported: string | null
}

export const NO_DETAILS: VisionDetails = { labName: null, collected: null, reported: null }

export interface VisionRowsResult {
  page: number
  rows: VisionRow[]
  details: VisionDetails
  model: string
  /** The image actually sent (redacted and scaled), for checks; null for the stand-in. */
  sent: { png: Uint8Array; width: number; height: number } | null
}

// ---------------------------------------------------------------------------
// The image the model reads. Claude 4.7 and later read images up to 2576 px on the long side and 4784 visual
// tokens (ceil(w/28) * ceil(h/28)); a larger image is scaled down by the API. Scaling it here first means the
// pixel boxes the model returns are in the image we hold (claude-api skill, vision coordinates).
const MAX_EDGE = 2576
const MAX_VISUAL_TOKENS = 4784

/** The size the model reads a w x h image at (the API's own resize rule, ported). */
export function sentImageSize(width: number, height: number): { width: number; height: number } {
  const fits = (w: number, h: number) => Math.ceil(w / 28) * 28 <= MAX_EDGE && Math.ceil(h / 28) * 28 <= MAX_EDGE && Math.ceil(w / 28) * Math.ceil(h / 28) <= MAX_VISUAL_TOKENS
  if (fits(width, height)) return { width, height }
  if (height > width) {
    const r = sentImageSize(height, width)
    return { width: r.height, height: r.width }
  }
  const aspect = width / height
  let lo = 1
  let hi = width
  while (lo + 1 < hi) {
    const mid = Math.floor((lo + hi) / 2)
    if (fits(mid, Math.max(roundHalfEven(mid / aspect), 1))) lo = mid
    else hi = mid
  }
  return { width: lo, height: Math.max(roundHalfEven(lo / aspect), 1) }
}

function roundHalfEven(x: number): number {
  const f = Math.floor(x)
  const d = x - f
  if (d > 0.5) return f + 1
  if (d < 0.5) return f
  return f % 2 === 0 ? f : f + 1
}

/** Redacts the page (whole personal-detail lines painted white) and scales it to the size the model reads. */
export function prepareRowsImage(png: Uint8Array, ocr: PageReading, identity: VisionOptions['identity']): { png: Uint8Array; width: number; height: number } {
  const redacted = redactPng(png, ocr, identity)
  const img = PNG.sync.read(Buffer.from(redacted))
  const raster: Raster = { width: img.width, height: img.height, channels: 4, data: new Uint8Array(img.data.buffer, img.data.byteOffset, img.data.byteLength) }
  const size = sentImageSize(img.width, img.height)
  if (size.width === img.width && size.height === img.height) return { png: redacted, width: img.width, height: img.height }
  // Area averaging: a white painted area stays white.
  return { png: encodePng(resize(raster, size.width, size.height)), width: size.width, height: size.height }
}

/**
 * The last guard before a page leaves the computer: the exact image to send is read again by local OCR, and any
 * word still printing the patient's name or birth date (a line the first reading missed, e.g. Latin text on a
 * page read as Arabic) is painted white; checked again after painting. Throws VisionError when it cannot be
 * made clean, so the page is never sent.
 */
export async function verifyBlanked(sent: { png: Uint8Array; width: number; height: number }, identity: PatientIdentity | undefined): Promise<{ png: Uint8Array; width: number; height: number }> {
  if (!identity || (identity.names.length === 0 && identity.birthDates.length === 0)) return sent
  const [{ paddleOcrPage }, { decodeImage }, { wordsToItems }] = await Promise.all([import('../extract/paddle'), import('../extract/image/decode'), import('../extract/ocr')])
  let png = sent.png
  for (let round = 0; round < 3; round++) {
    let left
    try {
      left = personalItems(wordsToItems((await paddleOcrPage(await decodeImage(png, 'image/png'))).words), identity)
    } catch {
      throw new VisionError({ state: 'unavailable', message: VISION_MESSAGES.badImage })
    }
    if (left.length === 0) return { ...sent, png }
    if (round === 2) break
    png = paintPng(
      png,
      left.map((i) => {
        const pad = Math.max(2, 0.3 * (i.bottom - i.top))
        return { x0: i.x0 - pad, y0: i.top - pad, x1: i.x1 + pad, y1: i.bottom + pad }
      })
    )
  }
  throw new VisionError({ state: 'unavailable', message: VISION_MESSAGES.badImage })
}

/** The image that is sent: blanked, scaled, then checked again (verifyBlanked). */
export async function prepareSentImage(png: Uint8Array, ocr: PageReading, identity: VisionOptions['identity']): Promise<{ png: Uint8Array; width: number; height: number }> {
  return verifyBlanked(prepareRowsImage(png, ocr, identity), identity)
}

// ---------------------------------------------------------------------------

/** Reads one straightened page PNG as result rows. Throws VisionError on any failure; never a partial answer. */
export async function visionReadRows(png: Uint8Array, ocr: PageReading, opts: VisionOptions): Promise<VisionRowsResult> {
  const standIn = opts.standIn ?? (process.env.HEALTHLINE_AI_STANDIN === '1' || opts.provider.model === STANDIN_MODEL)
  if (standIn) {
    // Tests of the fallback path: the stand-in behaves as if no key were set (HEALTHLINE_AI_STANDIN_ROWS=off).
    if (process.env.HEALTHLINE_AI_STANDIN_ROWS === 'off') throw new VisionError({ state: 'off', reason: 'no_key', message: 'AI reading is off in this test.' })
    return { page: ocr.page, rows: standInRows(ocr), details: NO_DETAILS, model: STANDIN_MODEL, sent: null }
  }

  const st = await opts.provider.status()
  if (st.state !== 'ready') throw new VisionError(st)
  if (opts.signal?.aborted) throw new VisionError({ state: 'unavailable', message: 'The AI reading was stopped.' })

  let sent: { png: Uint8Array; width: number; height: number }
  try {
    sent = prepareRowsImage(png, ocr, opts.identity)
  } catch {
    // Never send an unredacted page because redaction failed.
    throw new VisionError({ state: 'unavailable', message: VISION_MESSAGES.badImage })
  }
  sent = await verifyBlanked(sent, opts.identity)
  const res = await opts.provider.generate({
    system: ROWS_SYSTEM_PROMPT,
    user: `List every printed test result on this page as rows. The image is ${sent.width} x ${sent.height} pixels.`,
    input: { page: ocr.page },
    schema: ROWS_OUTPUT_SCHEMA,
    images: [{ mediaType: 'image/png', data: Buffer.from(sent.png).toString('base64') }],
    maxTokens: 32000
  })
  if (res.kind === 'failed') throw new VisionError(res.status)
  const rows = parseRowsJson(res.json, sent.width, sent.height)
  const details = parseDetailsJson(res.json)
  if (!rows || !details) throw new VisionError({ state: 'unavailable', message: VISION_MESSAGES.badAnswer })
  return { page: ocr.page, rows, details, model: res.model, sent }
}

/**
 * Strict check of the model's JSON (boxes in pixels of a width x height image). Any malformed part makes the
 * whole answer unusable (null). Boxes come back as 0-1000 of the page; a box slightly past the edge is clamped.
 */
export function parseRowsJson(json: unknown, width: number, height: number): VisionRow[] | null {
  if (!json || typeof json !== 'object' || Array.isArray(json)) return null
  const keys = Object.keys(json)
  if (!keys.includes('rows') || !keys.every((k) => k === 'rows' || k === 'details')) return null
  const rows = (json as { rows: unknown }).rows
  if (!Array.isArray(rows) || rows.length > MAX_ROWS) return null
  const out: VisionRow[] = []
  const str = (v: unknown, nullable: boolean): string | null | undefined => {
    if (v === null) return nullable ? null : undefined
    if (typeof v !== 'string' || v.length > MAX_TEXT) return undefined
    const t = v.trim()
    return t === '' ? (nullable ? null : undefined) : t
  }
  const box = (v: unknown): [number, number, number, number] | null => {
    if (!Array.isArray(v) || v.length !== 4 || !v.every((n) => typeof n === 'number' && Number.isFinite(n))) return null
    const [x0, y0, x1, y1] = v as number[]
    // A little past the edge is tolerated (clamped); far outside the image means the answer is not about it.
    if (x0 < -0.02 * width || y0 < -0.02 * height || x1 > 1.02 * width || y1 > 1.02 * height || x1 <= x0 || y1 <= y0) return null
    const cx = (x: number) => Math.round((Math.min(Math.max(x, 0), width) * 1000) / width)
    const cy = (y: number) => Math.round((Math.min(Math.max(y, 0), height) * 1000) / height)
    return [cx(x0), cy(y0), cx(x1), cy(y1)]
  }
  for (const r of rows) {
    if (!r || typeof r !== 'object' || Array.isArray(r)) return null
    const o = r as Record<string, unknown>
    if (Object.keys(o).length !== ROW_KEYS.length || !ROW_KEYS.every((k) => k in o)) return null
    const label = str(o.label, false)
    const value = str(o.value, false)
    const section = str(o.section, true)
    const labelAlt = str(o.label_alt, true)
    const unit = str(o.unit, true)
    const reference = str(o.reference, true)
    const flag = str(o.flag, true)
    const previousDate = str(o.previous_date, true)
    if ([section, labelAlt, unit, reference, flag, previousDate].some((x) => x === undefined)) return null
    if (o.column !== 'current' && o.column !== 'previous') return null
    const rowBox = box(o.row_box)
    const valueBox = box(o.value_box)
    if (!rowBox || !valueBox) return null
    // A row with no name or no value carries nothing to add; it is left out rather than failing the page.
    if (!label || !value) continue
    out.push({
      section: section ?? null,
      label,
      labelAlt: labelAlt ?? null,
      value,
      unit: unit ?? null,
      reference: reference ?? null,
      flag: flag ?? null,
      column: o.column,
      previousDate: o.column === 'previous' ? (previousDate ?? null) : null,
      rowBox,
      valueBox
    })
  }
  return out
}

/**
 * Strict check of the details object (exactly lab_name, collected, reported; each a short string or null).
 * A missing details object means none were read; a malformed one makes the answer unusable (null).
 */
export function parseDetailsJson(json: unknown): VisionDetails | null {
  if (!json || typeof json !== 'object' || Array.isArray(json)) return null
  if (!('details' in json)) return NO_DETAILS
  const d = (json as { details: unknown }).details
  if (!d || typeof d !== 'object' || Array.isArray(d)) return null
  const keys = Object.keys(d)
  if (keys.length !== 3 || !['lab_name', 'collected', 'reported'].every((k) => keys.includes(k))) return null
  const o = d as Record<string, unknown>
  const out: (string | null)[] = []
  for (const k of ['lab_name', 'collected', 'reported']) {
    const v = o[k]
    if (v === null) out.push(null)
    else if (typeof v === 'string' && v.length <= MAX_TEXT) out.push(v.replace(/\s+/g, ' ').trim() || null)
    else return null
  }
  return { labName: out[0], collected: out[1], reported: out[2] }
}

/**
 * The page's decimal style, from the printed values and ranges: decimal commas ("13,1") against decimal points
 * ("5.4"). Comma groups of three digits ("11,450") say nothing. null when the page shows neither.
 */
export function decimalCommaOf(rows: VisionRow[]): boolean | null {
  let comma = 0
  let point = 0
  for (const r of rows) {
    for (const t of [r.value, r.reference ?? '']) {
      comma += (t.match(/\d,\d{1,2}(?!\d)/g) ?? []).length
      point += (t.match(/\d\.\d+(?!\d)/g) ?? []).length
    }
  }
  if (comma === point) return null
  return comma > point
}

/** Model rows -> ExtractedRow, printed text kept (ranges as the table reader keeps them); numbers parsed by src/core/parse. */
export function rowsToExtracted(rows: VisionRow[], page: number): ExtractedRow[] {
  const opts: NumberOptions = { decimalComma: decimalCommaOf(rows) }
  const sb = (b: [number, number, number, number]) => ({ page, x: b[0] / 1000, y: b[1] / 1000, w: (b[2] - b[0]) / 1000, h: (b[3] - b[1]) / 1000 })
  return rows.map((r, i) => {
    const n = parseNumber(r.value, opts)
    const range = r.reference ? parseRange(r.reference, opts) : null
    return {
      position: i,
      section: r.section,
      reportedName: r.label,
      labelAlt: r.labelAlt,
      reportedText: r.value,
      value: n ? n.value : null,
      comparator: n ? n.comparator : null,
      decimals: n ? n.decimals : null,
      qualitative: !n && isQualitativeWord(r.value) ? r.value : null,
      unit: r.unit,
      // As the table reader stores it: decorative outer brackets removed ("(0,70 - 1,10)" -> "0,70 - 1,10").
      refText: r.reference ? stripRangeBrackets(r.reference) || null : null,
      refLow: range?.low ?? null,
      refHigh: range?.high ?? null,
      labFlag: r.flag,
      current: r.column === 'current',
      testId: null,
      candidates: [],
      box: sb(r.rowBox),
      fieldBoxes: { value: sb(r.valueBox) },
      issues: [],
      readBy: ['vision'],
      confidence: null
    }
  })
}

/** Stand-in (HEALTHLINE_AI_STANDIN=1): the OCR table reader's rows as if the model had read them. No network. */
function standInRows(ocr: PageReading): VisionRow[] {
  let rows: ExtractedRow[]
  try {
    rows = readReport([ocr], { catalogue: [] }).rows
  } catch {
    return []
  }
  const k = (b: { x: number; y: number; w: number; h: number } | null | undefined): [number, number, number, number] =>
    b ? [Math.round(b.x * 1000), Math.round(b.y * 1000), Math.round((b.x + b.w) * 1000), Math.round((b.y + b.h) * 1000)] : [0, 0, 1000, 1000]
  return rows.map((r) => ({
    section: r.section,
    label: r.reportedName,
    labelAlt: r.labelAlt,
    value: r.reportedText,
    unit: r.unit,
    reference: r.refText,
    flag: r.labFlag,
    column: r.current ? 'current' : 'previous',
    previousDate: null,
    rowBox: k(r.box),
    valueBox: k(r.fieldBoxes.value ?? r.box)
  }))
}
