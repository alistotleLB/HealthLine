// The silent OCR check of an AI rows reading (N-018): does the local OCR reading of the same page show the same
// value (and unit) where the AI says the row is? Measured on 2026-12-11 (docs/ARCHITECTURE.md, AI-first reading):
// the loose rule caught 244 of 246 synthetic digit misreads and 172 of 172 unit misreads, with false alarms on
// about 1 correct row in 20; the strict rule never false-alarmed but missed about a quarter. Import uses the loose
// rule: a row it doubts is never added automatically, it waits on Review. Pure: no I/O.
import { readInterval } from '../../core/interval'
import { splitLeadingNumber, type NumberOptions } from '../../core/parse'
import type { PageReading, TextItem } from '../extract/page'
import type { VisionRow } from './vision-rows'

/** Text compared loosely: NFKC, micro signs as u, spaces removed, lower case, decimal comma as point. */
export const compact = (s: string | null | undefined): string =>
  (s ?? '')
    .normalize('NFKC')
    .replace(/[µμ]/g, 'u')
    .replace(/[\s  ]+/g, '')
    .toLowerCase()
    .replace(/,/g, '.')

const UNITISH = /\/|%|^(fl|pg|ui|iu|u|g|mg|meq|mmol|sec|s|ratio)$/i
/** OCR confidence at or above which a reading counts as clear. */
export const CLEAR = 0.9

export interface OcrCheckResult {
  /** OCR clearly reads a different number, comparator or unit there (even when the AI's number is elsewhere on the line). */
  strict: boolean
  /** Any doubt: OCR read nothing there, not the same value, another comparator, or the unit is not on the line. */
  loose: boolean
  /** What OCR read at the value's place (for tests and measurements only; never shown). */
  ocrText: string
  /** Why, in short notes (for tests and measurements only). */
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

/**
 * Is this unit printed on the line as a whole unit? "g/L" inside "mg/L" is another unit, 1,000 times smaller (audit A4),
 * and "/uL" inside "10^3/uL" is one 1,000 times larger. A unit glued to its number ("5.4mmol/L") counts.
 */
export function unitOnLine(unit: string | null, items: Pick<TextItem, 'str'>[]): boolean {
  const u = compact(unit)
  if (!u) return false
  const text = items
    .flatMap((i) => i.str.split(/\s+/))
    .map(compact)
    .filter(Boolean)
    .join(' ')
  const esc = (c: string): string => c.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')
  const body = [...u].map(esc).join(' ?')
  // Before it: no letter of a longer unit, and no prefix read as a word of its own ("m g/L").
  const power = '(?:[\\^*]-?\\d{1,2}|(?<!\\d)10\\d{1,2}|(?<!\\d)10 -?\\d{1,2})'
  const before = /^\p{L}/u.test(u)
    ? `(?<![\\p{L}/%^*]|(?:^| )[munpkdf] |${power} ?)`
    : u.startsWith('/')
      ? // Nor a power of ten or a count, joined or a word of its own ("10^3 /uL", "k /uL"). "103" alone is the result.
        `(?<![\\p{L}%]|[\\^*e]-?\\d{1,2} ?|(?<!\\d)10\\d{1,2}|\\d [x×]? ?10 ?\\d{1,2} |(?:^| )(?:k|m|g|t|x|thou\\p{L}*|mil\\p{L}*|giga|tera) )`
      : ''
  const after = /[\p{L}\d]$/u.test(u) ? '(?![\\p{L}^]| ?/)' : ''
  return new RegExp(before + body + after, 'u').test(text)
}

/** Compares one AI row with the OCR reading of its page (same straightened picture, so the same coordinates). */
export function ocrCheck(row: VisionRow, p: PageReading, opts: NumberOptions): OcrCheckResult {
  const why: string[] = []
  const line = lineItems(p, row.valueBox)
  const vx0 = (row.valueBox[0] * p.width) / 1000
  const vx1 = (row.valueBox[2] * p.width) / 1000
  const widen = 0.5 * (vx1 - vx0)
  const atValue = line.filter((i) => Math.min(i.x1, vx1 + widen) - Math.max(i.x0, vx0 - widen) > 0)
  const ocrText = atValue.map((i) => i.str).join(' ')
  const ai = splitLeadingNumber(row.value, opts)
  const ocr = ocrText ? splitLeadingNumber(ocrText, opts) : null
  // A range of counts ("4-8" /HPF): both ends, at the result's place. The lab range beside it is a range too, so finding
  // the text anywhere on the line proves nothing (audit A28).
  const counts = readInterval(row.value)
  const ocrCounts = counts ? readInterval(/\d+(?:\.\d+)?\s*[-–—]\s*\d+(?:\.\d+)?/.exec(ocrText)?.[0].replace('—', '-')) : null
  const sameCounts = !!counts && ocrCounts?.low === counts.low && ocrCounts.high === counts.high
  const valueOnLine = counts ? sameCounts : onLine(row.value, line)
  const clear = atValue.length > 0 && atValue.every((i) => (i.conf ?? 0) >= CLEAR)

  // Strict value: OCR clearly reads a different number (or comparator) at the value's place. Whatever else the line
  // prints does not count: the AI's number may be the previous result or a range bound on the same line (audit A2).
  let strict = false
  if (counts) {
    if (clear && ocrCounts && !sameCounts) {
      strict = true
      why.push(`value: OCR ${ocrText}`)
    }
  } else if (clear && ocr && (!ai || ocr.number.value !== ai.number.value || ocr.number.comparator !== ai.number.comparator)) {
    strict = true
    why.push(`value: OCR ${ocr.numberText}`)
  }
  // Strict unit: the AI unit is not on the line, and OCR clearly reads another unit on it.
  const aiUnit = compact(row.unit)
  const unitFound = unitOnLine(row.unit, line)
  const unitTokens = line
    .filter((i) => (i.conf ?? 0) >= CLEAR)
    .map((i) => compact(i.str).replace(/^[\d.<>]+/, ''))
    .filter((u) => u && UNITISH.test(u))
  if (row.column === 'current' && aiUnit && !unitFound && unitTokens.length && !unitTokens.includes(aiUnit)) {
    strict = true
    why.push(`unit: OCR ${unitTokens.join('|')}`)
  }

  // Loose: any doubt at all.
  let loose = strict
  if (strict && why.some((w) => w.startsWith('value'))) {
    // Already doubted: OCR clearly reads another value there.
  } else if (!atValue.length) {
    loose = true
    why.push('loose: OCR read nothing there')
  } else if (!valueOnLine) {
    loose = true
    why.push(ocr ? `loose: OCR ${ocr.numberText}` : 'loose: value not on OCR line')
  } else if (!counts && ocr && ai && (ocr.number.comparator !== ai.number.comparator || ocr.number.value !== ai.number.value)) {
    loose = true
    why.push(`loose: OCR ${ocr.numberText}`)
  }
  if (row.column === 'current' && aiUnit && !unitFound) {
    loose = true
    why.push('loose: unit not on OCR line')
  }
  return { strict, loose, ocrText, why }
}
