// The lab's method and the sample each result was measured in (BUILD.md section 2, audit A26), read from the printed
// page beside the rows: from a column of their own, a line such as "Method: ECLIA" or "Specimen: Serum", or a method in
// brackets after the test name. Works on any page reading (PDF text or OCR), so the AI rows get them from the same place
// and nothing more is asked of the model. Kept exactly as printed. A line that could belong to one row or to several is
// left out rather than guessed. Pure: no I/O.
import { isSpecimenName, methodInName, specimenKey } from '../../core/method'
import type { TestDef } from '../../shared/types'
import { columnOf, detectHeader, inPanel, joinItems, splitPanels, toLines, toPhrases, type Line, type TableHeader } from './layout'
import type { PageReading, TextItem } from './page'
import type { ExtractedRow } from './types'

type Detail = 'method' | 'specimen'

const LABEL: Record<Detail, string> = {
  method: "(?:(?:test|assay|analytical)\\s+)?method(?:ology)?(?:\\s+used)?|m[ée]thode(?:\\s+(?:de\\s+dosage|utilis[ée]e|d'analyse))?|technique|الطريقة|طريقة\\s+الفحص",
  specimen:
    "(?:specimen|sample)(?:\\s+(?:type|material))?|type\\s+of\\s+(?:specimen|sample)|nature\\s+(?:of\\s+(?:the\\s+)?(?:specimen|sample)|du\\s+pr[ée]l[èe]vement|de\\s+l['’][ée]chantillon)|type\\s+(?:de\\s+pr[ée]l[èe]vement|d['’][ée]chantillon)|[ée]chantillon|pr[ée]l[èe]vement|نوع\\s+العينة|العينة"
}
/** The label at the start of a phrase, after a bracket or after a separator; never in the middle of a sentence. */
const labelled = (d: Detail): RegExp => new RegExp(`(?:^|[(;,|·•-]\\s*)(?:${LABEL[d]})\\s*[:：]\\s*`, 'iu')
const RE: Record<Detail, RegExp> = { method: labelled('method'), specimen: labelled('specimen') }
/** Where the printed detail ends: the next label on the same line. */
const NEXT_LABEL = /\s*[;|·•(,-]?\s*(?:method(?:ology)?|m[ée]thode|technique|specimen|sample|[ée]chantillon|pr[ée]l[èe]vement|nature|analy[sz]er|analyseur|automate|instrument|platform|reagent|r[ée]actif|collected|received|reported|validated|valid[ée]|page|note|ref(?:erence)?(?:\s+range)?|result)\b[^:：]{0,20}[:：].*$/iu
/** "Method: see below" names nothing. */
const POINTER = /^(?:see|refer|voir|cf\.?|n\/?a|none|not (?:stated|given)|-+)\b/i

interface Printed {
  detail: Detail
  text: string
}

/** The details a line prints as "Method: ..." or "Specimen: ...", in reading order. */
export function printedDetails(items: TextItem[]): Printed[] {
  const phrases = toPhrases(items, 1.6)
  const out: Printed[] = []
  phrases.forEach((p, i) => {
    for (const detail of ['method', 'specimen'] as const) {
      const m = RE[detail].exec(p.text)
      if (!m) continue
      let text = p.text.slice(m.index + m[0].length)
      // The label alone, its text printed a little further on.
      if (!text.trim() && phrases[i + 1]) text = phrases[i + 1].text
      text = text.replace(NEXT_LABEL, '').trim()
      const opened = /^\(/.test(m[0]) || (text.match(/\)/g) ?? []).length > (text.match(/\(/g) ?? []).length
      if (opened) text = text.replace(/\)[^)]*$/, '')
      text = text.replace(/[\s.;,|]+$/, '').trim()
      if (usable(detail, text)) out.push({ detail, text })
    }
  })
  return out
}

function usable(detail: Detail, text: string): boolean {
  if (!text || text.length > 80 || POINTER.test(text) || text.includes('?')) return false
  return detail === 'specimen' ? isSpecimenName(text) : (text.match(/\p{L}/gu)?.length ?? 0) >= 2
}

