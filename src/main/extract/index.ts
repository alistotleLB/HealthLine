// Text-PDF reader for Stage 1: pdf.js text items with positions -> ExtractedReport.
// Rows are found geometrically (header words in English, French or Arabic name the columns), so no
// lab's coordinates are hard-coded. Printed text is kept exactly as printed; parsing sits beside it.
import type { Lang, ReviewField, ReviewIssue, Sex, SourceBox, TestDef } from '../../shared/types'
import { canLearnLabAlias, matchTest, normalizeLabel, type LabAlias } from '../../core/match'
import {
  DATE_PATTERN,
  isFlagText,
  isQualitativeWord,
  parseDate,
  parseRange,
  splitLeadingNumber,
  stripRangeBrackets,
  type NumberOptions
} from '../../core/parse'
import { checkPlausibility, checkUnit } from '../../core/plausibility'
import { readPdf, type PdfPage, type TextItem } from './pdf'
import { columnOf, detectHeader, joinItems, toLines, toPhrases, type ColumnKind, type Line, type TableHeader } from './layout'
import { ExtractError, type ExtractedReport, type ExtractedRow, type PrintedDate } from './types'

export { ExtractError } from './types'
export type { ExtractedReport, ExtractedRow, PrintedDate } from './types'

export interface ExtractOptions {
  catalogue: TestDef[]
  labAliases?: LabAlias[]
}

type Cells = Partial<Record<ColumnKind, TextItem[]>>

