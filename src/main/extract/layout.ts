// Page geometry: text items -> lines -> phrases, table header detection and column assignment.
// Layout-agnostic: nothing here knows any particular lab's coordinates.
import { normalizeLabel } from '../../core/match'
import type { PdfPage, TextItem } from './page'

export interface Line {
  page: number
  items: TextItem[] // left to right
  yc: number // vertical centre
  h: number // typical font size
  top: number
  bottom: number
}

export interface Phrase {
  text: string
  items: TextItem[]
  x0: number
  x1: number
}

export type ColumnKind = 'test' | 'result' | 'unit' | 'reference' | 'flag' | 'previous' | 'method' | 'specimen'

export interface Column {
  kind: ColumnKind
  x0: number
  x1: number
  label: string
  implicit: boolean
}

export interface TableHeader {
  page: number
  lineIndex: number // index in the page's lines of the main header line
  yc: number
  bottom: number // lowest point of the header band
  columns: Column[] // sorted left to right
  rtl: boolean
  /** Normalised header words, for the layout key. */
  words: string
  /** Text printed with the header that is not a column name (e.g. the Previous column's date). */
  extras: string[]
  /** Side-by-side tables under one header line: the part of the page this table covers (absent = all of it). */
  xMin?: number
  xMax?: number
}

/**
 * Two (or more) tables printed side by side share one header line ("Examen Résultat Unité Normes" twice):
 * split it into one header per table, each covering its own part of the page. A table starts at each named
 * label column; the label column comes first in reading order (left in LTR tables, right in RTL ones).
 */
export function splitPanels(header: TableHeader, lineH: number): TableHeader[] {
  const cols = [...header.columns].sort((a, b) => a.x0 - b.x0)
  if (cols.filter((c) => c.kind === 'test' && !c.implicit).length < 2) return [header]
  const ltr = cols[0].kind === 'test'
  const rtl = !ltr && cols[cols.length - 1].kind === 'test'
  if (!ltr && !rtl) return [header]
  const groups: Column[][] = []
  if (ltr) {
    for (const c of cols) {
      if (c.kind === 'test' || !groups.length) groups.push([c])
      else groups[groups.length - 1].push(c)
    }
  } else {
    for (const c of [...cols].reverse()) {
      if (c.kind === 'test' || !groups.length) groups.push([c])
      else groups[groups.length - 1].unshift(c)
    }
    groups.reverse()
  }
  // Labels start at their column name's reading-side edge; values of the table before may run on past theirs.
  const cut = (left: Column[], right: Column[]) => (ltr ? right[0].x0 - 0.5 * lineH : left[left.length - 1].x1 + 0.5 * lineH)
  return groups.map((g, i) => ({
    ...header,
    columns: g,
    rtl,
    xMin: i === 0 ? Number.NEGATIVE_INFINITY : cut(groups[i - 1], g),
    xMax: i === groups.length - 1 ? Number.POSITIVE_INFINITY : cut(g, groups[i + 1])
  }))
}

/** Is an item inside a header's part of the page (side-by-side tables)? */
export function inPanel(header: TableHeader, item: { x0: number; x1: number }): boolean {
  const c = (item.x0 + item.x1) / 2
  return c >= (header.xMin ?? Number.NEGATIVE_INFINITY) && c < (header.xMax ?? Number.POSITIVE_INFINITY)
}

function median(values: number[]): number {
  if (values.length === 0) return 0
  const s = [...values].sort((a, b) => a - b)
  return s[Math.floor(s.length / 2)]
}

/** Group a page's items into lines by vertical centre. */
export function toLines(page: PdfPage): Line[] {
  const items = [...page.items].sort((a, b) => (a.top + a.bottom) / 2 - (b.top + b.bottom) / 2)
  const typical = median(items.map((i) => i.h)) || 10
  const tol = 0.35 * typical
  const lines: Line[] = []
  let cur: TextItem[] = []
  let curY = 0
  const flush = () => {
    if (!cur.length) return
    cur.sort((a, b) => a.x0 - b.x0)
    lines.push({
      page: page.page,
      items: cur,
      yc: cur.reduce((s, i) => s + (i.top + i.bottom) / 2, 0) / cur.length,
      h: median(cur.map((i) => i.h)),
      top: Math.min(...cur.map((i) => i.top)),
      bottom: Math.max(...cur.map((i) => i.bottom))
    })
    cur = []
  }
  for (const it of items) {
    const y = (it.top + it.bottom) / 2
    if (cur.length && Math.abs(y - curY) > tol) flush()
    cur.push(it)
    curY = cur.reduce((s, i) => s + (i.top + i.bottom) / 2, 0) / cur.length
  }
  flush()
  return lines
}

