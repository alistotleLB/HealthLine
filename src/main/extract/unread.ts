// Printed lines HealthLine did not read (N-014). OCR of an unfamiliar layout can silently miss a row; this finds
// every printed line holding a number that no row covers, so Review can outline it on the page and ask Ali to
// add or dismiss it. Pure: no I/O.
//
// Conservative on purpose: Ali prefers a few extra lines to a silent miss. A line is left out only when it is
// plainly not a result: inside a row's box, the table's header band, report details (patient, lab, dates,
// accession, contact lines), page numbers and footers, lab comments already kept, prose, or image specks.
import type { SourceBox } from '../../shared/types'
import { columnOf, detectHeader, inPanel, joinItems, splitPanels, toLines, type Line, type TableHeader } from './layout'
import type { PageReading, TextItem } from './page'
import type { ExtractedReport, ExtractedRow } from './types'

export interface UnreadLine {
  page: number
  /** Fractions of the page (of the straightened image for OCR pages), like every other source box. */
  box: SourceBox
  /** The line's text as read, never tidied. */
  text: string
}

/** What unreadLines needs of a report: the rows' boxes and the report details printed on the page. */
export interface UnreadReport extends Partial<Pick<ExtractedReport, 'comments' | 'labName' | 'labLocation' | 'accession'>> {
  /** Every row read (results, previous-only rows, rows added by hand from an unread line): only their boxes count. */
  rows: Cover[]
  patient?: Partial<ExtractedReport['patient']> | null
}

export interface UnreadOptions {
  /** Look at printed-text PDF pages too (default false: only OCR and vision pages, where reading can miss). */
  textPages?: boolean
}

export type Cover = Pick<ExtractedRow, 'box'> & { fieldBoxes?: ExtractedRow['fieldBoxes'] | null; current?: boolean }

// Report details and page furniture, in English, French and Arabic. A run counts as details only when one of these
// words starts it or stands just before a colon ("Patient: ...", "Lab no: 12345"), or for Arabic stands anywhere as a
// word of its own (right-to-left runs are joined in either order), and it holds no unit or range:
// "Sex hormone binding globulin 45 nmol/L 18-54" and "Glucose 5.6 mmol/L (prélevé à jeun)" are results. When in
// doubt, the line is shown. Arabic words must stand alone ("الرقم الهيدروجيني" is pH, "سكر البلاسما" plasma glucose).
const META_EN =
  'patient|name|nom|pr[ée]nom|d\\.?o\\.?b\\.?|birth|date\\s+of\\s+birth|naissance|n[ée]e?\\s+le|age|âge|sex|sexe|gender|accession|lab\\s*(?:no|number|n[°o])|order|sample\\s*id|specimen|method\\w*|m[ée]thode|technique|request|dossier|demande|mrn|file\\s*no|ref(?:erence)?\\s*(?:no|n[°o])|id|tel|t[ée]l|phone|mobile|fax|e-?mail|page|feuillet|doctor|dr\\.?|physician|m[ée]decin|prescri\\w*|referr\\w*|collect\\w*|received|re[çc]u|reported|printed|imprim\\w*|released|[ée]dit[ée]|pr[ée]lev\\w*|validat\\w*|valid[ée]|signed|sign[ée]|signature|address|adresse|street|rue|avenue|road|building|floor|[ée]tage|p\\.?\\s*o\\.?\\s*box|iso|accredit\\w*|licen[cs]e|cap|synthetic|synth[ée]tique|copyright'
