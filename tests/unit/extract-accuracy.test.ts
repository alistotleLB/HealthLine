// Extraction accuracy against the synthetic ground truth (BUILD.md section 8).
// Tune reports may be used to adjust the reader; holdout reports are only measured, never tuned on.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { extractPdf, type ExtractedReport, type ExtractedRow } from '../../src/main/extract'
import { CATALOGUE } from '../../src/main/db/catalogue'

const ROOT = join(__dirname, '..', '..', 'samples')

interface TruthRow {
  page: number
  label: string
  current: boolean
  value: string
  comparator: string | null
  number: number | null
  unit: string | null
  reference: string | null
  flag: string | null
}

const norm = (s: string | null | undefined) =>
  (s ?? '')
    .normalize('NFKC')
    .replace(/[µμ]/g, 'u')
    .replace(/[\s  ]+/g, ' ')
    .trim()
    .toLowerCase()

export interface Score {
  truthRows: number
  missed: string[]
  unflaggedWrong: string[]
  flaggedWrong: number
  unnecessaryReview: string[]
  correct: number
  spurious: string[]
}

function fieldsWrong(t: TruthRow, r: ExtractedRow): string[] {
  const bad: string[] = []
  if (norm(r.reportedText) !== norm(t.value)) bad.push(`text ${r.reportedText}≠${t.value}`)
  if ((r.value ?? null) !== (t.number ?? null)) bad.push(`number ${r.value}≠${t.number}`)
  if ((r.comparator ?? null) !== (t.comparator ?? null)) bad.push(`comparator ${r.comparator}≠${t.comparator}`)
  if (norm(r.unit) !== norm(t.unit)) bad.push(`unit ${r.unit}≠${t.unit}`)
  if (t.current && norm(r.refText) !== norm(t.reference)) bad.push(`ref ${r.refText}≠${t.reference}`)
  if (norm(r.labFlag) !== norm(t.flag)) bad.push(`flag ${r.labFlag}≠${t.flag}`)
  return bad
}

export function score(report: ExtractedReport, truth: { rows: TruthRow[] }): Score {
  const s: Score = { truthRows: truth.rows.length, missed: [], unflaggedWrong: [], flaggedWrong: 0, unnecessaryReview: [], correct: 0, spurious: [] }
  const used = new Set<ExtractedRow>()
  for (const t of truth.rows) {
    const r = report.rows.find((x) => !used.has(x) && x.current === t.current && norm(x.reportedName) === norm(t.label))
    if (!r) {
      s.missed.push(`${t.label}${t.current ? '' : ' (previous)'}`)
      continue
    }
    used.add(r)
    const reviewIssues = r.issues.filter((i) => i.kind !== 'previous_column')
    const bad = fieldsWrong(t, r)
    if (bad.length) {
      if (reviewIssues.length) s.flaggedWrong++
      else s.unflaggedWrong.push(`${t.label}: ${bad.join(', ')}`)
    } else {
      s.correct++
      if (reviewIssues.length) s.unnecessaryReview.push(`${t.label}: ${reviewIssues.map((i) => i.kind).join(',')}`)
    }
  }
  for (const r of report.rows) if (!used.has(r)) s.spurious.push(`${r.reportedName}=${r.reportedText}`)
  return s
}

const TUNE = ['t01-qadisha-en-text', 't02-hillside-en-cumulative', 't04-zeitoun-fr-text-si', 't05-sindyan-ar-text', 't07a-qadisha-en-original', 't07b-qadisha-en-amended', 't09a-qadisha-en-sameday-am', 't09b-qadisha-en-sameday-pm', 't10-hillside-en-family']
const HOLDOUT = ['h01-corniche-en-text-si', 'h06-pins-fr-text-critical']

async function run(id: string, split: 'tune' | 'holdout') {
  const bytes = new Uint8Array(readFileSync(join(ROOT, split, `${id}.pdf`)))
  const truth = JSON.parse(readFileSync(join(ROOT, 'truth', `${id}.json`), 'utf8'))
  const report = await extractPdf(bytes, { catalogue: CATALOGUE })
  return { report, truth, s: score(report, truth) }
}

function summary(name: string, scores: Score[]) {
  const total = scores.reduce((n, s) => n + s.truthRows, 0)
  const missed = scores.reduce((n, s) => n + s.missed.length, 0)
  const unflagged = scores.reduce((n, s) => n + s.unflaggedWrong.length, 0)
  const unnecessary = scores.reduce((n, s) => n + s.unnecessaryReview.length, 0)
  const correct = scores.reduce((n, s) => n + s.correct, 0)
  const line = `${name}: rows ${total}, missed ${missed}, unflagged wrong ${unflagged}, correct sent to review ${unnecessary}, accuracy ${((100 * correct) / total).toFixed(1)}%`
  console.log(line)
  return { total, missed, unflagged, unnecessary, correct }
}

describe('text-PDF extraction accuracy', () => {
  const results: Record<string, Score> = {}

  for (const id of TUNE) {
    it(`tune ${id}`, async () => {
      const { s } = await run(id, 'tune')
      results[id] = s
      if (s.missed.length || s.unflaggedWrong.length || s.spurious.length || s.unnecessaryReview.length) console.log(id, JSON.stringify({ ...s, truthRows: undefined }, null, 1))
      // Hard requirements (BUILD.md section 8): nothing missed, no wrong value without a flag.
      expect(s.missed).toEqual([])
      expect(s.unflaggedWrong).toEqual([])
    })
  }

  for (const id of HOLDOUT) {
    it(`holdout ${id} (measured, not tuned)`, async () => {
      const { s } = await run(id, 'holdout')
      results[id] = s
      if (s.missed.length || s.unflaggedWrong.length || s.spurious.length || s.unnecessaryReview.length) console.log(id, JSON.stringify({ ...s, truthRows: undefined }, null, 1))
      expect(s.truthRows).toBeGreaterThan(0)
    })
  }

  it('reports the four numbers', () => {
    summary('TUNE', TUNE.map((id) => results[id]).filter(Boolean))
    summary('HOLDOUT', HOLDOUT.map((id) => results[id]).filter(Boolean))
  })
})