/** Join items into text: spaces where there is a visible gap; Arabic runs read right to left. */
export function joinItems(items: TextItem[]): string {
  const sorted = [...items].sort((a, b) => a.x0 - b.x0)
  const runs: TextItem[][] = []
  for (const it of sorted) {
    const last = runs[runs.length - 1]
    if (last && last[0].arabic && it.arabic) last.push(it)
    else runs.push([it])
  }
  // OCR returns words: two OCR words are always separate words, however tight their ink boxes.
  const spaced = (gap: number, a: TextItem, b: TextItem) => gap > 0.2 * Math.min(a.h, b.h) || (a.conf !== undefined && b.conf !== undefined)
  // A mostly-Arabic phrase is a right-to-left paragraph: its runs (Arabic words, a Latin "HDL") are read from
  // the right ("الكولسترول الجيد HDL"); otherwise from the left.
  const letters = (re: RegExp) => items.reduce((n, i) => n + (i.str.match(re) ?? []).length, 0)
  const rtl = runs.length > 1 && letters(/[\u0600-\u06ff\u0750-\u077f\ufb50-\ufdff\ufe70-\ufefe]/g) > letters(/[A-Za-z\u00c0-\u024f]/g)
  const order = rtl ? [...runs].reverse() : runs
  let out = ''
  for (let r = 0; r < order.length; r++) {
    const run = order[r]
    if (r > 0) {
      const prevRun = order[r - 1]
      const [left, right] = rtl ? [run[run.length - 1], prevRun[0]] : [prevRun[prevRun.length - 1], run[0]]
      if (spaced(right.x0 - left.x1, left, right)) out += ' '
    }
    if (run[0].arabic) {
      // Logical order is right to left: start from the rightmost glyph group.
      let part = ''
      for (let i = run.length - 1; i >= 0; i--) {
        if (i < run.length - 1 && spaced(run[i + 1].x0 - run[i].x1, run[i], run[i + 1])) part += ' '
        part += run[i].str
      }
      out += part
    } else {
      out += run[0].str
    }
  }
  return out.replace(/\s+/g, ' ').trim()
}

/** Split a line into phrases: runs of items separated by gaps smaller than `gapFactor` x font size. */
export function toPhrases(items: TextItem[], gapFactor = 0.9): Phrase[] {
  const sorted = [...items].sort((a, b) => a.x0 - b.x0)
  const groups: TextItem[][] = []
  for (const it of sorted) {
    const g = groups[groups.length - 1]
    const last = g?.[g.length - 1]
    if (g && last && it.x0 - last.x1 < gapFactor * Math.max(it.h, last.h)) g.push(it)
    else groups.push([it])
  }
  return groups.map((g) => ({ text: joinItems(g), items: g, x0: Math.min(...g.map((i) => i.x0)), x1: Math.max(...g.map((i) => i.x1)) }))
}

// ---------------------------------------------------------------------------
// Header detection

const HEADER_WORDS: [ColumnKind, string[]][] = [
  ['previous', ['previous', 'previous result', 'previous value', 'prior', 'prior result', 'last result', 'last value', 'earlier result', 'anteriorite', 'anteriorites', 'anterieur', 'anterieurs', 'resultat anterieur', 'resultats anterieurs', 'precedent', 'ancien resultat', 'السابق', 'النتيجه السابقه']],
  ['reference', ['reference', 'reference range', 'reference interval', 'reference values', 'reference limits', 'ref range', 'ref', 'normal range', 'normal values', 'normal', 'range', 'interval', 'expected values', 'expected range', 'limits', 'valeurs de reference', 'valeurs normales', 'valeurs usuelles', 'valeurs attendues', 'normes', 'norme', 'intervalle de reference', 'المعدل الطبيعي', 'القيم المرجعيه', 'القيم الطبيعيه', 'المجال المرجعي', 'المجال الطبيعي', 'المجال', 'المرجع']],
  ['unit', ['unit', 'units', 'uom', 'unite', 'unites', 'الوحده']],
  // A column of words beside each result ("Above range", "High") under a comment or remarks heading is the flag.
  ['flag', ['flag', 'flags', 'indicateur', 'alerte', 'comment', 'comments', 'remark', 'remarks', 'observation', 'observations', 'interpretation', 'status', 'commentaire', 'commentaires', 'remarque', 'remarques', 'statut', 'العلامه', 'ملاحظه', 'ملاحظات', 'تعليق']],
  ['result', ['result', 'results', 'resultat', 'resultats', 'current', 'value', 'valeur', 'actuel', 'outcome', 'finding', 'findings', 'observed value', 'patient value', 'your result', 'valeur trouvee', 'النتيجه']],
  ['test', ['test', 'tests', 'analyse', 'analyses', 'analyte', 'analytes', 'investigation', 'investigations', 'examination', 'examen', 'examens', 'determination', 'parameter', 'parametre', 'parametres', 'الفحص', 'التحليل', 'الاختبار']]
]

