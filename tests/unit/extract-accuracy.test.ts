// Extraction accuracy against the synthetic ground truth (BUILD.md section 8): every report goes through
// readDocument (PDF text, or local OCR for scans and photos) and readReport, and is scored row by row.
//
// Tune reports may be used to adjust the reader; they must have 0 rows missed and 0 wrong values without a flag.
// Holdout reports are only measured and printed, never asserted, and are not run by default so they stay unseen:
//   HEALTHLINE_ACCURACY=holdout npx vitest run tests/unit/extract-accuracy.test.ts   (holdout alone)
//   HEALTHLINE_ACCURACY=all     ...                                                  (tune and holdout)
// Tune only (default): npx vitest run tests/unit/extract-accuracy.test.ts
// Some reports only: HEALTHLINE_ACCURACY_ONLY=t12,t13 (id prefixes) with any of the above.
// OCR engine: HEALTHLINE_OCR_ENGINE=paddle (default) | tesseract. Options (src/main/extract/scan.ts, paddle.ts):
// HEALTHLINE_OCR_DUAL=1, HEALTHLINE_OCR_REREAD=1, HEALTHLINE_OCR_SPLIT=1, HEALTHLINE_PADDLE_MODELS=v5|server|server-rec.
// A scan or photo with no results table is imported with its number-holding lines to add by hand (unread lines):
// its rows count as "offered as unread lines" when such a line holds the value, else as missed.
// HEALTHLINE_ACCURACY_DETAIL=1 also prints each flagged wrong row.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { extname, join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { ExtractError, readReportDetails, type ExtractedReport } from '../../src/main/extract'
import { reportOfReadings } from '../../src/main/extract/report'
import { unreadLines } from '../../src/main/extract/unread'
import { readDocument, type DocumentMime } from '../../src/main/extract/scan'
import { terminateOcr } from '../../src/main/extract/ocr'
import { terminatePaddle } from '../../src/main/extract/paddle'
import { CATALOGUE } from '../../src/main/db/catalogue'
import { norm, score, type Outcome, type Score, type Truth } from './accuracy-score'

const ROOT = join(__dirname, '..', '..', 'samples')

type RowKind = 'text' | 'scan' | 'photo'
export type { Score }
export { score }

