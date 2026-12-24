// Pure parsers for printed lab text: numbers, reference ranges and dates. No I/O.
// Everything here reads text exactly as printed and never guesses silently: when a reading is
// ambiguous (a date like 04/05/2025) the caller gets both candidates.
import type { Comparator, RefRange } from '../shared/types'

export interface ParsedNumber {
  value: number
  comparator: Comparator | null
  /** Decimal places as printed ("2.10" -> 2, "7 800" -> 0). */
  decimals: number
}

export interface NumberOptions {
  /** true when the report writes decimals with a comma (French style). null = decide from the text alone. */
  decimalComma?: boolean | null
  /**
   * Text a person typed (Review corrections, hand entry, personal targets), not printed text. HealthLine shows every
   * number with a decimal point, so a typed point is always a decimal point, even on a decimal-comma report.
   * Numbers that could still be read two ways are caught first by ambiguousTypedNumber (readTypedNumber does both).
   */
  typed?: boolean
  /** Reads as versions up to 1.4.0 did: on a decimal-comma report "0.125" was 125 (valueMisreadBy140). */
  loneZeroGroups?: boolean
}

const SPACES = /[\s    ]+/g

/** Normalise the comparator spellings labs print. */
function readComparator(s: string): { comparator: Comparator | null; rest: string } {
  const m = /^(<=|>=|≤|≥|⩽|⩾|<|>|=<|=>)\s*/.exec(s)
  if (!m) return { comparator: null, rest: s }
  const map: Record<string, Comparator> = { '<': '<', '>': '>', '<=': '<=', '=<': '<=', '≤': '<=', '⩽': '<=', '>=': '>=', '=>': '>=', '≥': '>=', '⩾': '>=' }
  return { comparator: map[m[1]], rest: s.slice(m[0].length) }
}

/**
 * Parse a printed number such as "5,6", "6,800", "7 800", "<0.01", "≥ 60", "1.020".
 * Returns null when the text is not exactly one number (with an optional comparator).
 */
export function parseNumber(text: string, opts: NumberOptions = {}): ParsedNumber | null {
  let s = text.trim().replace(/[−–]/g, '-')
  if (!s) return null
  const { comparator, rest } = readComparator(s)
  s = rest.trim()
  let sign = 1
  if (s.startsWith('-') || s.startsWith('+')) {
    if (comparator) return null
    sign = s[0] === '-' ? -1 : 1
    s = s.slice(1)
  }
  if (!/^\d/.test(s)) return null

  // Thousands separated by spaces: "7 800", "265 000" (groups of exactly three digits).
  if (/[\s    ]/.test(s)) {
    const m = /^(\d{1,3})((?:[\s    ]\d{3})+)([.,]\d+)?$/.exec(s)
    if (!m) return null
    const int = (m[1] + m[2]).replace(SPACES, '')
    const frac = m[3] ? m[3].slice(1) : ''
    return { value: sign * Number(frac ? `${int}.${frac}` : int), comparator, decimals: frac.length }
  }

  // Only digits.
  if (/^\d+$/.test(s)) return { value: sign * Number(s), comparator, decimals: 0 }

  const hasDot = s.includes('.')
  const hasComma = s.includes(',')
  if (hasDot && hasComma) {
    // "1,234.5" (comma thousands) or "1.234,5" (dot thousands).
    let m = /^(\d{1,3}(?:,\d{3})+)\.(\d+)$/.exec(s)
    if (m) return { value: sign * Number(`${m[1].replace(/,/g, '')}.${m[2]}`), comparator, decimals: m[2].length }
    m = /^(\d{1,3}(?:\.\d{3})+),(\d+)$/.exec(s)
    if (m) return { value: sign * Number(`${m[1].replace(/\./g, '')}.${m[2]}`), comparator, decimals: m[2].length }
    return null
  }
  if (hasComma) {
    const groups = /^\d{1,3}(?:,\d{3})+$/.test(s)
    const single = /^(\d+),(\d+)$/.exec(s)
    if (groups) {
      const multi = (s.match(/,/g) ?? []).length > 1
      // "6,800" is thousands unless the report uses decimal commas; "0,123" is always a decimal.
      const thousands = multi || (!opts.decimalComma && !s.startsWith('0,'))
      if (thousands) return { value: sign * Number(s.replace(/,/g, '')), comparator, decimals: 0 }
    }
    if (single) return { value: sign * Number(`${single[1]}.${single[2]}`), comparator, decimals: single[2].length }
    return null
  }
  if (hasDot) {
    // On a decimal-comma report a dot only groups thousands: "248.000" = 248000, "150.000 - 400.000".
    // Nothing groups thousands after a lone 0: "0.125" is always a decimal (audit A5).
    if (opts.decimalComma === true && !opts.typed && (opts.loneZeroGroups || !s.startsWith('0.')) && /^\d{1,3}(?:\.\d{3})+$/.test(s)) return { value: sign * Number(s.replace(/\./g, '')), comparator, decimals: 0 }
    const m = /^(\d+)\.(\d+)$/.exec(s)
    if (m) return { value: sign * Number(s), comparator, decimals: m[2].length }
    // "1.234.567" dot thousands.
    if (/^\d{1,3}(?:\.\d{3}){2,}$/.test(s)) return { value: sign * Number(s.replace(/\./g, '')), comparator, decimals: 0 }
    return null
  }
  return null
}