function editDistance(a: string, b: string): number {
  const d = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    let prev = d[0]
    d[0] = i
    for (let j = 1; j <= b.length; j++) {
      const cur = d[j]
      d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1))
      prev = cur
    }
  }
  return d[b.length]
}

/** Columns read only for the row's details (row-details.ts); the whole name must match, never part of it. */
const EXTRA_COLUMNS: [ColumnKind, string[]][] = [
  ['method', ['method', 'methods', 'test method', 'assay method', 'methodology', 'methode', 'methodes', 'technique', 'الطريقه']],
  ['specimen', ['specimen', 'sample', 'specimen type', 'sample type', 'type of specimen', 'type of sample', 'echantillon', 'type d echantillon', 'prelevement', 'العينه', 'نوع العينه']]
]
const isExtra = (k: ColumnKind | null): boolean => k === 'method' || k === 'specimen'

/**
 * The column a header phrase names, or null. Letter-spaced words ("PATIEN T") are read without spaces.
 * `misread` (OCR and vision pages): a column name of five letters or more may have one letter misread
 * ("RESULY", "السابفة"), as the whole phrase or as its first or last words.
 */
export function headerKind(text: string, misread = false): ColumnKind | null {
  const norm = normalizeLabel(text)
  if (!norm || norm.split(' ').length > 4) return null
  for (const [kind, words] of EXTRA_COLUMNS) if (words.includes(norm)) return kind
  for (const [kind, words] of HEADER_WORDS) {
    for (const w of words) {
      if (norm === w || norm.startsWith(w + ' ') || norm.endsWith(' ' + w)) return kind
    }
  }
  if (!misread) return null
  const parts = norm.split(' ')
  for (const [kind, words] of HEADER_WORDS) {
    for (const w of words) {
      const letters = w.replace(/ /g, '').length
      if (letters < 5) continue
      const n = w.split(' ').length
      if (n > parts.length) continue
      // One misread letter per six (at least one).
      const close = (s: string) => editDistance(s, w) <= Math.max(1, Math.floor(letters / 6))
      if (close(norm) || close(parts.slice(0, n).join(' ')) || close(parts.slice(-n).join(' '))) return kind
    }
  }
  return null
}

const MONTH = '(?:jan|feb|fev|fév|mar|apr|avr|may|mai|jun|juin|jul|juil|aug|aou|aoû|sep|oct|nov|dec|déc)[a-zéû]*\\.?'
const DATE_LIKE = new RegExp(`\\d{1,4}[/.-]\\d{1,2}[/.-]\\d{1,4}|\\d{1,2}[\\s/.-]${MONTH}[\\s/.-]\\d{2,4}`, 'i')

/**
 * A line's phrases for header reading: tight phrases, with neighbours joined when together they name a column
 * that the parts alone do not ("Last" "result", "السابقة" "النتيجة" read a little apart).
 */
export function headerPhrases(items: TextItem[], misread: boolean, tolerance = 0.45): Phrase[] {
  const ps = toPhrases(items, tolerance)
  // Exact names first, so a whole name ("Valeurs de référence") wins over a misread-tolerant part ("Valeurs").
  for (const loose of misread ? [false, true] : [false]) {
    for (let i = 0; i + 1 < ps.length; i++) {
      for (let n = Math.min(4, ps.length - i); n >= 2; n--) {
        const win = ps.slice(i, i + n)
        const h = Math.max(...win.flatMap((p) => p.items.map((x) => x.h)))
        if (win.some((p, j) => j > 0 && p.x0 - win[j - 1].x1 >= 1.2 * h)) continue
        const kinds = new Set(win.map((p) => headerKind(p.text, loose)).filter(Boolean))
        if (kinds.size > 1) continue // two column names side by side
        const joined = win.flatMap((p) => p.items)
        const text = joinItems(joined)
        if (!headerKind(text, loose)) continue
        ps.splice(i, n, { text, items: joined, x0: Math.min(...win.map((p) => p.x0)), x1: Math.max(...win.map((p) => p.x1)) })
        break
      }
    }
  }
  return ps
}

/** Find the table header on a line, or null. Needs at least two named columns, one of them a value column. */
export function detectHeader(lines: Line[], index: number, rtlPage: boolean): TableHeader | null {
  // Tight phrases first: column names can sit closer together than the words of a value. Then looser ones,
  // for two-word column names read with a wide gap between the words (OCR of "القيم المرجعية").
  // When both read as a header, the one naming more columns wins, then the one with fewer words left unnamed
  // ("Valeurs de référence" is one column name, not "Valeurs", "de" and "référence").
  const tight = headerWith(lines, index, rtlPage, 0.45)
  const loose = headerWith(lines, index, rtlPage, 1.2)
  if (!tight || !loose) return tight?.header ?? loose?.header ?? null
  const kinds = (h: TableHeader) => h.columns.filter((c) => !c.implicit).length
  if (kinds(loose.header) !== kinds(tight.header)) return kinds(loose.header) > kinds(tight.header) ? loose.header : tight.header
  return loose.unnamed < tight.unnamed ? loose.header : tight.header
}