const META_AR = 'تاريخ|المريض|الاسم|اسم|هاتف|فاكس|رقم|العمر|الجنس|الطبيب|صفحة|العنوان|شارع|المختبر|مختبر|صادر|سحب'
// "B.P." is a French post-office box, but also blood pressure ("B.P. 120"): details only before a colon.
const META_START = new RegExp(`^[^\\p{L}\\d]*(?:${META_EN})(?![\\p{L}\\d])`, 'iu')
const META_COLON = new RegExp(`(?<![\\p{L}\\d])(?:${META_EN}|b\\.?p\\.?)\\s*[:：]`, 'iu')
const META_AR_WORD = new RegExp(`(?<![\\u0600-\\u06FF])(?:${META_AR})(?![\\u0600-\\u06FF])`, 'u')
// Furniture wherever it sits on the run: an e-mail or web address, or a footer ending "Page 1/1".
const META_ANYWHERE = /@|\bwww\.|\bhttps?:|(?:\bpage|\bfeuillet|صفحة)\s*\d{1,3}\s*(?:\/|of|sur|de|من)\s*\d{1,3}/i
// A unit or a range printed on the run: then it is a result line, whatever words it holds.
const UNIT =
  /(?:^|[\s\d(])(?:[mµunpf]?(?:mol|g|eq|iu|u|l)\s*\/\s*(?:\d*\s*)?[mµunpfd]?(?:l|kg|g|h|min|24\s*h)\b|%|‰|mm\s*hg|fl|pg|mm3|\/\s*(?:µl|ul|mm3|l|hpf)|x\s*10\s*[\^*]?\s*\d+|ml\s*\/\s*min|g\/l|mg\/l|cells)(?![\p{L}])/iu
const RANGE = /(?<![\p{L}\d.,/-])(?:0|[1-9]\d*|0?[.,]\d+|[1-9]\d*[.,]\d+|0[.,]\d+)\s*[-–—]\s*(?:0[.,]\d+|[1-9]\d*(?:[.,]\d+)?)(?![\p{L}\d/-])|[<>≤≥]\s*\d/u
function isDetails(t: string): boolean {
  if (META_ANYWHERE.test(t)) return true
  if (!META_START.test(t) && !META_COLON.test(t) && !META_AR_WORD.test(t)) return false
  return !UNIT.test(t) && !RANGE.test(t)
}
const PAGE_NUMBER = /^\s*(?:page|p\.|feuillet|صفحة)?\s*\d{1,3}\s*(?:\/|of|sur|de|من)\s*\d{1,3}\s*$|^\s*(?:page|p\.|صفحة)\s*\d{1,3}\s*$/i
// A printed date: the same separator twice ("14/02/2025", "2025-02-14"), never a range such as "0.27-4.20";
// or a day and a month name ("4 May 2025"). A time ("08:10", "12h30") counts only beside a date or on its own.
const DATE = /(?<![\d.,])(?:\d{1,2}([/.-])\d{1,2}\1(?:\d{4}|\d{2})|\d{4}([/.-])\d{1,2}\2\d{1,2})(?![\d.,]?\d)|\b\d{1,2}[\s-](?:jan|feb|f[ée]v|mar|apr|avr|may|mai|jun|juin|jul|juil|aug|ao[uû]|sep|oct|nov|d[ée]c)[a-zéû]*\.?[\s-]\d{4}\b/i
const TIME_ONLY = /^\W*(?:[01]?\d|2[0-3])\s*[:h]\s*[0-5]\d\W*$/
const PHONE = /\+\d[\d\s().-]{6,}|\b\d{2,4}[\s.-]\d{3}[\s.-]\d{3,4}\b/

const norm = (s: string) =>
  s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s  ]+/g, ' ')
    .trim()

/** Is a box (fractions) around this point, with a tolerance (fractions)? */
function inside(b: SourceBox, x: number, y: number, tx: number, ty: number): boolean {
  return x >= b.x - tx && x <= b.x + b.w + tx && y >= b.y - ty && y <= b.y + b.h + ty
}

function boxOf(items: TextItem[], page: PageReading): SourceBox {
  const x0 = Math.min(...items.map((i) => i.x0))
  const x1 = Math.max(...items.map((i) => i.x1))
  const top = Math.min(...items.map((i) => i.top))
  const bottom = Math.max(...items.map((i) => i.bottom))
  const clamp = (v: number) => Math.min(1, Math.max(0, v))
  const r = (v: number) => Math.round(v * 10000) / 10000
  return { page: page.page, x: r(clamp(x0 / page.width)), y: r(clamp(top / page.height)), w: r(clamp((x1 - x0) / page.width)), h: r(clamp((bottom - top) / page.height)) }
}

/**
 * A row's box for coverage. A flag printed as a coloured badge can be read as its own, taller box: where the flag
 * alone sets the row's top or bottom edge, that edge is taken from the row's other cells instead, so the row
 * does not reach over the next printed line.
 */
function rowBand(r: Cover): SourceBox | null {
  const b = r.box
  const flag = r.fieldBoxes?.labFlag
  if (!b || !flag || flag.page !== b.page) return b
  const others = (['test', 'value', 'unit', 'ref'] as const).map((f) => r.fieldBoxes?.[f]).filter((x): x is SourceBox => !!x && x.page === b.page)
  if (!others.length) return b
  const eps = 1e-4
  const top = flag.y <= b.y + eps && flag.y < Math.min(...others.map((x) => x.y)) ? Math.min(...others.map((x) => x.y)) : b.y
  const bottom = flag.y + flag.h >= b.y + b.h - eps && flag.y + flag.h > Math.max(...others.map((x) => x.y + x.h)) ? Math.max(...others.map((x) => x.y + x.h)) : b.y + b.h
  return { ...b, y: top, h: bottom - top }
}