const MIME: Record<string, DocumentMime> = { '.pdf': 'application/pdf', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.heic': 'image/heic' }

/** Report ids per split, from the truth folder's file names (t* = tune, h* = holdout); nothing is opened. */
function ids(prefix: 't' | 'h'): string[] {
  return readdirSync(join(ROOT, 'truth'))
    .filter((f) => f.startsWith(prefix) && f.endsWith('.json'))
    .map((f) => f.slice(0, -5))
    .sort()
}
export const TUNE = ids('t')
export const HOLDOUT = ids('h') // every holdout report, h01..h06 and any added later

async function run(id: string, split: 'tune' | 'holdout') {
  const truth = JSON.parse(readFileSync(join(ROOT, 'truth', `${id}.json`), 'utf8')) as Truth
  const file = join(ROOT, truth.files[0])
  const t0 = performance.now()
  const doc = await readDocument(new Uint8Array(readFileSync(file)), MIME[extname(file).toLowerCase()])
  // Reading time of the OCR'd pages (text pages take milliseconds), for the seconds-per-page figure.
  if (doc.images.size) ocrTime.push({ pages: doc.images.size, ms: performance.now() - t0 })
  let report: ExtractedReport
  let s: Score
  try {
    // As the import builds it: the table reader, then the cross-check with a dual reading when there is one.
    report = { ...reportOfReadings(doc.pages, { catalogue: CATALOGUE }, doc.second ?? null), kind: doc.kind }
    s = score(report, truth)
  } catch (err) {
    if (!(err instanceof ExtractError) || !doc.pages.some((p) => p.source === 'ocr')) throw err
    // No results table on a scan or photo: the import offers every number-holding line as an unread line.
    report = { ...readReportDetails(doc.pages), kind: doc.kind, noTable: true }
    s = score(report, truth)
    const lines = unreadLines(doc.pages, { rows: [] }).map((l) => norm(l.text))
    s.outcomes = s.outcomes.map((o, i) => {
      const t = truth.rows[i]
      return lines.some((l) => l.includes(norm(t.value)) && l.includes(norm(t.label).split(' ')[0])) ? { ...o, outcome: 'unreadLine' as const } : o
    })
    s.missed = truth.rows.filter((_, i) => s.outcomes[i].outcome === 'missed').map((t) => `${t.label}${t.current ? '' : ' (previous)'}`)
    s.unreadLines = s.outcomes.filter((o) => o.outcome === 'unreadLine').length
  }
  // Rows on a scanned page of a PDF are 'scan'; photos are 'photo'; the rest are printed text.
  const photo = truth.kind.startsWith('photo')
  const kindOf = (page: number): RowKind => (photo ? 'photo' : truth.imagePages.includes(page) ? 'scan' : 'text')
  return { split, id, truth, doc, report, s, rows: s.outcomes.map((o) => ({ lang: truth.language, kind: kindOf(o.page), outcome: o.outcome })) }
}

const ocrTime: { pages: number; ms: number }[] = []

type Tagged = { lang: string; kind: RowKind; outcome: Outcome }

function line(name: string, rows: Tagged[]): string {
  const n = (o: Outcome) => rows.filter((r) => r.outcome === o).length
  const total = rows.length
  const ok = n('correct') + n('unnecessaryReview')
  const unread = n('unreadLine') ? `, offered as unread lines ${n('unreadLine')}` : ''
  return `${name.padEnd(16)} rows ${String(total).padStart(3)}, missed ${n('missed')}, unflagged wrong ${n('unflaggedWrong')}, correct sent to review ${n('unnecessaryReview')}${unread}, accuracy ${total ? ((100 * ok) / total).toFixed(1) : '-'}%`
}

/** The four BUILD.md section 8 numbers, overall and split by language and by kind (text, scan, photo). */
function summary(split: string, rows: Tagged[]): void {
  if (!rows.length) return
  const out = [line(split, rows)]
  for (const lang of ['en', 'fr', 'ar']) {
    const r = rows.filter((x) => x.lang === lang)
    if (r.length) out.push(line(`  ${lang}`, r))
  }
  for (const kind of ['text', 'scan', 'photo'] as RowKind[]) {
    const r = rows.filter((x) => x.kind === kind)
    if (r.length) out.push(line(`  ${kind}`, r))
  }
  console.log(out.join('\n'))
}

const DETAIL = process.env.HEALTHLINE_ACCURACY_DETAIL === '1'
const MODE = (process.env.HEALTHLINE_ACCURACY ?? 'tune').toLowerCase()
const runTune = MODE === 'tune' || MODE === 'all'
const runHoldout = MODE === 'holdout' || MODE === 'all'
const ONLY = (process.env.HEALTHLINE_ACCURACY_ONLY ?? '').split(',').map((x) => x.trim()).filter(Boolean)
const picked = (ids: string[]) => (ONLY.length ? ids.filter((id) => ONLY.some((o) => id.startsWith(o))) : ids)

describe('extraction accuracy (text PDFs, scans and photos)', () => {
  const tagged: Record<'tune' | 'holdout', Tagged[]> = { tune: [], holdout: [] }
  afterAll(async () => {
    summary('TUNE', tagged.tune)
    summary('HOLDOUT', tagged.holdout)
    const pages = ocrTime.reduce((n, t) => n + t.pages, 0)
    if (pages) console.log(`OCR (${process.env.HEALTHLINE_OCR_ENGINE || 'paddle'}): ${pages} pages, ${(ocrTime.reduce((n, t) => n + t.ms, 0) / 1000 / pages).toFixed(1)} s per page`)
    await terminateOcr()
    await terminatePaddle()
  })

  const report = (r: Awaited<ReturnType<typeof run>>) => {
    const { s } = r
    if ((DETAIL && s.flaggedWrong) || s.missed.length || s.unflaggedWrong.length || s.spurious.length || s.unnecessaryReview.length || s.nameMisread.length || r.doc.failedPages.length)
      console.log(r.id, r.doc.kind, JSON.stringify({ ...s, outcomes: undefined, flaggedDetail: DETAIL ? s.flaggedDetail : undefined, truthRows: undefined, failedPages: r.doc.failedPages.length ? r.doc.failedPages : undefined }, null, 1))
  }

  for (const id of runTune ? picked(TUNE) : []) {
    it(`tune ${id}`, async () => {
      const r = await run(id, 'tune')
      tagged.tune.push(...r.rows)
      report(r)
      // Hard requirements (BUILD.md section 8): nothing missed, no wrong value without a flag.
      expect(r.doc.failedPages).toEqual([])
      expect(r.s.missed).toEqual([])
      expect(r.s.unflaggedWrong).toEqual([])
    }, 120_000)
  }

  for (const id of runHoldout ? picked(HOLDOUT) : []) {
    it(`holdout ${id} (measured, not tuned)`, async () => {
      const r = await run(id, 'holdout')
      tagged.holdout.push(...r.rows)
      report(r)
    }, 120_000)
  }

  it('lists every sample report', () => {
    expect(TUNE.length).toBeGreaterThan(0)
    expect(HOLDOUT.length).toBeGreaterThanOrEqual(6)
    for (const id of TUNE) expect(existsSync(join(ROOT, 'truth', `${id}.json`))).toBe(true)
  })
})
