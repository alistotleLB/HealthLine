// The extraction-accuracy scorer (BUILD.md section 8), shared by extract-accuracy.test.ts (OCR) and
// ai-rows-real.test.ts (the opt-in AI rows measurement). Not a test file itself: vitest runs only *.test.ts.
import type { ExtractedReport, ExtractedRow } from '../../src/main/extract'

export interface TruthRow {
  page: number
  label: string
  current: boolean
  date?: string | null
  value: string
  comparator: string | null
  number: number | null
  unit: string | null
  reference: string | null
  flag: string | null
}

export interface Truth {
  language: 'en' | 'fr' | 'ar'
  kind: string
  files: string[]
  imagePages: number[]
  rows: TruthRow[]
  patient?: { name: string; printedName?: string; dob: string }
  previousResultsDate?: string | null
}

export const norm = (s: string | null | undefined) =>
  (s ?? '')
    .normalize('NFKC')
    .replace(/[µμ]/g, 'u')
    .replace(/[\s  ]+/g, ' ')
    .trim()
    .toLowerCase()

export type Outcome = 'missed' | 'unflaggedWrong' | 'flaggedWrong' | 'correct' | 'unnecessaryReview' | 'unreadLine'

export interface Score {
  truthRows: number
  missed: string[]
  unflaggedWrong: string[]
  flaggedWrong: number
  unnecessaryReview: string[]
  correct: number
  spurious: string[]
  /** Rows found under a misread name (not missed; the name is not a value or unit). */
  nameMisread: string[]
  /** Per truth row: its outcome and page, for the language / kind breakdown. */
  outcomes: { page: number; outcome: Outcome }[]
  /** No results table: truth rows whose value is on a line offered to add by hand. */
  unreadLines?: number
  /** Wrong rows the reader flagged, with what was wrong and the issues raised (HEALTHLINE_ACCURACY_DETAIL=1). */
  flaggedDetail: string[]
}

/** A range as printed, ignoring only the spacing around its dash or sign ("135- 145" is "135 - 145"). */
export const normRef = (s: string | null | undefined) => norm(s).replace(/\s*([-–<>≤≥])\s*/g, '$1')

/** A test name compared loosely: accents, case, spacing and punctuation ignored. */
const loose = (s: string) =>
  norm(s)
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[^\p{L}\p{N}]/gu, '')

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

/** Same test name, allowing a misread letter or accent (one edit per six letters): the row was found, not missed. */
const nameClose = (a: string, b: string) => {
  const x = loose(a)
  const y = loose(b)
  return x === y || editDistance(x, y) <= Math.max(1, Math.floor(Math.min(x.length, y.length) / 6))
}

export function fieldsWrong(t: TruthRow, r: ExtractedRow): string[] {
  const bad: string[] = []
  if (norm(r.reportedText) !== norm(t.value)) bad.push(`text ${r.reportedText}≠${t.value}`)
  if ((r.value ?? null) !== (t.number ?? null)) bad.push(`number ${r.value}≠${t.number}`)
  if ((r.comparator ?? null) !== (t.comparator ?? null)) bad.push(`comparator ${r.comparator}≠${t.comparator}`)
  if (norm(r.unit) !== norm(t.unit)) bad.push(`unit ${r.unit}≠${t.unit}`)
  if (t.current && normRef(r.refText) !== normRef(t.reference)) bad.push(`ref ${r.refText}≠${t.reference}`)
  if (norm(r.labFlag) !== norm(t.flag)) bad.push(`flag ${r.labFlag}≠${t.flag}`)
  return bad
}

/**
 * Pairs truth rows with report rows: exact names first, then names with a misread letter (a row with a misread
 * name was found, not missed; BUILD.md counts rows missed entirely, and wrong values or units).
 */
export function matchRows(report: { rows: ExtractedRow[] }, truth: { rows: TruthRow[] }): { found: Map<TruthRow, ExtractedRow>; used: Set<ExtractedRow>; nameMisread: string[] } {
  const used = new Set<ExtractedRow>()
  const found = new Map<TruthRow, ExtractedRow>()
  const nameMisread: string[] = []
  for (const t of truth.rows) {
    const r = report.rows.find((x) => !used.has(x) && x.current === t.current && norm(x.reportedName) === norm(t.label))
    if (r) {
      found.set(t, r)
      used.add(r)
    }
  }
  for (const t of truth.rows) {
    if (found.has(t)) continue
    const r = report.rows.find((x) => !used.has(x) && x.current === t.current && nameClose(x.reportedName, t.label))
    if (r) {
      found.set(t, r)
      used.add(r)
      nameMisread.push(`${t.label} read as ${r.reportedName}`)
    }
  }
  return { found, used, nameMisread }
}

export function score(report: ExtractedReport | { rows: ExtractedRow[] }, truth: { rows: TruthRow[] }): Score {
  const s: Score = { truthRows: truth.rows.length, missed: [], unflaggedWrong: [], flaggedWrong: 0, unnecessaryReview: [], correct: 0, spurious: [], nameMisread: [], outcomes: [], flaggedDetail: [] }
  const { found, used, nameMisread } = matchRows(report, truth)
  s.nameMisread = nameMisread
  for (const t of truth.rows) {
    const r = found.get(t)
    if (!r) {
      s.missed.push(`${t.label}${t.current ? '' : ' (previous)'}`)
      s.outcomes.push({ page: t.page, outcome: 'missed' })
      continue
    }
    const reviewIssues = r.issues.filter((i) => i.kind !== 'previous_column')
    const bad = fieldsWrong(t, r)
    // A row the reader itself says it could not read (an unread table line, an unreadable value) is never
    // counted correct, even when its printed text happens to equal the truth: it is a flagged row.
    if (r.issues.some((i) => i.kind === 'unparsed' && i.field === 'value' && i.severity === 'meaning')) bad.push('unread')
    if (bad.length) {
      if (reviewIssues.length) {
        s.flaggedWrong++
        s.flaggedDetail.push(`${t.label}: ${bad.join(', ')} [${reviewIssues.map((i) => i.kind).join(',')}]`)
        s.outcomes.push({ page: t.page, outcome: 'flaggedWrong' })
      } else {
        s.unflaggedWrong.push(`${t.label}: ${bad.join(', ')}`)
        s.outcomes.push({ page: t.page, outcome: 'unflaggedWrong' })
      }
    } else {
      s.correct++
      if (reviewIssues.length) s.unnecessaryReview.push(`${t.label}: ${reviewIssues.map((i) => i.kind).join(',')}`)
      s.outcomes.push({ page: t.page, outcome: reviewIssues.length ? 'unnecessaryReview' : 'correct' })
    }
  }
  for (const r of report.rows) if (!used.has(r)) s.spurious.push(`${r.reportedName}=${r.reportedText}`)
  return s
}