interface TableLine {
  line: Line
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

/** Does a result-column text look like a value (and not prose, a date or a heading)? */
function looksLikeValue(resultText: string, wholeLine: string, hasLabelOrUnit: boolean): boolean {
  const t = resultText.trim()
  if (!t) return false
  if (DATE_PATTERN.test(t) || /\b\d{1,2}[:h]\d{2}\b/.test(t)) return false
  if (splitLeadingNumber(t)) return true
  const words = t.split(/\s+/)
  const flagless = words.filter((w, i) => i === 0 || !isFlagText(w)).join(' ')
  if (isQualitativeWord(t) || isQualitativeWord(flagless)) return true
  // Something unreadable in a value cell of a real table row: keep it so it reaches review.
  const prose = wholeLine.split(/\s+/).length > 8
  return /\d/.test(t) && hasLabelOrUnit && !prose
}

const DETECTION_FLAGS = /^(<=|>=|≤|≥|<|>)$/

// ---------------------------------------------------------------------------
// Report metadata (lab, patient, dates, accession)

const LABELS: { field: 'collected' | 'reported' | 'dob' | 'patient' | 'sex' | 'accession'; re: RegExp }[] = [
  { field: 'collected', re: /^(?:sample\s+collected|specimen\s+collected|collected(?:\s+on)?|collection(?:\s+date)?|date\s+of\s+collection|drawn|prélevé\s+le|preleve\s+le|prélèvement(?:\s+du)?|prelevement(?:\s+du)?|date\s+de\s+prélèvement|تاريخ\s+سحب\s+العين[ةه]|تاريخ\s+السحب)(?![A-Za-z])\s*[:.]*\s*/i },
  { field: 'reported', re: /^(?:report\s+date|reported(?:\s+on)?|released|date\s+of\s+report|édité\s+le|edite\s+le|compte\s+rendu\s+du|date\s+du\s+compte\s+rendu|date\s+d['’]édition|تاريخ\s+التقرير)\s*[:.]*\s*/i },
  { field: 'dob', re: /^(?:date\s+of\s+birth|dob|d\.o\.b\.?|birth\s+date|né\(e\)\s+le|née?\s+le|date\s+de\s+naissance|تاريخ\s+الولادة|تاريخ\s+الميلاد)\s*[:.]*\s*/i },
  { field: 'sex', re: /^(?:sex\s*\/\s*age|sex|gender|sexe|الجنس)(?![A-Za-z])\s*[:.]*\s*/i },
  { field: 'accession', re: /^(?:accession(?:\s+no\.?|\s+number)?|lab\s+no\.?|lab\s+number|order(?:\s+no\.?)?|sample\s+id|specimen\s+id|request(?:\s+no\.?)?|dossier\s+n[°o]\.?|demande\s+n[°o]|n[°o]\s+de\s+dossier|رقم\s+الطلب|رقم\s+العينة)\s*[:.]*\s*/i },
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

function readMeta(page: PdfPage, lines: Line[], headerTop: number, rtl: boolean): Meta {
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
    if (next && !matchLabel(next.text)) out.push(next.text)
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
          meta.accession ??= firstOf(values, (v) => v.split(/\s+/).find((t) => /\d/.test(t) && !DATE_PATTERN.test(t)) ?? null)
          break
        case 'patient':
          if (!meta.patientName) {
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
  while (valueItems.length > 1 && isFlagText(valueItems[valueItems.length - 1].str)) flagItems.unshift(valueItems.pop()!)
  const text = joinItems(valueItems)
  const empty: ValueRead = { reportedText: text, value: null, comparator: null, decimals: null, qualitative: null, flag: null, extraUnit: null, valueItems, flagItems, unparsed: false }

  const split = splitLeadingNumber(text, opts)
  let flagText = flagItems.length ? joinItems(flagItems) : ''
  if (split) {
    let extraUnit: string | null = null
    if (split.rest) {
      if (isFlagText(split.rest)) flagText = [split.rest, flagText].filter(Boolean).join(' ')
      else extraUnit = split.rest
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
  if (/^[\p{L}][\p{L} -]*$/u.test(text) && text.split(' ').length <= 3) return { ...empty, qualitative: text, flag: flagText || null }
  return { ...empty, flag: flagText || null, unparsed: true }
}

/** Read the Previous column: "212 H", "0,97 le 12/01/2025", "—". */
function readPrevious(items: TextItem[], opts: NumberOptions): ValueRead | null {
  if (!items.length) return null
  const kept = items.filter((i) => !DATE_PATTERN.test(i.str) && !/^(le|du|on|at|à|the)$/i.test(i.str.trim()))
  if (!kept.length) return null
  // Strip dates and connecting words, then read like a value.
  const r = readValue(kept, opts)
  if (r.value === null && !r.qualitative) return null
  return r
}

function issueFor(field: ReviewField, kind: ReviewIssue['kind'], severity: ReviewIssue['severity'], message: string): ReviewIssue {
  return { field, kind, severity, message }
}

// ---------------------------------------------------------------------------

/** Read a text PDF lab report. Throws ExtractError('unsupported') for image-only pages, ('failed') for damaged files. */
export async function extractPdf(bytes: Uint8Array, opts: { catalogue: TestDef[]; labAliases?: LabAlias[] }): Promise<ExtractedReport> {
  const pages = await readPdf(bytes)
  const allText = pages.map((p) => joinItems(p.items)).join('\n')
  const pageLines = pages.map((p) => toLines(p))
  const rtlPage = pages.map((p) => arabicShare(joinItems(p.items)) >= 0.3)

  // 1. Headers on every page.
  const headers: TableHeader[][] = pageLines.map((lines, pi) => {
    const found: TableHeader[] = []
    for (let i = 0; i < lines.length; i++) {
      const h = detectHeader(lines, i, rtlPage[pi])
      if (h) {
        found.push(h)
        i++ // the next line may be part of the header band
      }
    }
    return found
  })
  const firstHeader = headers.flat()[0] ?? null
  if (!firstHeader) {
    throw new ExtractError('No results table was found in this PDF.', 'failed')
  }

  // 2. Classify table lines (below a header, or below the first header's height on continuation pages).
  const tableLines: TableLine[][] = pages.map(() => [])
  const sectionAbove = new Map<string, string>()
  let carry: TableHeader | null = null
  pageLines.forEach((lines, pi) => {
    const hs = headers[pi]
    lines.forEach((line, li) => {
      const active = [...hs].reverse().find((h) => li > h.lineIndex && line.top > h.bottom - 0.2 * line.h)
      let header = active ?? null
      if (!header && hs.length === 0 && carry && line.yc > carry.yc) header = carry
      if (!header) return
      if (hs.some((h) => li === h.lineIndex)) return
      const cells = splitCells(line, header)
      const resultText = joinItems(cells.result ?? [])
      const hasLabelOrUnit = !!(cells.test?.length || cells.unit?.length)
      const anchor = looksLikeValue(resultText, lineText(line), hasLabelOrUnit)
      tableLines[pi].push({ line, header, cells, anchor })
    })
    if (hs.length) carry = hs[hs.length - 1]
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
  const commaDec = numericTexts.filter((t) => /\d,\d{1,2}(?!\d)/.test(t)).length
  const pointDec = numericTexts.filter((t) => /\d\.\d/.test(t)).length
  const numOpts: NumberOptions = { decimalComma: commaDec > pointDec ? true : pointDec > commaDec ? false : null }

  // 4. Anchors with their labels, sections and continuation fragments.
  const anchors: Anchor[] = []
  let section: string | null = null
  tableLines.forEach((tls, pi) => {
    const pageAnchors = tls.filter((t) => t.anchor)
    const nearest = (yc: number) => {
      const ds = pageAnchors.map((a) => ({ a, d: Math.abs(a.line.yc - yc) })).sort((x, y) => x.d - y.d)
      return ds
    }
    const made = new Map<TableLine, Anchor>()
    // Fragments first, so headings can be told apart from wrapped labels.
    const pendingFragments: { tl: TableLine; kind: ColumnKind; items: TextItem[] }[] = []
    const headingLines = new Set<TableLine>()
    for (const tl of tls) {
      if (tl.anchor) continue
      const onlyLabel = Object.keys(tl.cells).every((k) => k === 'test')
      const ds = nearest(tl.line.yc)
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
        const limit = k === 'test' ? 0.85 : 1.5
        if (ds.length && ds[0].d <= limit * tl.line.h) pendingFragments.push({ tl, kind: k, items })
      }
    }
    for (const tl of tls) {
      // Section headings come from header-adjacent lines too.
      for (const h of headers[pi]) {
        const s = sectionAbove.get(`${pi}:${h.lineIndex}`)
        if (s && tl.line.yc > h.yc && (tls.find((x) => x.line.yc > h.yc) === tl)) section = s
      }
      if (headingLines.has(tl)) {
        const t = joinItems(tl.cells.test ?? [])
        // A heading is short; footers, signatures and disclaimers are not.
        if (t && t.split(' ').length <= 8 && !/[.:]$/.test(t) && !/validated|validé|signed|synthetic|synthétique|page\s*\d/i.test(t)) section = cleanSection(t)
        continue
      }
      if (!tl.anchor) continue
      const a: Anchor = { tl, section, labelItems: tl.cells.test ?? [], labelFragments: [], fragments: {} }
      made.set(tl, a)
      anchors.push(a)
    }
    for (const f of pendingFragments) {
      const ds = nearest(f.tl.line.yc)
      const target = made.get(ds[0].a)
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
  const firstLines = pageLines[firstHeader.page - 1]
  const meta = readMeta(pages[firstHeader.page - 1], firstLines, firstHeader.yc - 0.5 * firstLines[firstHeader.lineIndex].h, rtlPage[firstHeader.page - 1])
  const fastingMarker = (() => {
    // "Fasting state: No" is a no; "Fasting sample: not required" says nothing. Only a printed yes means fasting.
    if (/\bnon[- ]?fasting\b|\bnot\s+fasting\b|\bfasting(?:\s+(?:sample|state|specimen))?\s*(?::|-)?\s*(?:no|n)\b|à jeun\s*:?\s*non\b|a jeun\s*:?\s*non\b/i.test(allText)) return false
    if (/\bfasting(?:\s+(?:sample|state|specimen))?\s*(?::|-)?\s*(?:yes|y)\b|à jeun\s*:?\s*oui\b|a jeun\s*:?\s*oui\b|صائم\s*:?\s*نعم/i.test(allText)) return true
    return null
  })()

  // 6. Rows.
  const rows: ExtractedRow[] = []
  const labAliases = opts.labAliases ?? []
  for (const a of anchors) {
    const page = pages[a.tl.line.page - 1]
    const cells = a.tl.cells
    const issues: ReviewIssue[] = []

    // Label: the anchor's own label plus wrapped parts; Arabic lines become the alternative label.
    const latinParts: { items: TextItem[]; dy: number }[] = []
    const arabicParts: { items: TextItem[]; dy: number }[] = []
    if (a.labelItems.length) {
      const own = a.labelItems
      if (own.every((i) => i.arabic)) arabicParts.push({ items: own, dy: 0 })
      else latinParts.push({ items: own, dy: 0 })
    }
    for (const f of a.labelFragments) {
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
    const flagCell = cells.flag ?? []
    const flagParts = [flagCell.length ? joinItems(flagCell) : '', v.flag ?? ''].filter(Boolean)
    const unitItems = cells.unit ?? []
    let unit: string | null = unitItems.length ? joinItems(unitItems) : null
    if (!unit && v.extraUnit) unit = v.extraUnit
    else if (v.extraUnit) flagParts.push(v.extraUnit)
    // A detection sign printed apart from its number ("<" in the flag column) belongs to the value.
    let comparator = v.comparator
    let reportedText = v.reportedText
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
    if (refItems.length) {
      const pieces = [refItemsMain, ...refFrags]
        .filter((g) => g.length)
        .sort((x, y) => Math.min(...x.map((i) => i.top)) - Math.min(...y.map((i) => i.top)))
        .map((g) => joinItems(g))
      refText = stripRangeBrackets(pieces.join(' ')) || null
    }
    const range = refText ? parseRange(refText, numOpts) : null

    // Test identity.
    const match = reportedName
      ? matchTest(reportedName, opts.catalogue, labAliases, { labName: meta.labName, unit, fasting: fastingMarker, section: a.section })
      : { testId: null, candidates: [], via: 'none' as const }
    if (!match.testId) {
      const msg = match.candidates.length
        ? `"${reportedName}" could be more than one test; choose the right one.`
        : `"${reportedName || 'This row'}" is not a test HealthLine knows yet.`
      issues.push(issueFor('test', 'unknown_test', 'check', msg))
    } else if (match.via === 'qualifier' && fastingMarker !== null && !canLearnLabAlias(reportedName, match.testId)) {
      // The label itself does not say fasting or random: the report-wide fasting note chose. Ask Ali to check.
      const chosen = opts.catalogue.find((t) => t.id === match.testId)?.name ?? match.testId
      issues.push(issueFor('test', 'unknown_test', 'check', `The label does not say fasting or random; HealthLine chose ${chosen} from the report's fasting note. Check it.`))
    }
    if (v.unparsed) issues.push(issueFor('value', 'unparsed', 'meaning', `The value "${v.reportedText}" could not be read as a number.`))
    issues.push(...checkUnit(unit))
    const def = match.testId ? opts.catalogue.find((t) => t.id === match.testId) : null
    if (!unit && v.value !== null && def?.kind === 'quantitative' && def.defaultUnit && !['1', '[pH]', '{INR}'].includes(def.defaultUnit)) {
      issues.push(issueFor('unit', 'unknown_unit', 'check', 'No unit was read for this value; check the unit on the page.'))
    }
    if (refText && !range && !isQualitativeWord(refText)) {
      issues.push(issueFor('ref', 'unparsed', 'check', `The reference range "${refText}" could not be read.`))
    }
    if (v.value !== null) {
      issues.push(
        ...checkPlausibility({ testId: match.testId, value: v.value, comparator, text: reportedText, decimals: v.decimals, unit, refLow: range?.low ?? null, refHigh: range?.high ?? null })
      )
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
      qualitative: v.qualitative,
      unit,
      refText,
      refLow: range?.low ?? null,
      refHigh: range?.high ?? null,
      labFlag,
      current: true,
      testId: match.testId,
      candidates: match.candidates,
      box: boxOf(rowItems, page),
      fieldBoxes,
      issues: sortIssues(dedupeIssues(issues))
    }
    rows.push(row)

    // The Previous column: kept as context only, never a current result.
    const prevItems = [...(cells.previous ?? []), ...(a.fragments.previous ?? []).flat()]
    const prev = readPrevious(prevItems, numOpts)
    if (prev) {
      const prevIssues: ReviewIssue[] = [issueFor('value', 'previous_column', 'check', 'This value is from the Previous column; it is not a new result.')]
      if (prev.unparsed) prevIssues.push(issueFor('value', 'unparsed', 'meaning', `The previous value "${prev.reportedText}" could not be read as a number.`))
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
    collected: meta.collected,
    reported: meta.reported,
    fasting: fastingMarker,
    decimalComma: numOpts.decimalComma ?? null,
    comments,
    rows
  }
}

function headersHaveLine(hs: TableHeader[], li: number): boolean {
  return hs.some((h) => h.lineIndex === li)
}

function dedupeIssues(issues: ReviewIssue[]): ReviewIssue[] {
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
    const anchors = new Set(tableLines[pi].filter((t) => t.anchor).map((t) => t.line))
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