/** One row as this file sees it: its place on the page, in the page's units. */
interface Placed {
  row: ExtractedRow
  top: number
  bottom: number
  yc: number
  xc: number
}

/** Gives every current row the method and sample printed for it. Rows that already have one keep it. */
export function readRowDetails(pages: PageReading[], rows: ExtractedRow[], catalogue: TestDef[]): void {
  const current = rows.filter((r) => r.current && r.box)
  for (const r of rows) if (r.current && !r.method) r.method = methodInName(r.reportedName)
  const whole = new Set<string>() // samples printed for the report as a whole, before its first row
  const firstPage = Math.min(...current.map((r) => r.box!.page))

  const measuredIn = (r: ExtractedRow, sample: string): boolean => {
    const def = r.testId ? catalogue.find((t) => t.id === r.testId) : null
    return !!def && fits(specimenKey(sample), def.specimen)
  }

  for (const page of pages) {
    const placed: Placed[] = current
      .filter((r) => r.box!.page === page.page)
      .map((row) => {
        const b = row.box!
        const v = row.fieldBoxes?.value?.page === page.page ? row.fieldBoxes.value : b
        return { row, top: b.y * page.height, bottom: (b.y + b.h) * page.height, yc: (v.y + v.h / 2) * page.height, xc: (v.x + v.w / 2) * page.width }
      })
      .sort((a, b) => a.yc - b.yc)
    const lines = toLines(page)
    const headers = headersOf(lines)
    const panels = headers.some((h) => h.xMin !== undefined) ? headers.filter((h) => h.xMin !== undefined) : [null]
    for (const panel of panels) {
      const mine = panel ? placed.filter((p) => inPanel(panel, { x0: p.xc, x1: p.xc })) : placed
      const own = panel ? lines.map((l) => ({ ...l, items: l.items.filter((it) => inPanel(panel, it)) })).filter((l) => l.items.length) : lines
      if (mine.length) {
        fromColumns(own, headers, panel, mine)
        fromLines(own, headers, mine, measuredIn)
      }
    }
    if (page.page <= firstPage) {
      const until = placed[0]?.top ?? Number.POSITIVE_INFINITY
      for (const l of lines) if (l.yc < until) for (const d of printedDetails(l.items)) if (d.detail === 'specimen') whole.add(d.text)
    }
  }

  // "Specimen: Serum" printed once for the report: only for tests that are measured in that sample.
  if (new Set([...whole].map((t) => specimenKey(t))).size !== 1) return
  const [text] = whole
  for (const r of current) if (!r.specimen && measuredIn(r, text)) r.specimen = text
}

/** Can a test of this catalogue sample have been measured in the sample printed for the whole report? */
function fits(key: string | null, specimen: TestDef['specimen']): boolean {
  if (key === null) return specimen === 'serum' || specimen === 'plasma' || specimen === 'whole-blood'
  if (key === 'serum' || key === 'plasma') return specimen === 'serum' || specimen === 'plasma'
  if (key === 'whole blood' || key === 'capillary blood') return specimen === 'whole-blood'
  return key.split(' ')[0] === specimen
}

function headersOf(lines: Line[]): TableHeader[] {
  const out: TableHeader[] = []
  lines.forEach((l, i) => {
    const h = detectHeader(lines, i, false)
    if (h) out.push(...splitPanels(h, l.h))
  })
  return out
}