/**
 * How a report writes decimals, from all its printed numbers together: true for commas ("13,1"), false for points
 * ("5.4"), null when nothing tells. A separator before exactly three digits says nothing ("11,450" and "248.000" are
 * as likely thousands), unless the number starts with 0 ("0,125") (audit A5). A report that shows both styles has none:
 * its "1,250" is asked about, never settled by counting.
 */
export function decimalStyleOf(texts: (string | null | undefined)[]): boolean | null {
  return styleOfEvidence(decimalEvidence(texts))
}

/** Which decimal signs these printed numbers prove; both on one report means it has no one style (audit A5). */
export function decimalEvidence(texts: (string | null | undefined)[]): { comma: boolean; point: boolean } {
  let comma = false
  let point = false
  for (const t of texts) {
    for (const [n] of (t ?? '').matchAll(/\d[\d.,]*\d/g)) {
      const at = Math.max(n.lastIndexOf('.'), n.lastIndexOf(','))
      if (at < 0) continue
      const whole = n.slice(0, at)
      // One kind of separator before three digits: thousands or a decimal. Both kinds ("1.234,5"): the last is the decimal.
      if (!/[.,]/.test(whole.replaceAll(n[at], '')) && (n.length - at === 4 && Number(whole) !== 0 || whole.includes(n[at]))) continue
      if (n[at] === ',') comma = true
      else point = true
    }
  }
  return { comma, point }
}

/** One style from what is proven: true for commas, false for points, null when nothing is, or both are. */
export const styleOfEvidence = (e: { comma: boolean; point: boolean }): boolean | null => (e.comma === e.point ? null : e.comma)

const LONE_ZERO = /(?<![\d.,])0\.\d{3}(?![\d.,])/

/**
 * Versions up to 1.4.0 read a printed "0.125" as 125 on a report that writes decimals with commas. The number as it is
 * read now, when the saved one is exactly that old misreading; else null.
 */
export function valueMisreadBy140(text: string, saved: number | null): ParsedNumber | null {
  if (saved === null || !LONE_ZERO.test(text)) return null
  const now = parseNumber(text)
  return now && now.value !== saved && parseNumber(text, { decimalComma: true, loneZeroGroups: true })?.value === saved ? now : null
}

/** valueMisreadBy140 for a printed range ("0.100 - 0.400" saved as 100 to 400). */
export function rangeMisreadBy140(text: string | null, saved: { low: number | null; high: number | null }): ParsedRange | null {
  if (!text || !LONE_ZERO.test(text)) return null
  const now = parseRange(text)
  const old = parseRange(text, { decimalComma: true, loneZeroGroups: true })
  return now && old && old.low === saved.low && old.high === saved.high && (now.low !== old.low || now.high !== old.high) ? now : null
}

