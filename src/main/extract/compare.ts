// The cross-check of two readings of the same scanned pages: local OCR (shown) and the AI vision reading.
// Pure: no I/O. Rows are matched by page, current/previous column and normalised label (then printed order);
// fields that differ become readers_disagree issues with the vision text in otherReading; a row only one reader
// found becomes read_by_one. The printed text shown is always OCR's, except for rows only vision found.
import type { ReviewField, ReviewIssue } from '../../shared/types'
import type { ExtractedReport, ExtractedRow } from './types'

const READER_KINDS = new Set(['readers_disagree', 'read_by_one'])

const FIELD_WORDS: Record<ReviewField, string> = { test: 'test name', value: 'value', unit: 'unit', ref: 'reference range', labFlag: 'flag' }

/** NFKC, lower case, letters and digits only: "Hémoglobine (Hb)" and "Hemoglobine Hb" stay distinct only by accents. */
export function normLabel(s: string): string {
  return s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')
}

/** NFKC, no whitespace, one kind of dash: for value text, units, ranges and flags. */
export function normText(s: string | null | undefined): string {
  return (s ?? '')
    .normalize('NFKC')
    .replace(/[‐-―−]/g, '-')
    .replace(/\s+/g, '')
}

function fieldText(r: ExtractedRow, f: ReviewField): string | null {
  switch (f) {
    case 'test':
      return r.reportedName
    case 'value':
      return r.reportedText
    case 'unit':
      return r.unit
    case 'ref':
      return r.refText
    case 'labFlag':
      return r.labFlag
  }
}

function same(f: ReviewField, a: string | null, b: string | null): boolean {
  if (f === 'test') return normLabel(a ?? '') === normLabel(b ?? '')
  if (f === 'unit' || f === 'labFlag') return normText(a).toLowerCase() === normText(b).toLowerCase()
  return normText(a) === normText(b)
}

/** Dice similarity of letter pairs, 0-1, for pairing rows whose labels were read differently. */
function similarity(a: string, b: string): number {
  if (a === b) return 1
  if (a.length < 2 || b.length < 2) return 0
  const pairs = (s: string) => {
    const m = new Map<string, number>()
    for (let i = 0; i < s.length - 1; i++) m.set(s.slice(i, i + 2), (m.get(s.slice(i, i + 2)) ?? 0) + 1)
    return m
  }
  const pa = pairs(a)
  const pb = pairs(b)
  let hit = 0
  for (const [k, n] of pa) hit += Math.min(n, pb.get(k) ?? 0)
  return (2 * hit) / (a.length - 1 + (b.length - 1))
}

const pageOf = (r: ExtractedRow): number => r.box?.page ?? 1
const withoutReaderIssues = (issues: ReviewIssue[]): ReviewIssue[] => issues.filter((i) => !READER_KINDS.has(i.kind))
const sortIssues = (issues: ReviewIssue[]): ReviewIssue[] =>
  [...issues].sort((a, b) => (a.severity === b.severity ? 0 : a.severity === 'meaning' ? -1 : 1))

/** The second reading: the AI vision model, or the second local OCR engine of a dual reading. */
export type SecondReader = 'vision' | 'ocr2'

const readByOne = (only: 'first' | 'second', second: SecondReader): ReviewIssue => ({
  field: 'test',
  kind: 'read_by_one',
  severity: 'meaning',
  message:
    second === 'ocr2'
      ? 'Only one of the two scan readings found this row. Check it against the page.'
      : only === 'first'
        ? 'Only the scan reader found this row; the AI reading did not. Check it against the page.'
        : 'Only the AI reading found this row; the scan reader did not. Check it against the page.'
})

/** Pairs rows of one page and column kind: exact labels first, then by printed order between the anchors. */
function pairRows(ocr: ExtractedRow[], vis: ExtractedRow[]): [number, number][] {
  const pairs: [number, number][] = []
  const usedV = new Set<number>()
  const usedO = new Set<number>()
  // 1. Same label, in order (a repeated label pairs first with first).
  for (let i = 0; i < ocr.length; i++) {
    const key = normLabel(ocr[i].reportedName)
    const lastV = pairs.length ? pairs[pairs.length - 1][1] : -1
    let j = vis.findIndex((v, k) => k > lastV && !usedV.has(k) && normLabel(v.reportedName) === key)
    if (j < 0) j = vis.findIndex((v, k) => !usedV.has(k) && normLabel(v.reportedName) === key && !crosses(pairs, i, k))
    if (j >= 0) {
      pairs.push([i, j])
      usedV.add(j)
      usedO.add(i)
      pairs.sort((a, b) => a[0] - b[0])
    }
  }
  // 2. Leftovers between the same anchors: in order when the counts agree, else only clearly similar labels.
  const anchors = [[-1, -1] as [number, number], ...pairs, [ocr.length, vis.length] as [number, number]]
  const extra: [number, number][] = []
  for (let a = 0; a < anchors.length - 1; a++) {
    const os: number[] = []
    const vs: number[] = []
    for (let i = anchors[a][0] + 1; i < anchors[a + 1][0]; i++) if (!usedO.has(i)) os.push(i)
    for (let j = anchors[a][1] + 1; j < anchors[a + 1][1]; j++) if (!usedV.has(j)) vs.push(j)
    if (!os.length || !vs.length) continue
    if (os.length === vs.length) {
      os.forEach((i, k) => extra.push([i, vs[k]]))
      continue
    }
    let from = 0
    for (const i of os) {
      const key = normLabel(ocr[i].reportedName)
      for (let k = from; k < vs.length; k++) {
        if (similarity(key, normLabel(vis[vs[k]].reportedName)) >= 0.6) {
          extra.push([i, vs[k]])
          from = k + 1
          break
        }
      }
    }
  }
  return [...pairs, ...extra].sort((a, b) => a[0] - b[0])
}