/** A "Method" or "Sample type" column: each text goes to the row it is printed beside. */
function fromColumns(lines: Line[], headers: TableHeader[], panel: TableHeader | null, rows: Placed[]): void {
  const texts = new Map<Placed, Record<Detail, string[]>>()
  for (const l of lines) {
    const h = [...headers].reverse().find((x) => l.top > x.bottom - 0.2 * l.h && (!panel || x.xMin === panel.xMin)) ?? null
    if (!h || headers.some((x) => x.yc === l.yc)) continue
    for (const detail of ['method', 'specimen'] as const) {
      if (!h.columns.some((c) => c.kind === detail)) continue
      const items = l.items.filter((it) => columnOf(h, it) === detail)
      if (!items.length) continue
      const near = nearest(rows, l)
      if (!near) continue
      const t = texts.get(near) ?? { method: [], specimen: [] }
      t[detail].push(joinItems(items))
      texts.set(near, t)
    }
  }
  for (const [p, t] of texts)
    for (const detail of ['method', 'specimen'] as const) {
      // A word broken over two lines ("Chemilumi-" / "nescence") is one word.
      const text = t[detail].join(' ').replace(/(\p{L})- (?=\p{Ll})/gu, '$1').trim()
      if (!p.row[detail] && usable(detail, text)) p.row[detail] = text
    }
}

/** The row a line belongs to: the one it is printed beside, else one less than a line and a half away. */
function nearest(rows: Placed[], l: Line): Placed | null {
  let best: Placed | null = null
  for (const r of rows) if (!best || Math.abs(r.yc - l.yc) < Math.abs(best.yc - l.yc)) best = r
  return best && Math.abs(best.yc - l.yc) <= 1.5 * l.h ? best : null
}

/** "Method: ..." and "Specimen: ..." lines: beside a row, under a row, or over a group of rows. */
function fromLines(lines: Line[], headers: TableHeader[], rows: Placed[], measuredIn: (r: ExtractedRow, sample: string) => boolean): void {
  const beside = (l: Line): Placed | null => rows.find((r) => l.yc >= r.top && l.yc <= r.bottom) ?? null
  const details = lines.map((l) => printedDetails(l.items))
  const isHeader = (l: Line): boolean => headers.some((h) => Math.abs(h.yc - l.yc) < 0.1 * l.h)
  const sectionOf = (p: Placed): string => (p.row.section ?? '').trim().toLowerCase()
  const under: { p: Placed; d: Printed }[] = []
  /** `table`: printed over a whole table, so its sample is checked against each test's own. */
  const over: { from: number; d: Printed; table: boolean }[] = []
  lines.forEach((l, i) => {
    for (const d of details[i]) {
      const at = beside(l)
      if (at) {
        under.push({ p: at, d })
        continue
      }
      // Up past other detail lines to the row right above, if any.
      let j = i - 1
      while (j >= 0 && details[j].length && !beside(lines[j])) j--
      const above = j >= 0 ? beside(lines[j]) : null
      if (above && l.top - lines[j].bottom < 2.2 * l.h * (i - j)) {
        under.push({ p: above, d })
        continue
      }
      // Down past other detail lines and the table's header to a row right below: it is printed over that group.
      let k = i + 1
      while (k < lines.length && !beside(lines[k]) && (details[k].length || isHeader(lines[k]))) k++
      const below = k < lines.length ? beside(lines[k]) : null
      if (below && lines[k].top - l.bottom < 3 * l.h * (k - i)) over.push({ from: rows.indexOf(below), d, table: lines.slice(i + 1, k).some(isHeader) })
    }
  })
  for (const { p, d } of under) {
    const group = rows.filter((r) => sectionOf(r) === sectionOf(p))
    const others = under.some((u) => u.d.detail === d.detail && u.p !== p && group.includes(u.p))
    // One such line, under the last of several rows, may stand for all of them: not known, so not recorded.
    const last = group.length > 1 && group[group.length - 1] === p
    const inRow = lines.some((l, i) => beside(l) === p && details[i].includes(d))
    if (last && !others && !inRow) continue
    if (!p.row[d.detail]) p.row[d.detail] = d.text
  }
  over.forEach(({ from, d, table }) => {
    const next = over.find((o) => o.from > from && o.d.detail === d.detail)?.from ?? rows.length
    for (let i = from; i < next && sectionOf(rows[i]) === sectionOf(rows[from]); i++) {
      const r = rows[i].row
      if (!r[d.detail] && !(table && d.detail === 'specimen' && !measuredIn(r, d.text))) r[d.detail] = d.text
    }
  })
}