/**
 * A saved number and range whose report turns out to write decimals another way (`now`) than it was read with (`was`:
 * true for commas, false for points, null for unknown): what they are read as now ("1,250" is 1.25, not 1250). Null for
 * each that stays, or that was not exactly that old reading.
 */
export function rereadAs(
  saved: { reportedText: string; value: number | null; refText: string | null; refLow: number | null; refHigh: number | null },
  was: boolean | null,
  now: boolean
): { value: ParsedNumber | null; ref: ParsedRange | null } {
  const [before, after] = [parseNumber(saved.reportedText, { decimalComma: was }), parseNumber(saved.reportedText, { decimalComma: now })]
  const [old, range] = [parseRange(saved.refText ?? '', { decimalComma: was }), parseRange(saved.refText ?? '', { decimalComma: now })]
  return {
    value: saved.value !== null && before?.value === saved.value && after !== null && after.value !== saved.value ? after : null,
    ref: old && range && old.low === saved.refLow && old.high === saved.refHigh && (range.low !== old.low || range.high !== old.high) ? range : null
  }
}

/** A printed number that is thousands or a decimal, on a report whose style is unknown: "1,250", "248.000" (audit A5). */
export function unclearPrintedNumber(text: string | null | undefined, decimalComma: boolean | null | undefined): boolean {
  return (decimalComma ?? null) === null && /(?<![\d.,])[1-9]\d{0,2}[.,]\d{3}(?![\d.,]*\d)/.test(text ?? '')
}

export interface ValueSplit {
  /** The numeric part exactly as printed, e.g. "8 300" or "<0.01". */
  numberText: string
  number: ParsedNumber
  /** What followed the number on the same line (flag words, units), trimmed. */
  rest: string
}

/** Read the longest leading run of space-separated tokens that forms one number: "4,52 HH" -> 4,52 + "HH". An arrow
 *  stuck to the number ("5,9↑") is the lab's flag, never part of it. */
export function splitLeadingNumber(text: string, opts: NumberOptions = {}): ValueSplit | null {
  const tokens = text.trim().replace(/(\d)([↑↓▲▼])/g, '$1 $2').split(/[\s  ]+/).filter(Boolean)
  if (tokens.length === 0) return null
  // A lone comparator token: "< 0.01".
  let start = 0
  let prefix = ''
  if (/^(<=|>=|≤|≥|<|>)$/.test(tokens[0]) && tokens.length > 1) {
    prefix = tokens[0]
    start = 1
  }
  for (let end = tokens.length; end > start; end--) {
    const numberText = (prefix ? prefix + ' ' : '') + tokens.slice(start, end).join(' ')
    const number = parseNumber(numberText, opts)
    if (number) return { numberText, number, rest: tokens.slice(end).join(' ') }
  }
  return null
}

export interface ParsedRange {
  low: number | null
  high: number | null
  /** The range text with decorative outer parentheses removed, otherwise as printed. */
  text: string
}

/** Remove decorative brackets around a printed range: "(0,70 - 1,40)" -> "0,70 - 1,40". */
export function stripRangeBrackets(text: string): string {
  let s = text.trim().replace(/\s+/g, ' ')
  while (/^[([].*[)\]]$/.test(s)) s = s.slice(1, -1).trim()
  return s
}