function median(values: number[]): number {
  if (!values.length) return 0
  const s = [...values].sort((a, b) => a - b)
  return s[Math.floor(s.length / 2)]
}

/** Report details read from the page (lab name, accession, patient name): a run holding one is not a result. */
function metaTexts(report: UnreadReport): string[] {
  const out = [report.labName ?? null, report.labLocation ?? null, report.accession ?? null, report.patient?.name ?? null, report.patient?.dateOfBirth?.printed ?? null]
  return out.filter((t): t is string => !!t && t.trim().length >= 3).map(norm)
}

/** Why a run of text is plainly not a result, or null when it may be one (then it is shown). */
function notAResult(text: string, items: TextItem[], rowH: number, metas: string[], comments: string[]): string | null {
  const t = text.trim()
  if (!/\d/.test(t)) return 'no number'
  if (PAGE_NUMBER.test(t)) return 'page number'
  if (DATE.test(t) || TIME_ONLY.test(t)) return 'date'
  // A named clock time and nothing else numeric ("Examination Time 9:20 ."): a detail of the sample, not a result.
  const clock = /(?<![\d.,:])(?:[01]?\d|2[0-3]):[0-5]\d(?![\d.,:])/g
  if (clock.test(t) && !/\d/.test(t.replace(clock, ' '))) return 'date'
  if (isDetails(t)) return 'report details'
  if (PHONE.test(t) && !/[a-zà-ÿ]{3}/i.test(t.replace(PHONE, ''))) return 'phone'
  const n = norm(t)
  if (metas.some((m) => n.includes(m))) return 'report details'
  if (comments.some((c) => c.includes(n))) return 'comment'
  // Prose (a disclaimer, an interpretation note): far more words than any result row.
  if (t.split(/\s+/).length > 14) return 'prose'
  // Specks and rule remnants on scans: far thinner than the rows, read with almost no confidence, or one or two
  // stray digits standing alone.
  const h = median(items.map((i) => i.h))
  if (rowH > 0 && h < 0.6 * rowH) return 'speck'
  const confs = items.map((i) => i.conf).filter((c): c is number => c !== undefined)
  if (confs.length && confs.reduce((x, y) => x + y, 0) / confs.length < 0.35) return 'speck'
  if (items.length === 1 && /^\W*\d{1,2}\W*$/.test(t) && confs.length > 0) return 'speck'
  return null
}

interface PageHeaders {
  /** Header lines (indices) and the band each spans. */
  bands: { top: number; bottom: number }[]
  /** Table headers in page order, with the line index each starts at. */
  headers: TableHeader[]
}

function pageHeaders(lines: Line[], rtl: boolean): PageHeaders {
  const bands: PageHeaders['bands'] = []
  const headers: TableHeader[] = []
  for (let i = 0; i < lines.length; i++) {
    const h = detectHeader(lines, i, rtl)
    if (!h) continue
    const line = lines[i]
    // The band: the header line, any header text just above it, and what the header itself says is part of it.
    const above = lines[i - 1]
    const top = above && line.yc - above.yc <= 1.4 * Math.max(line.h, above.h) && !/\d/.test(joinItems(above.items)) ? above.top : line.top
    bands.push({ top: top - 0.2 * line.h, bottom: Math.max(h.bottom, line.bottom) + 0.2 * line.h })
    headers.push(...splitPanels(h, line.h))
  }
  return { bands, headers }
}

/**
 * Every printed line holding a number on an OCR or vision page (and text pages when asked) that HealthLine did
 * not read into a row, report detail or comment. Lines that ARE rows never appear; a part of a line beside a row
 * (a second table printed alongside) appears on its own.
 */
