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

/** The words of some items, compared loosely. */
const wordsOf = (items: Pick<TextItem, 'str'>[]): string[] =>
  items
    .flatMap((i) => i.str.split(/\s+/))
    .map(compact)
    .filter(Boolean)

/** Stands in the line where the result's own number was, so "103" beside "mg/L" is never read as a power of ten. */
const RESULT = '#'

/**
 * Where this unit is printed as a whole unit among a line's words (first and last word). "g/L" inside "mg/L" is another
 * unit, 1,000 times smaller (audit A4), and "/uL" inside "10^3/uL" is one 1,000 times larger. A unit glued to its number
 * ("5.4mmol/L") counts.
 */
function unitPlaces(unit: string | null, words: string[]): [number, number][] {
  const u = compact(unit)
  if (!u) return []
  const esc = (c: string): string => c.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')
  const body = [...u].map(esc).join(' ?')
  // A power of ten: with its sign, spaced or not ("10^3", "10 ^ 3", "x10*3"), or as plain digits after the result ("5.2 103").
  // Plain "103" with no number before it is the result itself.
  const signed = '[\\^*]-?\\d{1,2}|(?:\\^|10 ?\\*) ?-?\\d{1,2}'
  // The lab's flag can stand between the two ("6.1 H 10^3 /uL").
  const plain = `[\\d${RESULT}] (?:[([]?(?:h{1,2}|l{1,2}|high|low|[*+↑↓▲▼-]{1,2})[)\\]]? )?[x×]? ?10 ?-?\\d{1,2}`
  // Before it: no letter of a longer unit, and no prefix read as a word of its own ("m g/L").
  const before = /^\p{L}/u.test(u)
    ? `(?<![\\p{L}/%^*]|(?:^| )[munpkdf] |(?:${signed}|${plain}) ?)`
    : u.startsWith('/')
      ? // Nor a power of ten or a count, joined or a word of its own ("10^3 /uL", "k /uL").
        `(?<![\\p{L}%]|(?:${signed}|e-?\\d{1,2}) ?|(?<!\\d)10\\d{1,2}|${plain} |(?:^| )(?:k|m|g|t|x|thou\\p{L}*|mil\\p{L}*|giga|tera) )`
      : ''
  const after = /[\p{L}\d]$/u.test(u) ? '(?![\\p{L}^]| ?/)' : ''
  const text = words.join(' ')
  const wordAt = (at: number): number => text.slice(0, at).split(' ').length - 1
  return [...text.matchAll(new RegExp(before + body + after, 'gu'))].map((m) => [wordAt(m.index), wordAt(m.index + m[0].length - 1)])
}

/** Is this unit printed anywhere on the line as a whole unit? */
export function unitOnLine(unit: string | null, items: Pick<TextItem, 'str'>[]): boolean {
  return unitPlaces(unit, wordsOf(items)).length > 0
}

/** A word that is, or ends in, some unit ("mg/l", "5mg/l", "%"); not a date, a range or a flag. */
function isUnitWord(word: string): boolean {
  const w = word.replace(/^[\d.<>()[\]#x×^*–-]+/, '')
  return /[\p{L}%]/u.test(w) && w !== 'n/a' && UNITISH.test(w)
}

/**
 * Is this the unit printed for the result? The one beside it counts: with another unit between the two, the matching one
 * belongs to something else on the line, such as the previous result or a second unit system (audit of 1.4.0, round 3).
 */
function unitOfResult(row: VisionRow, line: TextItem[], atValue: TextItem[]): boolean {
  if (!atValue.length) return unitOnLine(row.unit, line)
  const words: string[] = []
  const spots: number[] = [] // the words read at the result's place
  for (const i of line) for (const w of wordsOf([i])) if (words.push(w) && atValue.includes(i)) spots.push(words.length - 1)
  const v = compact(row.value)
  let from = -1
  for (const i of spots) {
    for (let k = i, s = ''; k < Math.min(words.length, i + 4) && from < 0; k++) {
      s += words[k]
      if (s !== v && !(v && s.startsWith(v) && !/[\d.]/.test(s[v.length]))) continue
      from = i
      words.splice(i, k - i + 1, RESULT + s.slice(v.length))
    }
    if (from >= 0) break
  }
  if (from < 0) {
    // Another number is read there: that row is doubted anyway, its place still tells which unit is beside it.
    from = spots.find((i) => /\d/.test(words[i])) ?? spots[0]
    if (from === undefined) return unitOnLine(row.unit, line)
    words[from] = RESULT + words[from].replace(/^[<>]*[\d.]+/, '')
  }
  // A unit printed right after the result is its own: then one before it belongs to the result before it.
  const after = words.slice(from + 1)
  const next = after.findIndex((w) => /\d/.test(w) || isUnitWord(w))
  const own = isUnitWord(words[from].slice(RESULT.length)) || (next >= 0 && isUnitWord(after[next]))
  return unitPlaces(row.unit, words).some(([a, b]) => (a >= from ? !words.slice(from, a).some(isUnitWord) : !own && !words.slice(b + 1, from).some(isUnitWord)))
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
  const counts = readInterval(row.value.replace('—', '-'))
  const ocrCounts = counts ? readInterval(/\d+(?:\.\d+)?\s*[-–—]\s*\d+(?:\.\d+)?/.exec(ocrText)?.[0].replace('—', '-')) : null
  const sameCounts = !!counts && ocrCounts?.low === counts.low && ocrCounts.high === counts.high
  // The other way round: OCR reads a range there and the AI gives a single number, one end of it.
  // Its dash and second end can be words of their own, beside the box the AI gave.
  const last = line.indexOf(atValue[atValue.length - 1])
  const beside = [ocrText, ...(atValue.length ? line.slice(last + 1, last + 3).map((i) => i.str) : [])].join(' ')
  const [, low, high] = (!counts && /^\D*(\d+(?:[.,]\d+)?)\s*[-–—]\s*(\d+(?:[.,]\d+)?)/.exec(beside)) || []
  const oneEnd = high !== undefined && Number(low.replace(',', '.')) < Number(high.replace(',', '.'))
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
  } else if (oneEnd) {
    strict = clear
    why.push(`value: OCR ${ocrText}`)
  } else if (clear && ocr && (!ai || ocr.number.value !== ai.number.value || ocr.number.comparator !== ai.number.comparator)) {
    strict = true
    why.push(`value: OCR ${ocr.numberText}`)
  }
  // Strict unit: the AI unit is not beside the result, and OCR clearly reads another unit on it.
  const aiUnit = compact(row.unit)
  const unitFound = unitOfResult(row, line, atValue)
  const unitTokens = line
    .filter((i) => (i.conf ?? 0) >= CLEAR)
    .map((i) => compact(i.str).replace(/^[\d.<>]+/, ''))
    .filter((u) => u && UNITISH.test(u))
  if (row.column === 'current' && aiUnit && !unitFound && unitTokens.length && !unitTokens.includes(aiUnit)) {
    strict = true
    why.push(`unit: OCR ${unitTokens.join('|')}`)
  }

  // Loose: any doubt at all.
  let loose = strict || oneEnd
  if (why.some((w) => w.startsWith('value'))) {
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
    why.push('loose: unit not beside the result on the OCR line')
  }
  return { strict, loose, ocrText, why }
}