/** Parse "3.5 - 5.0", "3,5 - 5,0", "< 200", "> 60", "<= 5", "4 000 - 10 000", "up to 40", "above 40", "below 5". */
export function parseRange(text: string, opts: NumberOptions = {}): ParsedRange | null {
  const s = stripRangeBrackets(text).replace(/[−]/g, '-')
  if (!s) return null
  const one = (t: string) => parseNumber(t, opts)

  // Open ranges.
  const open = /^(<=|>=|=<|=>|≤|≥|⩽|⩾|<|>)\s*(.+)$/.exec(s)
  if (open) {
    const n = one(open[2])
    // "> <40": two comparators contradict each other; never guess which one was meant.
    if (!n || n.comparator) return null
    const upper = ['<', '<=', '=<', '≤', '⩽'].includes(open[1])
    return { low: upper ? null : n.value, high: upper ? n.value : null, text: s }
  }
  const upTo = /^(?:up\s*to|jusqu['’]?\s*à|jusqu['’]?\s*a|until|max\.?|maximum|inf(?:\.|érieure?|erieure?)?\s*(?:ou\s+[ée]gale?\s+)?(?:à|a)|less than|lower than|below|under|حتى|أقل من|اقل من)\s*:?\s+(.+)$/i.exec(s)
  if (upTo) {
    const n = one(upTo[1])
    return n && !n.comparator ? { low: null, high: n.value, text: s } : null
  }
  const above = /^(?:above|over|more than|greater than|at least|sup(?:\.|érieure?|erieure?)?\s*(?:ou\s+[ée]gale?\s+)?(?:à|a)|min\.?|minimum|أكثر من|اكثر من|أعلى من|اعلى من)\s*:?\s+(.+)$/i.exec(s)
  if (above) {
    const n = one(above[1])
    return n && !n.comparator ? { low: n.value, high: null, text: s } : null
  }

  // Closed ranges: prefer a dash with spaces around it (keeps "4 000 - 10 000" intact), then a bare dash.
  const seps = [/\s+[-–—]\s+/, /\s+(?:to|à|a|إلى)\s+/i, /(?<=\d)\s*[-–—]\s*(?=\d)/]
  for (const sep of seps) {
    const parts = s.split(sep)
    if (parts.length !== 2) continue
    const a = one(parts[0])
    const b = one(parts[1])
    if (a && b && !a.comparator && !b.comparator && a.value <= b.value) return { low: a.value, high: b.value, text: s }
  }
  return null
}

// ---------------------------------------------------------------------------
// Typed text (Review corrections, hand entry, personal targets)

export interface TypedAmbiguity {
  /** The number as typed, e.g. "1,200" or "1.250". */
  token: string
  /** What it means as thousands (1200) and as a decimal (1.2). */
  thousands: number
  decimal: number
}

/**
 * A typed number that could be read two ways, or null. With the report's style unknown, "1,200" could be 1200 or
 * 1.2. On a decimal-comma report, "1.250" could be 1250 (as printed on such reports) or 1.25 (as HealthLine shows
 * numbers). "0.125", "1.25" and "1,25" are never ambiguous.
 */
export function ambiguousTypedNumber(text: string, decimalComma: boolean | null): TypedAmbiguity | null {
  const re =
    decimalComma === null ? /(?<![\d.,])([1-9]\d{0,2}),(\d{3})(?![\d.,])/ : decimalComma === true ? /(?<![\d.,])([1-9]\d{0,2})\.(\d{3})(?![\d.,])/ : null
  const m = re?.exec(text)
  if (!m) return null
  return { token: m[0], thousands: Number(m[1] + m[2]), decimal: Number(`${m[1]}.${m[2]}`) }
}

/** The plain question for an ambiguous typed number, e.g. '"1,200" could mean 1200 or 1.2. Type it without the comma, or with a point.' */
export function ambiguityMessage(a: TypedAmbiguity): string {
  const [sep, other] = a.token.includes(',') ? ['comma', 'point'] : ['point', 'comma']
  return `"${a.token}" could mean ${a.thousands} or ${a.decimal}. Type it without the ${sep}, or with a ${other}.`
}

/** A number a person typed: the number, { error } with the plain question when it could be read two ways, or null. */
export function readTypedNumber(text: string, decimalComma: boolean | null): ParsedNumber | { error: string } | null {
  const t = text.trim()
  if (!t) return null
  const a = ambiguousTypedNumber(t, decimalComma)
  if (a) return { error: ambiguityMessage(a) }
  const n = parseNumber(t, { decimalComma, typed: true })
  return n && Number.isFinite(n.value) ? n : null
}