export function unreadLines(pages: PageReading[], report: UnreadReport, opts: UnreadOptions = {}): UnreadLine[] {
  const out: UnreadLine[] = []
  const metas = metaTexts(report)
  const comments = (report.comments ?? []).map(norm)
  const rows: Cover[] = report.rows
  let carried: TableHeader[] = []
  for (const page of pages) {
    if (!page.items.length) continue
    const lines = toLines(page)
    const rtl = page.items.filter((i) => i.arabic).length > 0.3 * page.items.length
    const { bands, headers } = pageHeaders(lines, rtl)
    const pageHeadersList = headers.length ? headers : carried
    if (headers.length) carried = headers.filter((h) => h.lineIndex === headers[headers.length - 1].lineIndex)
    if (page.source === 'text' && !opts.textPages) continue

    const boxes = rows.flatMap((r) => [rowBand(r), ...Object.entries(r.fieldBoxes ?? {}).filter(([f]) => f !== 'labFlag').map(([, x]) => x)]).filter((b): b is SourceBox => !!b && b.page === page.page)
    // Boxes of current results only: text inside them belongs to a result row for certain.
    const ownBoxes = rows.filter((r) => r.current !== false).flatMap((r) => [r.box, ...Object.values(r.fieldBoxes ?? {})]).filter((b): b is SourceBox => !!b && b.page === page.page)
    const rowBoxes = rows.map((r) => r.box).filter((b): b is SourceBox => !!b && b.page === page.page)
    const rowH = median(lines.filter((l) => rowBoxes.some((b) => inside(b, 0.5 * (b.x * 2 + b.w), l.yc / page.height, 0, 0))).map((l) => l.h)) || median(lines.map((l) => l.h))

    for (const line of lines) {
      const yc = line.yc / page.height
      if (bands.some((b) => line.yc >= b.top && line.yc <= b.bottom)) continue
      const tx = (0.3 * line.h) / page.width
      // Vertically a row's box holds its own items already; a small margin only, so on tightly spaced photos a row's
      // tall flag mark cannot stretch its box over the next line.
      const ty = (0.3 * line.h) / page.height
      const tyPrevious = (0.3 * line.h) / page.height
      // The header that applies to this line: the last one above it (on this page or carried from the one before).
      const above = pageHeadersList.filter((h) => (h.page === page.page ? h.yc < line.yc : true))
      const covered = (it: TextItem): boolean => {
        const x = (it.x0 + it.x1) / 2 / page.width
        const y = (it.top + it.bottom) / 2 / page.height
        if (boxes.some((b) => inside(b, x, y, tx, ty))) return true
        // A previous result printed on a row's line is part of that row, not a line of its own.
        const hdr = above.filter((h) => inPanel(h, it)).pop()
        if (!hdr || columnOf(hdr, it) !== 'previous') return false
        return rowBoxes.some((b) => yc >= b.y - ty && yc <= b.y + b.h + ty)
      }
      // Runs of uncovered items, left to right. Runs split only by another row's own text are separate lines (a
      // second table printed alongside); runs split by text that is merely near a row (a previous result) join up.
      const flags = line.items.map((it) => ({ it, covered: covered(it), own: ownBoxes.some((b) => inside(b, (it.x0 + it.x1) / 2 / page.width, (it.top + it.bottom) / 2 / page.height, tx, ty)) }))
      const groups: TextItem[][] = []
      let cur: TextItem[] = []
      let gap: TextItem[] = []
      for (const f of flags) {
        if (!f.covered) {
          cur.push(...gap, f.it)
          gap = []
        } else if (f.own) {
          if (cur.length) groups.push(cur)
          cur = []
          gap = []
        } else if (cur.length) gap.push(f.it)
      }
      if (cur.length) groups.push(cur)
      for (const run of groups) {
        const loose = run.filter((it) => !covered(it))
        const text = joinItems(run)
        if (notAResult(joinItems(loose), loose, rowH, metas, comments)) continue
        out.push({ page: page.page, box: boxOf(run, page), text })
      }
    }
  }
  return out
}

/** For tests and diagnostics: why each digit-holding run was left out (null = shown). */
export function explainUnread(pages: PageReading[], report: UnreadReport): { page: number; text: string; why: string | null }[] {
  const shown = new Set(unreadLines(pages, report, { textPages: true }).map((u) => `${u.page}|${u.text}`))
  const metas = metaTexts(report)
  const comments = (report.comments ?? []).map(norm)
  const out: { page: number; text: string; why: string | null }[] = []
  for (const page of pages) {
    for (const line of toLines(page)) {
      const text = joinItems(line.items)
      if (!/\d/.test(text)) continue
      const key = `${page.page}|${text}`
      out.push({ page: page.page, text, why: shown.has(key) ? null : (notAResult(text, line.items, 0, metas, comments) ?? 'covered or header') })
    }
  }
  return out
}
