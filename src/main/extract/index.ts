// Text-PDF reader for Stage 1: pdf.js text items with positions -> ExtractedReport.
// Rows are found geometrically (header words in English, French or Arabic name the columns), so no
// lab's coordinates are hard-coded. Printed text is kept exactly as printed; parsing sits beside it.
import type { Comparator, Lang, RefRange, ReviewField, ReviewIssue, Sex, SourceBox, TestDef } from '../../shared/types'
import { rangeStatus } from '../../core/calc'
import { canLearnLabAlias, matchTest, normalizeLabel, type LabAlias } from '../../core/match'
import {
  DATE_PATTERN,
  decimalStyleOf,
  isFlagText,
  isQualitativeWord,
  parseDate,
  parseNumber,
  parseRange,
  splitLeadingNumber,
  stripRangeBrackets,
  unclearPrintedNumber,
  type NumberOptions
} from '../../core/parse'
import { checkPlausibility, checkUnit, isKnownUnit, plausibleBounds } from '../../core/plausibility'
import { reportSamplesOf, sampleContradicts, sampleQuestion, type ReportSamples } from '../../core/sample'
import { isUnitlessUnit } from '../../core/units'
import { chooseNormalTier, continuesTiers, parseTierLine, type Tier } from '../../core/tiers'
import { isPerFieldUnit, readInterval } from '../../core/interval'
import { readPdf } from './pdf'
import type { PageReading as PdfPage, TextItem } from './page'
import { columnOf, detectHeader, headerKind, inPanel, joinItems, splitPanels, toLines, toPhrases, type ColumnKind, type Line, type TableHeader } from './layout'
import { readRowDetails } from './row-details'
import { ExtractError, type ExtractedReport, type ExtractedRow, type PagePatient, type PrintedDate } from './types'

export { ExtractError } from './types'
export type { ExtractedReport, ExtractedRow, PrintedDate } from './types'
export type { PageReading, TextItem, ReaderKind, PageImageInfo } from './page'

export interface ExtractOptions {
  catalogue: TestDef[]
  labAliases?: LabAlias[]
}

type Cells = Partial<Record<ColumnKind, TextItem[]>>

interface TableLine {
  /** The line's items in this table (all of them unless tables are printed side by side). */
  line: Line
  /** The whole printed line. */
  src: Line
  header: TableHeader
  cells: Cells
  anchor: boolean
}

interface Anchor {
  tl: TableLine
  section: string | null
  labelItems: TextItem[] // on the anchor line
  labelFragments: { items: TextItem[]; dy: number; ambiguous: boolean }[]
  fragments: Partial<Record<ColumnKind, TextItem[][]>> // continuation text from nearby lines
  /** A line inside the table that holds a number but could not be read as a result (OCR and vision pages). */
  unread?: boolean
}

const ARABIC_LETTER = /[؀-ۿݐ-ݿ]/g
const LATIN_LETTER = /[A-Za-zÀ-ÿ]/g

// ---------------------------------------------------------------------------
// Small helpers

function boxOf(items: TextItem[], page: PdfPage): SourceBox | null {
  if (!items.length) return null
  const x0 = Math.min(...items.map((i) => i.x0))
  const x1 = Math.max(...items.map((i) => i.x1))
  const top = Math.min(...items.map((i) => i.top))
  const bottom = Math.max(...items.map((i) => i.bottom))
  const clamp = (v: number) => Math.min(1, Math.max(0, v))
  const r = (v: number) => Math.round(v * 10000) / 10000
  return {
    page: page.page,
    x: r(clamp(x0 / page.width)),
    y: r(clamp(top / page.height)),
    w: r(clamp((x1 - x0) / page.width)),
    h: r(clamp((bottom - top) / page.height))
  }
}

/** Part of a line (the items in one of several side-by-side tables), or null when it has none there. */
function subLine(line: Line, items: TextItem[]): Line | null {
  if (!items.length) return null
  if (items.length === line.items.length) return line
  return { ...line, items, top: Math.min(...items.map((i) => i.top)), bottom: Math.max(...items.map((i) => i.bottom)) }
}

function lineText(line: Line): string {
  return joinItems(line.items)
}

function arabicShare(text: string): number {
  const ar = (text.match(ARABIC_LETTER) ?? []).length
  const la = (text.match(LATIN_LETTER) ?? []).length
  return ar + la === 0 ? 0 : ar / (ar + la)
}