/**
 * A typed limit (a personal target's low or high): null when empty, the number, { error } with the plain question
 * when it could be read two ways, or { error: null } when it is not a plain number (the caller says what to type).
 */
export function readTypedLimit(text: string): number | null | { error: string | null } {
  if (!text.trim()) return null
  const r = readTypedNumber(text, null)
  if (r && 'error' in r) return r
  return r && r.comparator === null ? r.value : { error: null }
}

/** A range a person typed, its text kept as typed: the range, { error } when a number is ambiguous, or null. */
export function readTypedRange(text: string, decimalComma: boolean | null): RefRange | { error: string } | null {
  const t = text.trim()
  if (!t) return null
  const a = ambiguousTypedNumber(t, decimalComma)
  if (a) return { error: ambiguityMessage(a) }
  const r = parseRange(t, { decimalComma, typed: true })
  return r ? { text: t, low: r.low, high: r.high } : null
}

// ---------------------------------------------------------------------------
// Dates

export type DateOrder = 'DMY' | 'MDY'

export interface ParsedDate {
  printed: string
  iso: string | null
  candidates: string[]
}

const MONTHS: Record<string, number> = {
  jan: 1, january: 1, janvier: 1, janv: 1,
  feb: 2, february: 2, fev: 2, fevr: 2, fevrier: 2,
  mar: 3, march: 3, mars: 3,
  apr: 4, april: 4, avr: 4, avril: 4,
  may: 5, mai: 5,
  jun: 6, june: 6, juin: 6,
  jul: 7, july: 7, juil: 7, juillet: 7,
  aug: 8, august: 8, aou: 8, aout: 8,
  sep: 9, sept: 9, september: 9, septembre: 9,
  oct: 10, october: 10, octobre: 10,
  nov: 11, november: 11, novembre: 11,
  dec: 12, december: 12, decembre: 12
}

function stripAccents(s: string): string {
  return s.normalize('NFKD').replace(/[̀-ͯ]/g, '')
}

function pad(n: number): string {
  return String(n).padStart(2, '0')
}

function validYmd(y: number, m: number, d: number): boolean {
  if (m < 1 || m > 12 || d < 1 || d > 31) return false
  const dt = new Date(Date.UTC(y, m - 1, d))
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d
}

function fullYear(y: string): number {
  const n = Number(y)
  return y.length === 2 ? (n >= 70 ? 1900 + n : 2000 + n) : n
}

/** A month written as a word, English or French, full or short ("Oct", "October", "oct.", "févr", "août"). */
const MONTH_WORD = '(?:jan|feb|f[eé]v|mar|apr|avr|may|mai|jun|juin|jul|juil|aug|ao[uû]|sep|oct|nov|d[eé]c)[a-zA-Zéû]*'

/**
 * A pattern that finds printed dates in running text (used to locate them on a page): 2026-10-14, 14/10/2026,
 * 14.10.2026, 14-Oct-2026, 06 Oct 2026 (also after a weekday, "Tue 06 Oct 2026"), 6th Oct 26, Oct 6, 2026.
 */
export const DATE_PATTERN = new RegExp(
  '\\b(\\d{4}[-/.]\\d{1,2}[-/.]\\d{1,2}' +
    '|\\d{1,2}[/.-]\\d{1,2}[/.-]\\d{2,4}' +
    `|\\d{1,2}(?:st|nd|rd|th|er)?[\\s/.-]+${MONTH_WORD}\\.?,?[\\s/.-]+(?:\\d{4}|\\d{2}(?!\\d))` +
    `|${MONTH_WORD}\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?,?\\s+\\d{4})\\b`,
  'i'
)

