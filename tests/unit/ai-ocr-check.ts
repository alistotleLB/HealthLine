// The silent OCR check measured by ai-rows-real.test.ts: does PaddleOCR read the same value (and unit) where
// the AI says a row is? Not a test file itself. Two rules: strict (flag only when OCR clearly reads a different
// number or unit there) and loose (flag on any doubt). Also the synthetic misreads used to measure what each rule
// would catch when the AI itself made no reading errors.
import { splitLeadingNumber, type NumberOptions } from '../../src/core/parse'
import type { VisionRow } from '../../src/main/ai/vision-rows'
import type { PageReading, TextItem } from '../../src/main/extract/page'
import { norm } from './accuracy-score'

export const compact = (s: string | null | undefined) => norm(s).replace(/\s+/g, '').replace(/,/g, '.')
const UNITISH = /\/|%|^(fl|pg|ui|iu|u|g|mg|meq|mmol|sec|s|ratio)$/i
/** OCR confidence at or above which a reading counts as clear. */
export const CLEAR = 0.9

export interface CheckResult {
  strict: boolean
  loose: boolean
  ocrText: string
  why: string[]
}

/** OCR items on the line of an AI box (0-1000 of the page), in page pixels, left to right. */
function lineItems(p: PageReading, box: [number, number, number, number]): TextItem[] {
  const y0 = (box[1] * p.height) / 1000
  const y1 = (box[3] * p.height) / 1000
  const pad = 0.5 * (y1 - y0)
  return p.items
    .filter((i) => {
      const mid = (i.top + i.bottom) / 2
      return mid >= y0 - pad && mid <= y1 + pad
    })
    .sort((a, b) => a.x0 - b.x0)
}

/** Is this printed text one of the line's words, or one to three neighbouring words joined ("6 400", "6,2↑")? */
function onLine(text: string, items: TextItem[]): boolean {
  const v = compact(text)
  if (!v) return false
  const c = items.map((i) => compact(i.str))
  for (let i = 0; i < c.length; i++) {
    let s = ''
    for (let k = i; k < Math.min(c.length, i + 3); k++) {
      s += c[k]
      if (s === v) return true
      // Glued to a flag, bracket or unit, but not to more digits: "6.2↑", "5.4mmol/l".
      if (s.startsWith(v) && !/[\d.]/.test(s[v.length])) return true
      if (s.endsWith(v) && !/[\d.]/.test(s[s.length - v.length - 1])) return true
    }
  }
  return false
}

export function ocrCheck(row: VisionRow, p: PageReading, opts: NumberOptions): CheckResult {
  const why: string[] = []
  const line = lineItems(p, row.valueBox)
  const vx0 = (row.valueBox[0] * p.width) / 1000
  const vx1 = (row.valueBox[2] * p.width) / 1000
  const widen = 0.5 * (vx1 - vx0)
  const atValue = line.filter((i) => Math.min(i.x1, vx1 + widen) - Math.max(i.x0, vx0 - widen) > 0)
  const ocrText = atValue.map((i) => i.str).join(' ')
  const ai = splitLeadingNumber(row.value, opts)
  const ocr = ocrText ? splitLeadingNumber(ocrText, opts) : null
  const valueOnLine = onLine(row.value, line)
  const clear = atValue.length > 0 && atValue.every((i) => (i.conf ?? 0) >= CLEAR)

  // Strict value: OCR clearly reads a different number at the value's place, and the AI's value is not on the line.
  let strict = false
  if (clear && ocr && !valueOnLine && (!ai || ocr.number.value !== ai.number.value)) {
    strict = true
    why.push(`value: OCR ${ocr.numberText}`)
  }
  // Strict unit: the AI unit is not on the line, and OCR clearly reads another unit on it.
  const aiUnit = compact(row.unit)
  const lineCompact = compact(line.map((i) => i.str).join(' '))
  const unitTokens = line
    .filter((i) => (i.conf ?? 0) >= CLEAR)
    .map((i) => compact(i.str).replace(/^[\d.<>]+/, ''))
    .filter((u) => u && UNITISH.test(u))
  if (row.column === 'current' && aiUnit && !lineCompact.includes(aiUnit) && unitTokens.length && !unitTokens.includes(aiUnit)) {
    strict = true
    why.push(`unit: OCR ${unitTokens.join('|')}`)
  }

  // Loose: any doubt at all.
  let loose = strict
  if (!atValue.length) (loose = true), why.push('loose: OCR read nothing there')
  else if (!valueOnLine) (loose = true), why.push(ocr ? `loose: OCR ${ocr.numberText}` : 'loose: value not on OCR line')
  else if (ocr && ai && ocr.number.comparator !== ai.number.comparator) (loose = true), why.push(`loose: comparator OCR ${ocr.numberText}`)
  if (row.column === 'current' && aiUnit && !lineCompact.includes(aiUnit)) (loose = true), why.push('loose: unit not on OCR line')
  return { strict, loose, ocrText, why }
}

// ---------------------------------------------------------------------------
// Synthetic misreads of correct AI rows: a digit swapped for a look-alike, or a unit swapped for a near unit.

const DIGIT: Record<string, string> = { '0': '8', '1': '7', '2': '7', '3': '8', '4': '9', '5': '6', '6': '5', '7': '1', '8': '3', '9': '4' }
const UNIT: Record<string, string> = {
  'mmol/l': 'µmol/L',
  'umol/l': 'mmol/L',
  'g/dl': 'g/L',
  'g/l': 'g/dL',
  'mg/l': 'mg/dL',
  'mg/dl': 'mg/L',
  '%': 'mmol/mol',
  'mui/l': 'mUI/mL',
  'miu/l': 'mIU/mL',
  'u/l': 'mU/L',
  'ui/l': 'mUI/L',
  'ng/ml': 'pg/mL',
  'pg/ml': 'ng/mL',
  'ug/l': 'mg/L',
  'fl': 'pg',
  'pg': 'fL'
}

/** The last digit swapped for a look-alike ("6,2" -> "6,7"); null when the value has no digit. */
export function misreadDigit(value: string): string | null {
  for (let i = value.length - 1; i >= 0; i--) if (DIGIT[value[i]]) return value.slice(0, i) + DIGIT[value[i]] + value.slice(i + 1)
  return null
}

/** A near unit ("mmol/L" -> "µmol/L"); null when none is listed. */
export function misreadUnit(unit: string | null): string | null {
  if (!unit) return null
  return UNIT[compact(unit)] ?? null
}