function headerWith(lines: Line[], index: number, rtlPage: boolean, tolerance: number): { header: TableHeader; unnamed: number } | null {
  const line = lines[index]
  // OCR and vision readings may misread a letter of a column name.
  const misread = line.items.some((i) => i.conf !== undefined)
  const phrases = headerPhrases(line.items, misread, tolerance)
  const named = phrases.map((p) => ({ p, kind: headerKind(p.text, misread) }))
  // A method or sample column alone never makes a line a header ("Sample  Ref" is a report detail).
  const kinds = new Set(named.map((n) => n.kind).filter((k) => k && !isExtra(k)))
  if (kinds.size < 2) return null
  if (!kinds.has('result') && !kinds.has('unit') && !kinds.has('reference')) return null
  // A header line is mostly header words.
  const unnamed = named.filter((n) => !n.kind)
  if (unnamed.length > named.length - unnamed.length) return null

  const columns: Column[] = []
  const extras: string[] = []
  const add = (kind: ColumnKind, p: Phrase) => {
    // Two phrases naming the same kind side by side ("Reference" "range") widen one column.
    const same = columns.find((c) => c.kind === kind && Math.max(p.x0 - c.x1, c.x0 - p.x1) < 3 * line.h)
    if (same) {
      same.x0 = Math.min(same.x0, p.x0)
      same.x1 = Math.max(same.x1, p.x1)
      same.label += ' ' + p.text
    } else columns.push({ kind, x0: p.x0, x1: p.x1, label: p.text, implicit: false })
  }
  for (const n of named) if (n.kind) add(n.kind, n.p)

  // Header text printed just above or below the main line ("Previous" above its date).
  let bottom = line.bottom
  for (const j of [index - 1, index + 1]) {
    const other = lines[j]
    if (!other || Math.abs(other.yc - line.yc) > 1.4 * line.h) continue
    const ps = headerPhrases(other.items, misread)
    const all = ps.every((p) => headerKind(p.text, misread) || DATE_LIKE.test(p.text))
    if (!all) continue
    for (const p of ps) {
      const k = headerKind(p.text, misread)
      if (k && !columns.some((c) => c.kind === k && p.x0 < c.x1 && p.x1 > c.x0)) {
        if (columns.some((c) => c.kind === k)) continue
        columns.push({ kind: k, x0: p.x0, x1: p.x1, label: p.text, implicit: false })
      } else if (!k) extras.push(p.text)
    }
    if (j > index) bottom = Math.max(bottom, other.bottom)
  }

  columns.sort((a, b) => a.x0 - b.x0)
  const test = columns.find((c) => c.kind === 'test')
  let rtl = test ? columns[columns.length - 1] === test && columns.length > 1 : rtlPage
  if (test && columns[0] === test) rtl = false
  if (!test) {
    // The label column is implied: before the first column in reading order.
    if (rtl) columns.push({ kind: 'test', x0: columns[columns.length - 1].x1 + line.h, x1: Number.POSITIVE_INFINITY, label: '', implicit: true })
    else columns.unshift({ kind: 'test', x0: Number.NEGATIVE_INFINITY, x1: columns[0].x0 - line.h, label: '', implicit: true })
  }
  // Left out of the layout key: a lab whose layout is already remembered keeps its key.
  const words = columns.filter((c) => !c.implicit && !isExtra(c.kind)).map((c) => normalizeLabel(c.label)).join(' / ')
  return { header: { page: line.page, lineIndex: index, yc: line.yc, bottom, columns, rtl, words, extras }, unnamed: unnamed.length }
}

/** Which column an item falls in. LTR columns start at their header's left edge; RTL ones end at its right edge. */
export function columnOf(header: TableHeader, item: { x0: number; x1: number; h: number }): ColumnKind {
  const cols = header.columns
  const m = 0.5 * item.h
  const c = (item.x0 + item.x1) / 2
  if (!header.rtl) {
    for (let i = cols.length - 1; i >= 0; i--) {
      if (i === 0 || c >= cols[i].x0 - m) return cols[i].kind
    }
    return cols[0].kind
  }
  for (let i = 0; i < cols.length; i++) {
    if (i === cols.length - 1 || c <= cols[i].x1 + m) return cols[i].kind
  }
  return cols[cols.length - 1].kind
}