/** A printed time after a date: "07:55", "à 07h55", "3:30 PM", "3:30 p.m." -> "15:30"; null when there is none (audit A33). */
export function readPrintedTime(after: string): string | null {
  const t = TIME_PATTERN.exec(after)
  if (!t) return null
  let h = Number(t[1])
  const min = Number(t[2])
  if (t[3]) {
    const pm = t[3].toLowerCase().startsWith('p')
    if (pm && h < 12) h += 12
    if (!pm && h === 12) h = 0
  }
  return h < 24 && min < 60 ? `${pad(h)}:${pad(min)}` : null
}

const TIME_PATTERN = /(?:^|\s)(?:à\s+|a\s+|at\s+|-\s*)?(\d{1,2})\s*[:h]\s*(\d{2})(?::\d{2})?(?!\d)(?:\s*(am|pm|a\.m\.?|p\.m\.?)(?!\p{L}))?/iu

/**
 * Parse a printed date (with optional time). DD/MM vs MM/DD: when both readings are valid and
 * differ, iso is null and both are returned as candidates (day-first reading first), unless
 * `order` is known from the lab's layout memory.
 */
export function parseDate(text: string, order: DateOrder | null = null): ParsedDate | null {
  const printed = text.trim()
  const m = DATE_PATTERN.exec(printed)
  if (!m) return null
  const datePart = m[1]
  const after = printed.slice(m.index + m[0].length)
  const time = readPrintedTime(after)
  const withTime = (iso: string) => (time ? `${iso}T${time}` : iso)

  let ymd: [number, number, number][] = []
  let iso: string | null = null
  let ambiguous = false
  let mm = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(datePart)
  if (mm) {
    ymd = [[Number(mm[1]), Number(mm[2]), Number(mm[3])]]
  } else if ((mm = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/.exec(datePart))) {
    const a = Number(mm[1])
    const b = Number(mm[2])
    const y = fullYear(mm[3])
    const dmy: [number, number, number] = [y, b, a]
    const mdy: [number, number, number] = [y, a, b]
    const dmyOk = validYmd(...dmy)
    const mdyOk = validYmd(...mdy)
    if (dmyOk && mdyOk && a !== b) {
      if (order === 'DMY') ymd = [dmy]
      else if (order === 'MDY') ymd = [mdy]
      else {
        ymd = [dmy, mdy]
        ambiguous = true
      }
    } else if (dmyOk) ymd = [dmy]
    else if (mdyOk) ymd = [mdy]
  } else if ((mm = /^(\d{1,2})(?:st|nd|rd|th|er)?[\s/.-]+([A-Za-zÀ-ÿ]{3,9})\.?,?[\s/.-]+(\d{4}|\d{2})$/i.exec(datePart))) {
    const mon = MONTHS[stripAccents(mm[2]).toLowerCase()]
    if (mon) ymd = [[fullYear(mm[3]), mon, Number(mm[1])]]
  } else if ((mm = /^([A-Za-zÀ-ÿ]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})$/i.exec(datePart))) {
    // Month first ("Oct 6, 2026"): never ambiguous, the month is a word.
    const mon = MONTHS[stripAccents(mm[1]).toLowerCase()]
    if (mon) ymd = [[Number(mm[3]), mon, Number(mm[2])]]
  }
  ymd = ymd.filter((d) => validYmd(...d))
  if (ymd.length === 0) return { printed, iso: null, candidates: [] }
  const candidates = ymd.map(([y, mo, d]) => withTime(`${y}-${pad(mo)}-${pad(d)}`))
  if (!ambiguous) iso = candidates[0]
  return { printed, iso, candidates: ambiguous ? candidates : [] }
}

// ---------------------------------------------------------------------------
// Words printed in result and flag columns

function fold(s: string): string {
  return stripAccents(s).toLowerCase().replace(/\s+/g, ' ').trim()
}