const CONTINUED = /\s*[-–(]*\s*(?:\(?\s*(?:cont(?:inued|\.|'d)?|suite|تابع)\s*\)?)\s*$/i

function cleanSection(text: string): string {
  return text.replace(CONTINUED, '').trim()
}

/**
 * A label printed in two languages on one line ("السكر الصيامي  Glucose (fasting)"): the Latin name and the
 * Arabic one, or null when the label is one name. A Latin abbreviation inside an Arabic name ("الكولسترول
 * الجيد HDL", "HbA1c") is part of that name: only a real Latin word (four lowercase letters in a row) makes a
 * second name. Each script sits on its own side; marks without letters go with the Latin side, and a
 * low-confidence Latin misreading at the boundary (Arabic script OCR read as Latin) with the Arabic side.
 */
function splitBilingual(items: TextItem[]): { latin: TextItem[]; arabic: TextItem[] } | null {
  if (items.length < 2 || !items.some((i) => i.arabic)) return null
  const sorted = [...items].sort((a, b) => a.x0 - b.x0)
  const kind = (i: TextItem) => (i.arabic ? 'ar' : /[A-Za-zÀ-ÿ]/.test(i.str) && (i.conf === undefined || i.conf >= 0.5) ? 'la' : 'other')
  for (let k = 1; k < sorted.length; k++) {
    const left = sorted.slice(0, k)
    const right = sorted.slice(k)
    for (const [ar, la] of [
      [left, right],
      [right, left]
    ]) {
      if (ar.some((i) => kind(i) === 'la') || la.some((i) => i.arabic)) continue
      // The Latin side starts (at the boundary) with a Latin word, not a stray mark.
      const edge = la === right ? la[0] : la[la.length - 1]
      if (kind(edge) !== 'la') continue
      if (!/[a-zà-ÿ]{4}/.test(la.map((i) => i.str).join(' '))) continue
      if ((ar.map((i) => i.str).join('').match(ARABIC_LETTER) ?? []).length < 2) continue
      return { latin: la, arabic: ar }
    }
  }
  return null
}

/**
 * Safety net for OCR and vision pages: a line inside a table (between its first and last result, or just
 * after) that holds a number but became no row, no wrapped part of a row, no heading and no comment. It is
 * kept as a row to check, so nothing printed in a table silently disappears. Above the first result only a
 * line shaped like a row (a label and a number beside it) counts: the rest there is the header band.
 */
function unreadLine(tl: TableLine, pageAnchors: TableLine[]): boolean {
  const text = lineText(tl.line)
  if (!/\d/.test(text) || COMMENT_START.test(text) || FOOTERISH.test(text)) return false
  const own = pageAnchors.filter((a) => a.header === tl.header)
  if (!own.length) return false
  // Specks and rule remnants: a line far thinner than the table's rows, or read with no confidence at all.
  const rowH = [...own.map((a) => a.line.h)].sort((x, y) => x - y)[Math.floor(own.length / 2)]
  if (tl.line.h < 0.6 * rowH) return false
  const confs = tl.line.items.map((i) => i.conf).filter((c): c is number => c !== undefined)
  if (confs.length && confs.reduce((x, y) => x + y, 0) / confs.length < 0.35) return false
  const first = own[0].line
  const last = own[own.length - 1].line
  if (tl.line.yc > last.yc + 2.5 * Math.max(last.h, tl.line.h)) return false
  if (tl.line.yc < first.yc) {
    const label = joinItems(tl.cells.test ?? [])
    const numberBeside = (Object.entries(tl.cells) as [ColumnKind, TextItem[]][]).some(([k, items]) => k !== 'test' && /\d/.test(joinItems(items)))
    return /\p{L}{2}/u.test(label) && numberBeside
  }
  return true
}

/**
 * Safety net for text pages: a line inside a table with a test name and something printed in its result cell
 * that became no row (a word or mark HealthLine does not know). It is kept as a row to check, so a printed result
 * never silently disappears. Numbers alone are not required: "Clear Amber" or "Trace ++" count too.
 */
function unreadTextLine(tl: TableLine, pageAnchors: TableLine[]): boolean {
  const text = lineText(tl.line)
  if (COMMENT_START.test(text) || FOOTERISH.test(text)) return false
  const label = joinItems(tl.cells.test ?? [])
  if (!/\p{L}{2}/u.test(label) || label.split(' ').length > 8) return false
  const result = joinItems(tl.cells.result ?? []).trim()
  if (!result || isPlaceholder(result)) return false
  // A clock time ("Collection Time 8:50") is a detail of the sample, not a result.
  if (/^\d{1,2}\s*[:h]\s*\d{2}(?:\s*[.·\-–—]+)?$/.test(result)) return false
  const own = pageAnchors.filter((a) => a.header === tl.header)
  if (!own.length) return false
  const first = own[0].line
  const last = own[own.length - 1].line
  if (tl.line.yc < first.yc - 2.5 * Math.max(first.h, tl.line.h)) return false
  if (tl.line.yc > last.yc + 2.5 * Math.max(last.h, tl.line.h)) return false
  return true
}

/**
 * A result printed as a note in the name column, under the table's rows ("Progressive Motility: 10%"): the line is
 * split into its name, number and unit, so it becomes an ordinary row. Only a whole line of that exact shape.
 */
function noteResult(cells: Cells): void {
  const keys = Object.keys(cells)
  if (keys.length !== 1 || keys[0] !== 'test') return
  const items = cells.test!
  const text = joinItems(items).trim()
  const m = /^(\p{L}[\p{L}\s.,'’()/-]{1,40}?)\s*:\s*([<>≤≥]?\s*\d+(?:[.,]\d+)?)\s*(%|[\p{L}µ/]+(?:\/[\p{L}]+)?)?$/u.exec(text)
  if (!m || COMMENT_START.test(m[1])) return
  const first = items[0]
  const last = items[items.length - 1]
  const x0 = first.x0
  const per = (last.x1 - x0) / Math.max(text.length, 1)
  const piece = (str: string, from: number): TextItem => ({ ...first, str, x0: x0 + from * per, x1: x0 + (from + str.length) * per })
  const valueAt = text.indexOf(m[2], m[1].length)
  cells.test = [piece(m[1].trim(), 0)]
  cells.result = [piece(m[2].replace(/\s+/g, ''), valueAt)]
  if (m[3]) cells.unit = [piece(m[3], text.lastIndexOf(m[3]))]
}

/** A unit cell without a flag printed in front of it ("L ml" -> "ml"). */
function unitPart(text: string): string {
  const m = /^(\S+)\s+(.+)$/.exec(text.trim())
  return m && isFlagText(m[1]) && !DETECTION_FLAGS.test(m[1]) ? m[2] : text
}

/** Why a row's test was not decided, in one plain sentence. One candidate: its unit (or a word result) did not fit. */
function unknownTestMessage(name: string, candidates: { testId: string }[], unit: string | null, catalogue: TestDef[]): string {
  if (!candidates.length) return `"${name || 'This row'}" is not a test HealthLine knows yet.`
  if (candidates.length > 1) return `"${name}" could be more than one test; choose the right one.`
  const t = catalogue.find((x) => x.id === candidates[0].testId)
  const test = t?.name ?? 'the closest test'
  return unit ? `Probably ${test}, but the unit "${unit}" does not fit it; choose the test.` : `Probably ${test}; choose the test to be sure.`
}

/** The row kept for an unread table line: its label and printed text, nothing parsed, always checked. */
function unreadRow(a: Anchor, page: PdfPage, position: number, opts: ExtractOptions, labName: string | null, report: ReportSamples): ExtractedRow {
  const cells = a.tl.cells
  const labelItems = cells.test ?? []
  const pair = splitBilingual(labelItems)
  const nameItems = pair ? pair.latin : labelItems
  const reportedName = joinItems(nameItems)
  const rest = a.tl.line.items.filter((i) => !labelItems.includes(i))
  const match = reportedName ? matchTest(reportedName, opts.catalogue, opts.labAliases ?? [], { labName, section: a.section, report }) : { testId: null, candidates: [] }
  const confs = a.tl.line.items.map((i) => i.conf).filter((c): c is number => c !== undefined)
  const fieldBoxes: ExtractedRow['fieldBoxes'] = {}
  const tb = boxOf(nameItems, page)
  const vb = boxOf(rest, page)
  if (tb) fieldBoxes.test = tb
  if (vb) fieldBoxes.value = vb
  return {
    position,
    section: a.section,
    reportedName,
    labelAlt: pair ? joinItems(pair.arabic) : null,
    reportedText: joinItems(rest),
    value: null,
    comparator: null,
    decimals: null,
    qualitative: null,
    unit: null,
    refText: null,
    refLow: null,
    refHigh: null,
    labFlag: null,
    current: true,
    testId: match.testId,
    candidates: match.candidates,
    box: boxOf(a.tl.line.items, page),
    fieldBoxes,
    issues: [issueFor('value', 'unparsed', 'meaning', 'HealthLine found this line in the table but could not read it as a result.')],
    confidence: confs.length ? Math.round(Math.min(...confs) * 1000) / 1000 : null
  }
}

/**
 * A line printed just under a table's header that belongs to the header: it carries a date (the date over a
 * Previous or Current column) and either names a column too ("Ref values") or holds no number besides dates,
 * times and years. Any column order: only the line's own words decide.
 */
function headerBandLine(line: Line): boolean {
  const text = lineText(line)
  const dated = new RegExp(DATE_PATTERN.source, DATE_PATTERN.flags + 'g')
  if (!dated.test(text)) return false
  const misread = line.items.some((i) => i.conf !== undefined)
  const namesColumn = toPhrases(line.items, 0.45).some((p) => headerKind(p.text, misread))
  const rest = text
    .replace(dated, ' ')
    .replace(/\b\d{1,2}\s*[:h]\s*\d{2}\b/g, ' ')
    .replace(/\b(?:19|20)\d{2}\b/g, ' ')
  return namesColumn || !/\d/.test(rest)
}

/**
 * A mark some labs print in an empty unit cell ("." or "-"): it means "no unit", never a unit or part of a value.
 * Only ever applied to a whole cell or a separate trailing item, never inside a number.
 */
const PLACEHOLDER = /^[.·\-–—]+$/
export function isPlaceholder(text: string | null | undefined): boolean {
  return !!text && PLACEHOLDER.test(text.trim())
}

/** Every word is a result word ("Clear Amber", "Pale yellow"): a word result, not prose. */
function allQualitativeWords(text: string): boolean {
  const words = text.trim().split(/\s+/)
  return words.length > 0 && words.length <= 3 && words.every((w) => isQualitativeWord(w))
}

/** Does a result-column text look like a value (and not prose, a date or a heading)? */
function looksLikeValue(resultText: string, wholeLine: string, hasLabelOrUnit: boolean, textPage = false): boolean {
  // A "no unit" mark that fell into the result column ("Negative .") is not part of the value.
  const t = resultText.trim().replace(/\s+[.·\-–—]+$/, '')
  if (!t) return false
  if (DATE_PATTERN.test(t) || /\b\d{1,2}[:h]\d{2}\b/.test(t)) return false
  if (splitLeadingNumber(t)) return true
  const words = t.split(/\s+/)
  const flagless = words.filter((w, i) => i === 0 || !isFlagText(w)).join(' ')
  if (isQualitativeWord(t) || isQualitativeWord(flagless)) return true
  if (hasLabelOrUnit && allQualitativeWords(t)) return true
  // A short description in the result cell ("White, opaque", "Grey, opalescent"): a word result.
  // Text pages only (a scan's words may be a misread), never a comment line.
  if (textPage && hasLabelOrUnit && /^\p{L}[\p{L}\s,'’/-]*$/u.test(t) && t.split(/\s+/).length <= 4 && !COMMENT_START.test(wholeLine.trim())) return true
  // Something unreadable in a value cell of a real table row: keep it so it reaches review.
  const prose = wholeLine.split(/\s+/).length > 8
  return /\d/.test(t) && hasLabelOrUnit && !prose
}

const DETECTION_FLAGS = /^(<=|>=|≤|≥|<|>)$/

// ---------------------------------------------------------------------------
// Report metadata (lab, patient, dates, accession)

const LABELS: { field: 'collected' | 'reported' | 'dob' | 'patient' | 'sex' | 'accession'; re: RegExp }[] = [
  { field: 'collected', re: /^(?:sample\s+collected|specimen\s+collected|collected(?:\s+on)?|collection(?:\s+date)?|date\s+of\s+collection|sample\s+date|sampling\s+date|specimen\s+date|date\s+sampled|date\s+of\s+sampling|drawn(?:\s+on)?|prélevé\s+le|preleve\s+le|prélèvement(?:\s+du)?|prelevement(?:\s+du)?|date\s+de\s+prélèvement|تاريخ\s+سحب\s+العين[ةه]|تاريخ\s+السحب)(?![A-Za-z])\s*[:.]*\s*/i },
  { field: 'reported', re: /^(?:date(?=\s*:)|print(?:ed)?\s+date|printed\s+on|report\s+date|reported(?:\s+on)?|released(?:\s+on)?|issued(?:\s+on)?|issue\s+date|date\s+issued|date\s+of\s+report|édité\s+le|edite\s+le|compte\s+rendu\s+du|date\s+du\s+compte\s+rendu|date\s+d['’]édition|تاريخ\s+التقرير)\s*[:.]*\s*/i },
  { field: 'dob', re: /^(?:date\s+of\s+birth|dob|d\.o\.b\.?|birth\s+date|born(?:\s+on)?|né\(e\)\s+le|née?\s+le|date\s+de\s+naissance|تاريخ\s+الولادة|تاريخ\s+الميلاد)\s*[:.]*\s*/i },
  { field: 'sex', re: /^(?:sex\s*\/\s*age|sex|gender|sexe|الجنس)(?![A-Za-z])\s*[:.]*\s*/i },
  { field: 'accession', re: /^(?:accession(?:\s+no\.?|\s+number)?|lab\s+no\.?|lab\s+number|(?:lab\s+)?ref(?:erence)?\.?(?:\s+no\.?)?(?![A-Za-z])|order(?:\s+no\.?)?|sample\s+id|specimen\s+id|request(?:\s+no\.?)?|dossier\s+n[°o]\.?|demande\s+n[°o]|n[°o]\s+de\s+dossier|رقم\s+الطلب|رقم\s+العينة)\s*[:.]*\s*/i },
  { field: 'patient', re: /^(?:patient(?:\s+name)?|patient\s*:|name|nom(?:\s+du\s+patient)?|اسم\s+المريض)(?![A-Za-z])\s*[:.]*\s*/i }
]

interface Meta {
  labName: string | null
  labLocation: string | null
  accession: string | null
  patientName: string | null
  dob: PrintedDate | null
  sex: Sex | null
  collected: PrintedDate | null
  reported: PrintedDate | null
}

function compact(text: string): string {
  return text.replace(/\s+/g, '')
}

function matchLabel(text: string): { field: (typeof LABELS)[number]['field']; rest: string } | null {
  // Letter-spaced labels ("PATIEN T") are read without their spaces when the whole phrase is a label.
  const candidates = [text, compact(text).length <= 16 && /^([^\s]+\s)+[^\s]+$/.test(text) ? compact(text) : null].filter(Boolean) as string[]
  for (const t of candidates) {
    for (const l of LABELS) {
      const m = l.re.exec(t)
      if (m) return { field: l.field, rest: t.slice(m[0].length).replace(/^[\s.:…]+/, '').trim() }
    }
  }
  return null
}

/** An accession number: a short code printed in capitals and digits ("CV 26 11842", "QR-25-00731"), else its first token with a digit. */
function accessionFrom(v: string): string | null {
  const tokens = v.trim().split(/\s+/)
  if (DATE_PATTERN.test(v)) return tokens.find((t) => /\d/.test(t) && !DATE_PATTERN.test(t)) ?? null
  if (tokens.length <= 5 && /\d/.test(v) && tokens.every((t) => /^[A-Z0-9][A-Z0-9/.-]*$|^\/$/.test(t))) return tokens.join(' ')
  return tokens.find((t) => /\d/.test(t)) ?? null
}

function sexFrom(text: string): Sex | null {
  const t = text.toLowerCase()
  if (/\b(female|féminin|feminin|femme|f)\b|أنثى|انثى/.test(t)) return 'female'
  if (/\b(male|masculin|homme|m)\b|ذكر/.test(t)) return 'male'
  return null
}

function cleanName(text: string): string | null {
  let s = text.replace(/[.…]{2,}/g, ' ').trim()
  s = s.split(/\s\/\s|\s·\s|\(/)[0]
  s = s.replace(/^(?:m\.|mme\.?|mlle\.?|mr\.?|mrs\.?|ms\.?|miss|monsieur|madame)\s+/i, '').trim()
  s = s.replace(/[,;:]+$/, '').trim()
  return s && /\p{L}/u.test(s) && !/\d/.test(s) ? s : null
}

function printedDate(text: string): PrintedDate | null {
  const d = parseDate(text)
  if (!d) return null
  // Keep exactly the printed date (and time) rather than the whole label text.
  const m = DATE_PATTERN.exec(text)
  let printed = text
  if (m) {
    const after = text.slice(m.index + m[0].length)
    const time = /^\s*(?:à|a|at|-)?\s*\d{1,2}\s*[:h]\s*\d{2}(?:\s*(?:am|pm))?/i.exec(after)
    printed = (m[0] + (time ? time[0] : '')).trim()
  }
  return { printed, iso: d.iso, candidates: d.candidates }
}

/** A person's name printed beside a patient label: two words or more (one may be an initial), never "Patient information" or "Patient ID". */
function personName(v: string): string | null {
  const name = cleanName(v)
  if (!name || !/\p{L}{2,}/u.test(name) || (name.match(/\p{L}+/gu)?.length ?? 0) < 2) return null
  return /\b(?:id|information|details|data|copy|signature|sex|age|report|type|number|address|status|instructions?)\b/i.test(name) ? null : name
}

/** The report details above the table. `labelled`: only what stands beside a label, no guesses from loose text. */
function readMeta(page: PdfPage, lines: Line[], headerTop: number, rtl: boolean, labelled = false): Meta {
  const meta: Meta = { labName: null, labLocation: null, accession: null, patientName: null, dob: null, sex: null, collected: null, reported: null }
  const top = lines.filter((l) => l.yc < headerTop)

  // Lab name: the largest text naming a laboratory near the top of page 1.
  const LAB = /laborator|laboratoire|\blabo\b|diagnostic|medical lab|clinic|clinique|hospital|hôpital|polyclinic|مختبر/i
  const NOT_LAB = /report|rapport|compte rendu|cumulative|résultats|results/i
  let best: { text: string; h: number; line: number } | null = null
  top.forEach((l, li) => {
    for (const p of toPhrases(l.items, 2)) {
      if (!LAB.test(p.text) || NOT_LAB.test(p.text) || arabicShare(p.text) > 0.5) continue
      const h = Math.max(...p.items.map((i) => i.h))
      if (!best || h > best.h + 0.5) best = { text: p.text, h, line: li }
    }
  })
  if (best) {
    const b = best as { text: string; h: number; line: number }
    meta.labName = b.text
    // The address is the next line starting under the lab name.
    const nameLine = top[b.line]
    const nameX = Math.min(...nameLine.items.map((i) => i.x0))
    const next = top.slice(b.line + 1, b.line + 4).find((l) => Math.abs(Math.min(...l.items.map((i) => i.x0)) - nameX) < 2 * nameLine.h) ?? top[b.line + 1]
    if (next) {
      const first = toPhrases(next.items, 2)[0]?.text ?? ''
      const seg = first.split(/\s[·|—–*-]\s|\s\+\d|\b(?:Tel|Tél|Phone|Fax)\b/i)[0]
      const parts = seg.split(',').map((s) => s.replace(/\([^)]*\)/g, '').trim()).filter(Boolean)
      const place = parts[parts.length - 1]
      if (place && parts.length > 1 && !/\d/.test(place)) meta.labLocation = place
    }
  }

  const phrasesByLine = top.map((l) => {
    const ps = toPhrases(l.items)
    return rtl ? [...ps].reverse() : ps
  })
  /** Where a label's value may be: after it on the same line, or under it (a row of labels over a row of values). */
  const valuesFor = (li: number, pi: number): string[] => {
    const ps = phrasesByLine[li]
    const p = ps[pi]
    const out: string[] = []
    const below = top[li + 1]
    if (below && below.yc - top[li].yc < 2.2 * top[li].h) {
      const hit = phrasesByLine[li + 1].find((q) => q.x0 < p.x1 + 2 && q.x1 > p.x0 - 2)
      if (hit && !matchLabel(hit.text)) out.push(hit.text)
    }
    const next = ps[pi + 1]
    if (next && !matchLabel(next.text)) {
      out.push(next.text)
      // A value printed in spaced-out words ("Tue  06 Oct  2026  07:55"): the phrases up to the next label.
      let k = pi + 2
      while (k < ps.length && !matchLabel(ps[k].text)) k++
      if (k > pi + 2) out.push(ps.slice(pi + 1, k).map((q) => q.text).join(' '))
    }
    return out
  }
  const firstOf = <T>(values: string[], read: (v: string) => T | null): T | null => {
    for (const v of values) {
      const r = read(v)
      if (r) return r
    }
    return null
  }

  phrasesByLine.forEach((ps, li) => {
    ps.forEach((p, pi) => {
      const lab = matchLabel(p.text)
      if (!lab) return
      const values = lab.rest ? [lab.rest] : valuesFor(li, pi)
      if (!values.length) return
      switch (lab.field) {
        case 'collected':
          meta.collected ??= firstOf(values, printedDate)
          break
        case 'reported':
          meta.reported ??= firstOf(values, printedDate)
          break
        case 'dob':
          meta.dob ??= firstOf(values, printedDate)
          meta.sex ??= firstOf(values, (v) => sexFrom(v.replace(DATE_PATTERN, '')))
          break
        case 'sex':
          meta.sex ??= firstOf(values, sexFrom)
          break
        case 'accession':
          meta.accession ??= firstOf(values, accessionFrom)
          break
        case 'patient':
          if (labelled) {
            // "Name" alone can be a table's column title.
            if (!/^(?:name|nom)(?!\s+du\s+patient)(?![^:]*:)/i.test(p.text)) meta.patientName ??= firstOf(values, personName)
          } else if (!meta.patientName) {
            const value = values.find((v) => cleanName(v)) ?? null
            if (!value) break
            meta.patientName = cleanName(value)
            const inner = /\(([^)]*)\)?/.exec(value)?.[1]
            if (inner) {
              meta.sex ??= sexFrom(inner)
              const dobM = /(?:né\(e\)|née?|born|dob)\s*(?:le|on)?\s*[:.]?\s*(.+)$/i.exec(inner)
              if (dobM) meta.dob ??= printedDate(dobM[1])
            }
          }
          break
      }
    })
  })

  if (labelled) return meta
  const all = top.map(lineText).join('\n')
  if (!meta.patientName) {
    const m = /(?:^|\s)((?:M\.|Mme|Mlle|Mr\.?|Mrs\.?|Ms\.?|Monsieur|Madame)\s+[\p{L}' -]+)/u.exec(all)
    if (m) meta.patientName = cleanName(m[1])
  }
  if (!meta.dob) {
    const m = /(?:né\(e\)|née?|born|DOB|date of birth)\s*(?:le|on)?\s*[:.]?\s*(\S+)/i.exec(all)
    if (m) meta.dob = printedDate(m[1])
  }
  if (!meta.sex) {
    const m = /\b(male|female|masculin|féminin|homme|femme)\b|ذكر|أنثى/i.exec(all)
    if (m) meta.sex = sexFrom(m[0])
  }
  return meta
}

/** The patient each page prints beside a label. `tops` is where each page's table starts (Infinity: no table). */
/** What each page prints about itself beside a label: whose it is, and the day its sample was collected. */
function readPageHeads(pages: PdfPage[], pageLines: Line[][], tops: number[]): Required<Pick<ExtractedReport, 'pagePatients' | 'pageCollected'>> {
  const pagePatients: PagePatient[] = []
  const pageCollected: NonNullable<ExtractedReport['pageCollected']> = []
  pages.forEach((p, i) => {
    const m = readMeta(p, pageLines[i], tops[i], arabicShare(joinItems(p.items)) >= 0.3, true)
    if (m.patientName || m.dob) pagePatients.push({ page: p.page, name: m.patientName, dateOfBirth: m.dob })
    if (m.collected) pageCollected.push({ page: p.page, collected: m.collected })
  })
  return { pagePatients, pageCollected }
}

function detectLanguage(text: string): Lang | 'mixed' {
  const share = arabicShare(text)
  if (share >= 0.3) return 'ar'
  const words = text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .split(/[^a-z]+/)
  const FR = new Set(['le', 'la', 'les', 'de', 'du', 'des', 'resultat', 'unite', 'unites', 'valeurs', 'reference', 'preleve', 'edite', 'analyse', 'biochimie', 'hematologie', 'sexe', 'dossier', 'compte', 'rendu', 'normes', 'et', 'par', 'medecin', 'laboratoire', 'masculin', 'feminin'])
  const EN = new Set(['the', 'of', 'and', 'test', 'result', 'unit', 'range', 'collected', 'reported', 'patient', 'birth', 'sex', 'report', 'laboratory', 'male', 'female', 'by', 'for', 'reference'])
  let fr = 0
  let en = 0
  for (const w of words) {
    if (FR.has(w)) fr++
    if (EN.has(w)) en++
  }
  const base: Lang = fr > en ? 'fr' : 'en'
  if (share >= 0.1) return 'mixed'
  return base
}

// ---------------------------------------------------------------------------
// Table rows

/**
 * The visual lines of a reference cell. Two lines can land in one page line when a lab prints a range as levels
 * and the last level sits at the height of the next row: items at (almost) the same height that overlap
 * sideways are separate lines, not one.
 */
function refLines(items: TextItem[]): TextItem[][] {
  const out: TextItem[][] = []
  for (const it of [...items].sort((a, b) => a.top - b.top || a.x0 - b.x0)) {
    const overlaps = (o: TextItem) => Math.min(o.x1, it.x1) - Math.max(o.x0, it.x0) > 0.3 * Math.min(o.x1 - o.x0, it.x1 - it.x0)
    const ln = out.find((l) => Math.abs(l[0].top - it.top) < 0.3 * it.h && !l.some(overlaps))
    if (ln) ln.push(it)
    else out.push([it])
  }
  return out.map((l) => l.sort((a, b) => a.x0 - b.x0))
}

/**
 * Ranges printed as levels ("Desirable: < 200" / "Borderline: 200 - 239" / "High: >= 240"), one per line under
 * the row's own range. Their lines can run past the next row's height, so they are gathered by the reference
 * column, not by the nearest row: a level line goes to the open block above when it sits within one and a half
 * lines of it, and, when it shares a line with another row (a heading or the next test), only when it carries on
 * the ladder of levels (239 then >= 240). A row's own single range line is never taken from it.
 * Returns the extra lines per row; the lines given away are removed from their own line's reference cell.
 */
function levelLines(tls: TableLine[], numOpts: NumberOptions): Map<TableLine, TextItem[][]> {
  const extra = new Map<TableLine, TextItem[][]>()
  let open: { tl: TableLine; last: Tier; lastTop: number } | null = null
  const tierOf = (items: TextItem[]) => parseTierLine(joinItems(items), numOpts)
  for (const tl of [...tls].sort((a, b) => (a.header === b.header ? a.line.yc - b.line.yc : 0))) {
    if (open && open.tl.header !== tl.header) open = null
    const refs = tl.cells.reference ?? []
    const lines = refLines(refs)
    const labelled = !!joinItems(tl.cells.test ?? []).trim() || !!(tl.cells.result ?? []).length
    // An anchor keeps its own single range line; with two overlapping lines, one may belong to the block above.
    const movable = tl.anchor && lines.length < 2 ? [] : lines
    const moved: TextItem[][] = []
    for (const ln of movable) {
      if (!open) break
      const t = tierOf(ln)
      const top = Math.min(...ln.map((i) => i.top))
      if (!t || top <= open.lastTop || top - open.lastTop > 1.6 * open.tl.line.h) continue
      if (labelled && !continuesTiers(open.last, t)) continue
      moved.push(ln)
      open.last = t
      open.lastTop = top
    }
    if (moved.length && open) {
      const list = extra.get(open.tl) ?? []
      list.push(...moved)
      extra.set(open.tl, list)
      const gone = new Set(moved.flat())
      const left = refs.filter((i) => !gone.has(i))
      if (left.length) tl.cells.reference = left
      else delete tl.cells.reference
    }
    if (tl.anchor) {
      const own = refLines(tl.cells.reference ?? [])
      const tiers = own.map(tierOf)
      const last = [...tiers].reverse().find((t) => t)
      open = tiers[0] && last ? { tl, last, lastTop: Math.max(...own[own.length - 1].map((i) => i.top)) } : null
    } else if (labelled && !moved.length && open) {
      // Another row's line that takes nothing from the block ends it.
      if (Math.min(...tl.line.items.map((i) => i.top)) - open.lastTop > 0.5 * tl.line.h) open = null
    }
  }
  return extra
}

const HIGH_FLAG = /^(?:hh|hi|high|h|\+|↑+|▲+)(?![a-z])/i
const LOW_FLAG = /^(?:ll|lo|low|l|-|↓+|▼+)(?![a-z])/i
/** Does the lab's printed flag agree with where the value sits in a range? No value or no flag on a report without flags: yes. */
function flagAgrees(value: number | null, comparator: Comparator | null, ref: RefRange, flag: string | null, reportFlags: boolean): boolean {
  if (value === null) return true
  const status = rangeStatus(value, comparator, ref)
  if (status === 'unknown') return true
  const f = (flag ?? '').trim()
  if (!f) return status === 'normal' || !reportFlags
  if (HIGH_FLAG.test(f)) return status === 'high'
  if (LOW_FLAG.test(f)) return status === 'low'
  return true
}

function splitCells(line: Line, header: TableHeader): Cells {
  const cells: Cells = {}
  for (const it of line.items) {
    const k = columnOf(header, it)
    ;(cells[k] ??= []).push(it)
  }
  return cells
}

/** Value text split into the number (or word) and trailing flag marks. */
interface ValueRead {
  reportedText: string
  value: number | null
  comparator: ExtractedRow['comparator']
  decimals: number | null
  qualitative: string | null
  flag: string | null
  extraUnit: string | null
  valueItems: TextItem[]
  flagItems: TextItem[]
  unparsed: boolean
}

function readValue(items: TextItem[], opts: NumberOptions): ValueRead {
  const sorted = [...items].sort((a, b) => a.x0 - b.x0)
  // Separate trailing flag items (a separate printed mark like "HH" or "▲ High").
  const flagItems: TextItem[] = []
  const valueItems = [...sorted]
  // A separate "no unit" mark after the value ("Negative" ".") is dropped; a lone mark is kept so Review asks.
  while (valueItems.length > 1 && isPlaceholder(valueItems[valueItems.length - 1].str)) valueItems.pop()
  while (valueItems.length > 1 && isFlagText(valueItems[valueItems.length - 1].str)) flagItems.unshift(valueItems.pop()!)
  const text = joinItems(valueItems)
  const empty: ValueRead = { reportedText: text, value: null, comparator: null, decimals: null, qualitative: null, flag: null, extraUnit: null, valueItems, flagItems, unparsed: false }

  let split = splitLeadingNumber(text, opts)
  let flagText = flagItems.length ? joinItems(flagItems) : ''
  if (!split) {
    // A flag printed before the number in the value cell: "H 226", "▲ 11.2", "HH 7.1 mmol/L".
    const words = text.split(' ')
    for (let cut = 1; cut < words.length && cut <= 2; cut++) {
      const head = words.slice(0, cut).join(' ')
      const after = splitLeadingNumber(words.slice(cut).join(' '), opts)
      if (isFlagText(head) && !DETECTION_FLAGS.test(head) && after) {
        split = after
        flagText = [head, flagText].filter(Boolean).join(' ')
        break
      }
    }
  }
  // A range or a second number in the value cell ("10 - 15", "10 -15", "10 15") is not one result: keep it as
  // unread text so Review asks, never as its first number. A unit starting with a digit ("10^9/L") is still a unit;
  // a stray OCR speck ("0,92 1e") is not a number and is left to the checks below.
  if (split && (/^[-–—]\s*\d/.test(split.rest) || (/^\d/.test(split.rest) && splitLeadingNumber(split.rest.split(' ')[0], opts) && !isKnownUnit(splitUnitFlag(split.rest).unit ?? '')))) {
    return { ...empty, flag: flagText || null, unparsed: true }
  }
  if (split) {
    let extraUnit: string | null = null
    if (split.rest) {
      if (isFlagText(split.rest)) flagText = [split.rest, flagText].filter(Boolean).join(' ')
      else {
        // A unit printed in the value cell, maybe followed by a flag: "226 mg/dL H", "5.4 mmol/L Above range".
        const parts = splitUnitFlag(split.rest)
        extraUnit = isPlaceholder(parts.unit) ? null : parts.unit
        if (parts.flag) flagText = [parts.flag, flagText].filter(Boolean).join(' ')
      }
    }
    // Keep the printed spelling: "< 0.01" stays as printed, without trailing marks.
    return {
      ...empty,
      reportedText: split.numberText,
      value: split.number.value,
      comparator: split.number.comparator,
      decimals: split.number.decimals,
      flag: flagText || null,
      extraUnit
    }
  }
  if (isQualitativeWord(text)) return { ...empty, qualitative: text, flag: flagText || null }
  const words = text.split(' ')
  for (let cut = words.length - 1; cut >= 1; cut--) {
    const head = words.slice(0, cut).join(' ')
    const tail = words.slice(cut).join(' ')
    if (isQualitativeWord(head) && isFlagText(tail)) return { ...empty, reportedText: head, qualitative: head, flag: [tail, flagText].filter(Boolean).join(' ') }
  }
  // A short description: "Moderate", "White, opaque", "Grey/white".
  if (/^[\p{L}][\p{L}\s,'’/-]*$/u.test(text) && text.split(' ').length <= 4) return { ...empty, qualitative: text, flag: flagText || null }
  return { ...empty, flag: flagText || null, unparsed: true }
}

/**
 * Text after a value's number: a unit, then possibly a flag ("mg/dL H", "mmol/L ▲ High", "g/L Above range").
 * The longest tail of words that reads as a flag is the flag; the rest is the unit, kept as printed.
 */
function splitUnitFlag(rest: string): { unit: string | null; flag: string | null } {
  const words = rest.split(' ')
  for (let cut = 1; cut < words.length; cut++) {
    const tail = words.slice(cut).join(' ')
    if (isFlagText(tail)) return { unit: words.slice(0, cut).join(' '), flag: tail }
  }
  return { unit: rest, flag: null }
}

/** A range followed by a known unit ("13.0 - 17.0 g/dL") -> the range and the unit as printed; else null. */
function splitRangeUnit(text: string, opts: NumberOptions): { range: string; unit: string } | null {
  const words = text.split(' ')
  for (let cut = words.length - 1; cut >= 1; cut--) {
    const unit = words.slice(cut).join(' ')
    const head = words.slice(0, cut).join(' ')
    if (isKnownUnit(unit) && parseRange(stripRangeBrackets(head), opts)) return { range: stripRangeBrackets(head), unit }
  }
  return null
}

/** Read the Previous column: "212 H", "0,97 le 12/01/2025", "—". */
function readPrevious(items: TextItem[], opts: NumberOptions): ValueRead | null {
  if (!items.length) return null
  const kept = items.filter((i) => !DATE_PATTERN.test(i.str) && !/^(le|du|on|at|à|the)$/i.test(i.str.trim()))
  if (!kept.length) return null
  // Strip dates and connecting words, then read like a value.
  const r = readValue(kept, opts)
  // Something was printed there but OCR could not read it as a value: keep it, to be checked. A reader's
  // confident reading that holds a digit is kept too ("2,08-" with a stray mark): a previous value is never
  // dropped because the reader was sure of characters that do not make a number.
  if (r.value === null && !r.qualitative) {
    const read = kept.filter((i) => i.conf !== undefined)
    return read.some((i) => i.conf! < LOW_CONFIDENCE || /\d/.test(i.str)) ? { ...r, unparsed: true } : null
  }
  return r
}

function issueFor(field: ReviewField, kind: ReviewIssue['kind'], severity: ReviewIssue['severity'], message: string): ReviewIssue {
  return { field, kind, severity, message }
}

// ---------------------------------------------------------------------------

/** Read a text PDF lab report. Throws ExtractError('unsupported') for image-only pages, ('failed') for damaged files. */
export async function extractPdf(bytes: Uint8Array, opts: { catalogue: TestDef[]; labAliases?: LabAlias[] }): Promise<ExtractedReport> {
  return readReport(await readPdf(bytes), opts)
}

/**
 * The table reader: page readings from any reader (PDF text, OCR, AI vision; see ./page.ts) -> ExtractedReport.
 * Pure: no I/O. Throws ExtractError('failed') when no results table is found.
 */
export function readReport(pages: PdfPage[], opts: { catalogue: TestDef[]; labAliases?: LabAlias[] }): ExtractedReport {
  const allText = pages.map((p) => joinItems(p.items)).join('\n')
  const pageLines = pages.map((p) => toLines(p))
  // N-033: the urine, semen or stool examination the report's title or headings name, for rows under no telling heading.
  // Read line by line: allText runs the page's columns together ("SEMEN ANALYSISCedar").
  const samples = reportSamplesOf(pageLines.flatMap((ls) => ls.map((l) => joinItems(l.items))).join('\n'))
  const rtlPage = pages.map((p) => arabicShare(joinItems(p.items)) >= 0.3)

  // 1. Headers on every page.
  const headers: TableHeader[][] = pageLines.map((lines, pi) => {
    const found: TableHeader[] = []
    for (let i = 0; i < lines.length; i++) {
      let h = detectHeader(lines, i, rtlPage[pi])
      if (h) {
        // A two-line header ("Previous" over "result", the column names under it): the line naming more
        // columns is the header line; the other joins it as part of the band.
        const next = lines[i + 1] && lines[i + 1].yc - lines[i].yc < 1.4 * Math.max(lines[i].h, lines[i + 1].h) ? detectHeader(lines, i + 1, rtlPage[pi]) : null
        const named = (l: Line) => toPhrases(l.items, 0.45).filter((p) => headerKind(p.text, l.items.some((it) => it.conf !== undefined))).length
        if (next && named(lines[i + 1]) > named(lines[i])) {
          h = next
          i++
        }
        for (const panel of splitPanels(h, lines[i].h)) {
          // OCR can miss a small or light column name: name such columns from what is printed under them.
          if (pages[pi].source !== 'text') completeHeader(panel, lines)
          // Text pages: a unit or flag column printed with no name of its own (only "Test Result Range" named).
          else completeHeader(panel, lines, ['unit', 'flag'])
          found.push(panel)
        }
        i++ // the next line may be part of the header band
      }
    }
    return found
  })
  const firstHeader = headers.flat()[0] ?? null
  if (!firstHeader) {
    throw new ExtractError(NO_TABLE, 'failed')
  }

  // 2. Classify table lines (below a header, or below the first header's height on continuation pages).
  const tableLines: TableLine[][] = pages.map(() => [])
  const sectionAbove = new Map<string, string>()
  let carry: TableHeader[] = []
  pageLines.forEach((lines, pi) => {
    const hs = headers[pi]
    // Lines per table, in reading order: tables printed side by side are read one after the other.
    const byHeader = new Map<TableHeader, TableLine[]>()
    const lastY = new Map<TableHeader, number>()
    const ended = new Set<TableHeader>()
    lines.forEach((line, li) => {
      const active = [...hs].reverse().find((h) => li > h.lineIndex && line.top > h.bottom - 0.2 * line.h)
      let group = active ? hs.filter((h) => h.lineIndex === active.lineIndex) : []
      if (!group.length && hs.length === 0 && carry.length && line.yc > carry[0].yc) group = carry
      if (!group.length) return
      if (hs.some((h) => li === h.lineIndex)) return
      for (const header of group) {
        const own = header.xMin === undefined ? line : subLine(line, line.items.filter((it) => inPanel(header, it)))
        if (!own) continue
        // A wide blank stretch ends the table: what follows far below (a page footer) is not part of it.
        const prevY = lastY.get(header) ?? (hs.includes(header) ? header.yc : undefined)
        if (prevY !== undefined && own.yc - prevY > 10 * own.h) ended.add(header)
        if (ended.has(header)) continue
        lastY.set(header, own.yc)
        const cells = splitCells(own, header)
        if (pages[pi].source === 'text') noteResult(cells)
        const resultText = joinItems(cells.result ?? [])
        const hasLabelOrUnit = !!(cells.test?.length || cells.unit?.length)
        let list = byHeader.get(header)
        if (!list) byHeader.set(header, (list = []))
        // The header band's second line (the dates over Previous and Current columns, sub-headings) is not a row.
        if (!list.some((t) => t.anchor) && own.yc - header.yc < 3 * Math.max(own.h, lines[header.lineIndex].h) && headerBandLine(own)) continue
        const anchor = looksLikeValue(resultText, lineText(own), hasLabelOrUnit, pages[pi].source === 'text')
        list.push({ line: own, src: line, header, cells, anchor })
      }
    })
    for (const h of [...hs, ...carry]) tableLines[pi].push(...(byHeader.get(h) ?? []))
    if (hs.length) {
      const last = hs[hs.length - 1]
      carry = hs.filter((h) => h.lineIndex === last.lineIndex)
    }
    // A heading printed just above a header ("Metabolic panel") names the section.
    for (const h of hs) {
      const above = lines[h.lineIndex - 1]
      if (!above || h.yc - above.yc > 3.2 * above.h) continue
      const ps = toPhrases(above.items)
      const t = ps.length === 1 ? ps[0].text : ''
      if (t && !/\d|:/.test(t) && !headersHaveLine(hs, h.lineIndex - 1) && t.split(' ').length <= 6) sectionAbove.set(`${pi}:${h.lineIndex}`, cleanSection(t))
    }
  })

  // 3. Decimal comma or point, decided from the whole report.
  const numericTexts = tableLines.flat().filter((t) => t.anchor).flatMap((t) => [joinItems(t.cells.result ?? []), joinItems(t.cells.reference ?? [])])
  const numOpts: NumberOptions = { decimalComma: decimalStyleOf(numericTexts) }

  // 4. Anchors with their labels, sections and continuation fragments.
  const anchors: Anchor[] = []
  let section: string | null = null
  tableLines.forEach((tls, pi) => {
    const pageAnchors = tls.filter((t) => t.anchor)
    // Anchors of the same table column band (side-by-side tables never lend each other text).
    const nearest = (tl: TableLine) => {
      const ds = pageAnchors.filter((a) => a.header.xMin === tl.header.xMin).map((a) => ({ a, d: Math.abs(a.line.yc - tl.line.yc) })).sort((x, y) => x.d - y.d)
      return ds
    }
    const made = new Map<TableLine, Anchor>()
    const extraRef = levelLines(tls, numOpts)
    // Fragments first, so headings can be told apart from wrapped labels.
    const pendingFragments: { tl: TableLine; kind: ColumnKind; items: TextItem[] }[] = []
    const headingLines = new Set<TableLine>()
    const fragmentLines = new Set<TableLine>()
    for (const tl of tls) {
      if (tl.anchor) continue
      // A line whose only content was a level handed to the range above it.
      if (!Object.keys(tl.cells).length) continue
      const onlyLabel = Object.keys(tl.cells).every((k) => k === 'test')
      const ds = nearest(tl)
      if (onlyLabel) {
        if (ds.length && ds[0].d <= 0.85 * tl.line.h) pendingFragments.push({ tl, kind: 'test', items: tl.cells.test! })
        else headingLines.add(tl)
        continue
      }
      // A line with its own label but no current value is another test's row (e.g. a cumulative row with only a
      // Previous value): its range and previous value must never be lent to a neighbour. Only lines whose test
      // cell is empty are wrapped continuations of an anchor.
      if (joinItems(tl.cells.test ?? []).trim()) continue
      for (const [k, items] of Object.entries(tl.cells) as [ColumnKind, TextItem[]][]) {
        // A range broken over two lines ("(0,70 -" over "1,10)") is plainly unfinished: it may sit further off.
        const text = joinItems(items)
        const unfinished = k === 'reference' && (/[-–<>≤≥(]$/.test(text) || (text.match(/\(/g) ?? []).length > (text.match(/\)/g) ?? []).length)
        const limit = k === 'test' ? 0.85 : unfinished ? 2.2 : 1.5
        if (ds.length && ds[0].d <= limit * tl.line.h) pendingFragments.push({ tl, kind: k, items })
      }
    }
    for (const f of pendingFragments) fragmentLines.add(f.tl)
    const unread = (tl: TableLine) =>
      !fragmentLines.has(tl) && (pages[pi].source !== 'text' ? unreadLine(tl, pageAnchors) : unreadTextLine(tl, pageAnchors))
    for (const tl of tls) {
      // Section headings come from header-adjacent lines too.
      for (const h of headers[pi]) {
        const s = sectionAbove.get(`${pi}:${h.lineIndex}`)
        if (s && tl.line.yc > h.yc && tls.find((x) => x.header === h) === tl) section = s
      }
      if (headingLines.has(tl)) {
        const t = joinItems(tl.cells.test ?? [])
        // A heading is short; footers, signatures and disclaimers are not.
        // A note ("Spermatids: Around 20,000,000") is not a heading; "Motility, Third Hour:" is.
        const note = /:\s*\S/.test(t) || /\d[\d,.]{3,}/.test(t) || COMMENT_START.test(t)
        if (t && !note && t.split(' ').length <= 8 && !/\.$/.test(t) && !/validated|validé|signed|synthetic|synthétique|page\s*\d/i.test(t)) section = cleanSection(t.replace(/\s*:$/, ''))
        continue
      }
      if (!tl.anchor && !unread(tl)) continue
      const levels = extraRef.get(tl)
      const a: Anchor = { tl, section, labelItems: tl.cells.test ?? [], labelFragments: [], fragments: levels ? { reference: levels } : {}, ...(tl.anchor ? {} : { unread: true }) }
      made.set(tl, a)
      anchors.push(a)
    }
    for (const f of pendingFragments) {
      const ds = nearest(f.tl)
      const target = made.get(ds[0].a)
      if (target?.unread) continue
      if (!target) continue
      const dy = f.tl.line.yc - ds[0].a.line.yc
      if (f.kind === 'test') {
        const ambiguous = ds.length > 1 && ds[1].d - ds[0].d < 0.25 * f.tl.line.h
        target.labelFragments.push({ items: f.items, dy, ambiguous })
      } else {
        ;(target.fragments[f.kind] ??= []).push(f.items)
      }
    }
  })

  // 5. Metadata.
  // Pages are looked up by page number: blank and failed pages are left out of the list, so a position is not a page.
  const indexOfPage = new Map(pages.map((p, i) => [p.page, i]))
  const firstIndex = indexOfPage.get(firstHeader.page)!
  const firstLines = pageLines[firstIndex]
  const meta = readMeta(pages[firstIndex], firstLines, firstHeader.yc - 0.5 * firstLines[firstHeader.lineIndex].h, rtlPage[firstIndex])
  const fastingMarker = (() => {
    // "Fasting state: No" is a no; "Fasting sample: not required" says nothing. Only a printed yes means fasting.
    if (/\bnon[- ]?fasting\b|\bnot\s+fasting\b|\bfasting(?:\s+(?:sample|state|specimen))?\s*(?::|-)?\s*(?:no|n)\b|à jeun\s*:?\s*non\b|a jeun\s*:?\s*non\b/i.test(allText)) return false
    if (/\bfasting(?:\s+(?:sample|state|specimen))?\s*(?::|-)?\s*(?:yes|y)\b|à jeun\s*:?\s*oui\b|a jeun\s*:?\s*oui\b|صائم\s*:?\s*نعم/i.test(allText)) return true
    return null
  })()

  // 6. Rows.
  const rows: ExtractedRow[] = []
  // Does this report print H/L flags at all? Then a value outside a chosen level with no flag is a disagreement.
  const reportFlags = anchors.some((a) => (a.tl.cells.flag ?? []).length > 0)
  const labAliases = opts.labAliases ?? []
  for (const a of anchors) {
    const page = pages[indexOfPage.get(a.tl.line.page)!]
    const cells = a.tl.cells
    const issues: ReviewIssue[] = []
    if (a.unread) {
      rows.push(unreadRow(a, page, rows.length, opts, meta.labName, samples))
      continue
    }

    // Label: the anchor's own label plus wrapped parts; Arabic lines become the alternative label.
    const latinParts: { items: TextItem[]; dy: number }[] = []
    const arabicParts: { items: TextItem[]; dy: number }[] = []
    if (a.labelItems.length) {
      const own = a.labelItems
      const pair = splitBilingual(own)
      if (pair) {
        latinParts.push({ items: pair.latin, dy: 0 })
        arabicParts.push({ items: pair.arabic, dy: 0 })
      } else if (own.every((i) => i.arabic)) arabicParts.push({ items: own, dy: 0 })
      else latinParts.push({ items: own, dy: 0 })
    }
    for (const f of a.labelFragments) {
      // A wrapped label part OCR could not read (often small script it took for Latin) is left out of the name.
      const fc = f.items.map((i) => i.conf).filter((c): c is number => c !== undefined)
      if (fc.length && fc.reduce((x, y) => x + y, 0) / fc.length < 0.55 && arabicShare(joinItems(f.items)) <= 0.5) continue
      const t = joinItems(f.items)
      if (arabicShare(t) > 0.5) arabicParts.push({ items: f.items, dy: f.dy })
      else latinParts.push({ items: f.items, dy: f.dy })
      if (f.ambiguous) issues.push(issueFor('test', 'adjacent_row', 'meaning', 'This label sits between two rows; check that it belongs to this value.'))
    }
    latinParts.sort((x, y) => x.dy - y.dy)
    arabicParts.sort((x, y) => x.dy - y.dy)
    const nameParts = latinParts.length ? latinParts : arabicParts
    const reportedName = nameParts.map((p) => joinItems(p.items)).join(' ').trim()
    const labelAlt = latinParts.length && arabicParts.length ? arabicParts.map((p) => joinItems(p.items)).join(' ') : null
    const labelItems = nameParts.flatMap((p) => p.items)

    // Value, flag and unit.
    const v = readValue(cells.result ?? [], numOpts)
    const flagCell = [...(cells.flag ?? [])]
    const flagParts = [flagCell.length ? joinItems(flagCell) : '', v.flag ?? ''].filter(Boolean)
    let oddAfterValue: string | null = null
    let unitItems = cells.unit ?? []
    // A flag printed as its own item just before the unit ("H" "%"), when the two columns read as one.
    if (unitItems.length > 1) {
      const sortedUnit = [...unitItems].sort((x, y) => x.x0 - y.x0)
      const rest = joinItems(sortedUnit.slice(1))
      if (isFlagText(sortedUnit[0].str) && !DETECTION_FLAGS.test(sortedUnit[0].str) && (isKnownUnit(rest) || isPlaceholder(rest))) {
        flagCell.push(sortedUnit[0])
        flagParts.unshift(sortedUnit[0].str)
        unitItems = sortedUnit.slice(1)
      }
    }
    let unit: string | null = unitItems.length ? joinItems(unitItems) : null
    // "." or "-" in the unit column means no unit.
    if (isPlaceholder(unit)) unit = null
    if (!unit && v.extraUnit) unit = v.extraUnit
    else if (v.extraUnit && unit && v.extraUnit.toLowerCase() === unit.toLowerCase()) {
      // The unit printed after the value and again in the unit column ("3 days" | "Days"): one unit.
    } else if (v.extraUnit) {
      flagParts.push(v.extraUnit)
      if (!isKnownUnit(v.extraUnit) && !isFlagText(v.extraUnit)) oddAfterValue = v.extraUnit
    }
    // A detection sign printed apart from its number ("<" in the flag column) belongs to the value.
    let comparator = v.comparator
    let reportedText = v.reportedText
    // A range of counts per microscope field ("0 - 2" /HPF): both printed ends are kept as the result's text,
    // never one number (core/interval.ts). Only with a per-field unit; any other "10 - 15" keeps asking.
    let qualitative = v.qualitative
    let valueUnread = v.unparsed
    // The unit column's unit when the result carries its own per-field unit ("10-12 / HPF" beside "million/ml").
    let unitColumnApart: string | null = null
    if (v.unparsed) {
      let text = v.reportedText.trim()
      let perField = unit
      const tail = /^(.*\d)\s*((?:\/|per\s+)\s*\[?\s*[A-Za-z]+(?:\s+field)?\s*\]?)$/i.exec(text)
      if (!isPerFieldUnit(perField) && tail && isPerFieldUnit(tail[2])) {
        if (perField && readInterval(tail[1].trim())) unitColumnApart = perField
        text = tail[1].trim()
        perField = tail[2].trim()
      }
      if (readInterval(text) && isPerFieldUnit(perField)) {
        qualitative = text
        reportedText = text
        unit = perField
        valueUnread = false
        // A scan or photo can misread a digit: both numbers are checked against the page.
        if (page.source !== 'text') issues.push(issueFor('value', 'unparsed', 'check', `"${text}" was read as a range of counts; check both numbers against the page.`))
      }
    }
    const flagJoined = flagParts.join(' ').trim()
    let labFlag: string | null = flagJoined || null
    if (labFlag && DETECTION_FLAGS.test(labFlag) && v.value !== null && !comparator) {
      issues.push(issueFor('value', 'dropped_comparator', 'meaning', `A "${labFlag}" sign was printed apart from the value; check whether it belongs to it.`))
    }

    // Reference range, with any wrapped continuation.
    const refItemsMain = cells.reference ?? []
    const refFrags = a.fragments.reference ?? []
    const refItems = [...refItemsMain, ...refFrags.flat()]
    let refText: string | null = null
    let refPieces: string[] = []
    if (refItems.length) {
      refPieces = [...refLines(refItemsMain), ...refFrags]
        .filter((g) => g.length)
        .sort((x, y) => Math.min(...x.map((i) => i.top)) - Math.min(...y.map((i) => i.top)))
        .map((g) => joinItems(g))
      refText = stripRangeBrackets(refPieces.join(' ')) || null
    }
    // A range printed as levels, one per line: the whole list is kept as printed; the working range is chosen
    // below, once the test is known.
    const tierList = refPieces.map((p) => parseTierLine(p, numOpts))
    const tiers = tierList.length && tierList.every((t) => t) ? (tierList as Tier[]) : null
    let refPrinted = tiers ? refPieces.join('\n') : null
    if (refPrinted) refText = refPrinted
    if (unitColumnApart && refText && parseRange(refText, numOpts)) {
      // The result is counted per field but the unit column and its range are per millilitre: never compared.
      // The printed range stays visible in Review; no range is used.
      refPrinted = `${refText} ${unitColumnApart}`
      refText = null
      issues.push(issueFor('ref', 'other_unit', 'check', `The result is counted per field, but the lab's range is in ${unitColumnApart}; HealthLine does not compare them.`))
    }
    let range = refText && !tiers ? parseRange(refText, numOpts) : null
    if (refText && !range && !tiers) {
      // A unit printed in the range cell ("13.0 - 17.0 g/dL", "Up to 200 mg/dL"): the range and the unit apart.
      const split = splitRangeUnit(refText, numOpts)
      if (split && (!unit || normalizeLabel(unit) === normalizeLabel(split.unit))) {
        refText = split.range
        range = parseRange(refText, numOpts)
        unit ??= split.unit
      }
    }

    // A lone one- or two-digit speck on a scanned page with no name, unit, range or flag is image noise, not a row.
    if (page.source !== 'text' && !reportedName && !unit && !refText && !labFlag && (cells.result ?? []).length <= 1 && (reportedText ?? '').replace(/\D/g, '').length <= 2) continue

    // Test identity.
    const match = reportedName
      ? matchTest(reportedName, opts.catalogue, labAliases, { labName: meta.labName, unit, fasting: fastingMarker, section: a.section, report: samples })
      : { testId: null, candidates: [], via: 'none' as const }
    if (!match.testId) {
      const msg = unknownTestMessage(reportedName, match.candidates, unit, opts.catalogue)
      issues.push(issueFor('test', 'unknown_test', 'check', msg))
    } else if (match.via === 'qualifier' && fastingMarker !== null && !canLearnLabAlias(reportedName, match.testId)) {
      // The label itself does not say fasting or random: the report-wide fasting note chose. Ask Ali to check.
      const chosen = opts.catalogue.find((t) => t.id === match.testId)?.name ?? match.testId
      issues.push(issueFor('test', 'unknown_test', 'check', `The label does not say fasting or random; HealthLine chose ${chosen} from the report's fasting note. Check it.`))
    }
    if (valueUnread) issues.push(issueFor('value', 'unparsed', 'meaning', `The value "${v.reportedText}" could not be read as a number.`))
    issues.push(...unclearNumberIssues({ reportedText, refText, value: v.value }, numOpts.decimalComma))
    issues.push(...checkUnit(unit))
    const def = match.testId ? opts.catalogue.find((t) => t.id === match.testId) : null
    if (!unit && v.value !== null && def?.kind === 'quantitative' && def.defaultUnit && !isUnitlessUnit(def.defaultUnit)) {
      issues.push(issueFor('unit', 'unknown_unit', 'check', 'No unit was read for this value; check the unit on the page.'))
    }
    if (tiers) {
      const i = chooseNormalTier(tiers, match.testId)
      const chosen = i !== null ? tiers[i] : null
      const r: RefRange | null = chosen ? { text: chosen.rangeText, low: chosen.range.low, high: chosen.range.high } : null
      // The lab's own H/L must agree with the level chosen; if not, the lab meant another level: ask.
      if (chosen && r && flagAgrees(v.value, comparator, r, labFlag, reportFlags)) {
        refText = chosen.rangeText
        range = chosen.range
        issues.push(issueFor('ref', 'levels', 'check', `The range was printed as levels; HealthLine used "${chosen.label}".`))
      } else {
        issues.push(issueFor('ref', 'levels', 'check', 'The range was printed as levels; type the normal range.'))
      }
    } else if (refText && !range && !isQualitativeWord(refText) && !/^[\p{L}][\p{L}\s,'’/-]*$/u.test(refText)) {
      issues.push(issueFor('ref', 'unparsed', 'check', `The reference range "${refText}" could not be read.`))
    }
    if (v.value !== null) {
      issues.push(
        ...checkPlausibility({ testId: match.testId, value: v.value, comparator, text: reportedText, decimals: v.decimals, unit, refLow: range?.low ?? null, refHigh: range?.high ?? null })
      )
    }

    // Rows read by OCR or the vision model: checks for what those readers typically get wrong.
    const fieldItems: [ReviewField, TextItem[]][] = [
      ['value', v.valueItems],
      ['unit', unitItems],
      ['ref', refItems],
      ['labFlag', [...flagCell, ...v.flagItems]],
      ['test', labelItems]
    ]
    // Any page not printed as text (OCR, the AI vision reading, or a scan's own hidden text layer) gets the checks,
    // whether or not its reader gives a confidence.
    const read = page.source !== 'text' || fieldItems.some(([, items]) => items.some((i) => i.conf !== undefined))
    let confidence: number | null | undefined
    if (read) {
      const confs = [...v.valueItems, ...unitItems, ...refItems].map((i) => i.conf).filter((c): c is number => c !== undefined)
      confidence = confs.length ? Math.round(Math.min(...confs) * 1000) / 1000 : null
      issues.push(...readerChecks({ fieldItems, v, unit, refText, range, labFlag, testId: match.testId, defaultUnit: def?.defaultUnit ?? null, numOpts }))
      issues.push(...rereadChecks(page, [['value', v.valueItems], ['unit', unitItems]]))
    } else {
      if (oddAfterValue) {
        // Text after the number that is neither a unit nor a flag. Read pages already ask about it (an unreadable
        // flag); text pages skip those checks, so ask here.
        issues.push(issueFor('value', 'unparsed', 'check', `Text "${oddAfterValue}" was printed after the value; check the value against the page.`))
      }
      // A text page whose lab prints H/L: the lab's own flag must agree with the value and the range read. When it
      // does not, a cell was read into the wrong column or the range belongs to another row: ask.
      if (reportFlags && !tiers && range && !oddAfterValue && !flagAgrees(v.value, comparator, { ...range, text: refText ?? '' }, labFlag, true)) {
        issues.push(issueFor('labFlag', 'low_confidence', 'check', labFlag ? `The lab marked this "${labFlag}", which does not fit the value and range read; check them against the page.` : 'The value is outside the range read but the lab printed no flag; check the value and range against the page.'))
      }
    }

    const fieldBoxes: ExtractedRow['fieldBoxes'] = {}
    const fb = (f: ReviewField, items: TextItem[]) => {
      const b = boxOf(items, page)
      if (b) fieldBoxes[f] = b
    }
    fb('test', labelItems)
    fb('value', v.valueItems)
    fb('unit', unitItems)
    fb('ref', refItems)
    fb('labFlag', [...flagCell, ...v.flagItems])
    const rowItems = [...a.tl.line.items.filter((i) => columnOf(a.tl.header, i) !== 'previous'), ...labelItems, ...refItems]

    const row: ExtractedRow = {
      position: rows.length,
      section: a.section,
      reportedName,
      labelAlt,
      reportedText,
      value: v.value,
      comparator,
      decimals: v.value !== null ? v.decimals : null,
      qualitative,
      unit,
      refText,
      refLow: range?.low ?? null,
      refHigh: range?.high ?? null,
      ...(refPrinted ? { refPrinted } : {}),
      labFlag,
      current: true,
      testId: match.testId,
      candidates: match.candidates,
      box: boxOf(rowItems, page),
      fieldBoxes,
      issues: sortIssues(dedupeIssues(issues)),
      ...(confidence !== undefined ? { confidence } : {})
    }
    rows.push(row)

    // The Previous column: kept as context only, never a current result.
    const prevItems = [...(cells.previous ?? []), ...(a.fragments.previous ?? []).flat()]
    const prev = readPrevious(prevItems, numOpts)
    if (prev) {
      const prevIssues: ReviewIssue[] = [issueFor('value', 'previous_column', 'check', 'This value is from the Previous column; it is not a new result.')]
      if (prev.unparsed) prevIssues.push(issueFor('value', 'unparsed', 'meaning', `The previous value "${prev.reportedText}" could not be read as a number.`))
      if (read) prevIssues.push(...previousChecks(prev, prevItems, row), ...rereadChecks(page, [['value', prev.valueItems]]))
      rows.push({
        ...row,
        position: rows.length,
        reportedText: prev.reportedText,
        value: prev.value,
        comparator: prev.comparator,
        decimals: prev.value !== null ? prev.decimals : null,
        qualitative: prev.qualitative,
        refText: null,
        refLow: null,
        refHigh: null,
        labFlag: prev.flag,
        current: false,
        box: boxOf(prevItems, page),
        fieldBoxes: { ...(boxOf(prev.valueItems, page) ? { value: boxOf(prev.valueItems, page)! } : {}), ...(row.fieldBoxes.test ? { test: row.fieldBoxes.test } : {}) },
        issues: prevIssues
      })
    }
  }

  // 7. Comments (urgent ones included) and amendment.
  const comments = readComments(pageLines, tableLines)
  const amended = /amended|amendé|rectificatif|compterenducorrigé|correctedreport|تقريرمعدل|تقريرمصحح/i.test(compact(allText))

  readRowDetails(pages, rows, opts.catalogue)
  matchBySample(rows, opts, { labName: meta.labName, fasting: fastingMarker, report: samples })

  const layoutKey = `${meta.labName ? normalizeLabel(meta.labName) : 'unknown lab'}|${firstHeader.words}`
  return {
    kind: 'text-pdf',
    language: detectLanguage(allText),
    pageCount: pages.length,
    layoutKey,
    labName: meta.labName,
    labLocation: meta.labLocation,
    accession: meta.accession,
    amended,
    patient: { name: meta.patientName, dateOfBirth: meta.dob, sex: meta.sex },
    ...readPageHeads(
      pages,
      pageLines,
      headers.map((hs, i) => (hs.length ? Math.min(...hs.map((h) => h.yc - 0.5 * pageLines[i][h.lineIndex].h)) : Infinity))
    ),
    collected: meta.collected,
    reported: meta.reported,
    fasting: fastingMarker,
    decimalComma: numOpts.decimalComma ?? null,
    comments,
    rows
  }
}

/**
 * A row whose own printed sample contradicts the test its name was matched to ("Creatinine", Sample: Urine) is matched
 * again as if that sample stood over it, and asked about when no test fits (audit A26). Runs after readRowDetails.
 */
export function matchBySample(rows: ExtractedRow[], opts: { catalogue: TestDef[]; labAliases?: LabAlias[] }, ctx: { labName: string | null; fasting: boolean | null; report?: ReportSamples | null }): void {
  const testOf = (id: string | null): TestDef | undefined => opts.catalogue.find((t) => t.id === id)
  for (const r of rows) {
    const was = testOf(r.testId)
    if (!r.current || !was || !sampleContradicts(r.specimen, was.specimen)) continue
    const match = matchTest(r.reportedName, opts.catalogue, opts.labAliases ?? [], { ...ctx, unit: r.unit, section: r.specimen })
    const test = testOf(match.testId)
    const fits = test && !sampleContradicts(r.specimen, test.specimen)
    const plausibility = (testId: string): ReviewIssue[] =>
      r.value === null ? [] : checkPlausibility({ testId, value: r.value, comparator: r.comparator, text: r.reportedText, decimals: r.decimals ?? null, unit: r.unit, refLow: r.refLow, refHigh: r.refHigh })
    // What was asked about the row as that other test no longer applies; a doubt about the printed number itself does.
    const asThat = plausibility(was.id)
    const kept = r.issues.filter((i) => i.kind !== 'unknown_test' && !asThat.some((a) => a.kind === i.kind && a.message === i.message))
    r.testId = fits ? test.id : null
    r.candidates = [...match.candidates.filter((c) => c.testId !== was.id), { testId: was.id, name: was.name }]
    const asked: ReviewIssue[] = fits
      ? plausibility(test.id)
      : [issueFor('test', 'unknown_test', 'meaning', sampleQuestion(r.specimen!, was.name))]
    r.issues = sortIssues(dedupeIssues([...kept, ...asked]))
  }
}

/** The report's fasting note from all its printed text: true (printed yes), false (printed no) or null. */
export function fastingNoteOf(allText: string): boolean | null {
  // "Fasting state: No" is a no; "Fasting sample: not required" says nothing. Only a printed yes means fasting.
  if (/\bnon[- ]?fasting\b|\bnot\s+fasting\b|\bfasting(?:\s+(?:sample|state|specimen))?\s*(?::|-)?\s*(?:no|n)\b|à jeun\s*:?\s*non\b|a jeun\s*:?\s*non\b/i.test(allText)) return false
  if (/\bfasting(?:\s+(?:sample|state|specimen))?\s*(?::|-)?\s*(?:yes|y)\b|à jeun\s*:?\s*oui\b|a jeun\s*:?\s*oui\b|صائم\s*:?\s*نعم/i.test(allText)) return true
  return null
}

/**
 * "1,250" or "248.000" on a report where nothing shows whether it writes decimals with a comma or a point: the value may
 * be 1,000 times off either way, so it is always asked about (audit A5).
 */
export function unclearNumberIssues(r: Pick<ExtractedRow, 'reportedText' | 'refText' | 'value'>, decimalComma: boolean | null | undefined): ReviewIssue[] {
  const out: ReviewIssue[] = []
  if (r.value !== null && unclearPrintedNumber(r.reportedText, decimalComma))
    out.push(issueFor('value', 'missing_decimal', 'meaning', `"${r.reportedText}" can be read as thousands or as a decimal, and nothing else on the report settles it. Check the value.`))
  if (unclearPrintedNumber(r.refText, decimalComma))
    out.push(issueFor('ref', 'low_confidence', 'check', `The range "${r.refText}" can be read as thousands or as decimals. Check it.`))
  return out
}

/**
 * The import checks for rows the AI rows reading produced (ai/vision-rows.ts rowsToExtracted), as readReport
 * gives its own rows: test identity, unit, range, plausibility and the reader checks (decimals that do not match
 * the range, a value far outside its own range, a unit this test is never reported in, an unreadable flag). A
 * character the model marked unreadable ("?") is always a check. Printed text is never changed. Pure.
 */
export function checkReadRows(
  rows: ExtractedRow[],
  opts: { catalogue: TestDef[]; labAliases?: LabAlias[] },
  ctx: { labName: string | null; fasting: boolean | null; decimalComma: boolean | null; report?: ReportSamples | null }
): ExtractedRow[] {
  const numOpts: NumberOptions = { decimalComma: ctx.decimalComma }
  const labAliases = opts.labAliases ?? []
  const checked = new Map<ExtractedRow, ExtractedRow>()
  const currentOf = new Map<string, ExtractedRow>()
  const key = (r: ExtractedRow) => `${r.box?.page ?? 0}|${r.reportedName}`
  // Current rows first, so a Previous-column value printed before its current one still finds its row.
  for (const r of [...rows.filter((x) => x.current), ...rows.filter((x) => !x.current)]) {
    const issues: ReviewIssue[] = []
    const match = r.reportedName && !/^\?+$/.test(r.reportedName.trim())
      ? matchTest(r.reportedName, opts.catalogue, labAliases, { labName: ctx.labName, unit: r.unit, fasting: ctx.fasting, section: r.section, report: ctx.report })
      : { testId: null, candidates: [], via: 'none' as const }
    if (!r.current) {
      // A Previous-column value: context only, never a result. Its row's checks apply to it.
      const row = currentOf.get(key(r))
      const prevIssues: ReviewIssue[] = [issueFor('value', 'previous_column', 'check', 'This value is from the Previous column; it is not a new result.')]
      if (r.value === null && r.qualitative === null) prevIssues.push(issueFor('value', 'unparsed', 'meaning', `The previous value "${r.reportedText}" could not be read as a number.`))
      if (row) {
        const prev: ValueRead = { reportedText: r.reportedText, value: r.value, comparator: r.comparator, decimals: r.decimals, qualitative: r.qualitative, flag: r.labFlag, extraUnit: null, valueItems: [], flagItems: [], unparsed: r.value === null && r.qualitative === null }
        prevIssues.push(...previousChecks(prev, [], row))
      }
      checked.set(r, { ...r, testId: row?.testId ?? match.testId, candidates: row?.candidates ?? match.candidates, issues: dedupeIssues(prevIssues) })
      continue
    }
    if (/\?/.test(r.reportedName)) issues.push(issueFor('test', 'low_confidence', 'check', 'Part of the test name could not be read; check it against the page.'))
    if (!match.testId) {
      const msg = unknownTestMessage(r.reportedName, match.candidates, r.unit, opts.catalogue)
      issues.push(issueFor('test', 'unknown_test', 'check', msg))
    } else if (match.via === 'qualifier' && ctx.fasting !== null && !canLearnLabAlias(r.reportedName, match.testId)) {
      const chosen = opts.catalogue.find((t) => t.id === match.testId)?.name ?? match.testId
      issues.push(issueFor('test', 'unknown_test', 'check', `The label does not say fasting or random; HealthLine chose ${chosen} from the report's fasting note. Check it.`))
    }
    const unparsed = r.value === null && r.qualitative === null
    if (unparsed) issues.push(issueFor('value', 'unparsed', 'meaning', `The value "${r.reportedText}" could not be read as a number.`))
    else if (/\?/.test(r.reportedText)) issues.push(issueFor('value', 'low_confidence', 'check', 'Part of the value could not be read; check it against the page.'))
    if (r.unit && /\?/.test(r.unit)) issues.push(issueFor('unit', 'low_confidence', 'check', 'Part of the unit could not be read; check it against the page.'))
    if (r.refText && /\?/.test(r.refText)) issues.push(issueFor('ref', 'low_confidence', 'check', 'Part of the range could not be read; check it against the page.'))
    issues.push(...unclearNumberIssues(r, ctx.decimalComma))
    issues.push(...checkUnit(r.unit))
    const def = match.testId ? opts.catalogue.find((t) => t.id === match.testId) : null
    if (!r.unit && r.value !== null && def?.kind === 'quantitative' && def.defaultUnit && !isUnitlessUnit(def.defaultUnit)) {
      issues.push(issueFor('unit', 'unknown_unit', 'check', 'No unit was read for this value; check the unit on the page.'))
    }
    const range = r.refText ? parseRange(r.refText, numOpts) : null
    if (r.refText && !range && !isQualitativeWord(r.refText)) issues.push(issueFor('ref', 'unparsed', 'check', `The reference range "${r.refText}" could not be read.`))
    if (r.value !== null) {
      issues.push(
        ...checkPlausibility({ testId: match.testId, value: r.value, comparator: r.comparator, text: r.reportedText, decimals: r.decimals, unit: r.unit, refLow: range?.low ?? null, refHigh: range?.high ?? null })
      )
    }
    const v: ValueRead = { reportedText: r.reportedText, value: r.value, comparator: r.comparator, decimals: r.decimals, qualitative: r.qualitative, flag: r.labFlag, extraUnit: null, valueItems: [], flagItems: [], unparsed }
    issues.push(...readerChecks({ fieldItems: [], v, unit: r.unit, refText: r.refText, range, labFlag: r.labFlag, testId: match.testId, defaultUnit: def?.defaultUnit ?? null, numOpts }))
    const row: ExtractedRow = {
      ...r,
      refLow: range?.low ?? r.refLow,
      refHigh: range?.high ?? r.refHigh,
      testId: match.testId,
      candidates: match.candidates,
      issues: sortIssues(dedupeIssues([...r.issues, ...issues]))
    }
    if (!currentOf.has(key(r))) currentOf.set(key(r), row)
    checked.set(r, row)
  }
  return rows.map((r) => checked.get(r)!)
}

/**
 * The report details (lab, patient, dates, accession, language) of pages where readReport found no results
 * table, with no rows: a scan or photo is then imported with every number-holding line offered as an unread
 * line (services/import.ts). Pure: no I/O.
 */
export function readReportDetails(pages: PdfPage[]): ExtractedReport {
  const allText = pages.map((p) => joinItems(p.items)).join('\n')
  const first = pages[0]
  const lines = first ? toLines(first) : []
  const meta: Meta = first
    ? readMeta(first, lines, Infinity, arabicShare(joinItems(first.items)) >= 0.3)
    : { labName: null, labLocation: null, accession: null, patientName: null, dob: null, sex: null, collected: null, reported: null }
  return {
    kind: 'text-pdf',
    language: detectLanguage(allText),
    pageCount: pages.length,
    layoutKey: null,
    labName: meta.labName,
    labLocation: meta.labLocation,
    accession: meta.accession,
    amended: /amended|amendé|rectificatif|compterenducorrigé|correctedreport|تقريرمعدل|تقريرمصحح/i.test(compact(allText)),
    patient: { name: meta.patientName, dateOfBirth: meta.dob, sex: meta.sex },
    ...readPageHeads(pages, pages.map((p) => toLines(p)), pages.map(() => Infinity)),
    collected: meta.collected,
    reported: meta.reported,
    fasting: null,
    decimalComma: null,
    comments: [],
    rows: []
  }
}

/**
 * Fill in columns whose header word OCR missed: cluster the text printed under the header into columns by
 * position, and name a cluster that no header word covers from what it holds (ranges, numbers, units, flags).
 * Only kinds the header lacks are added; the label column stays implied. A second column of numbers beside
 * the result column, with a date printed over it in the header, is a Previous column.
 */
function completeHeader(header: TableHeader, allLines: Line[], only?: ColumnKind[]): void {
  const missing = ((only ?? ['result', 'reference', 'unit', 'flag', 'previous']) as ColumnKind[]).filter((k) => !header.columns.some((c) => c.kind === k && !c.implicit))
  if (!missing.length) return
  // Side-by-side tables: only this table's part of each line.
  const lines = allLines.map((l) => (header.xMin === undefined ? l : { ...l, items: l.items.filter((it) => inPanel(header, it)) }))
  const headLine = lines[header.lineIndex]
  if (!headLine.items.length) return
  const span = Math.max(...headLine.items.map((i) => i.x1)) - Math.min(...headLine.items.map((i) => i.x0))
  const body: Line[] = []
  for (let i = header.lineIndex + 1; i < lines.length && body.length < 40; i++) {
    const l = lines[i]
    if (!l.items.length) continue
    if (l.top < header.bottom) continue
    if (detectHeader(allLines, i, header.rtl)) break
    // Header band: a line just under the column names with no label and nothing under a named value column
    // (a Previous column's date) belongs to the header, not the table.
    const named = header.columns.filter((c) => !c.implicit && c.kind !== 'test')
    if (
      !body.length &&
      l.yc - headLine.yc < 2.5 * headLine.h &&
      !l.items.some((it) => columnOf(header, it) === 'test' || named.some((c) => it.x0 < c.x1 && it.x1 > c.x0))
    ) {
      header.bottom = Math.max(header.bottom, l.bottom)
      continue
    }
    const prev = body[body.length - 1]
    if (prev && l.yc - prev.yc > 3.5 * Math.max(prev.h, l.h)) break // the table has ended
    body.push(l)
  }
  if (body.length < 2) return
  // Cells only: prose and long headings running across the columns are left out. On text pages (exact
  // positions, so a label is never missed) only result rows count: a line with a label and something beside it.
  // A centred section title over the columns would otherwise join every column into one.
  const rowLines = only ? body.filter((l) => l.items.some((it) => columnOf(header, it) === 'test') && l.items.some((it) => columnOf(header, it) !== 'test')) : body
  const items = rowLines.flatMap((l) => toPhrases(l.items).filter((p) => p.x1 - p.x0 < 0.45 * span).flatMap((p) => p.items.map((it) => ({ it, line: l }))))
  if (!items.length) return
  const h = [...items.map((x) => x.it.h)].sort((a, b) => a - b)[Math.floor(items.length / 2)] || 10
  // Clusters of overlapping x-extents (gaps under one character height join).
  const sorted = [...items].sort((a, b) => a.it.x0 - b.it.x0)
  const clusters: { x0: number; x1: number; members: typeof items }[] = []
  for (const x of sorted) {
    const c = clusters[clusters.length - 1]
    if (c && x.it.x0 <= c.x1 + h) {
      c.x1 = Math.max(c.x1, x.it.x1)
      c.members.push(x)
    } else clusters.push({ x0: x.it.x0, x1: x.it.x1, members: [x] })
  }
  const named = header.columns.filter((c) => !c.implicit)
  const added: ColumnKind[] = []
  // Value columns with a date printed over them are Previous columns, whatever their order.
  if (header.rtl) clusters.reverse() // reading order: the first value column read is the current one
  const dated = new Set(clusters.filter((c) => dateAbove(header, lines, c)))
  clusters.sort((a, b) => (dated.has(a) ? 1 : 0) - (dated.has(b) ? 1 : 0))
  for (const c of clusters) {
    if (named.some((n) => c.x0 < n.x1 + h && c.x1 > n.x0 - h)) continue
    const cells = [...new Set(c.members.map((m) => m.line))].map((l) => joinItems(c.members.filter((m) => m.line === l).map((m) => m.it)))
    if (cells.length < 2) continue
    const share = (f: (t: string) => boolean) => cells.filter(f).length / cells.length
    const isRange = (t: string) => /\d/.test(t) && /[-–<>≤≥]/.test(t) && !!parseRange(t)
    const isNumber = (t: string) => {
      const sp = splitLeadingNumber(t)
      return !!sp && (!sp.rest || isFlagText(sp.rest))
    }
    let kind: ColumnKind | null = null
    if (share(isRange) >= 0.6) kind = 'reference'
    else if (share(isNumber) >= 0.6) kind = 'result'
    // A unit column: known units, or "." where a row has none (at least one real unit among them). A flag printed
    // just before the unit ("L ml", "H %") joins its cell when the two columns sit close; the unit still counts.
    else if (share((t) => isKnownUnit(unitPart(t)) || isPlaceholder(unitPart(t))) >= 0.6 && share((t) => isKnownUnit(unitPart(t))) > 0) kind = 'unit'
    else if (share(isFlagText) >= 0.6) kind = 'flag'
    else if (share((t) => isQualitativeWord(t) || isNumber(t)) >= 0.6 && share(isQualitativeWord) > 0) kind = 'result'
    // A second value column: a Previous column when a date is printed over it in the header band.
    if (kind === 'result' && (added.includes('result') || !missing.includes('result')) && dated.has(c)) kind = 'previous'
    if (!kind || !missing.includes(kind) || added.includes(kind)) continue
    added.push(kind)
    header.columns.push({ kind, x0: c.x0, x1: c.x1, label: '', implicit: false })
  }
  if (!added.length) return
  // Re-place the implied label column beside the named ones.
  const test = header.columns.find((c) => c.implicit && c.kind === 'test')
  const others = header.columns.filter((c) => c !== test)
  if (test) {
    if (header.rtl) test.x0 = Math.max(...others.map((c) => c.x1)) + h
    else test.x1 = Math.min(...others.map((c) => c.x0)) - h
  }
  header.columns.sort((a, b) => a.x0 - b.x0)
}

/**
 * Is a date printed over a column, in the header band (the header line, the line above it, and lines under it
 * before the first label)? Previous columns name their date there. A misread date still has its digits.
 */
function dateAbove(header: TableHeader, lines: Line[], col: { x0: number; x1: number }): boolean {
  const head = lines[header.lineIndex]
  const band: Line[] = []
  const above = lines[header.lineIndex - 1]
  if (above && head.yc - above.yc <= 1.6 * head.h) band.push(above)
  band.push(head)
  for (let i = header.lineIndex + 1; i < lines.length && i <= header.lineIndex + 2; i++) {
    const l = lines[i]
    if (l.yc - head.yc > 2.5 * head.h || l.items.some((it) => columnOf(header, it) === 'test')) break
    band.push(l)
  }
  return band.some((l) => {
    const over = l.items.filter((it) => it.x0 < col.x1 && it.x1 > col.x0)
    const text = over.map((it) => it.str).join(' ')
    return DATE_PATTERN.test(text) || (text.match(/\d/g) ?? []).length >= 4
  })
}

/** Below this OCR confidence a field is sent to review ("check"). */
export const LOW_CONFIDENCE = 0.6

/** readReport's message when no page has a results table (the import words it for photos and scans itself). */
export const NO_TABLE = 'No results table was found in this file.'

/** Characters a number cell can hold (paddle.ts NUMBER_CHARS): what a value's two readings are compared on. */
const NUMBER_TEXT = /[^0-9,.<>≤≥-]/g

/**
 * A cell read a second time on its own (PageReading.rereads) that differs from the first reading: a check on
 * that field, naming the second reading. Value cells are compared on their digits and number signs only
 * (the second reading has nothing else), units on their whole text. Nothing is replaced.
 */
function rereadChecks(page: PdfPage, cells: ['value' | 'unit', TextItem[]][]): ReviewIssue[] {
  const out: ReviewIssue[] = []
  if (!page.rereads?.length) return out
  for (const [field, items] of cells) {
    if (!items.length) continue
    const x0 = Math.min(...items.map((i) => i.x0))
    const x1 = Math.max(...items.map((i) => i.x1))
    const top = Math.min(...items.map((i) => i.top))
    const bottom = Math.max(...items.map((i) => i.bottom))
    const hit = page.rereads.find((r) => {
      if (r.field !== field) return false
      const iw = Math.min(x1, r.x1) - Math.max(x0, r.x0)
      const ih = Math.min(bottom, r.bottom) - Math.max(top, r.top)
      if (iw <= 0 || ih <= 0) return false
      const inter = iw * ih
      return inter / ((x1 - x0) * (bottom - top) + (r.x1 - r.x0) * (r.bottom - r.top) - inter) >= 0.5
    })
    if (!hit) continue
    const first = joinItems(items).normalize('NFKC')
    // Units: spacing and a closing point aside (the recogniser sometimes adds one after the last letter).
    const unitKey = (t: string) => t.normalize('NFKC').replace(/\s+/g, '').replace(/\.$/, '')
    const a = field === 'value' ? first.replace(NUMBER_TEXT, '') : unitKey(first)
    const b = field === 'value' ? hit.text.normalize('NFKC').replace(NUMBER_TEXT, '') : unitKey(hit.text)
    if (a === b) continue
    out.push(issueFor(field, 'low_confidence', 'check', `A second, closer reading of the ${FIELD_WORDS[field]} gave "${hit.text}"; check it against the page.`))
  }
  return out
}

const FIELD_WORDS: Record<ReviewField, string> = { test: 'name', value: 'value', unit: 'unit', ref: 'range', labFlag: 'flag' } as Record<ReviewField, string>

/** Decimal places of each number printed in a range ("3.9 - 5.6" -> [1, 1]). */
function rangeDecimals(refText: string, opts: NumberOptions): number[] {
  const out: number[] = []
  for (const m of refText.matchAll(/\d[\d.,]*(?:[\s\u00a0\u202f]\d{3}(?!\d))*/g)) {
    const n = parseNumber(m[0], opts)
    if (n) out.push(n.decimals)
  }
  return out
}

/**
 * Checks for rows a reader (OCR, vision) produced, where a confident-looking reading can still be wrong:
 * low character confidence, a lost decimal point (value and range printed with different decimals, or a value
 * far outside its own range), a unit this test is never reported in (µmol/L read as pmol/L), an unreadable flag.
 */
function readerChecks(r: {
  fieldItems: [ReviewField, TextItem[]][]
  v: ValueRead
  unit: string | null
  refText: string | null
  range: { low: number | null; high: number | null } | null
  labFlag: string | null
  testId: string | null
  defaultUnit: string | null
  numOpts: NumberOptions
}): ReviewIssue[] {
  const out: ReviewIssue[] = []
  for (const [field, items] of r.fieldItems) {
    const confs = items.map((i) => i.conf).filter((c): c is number => c !== undefined)
    if (!confs.length) continue
    const low = Math.min(...confs)
    if (low < (field === 'test' ? 0.5 : LOW_CONFIDENCE)) {
      out.push(issueFor(field, 'low_confidence', 'check', `The ${FIELD_WORDS[field]} is hard to read on this scan; check it against the page.`))
    }
  }
  const { v } = r
  if (v.value !== null && r.refText) {
    const decs = rangeDecimals(r.refText, r.numOpts)
    const rangeDec = decs.length ? Math.max(...decs) : null
    const valueDec = v.decimals ?? 0
    if (rangeDec !== null && rangeDec > 0 && valueDec === 0 && !v.comparator) {
      out.push(issueFor('value', 'low_confidence', 'check', 'The range is printed with decimals but this value has none; check the decimal point.'))
    } else if (rangeDec === 0 && valueDec > 0 && decs.length) {
      out.push(issueFor('ref', 'low_confidence', 'check', 'The value has decimals but the range has none; check the decimal points in the range.'))
    }
    const lo = r.range?.low ?? null
    const hi = r.range?.high ?? null
    if ((hi !== null && hi > 0 && v.value > 8 * hi) || (lo !== null && lo > 0 && v.value < lo / 8 && !v.comparator)) {
      out.push(issueFor('value', 'low_confidence', 'check', 'The value is far outside the lab\'s own range; check the number and its decimal point.'))
    }
  }
  if (r.unit && r.testId && isKnownUnit(r.unit) && r.defaultUnit && plausibleBounds(r.testId, r.defaultUnit) && !plausibleBounds(r.testId, r.unit)) {
    out.push(issueFor('unit', 'unknown_unit', 'check', `The unit "${r.unit}" is not one this test is reported in; check it against the page.`))
  }
  // Flags are often printed in colour, which OCR can miss: a value outside its range with no flag read is checked.
  if (v.value !== null && !r.labFlag && !v.comparator && r.range && outsideRange(v.value, r.range.low, r.range.high)) {
    out.push(issueFor('labFlag', 'low_confidence', 'check', 'The value is outside the range but no flag was read; check the flag on the page.'))
  }
  if (r.labFlag && !isFlagText(r.labFlag) && !DETECTION_FLAGS.test(r.labFlag)) {
    out.push(issueFor('labFlag', 'low_confidence', 'check', `The flag "${r.labFlag}" could not be read clearly; check it against the page.`))
  }
  return out
}

/**
 * Checks for a Previous-column value read by OCR or the vision model. It shares its row's name and unit, so
 * their issues apply to it too; its own value is checked against the current value (same test, same lab:
 * the same decimals and a similar size) and its flag against the row's range.
 */
function previousChecks(prev: ValueRead, items: TextItem[], row: ExtractedRow): ReviewIssue[] {
  const out = row.issues.filter((i) => i.field === 'unit' || i.field === 'test')
  const confs = items.map((i) => i.conf).filter((c): c is number => c !== undefined)
  if (confs.length && Math.min(...confs) < LOW_CONFIDENCE) {
    out.push(issueFor('value', 'low_confidence', 'check', 'The previous value is hard to read on this scan; check it against the page.'))
  }
  if (prev.value !== null && row.value !== null && !prev.comparator && !row.comparator) {
    const ratio = row.value === 0 || prev.value === 0 ? (row.value === prev.value ? 1 : Infinity) : Math.max(prev.value / row.value, row.value / prev.value)
    if ((prev.decimals ?? 0) !== (row.decimals ?? 0) || ratio > 5) {
      out.push(issueFor('value', 'low_confidence', 'check', 'The previous value does not look like the current one (size or decimals); check its decimal point.'))
    }
  }
  if (prev.value !== null && !prev.flag && !prev.comparator && outsideRange(prev.value, row.refLow, row.refHigh)) {
    out.push(issueFor('labFlag', 'low_confidence', 'check', 'The previous value is outside the range but no flag was read; check the flag on the page.'))
  }
  return dedupeIssues(out)
}

/** Strictly outside the printed range (a value on a bound counts as inside). */
function outsideRange(value: number, low: number | null, high: number | null): boolean {
  return (low !== null && value < low) || (high !== null && value > high)
}

function headersHaveLine(hs: TableHeader[], li: number): boolean {
  return hs.some((h) => h.lineIndex === li)
}

export function dedupeIssues(issues: ReviewIssue[]): ReviewIssue[] {
  const seen = new Set<string>()
  return issues.filter((i) => {
    const k = `${i.field}:${i.kind}`
    if (seen.has(k)) return false
    seen.add(k)
    return true
  })
}

function sortIssues(issues: ReviewIssue[]): ReviewIssue[] {
  return [...issues].sort((a, b) => (a.severity === b.severity ? 0 : a.severity === 'meaning' ? -1 : 1))
}

const COMMENT_START = /^(?:comments?|remarks?|notes?|note\s*:|interpretation|commentaire|commentaires|remarque|valeur critique|critical|urgent|amended report|rapport rectificatif|ملاحظة|ملاحظات|تعليق|قيمة حرجة)\b|critical value|valeur critique|résultat critique|communicated|communiqué/i
const FOOTERISH = /synthetic|synthétique|page\s*\d|feuillet|validated by|validé par|signed|signature|^\s*\d+\s*\/\s*\d+\s*$/i

function readComments(pageLines: Line[][], tableLines: TableLine[][]): string[] {
  const out: string[] = []
  pageLines.forEach((lines, pi) => {
    const anchors = new Set(tableLines[pi].filter((t) => t.anchor).map((t) => t.src))
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i]
      if (anchors.has(l)) continue
      const text = lineText(l)
      if (!COMMENT_START.test(text) || FOOTERISH.test(text)) continue
      const parts = [text]
      let last = l
      for (let j = i + 1; j < lines.length; j++) {
        const n = lines[j]
        if (anchors.has(n) || n.yc - last.yc > 1.7 * last.h || Math.abs(n.items[0].x0 - l.items[0].x0) > 2 * l.h) break
        const t = lineText(n)
        if (FOOTERISH.test(t)) break
        parts.push(t)
        last = n
        i = j
      }
      const comment = parts.join(' ').replace(/\s+/g, ' ').trim()
      if (!out.includes(comment)) out.push(comment)
    }
  })
  return out
}
