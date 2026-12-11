// Page geometry: text items -> lines -> phrases, table header detection and column assignment.
// Layout-agnostic: nothing here knows any particular lab's coordinates.
import { normalizeLabel } from '../../core/match'
import type { PdfPage, TextItem } from './pdf'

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

export type ColumnKind = 'test' | 'result' | 'unit' | 'reference' | 'flag' | 'previous'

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
  const spaced = (gap: number, a: TextItem, b: TextItem) => gap > 0.2 * Math.min(a.h, b.h)
  let out = ''
  for (let r = 0; r < runs.length; r++) {
    const run = runs[r]
    if (r > 0) {
      const prev = runs[r - 1][runs[r - 1].length - 1]
      if (spaced(run[0].x0 - prev.x1, prev, run[0])) out += ' '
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
  ['previous', ['previous', 'previous result', 'prior', 'last result', 'anteriorite', 'anteriorites', 'anterieur', 'resultat anterieur', 'precedent', 'السابق', 'النتيجه السابقه']],
  ['reference', ['reference', 'reference range', 'reference interval', 'reference values', 'ref range', 'ref', 'normal range', 'normal values', 'normal', 'range', 'interval', 'valeurs de reference', 'valeurs normales', 'normes', 'norme', 'intervalle de reference', 'المعدل الطبيعي', 'القيم المرجعيه', 'المرجع']],
  ['unit', ['unit', 'units', 'unite', 'unites', 'الوحده']],
  ['flag', ['flag', 'flags', 'indicateur', 'alerte', 'العلامه']],
  ['result', ['result', 'results', 'resultat', 'resultats', 'current', 'value', 'valeur', 'actuel', 'النتيجه']],
  ['test', ['test', 'tests', 'analyse', 'analyses', 'investigation', 'investigations', 'examen', 'examens', 'parameter', 'parametre', 'parametres', 'الفحص', 'التحليل', 'الاختبار']]
]

/** The column a header phrase names, or null. Letter-spaced words ("PATIEN T") are read without spaces. */
export function headerKind(text: string): ColumnKind | null {
  const norm = normalizeLabel(text)
  if (!norm || norm.split(' ').length > 4) return null
  for (const [kind, words] of HEADER_WORDS) {
    for (const w of words) {
      if (norm === w || norm.startsWith(w + ' ') || norm.endsWith(' ' + w)) return kind
    }
  }
  return null
}

const DATE_LIKE = /\d{1,4}[/.-]\d{1,2}[/.-]\d{1,4}/

/** Find the table header on a line, or null. Needs at least two named columns, one of them a value column. */
export function detectHeader(lines: Line[], index: number, rtlPage: boolean): TableHeader | null {
  const line = lines[index]
  // Tight phrases: column names can sit closer together than the words of a value.
  const phrases = toPhrases(line.items, 0.45)
  const named = phrases.map((p) => ({ p, kind: headerKind(p.text) }))
  const kinds = new Set(named.filter((n) => n.kind).map((n) => n.kind))
  if (kinds.size < 2) return null
  if (!kinds.has('result') && !kinds.has('unit') && !kinds.has('reference')) return null
  // A header line is mostly header words.
  const unnamed = named.filter((n) => !n.kind)
  if (unnamed.length > named.length - unnamed.length) return null

  const columns: Column[] = []
  const extras: string[] = []
  const add = (kind: ColumnKind, p: Phrase) => {
    // Two phrases naming the same kind side by side ("Reference" "range") widen one column.
    const same = columns.find((c) => c.kind === kind && (p.x0 - c.x1 < 3 * line.h || c.x0 - p.x1 < 3 * line.h))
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
    const ps = toPhrases(other.items, 0.45)
    const all = ps.every((p) => headerKind(p.text) || DATE_LIKE.test(p.text))
    if (!all) continue
    for (const p of ps) {
      const k = headerKind(p.text)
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
  const words = columns.filter((c) => !c.implicit).map((c) => normalizeLabel(c.label)).join(' / ')
  return { page: line.page, lineIndex: index, yc: line.yc, bottom, columns, rtl, words, extras }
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