const QUALITATIVE = new Set(
  [
    'negative', 'positive', 'trace', 'traces', 'nil', 'none', 'absent', 'present', 'normal', 'abnormal',
    'detected', 'not detected', 'non detected', 'undetected', 'reactive', 'non reactive', 'non-reactive', 'nonreactive',
    'indeterminate', 'inconclusive', 'equivocal', 'borderline', 'few', 'rare', 'many', 'moderate', 'small', 'large', 'occasional',
    'clear', 'cloudy', 'turbid', 'hazy', 'slightly turbid', 'slightly cloudy', 'yellow', 'pale yellow', 'light yellow', 'dark yellow',
    'straw', 'amber', 'red', 'brown', 'orange', 'colourless', 'colorless', 'pink',
    'negatif', 'negative', 'positif', 'positive', 'traces', 'absence', 'presence', 'present', 'presente', 'absente',
    'limpide', 'clair', 'claire', 'trouble', 'legerement trouble', 'jaune', 'jaune clair', 'jaune pale', 'jaune fonce', 'ambre', 'ambree', 'incolore', 'rouge',
    'rares', 'quelques', 'nombreux', 'nombreuses', 'detecte', 'non detecte', 'douteux', 'indetermine',
    '+', '++', '+++', '++++', '1+', '2+', '3+', '4+', '+/-', '±',
    'سلبي', 'ايجابي', 'إيجابي', 'آثار', 'اثار', 'طبيعي', 'صافي', 'رائق', 'اصفر', 'أصفر', 'عكر'
  ].map(fold)
)

/** A qualitative result word as labs print it ("Negative", "Trace", "Négatif", "Clear", "2+"). */
export function isQualitativeWord(text: string): boolean {
  const t = fold(text)
  return t.length > 0 && QUALITATIVE.has(t)
}

const FLAG_TOKENS = new Set(
  [
    'h', 'l', 'hh', 'll', 'h*', 'l*', '*', '**', '***', 'c', 'ch', 'cl', 'a', 'n', 'b', 'hi', 'lo',
    '↑', '↓', '↑↑', '↓↓', '▲', '▼', '▲▲', '▼▼', '!', '!!',
    'high', 'low', 'critical', 'abnormal', 'panic', 'haut', 'bas', 'eleve', 'elevee', 'anormal', 'critique', 'tres eleve',
    'مرتفع', 'منخفض', 'حرج', 'غير طبيعي', 'عالي', 'منخفضة', 'مرتفعة'
  ].map(fold)
)

/** Flags printed as words in a comment or remarks column ("Above range", "Below normal", "Au-dessus"). */
const FLAG_PHRASES = new Set(
  [
    'above', 'below', 'above range', 'below range', 'above normal', 'below normal', 'above reference', 'below reference',
    'above the range', 'below the range', 'above limit', 'below limit', 'out of range', 'outside range', 'outside the range',
    'elevated', 'raised', 'increased', 'decreased', 'reduced', 'very high', 'very low', 'critical high', 'critical low',
    'critically high', 'critically low', 'high critical', 'low critical',
    'au-dessus', 'au dessus', 'en dessous', 'en-dessous', 'au-dessous', 'au dessous', 'hors normes', 'hors norme',
    'superieur', 'inferieur', 'augmente', 'augmentee', 'diminue', 'diminuee', 'faible', 'tres bas', 'tres basse', 'tres elevee',
    'اعلى من الطبيعي', 'أعلى من الطبيعي', 'اقل من الطبيعي', 'أقل من الطبيعي'
  ].map(fold)
)

/**
 * True when every space-separated token is a flag mark ("H", "▲ High", "HH", "↓", "مرتفع"), or the text is a
 * flag written as words ("Above range", "▲ Above range").
 */
export function isFlagText(text: string): boolean {
  const t = fold(text)
  if (!t) return false
  if (FLAG_TOKENS.has(t) || FLAG_PHRASES.has(t)) return true
  if (t.split(' ').every((tok) => FLAG_TOKENS.has(tok))) return true
  // Marks around a worded flag: "▲ Above range", "Above range (H)".
  const words = t.split(' ').filter((tok) => !FLAG_TOKENS.has(tok.replace(/^\((.*)\)$/, '$1')))
  return words.length > 0 && words.length < t.split(' ').length && FLAG_PHRASES.has(words.join(' '))
}