function crosses(pairs: [number, number][], i: number, j: number): boolean {
  return pairs.some(([pi, pj]) => (pi < i && pj > j) || (pi > i && pj < j))
}

/**
 * Compares the OCR reading with a second reading: the AI vision reading, or (second = 'ocr2') the other local
 * OCR engine's reading of the same pages. `pages` limits the check to the pages the second reader read
 * (scanned pages of a mixed PDF); rows on other pages and printed-text rows are returned unchanged.
 * vision null = no second reading: OCR rows get readBy ['ocr'] and no reader issues (read once).
 */
export function crossCheck(ocr: ExtractedReport, vision: ExtractedReport | null, pages?: number[], second: SecondReader = 'vision'): ExtractedReport {
  const otherWord = second === 'ocr2' ? 'the second scan reading' : 'the AI'
  const inScope = (r: ExtractedRow) => !(r.readBy ?? []).includes('text') && (!pages || pages.includes(pageOf(r)))
  if (!vision) {
    return {
      ...ocr,
      rows: ocr.rows.map((r) => (inScope(r) ? { ...r, readBy: ['ocr'], otherReading: null, issues: withoutReaderIssues(r.issues) } : r))
    }
  }

  const out: ExtractedRow[] = []
  let nextPos = Math.max(-1, ...ocr.rows.map((r) => r.position)) + 1
  const visRows = vision.rows.filter((r) => !pages || pages.includes(pageOf(r)))
  const groupKey = (r: ExtractedRow) => `${pageOf(r)}|${r.current ? 1 : 0}`
  const visByGroup = new Map<string, ExtractedRow[]>()
  for (const v of visRows) visByGroup.set(groupKey(v), [...(visByGroup.get(groupKey(v)) ?? []), v])
  const ocrByGroup = new Map<string, ExtractedRow[]>()
  for (const r of ocr.rows) if (inScope(r)) ocrByGroup.set(groupKey(r), [...(ocrByGroup.get(groupKey(r)) ?? []), r])

  // Result per OCR row, and vision-only rows to place after a given OCR row (or at the end of the page).
  const checked = new Map<ExtractedRow, ExtractedRow>()
  const after = new Map<ExtractedRow | null, ExtractedRow[]>()
  const beforeOf = new Map<ExtractedRow, ExtractedRow[]>()
  const push = <K,>(m: Map<K, ExtractedRow[]>, k: K, r: ExtractedRow) => m.set(k, [...(m.get(k) ?? []), r])
  const groups = new Set([...ocrByGroup.keys(), ...visByGroup.keys()])
  for (const g of groups) {
    const os = ocrByGroup.get(g) ?? []
    const vs = visByGroup.get(g) ?? []
    const pairs = pairRows(os, vs)
    const pairedV = new Set(pairs.map((p) => p[1]))
    const pairedO = new Map(pairs.map((p) => [p[0], p[1]]))
    os.forEach((o, i) => {
      const base = { ...o, issues: withoutReaderIssues(o.issues) }
      const j = pairedO.get(i)
      if (j === undefined) {
        checked.set(o, { ...base, readBy: ['ocr'], otherReading: null, issues: sortIssues([...base.issues, readByOne('first', second)]) })
        return
      }
      const v = vs[j]
      const fields: Partial<Record<ReviewField, string | null>> = {}
      const issues = [...base.issues]
      for (const f of ['test', 'value', 'unit', 'ref', 'labFlag'] as ReviewField[]) {
        const a = fieldText(o, f)
        const b = fieldText(v, f)
        if (same(f, a, b)) continue
        fields[f] = b
        issues.push({
          field: f,
          kind: 'readers_disagree',
          severity: 'meaning',
          message: b
            ? `The two readings of the ${FIELD_WORDS[f]} differ: ${otherWord} read "${b}". Check it against the page.`
            : `${second === 'ocr2' ? 'The second scan reading' : 'The AI reading'} found no ${FIELD_WORDS[f]} here. Check it against the page.`
        })
      }
      const differs = Object.keys(fields).length > 0
      checked.set(o, {
        ...base,
        readBy: ['ocr', second],
        otherReading: differs ? { reader: second, fields } : null,
        issues: sortIssues(issues)
      })
    })
    // Vision-only rows: placed after the OCR row that precedes them in vision order.
    vs.forEach((v, j) => {
      if (pairedV.has(j)) return
      let prev: ExtractedRow | null = null
      for (const [oi, vj] of pairs) if (vj < j) prev = os[oi]
      const row: ExtractedRow = {
        ...v,
        position: nextPos++,
        readBy: [second],
        otherReading: null,
        confidence: second === 'ocr2' ? (v.confidence ?? null) : null,
        issues: sortIssues([...withoutReaderIssues(v.issues), readByOne('second', second)])
      }
      // No OCR row before it on this page: place it before the page's first OCR row.
      if (prev) push(after, prev, row)
      else if (os[0]) push(beforeOf, os[0], row)
      else push(after, null, row)
    })
  }

  for (const r of ocr.rows) {
    out.push(...(beforeOf.get(r) ?? []))
    out.push(checked.get(r) ?? r)
    out.push(...(after.get(r) ?? []))
  }
  // Vision-only rows on pages where OCR found no rows at all.
  out.push(...(after.get(null) ?? []))
  return { ...ocr, rows: out }
}
