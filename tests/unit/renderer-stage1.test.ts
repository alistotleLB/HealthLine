// Renderer helpers for Stage 1: review stepping order, clear rows, range steps on the history chart,
// and the DEV ONLY fixture PDFs (they must be real PDFs whose boxes land on the printed text).
import { describe, expect, it } from 'vitest'
import type { ReviewIssue, ReviewRow } from '../../src/shared/types'
import { clearRowIds, fieldIssue, printedText, reviewCountLine, rowsToAccept, stepIndex, uncertainFields } from '../../src/renderer/src/lib/review'
import { rangeRuns } from '../../src/renderer/src/components/HistoryChart'
import { canRetry, importSummary, readingText, type FileRow } from '../../src/renderer/src/components/ImportFlow'
import { layoutReport, pdfBytes } from '../../src/renderer/src/dev/fixturePdf'

function row(id: string, issues: ReviewIssue[] = [], accepted = false): ReviewRow {
  return {
    resultId: id,
    position: 0,
    section: null,
    reportedName: 'Créatinine',
    reportedText: '08',
    printedUnit: 'mg/dL',
    printedRef: '0.70 - 1.30',
    printedFlag: null,
    testId: 'creatinine',
    testName: 'Creatinine',
    candidates: [],
    measure: { value: 8, comparator: null, unit: 'mg/dL', decimals: 0 },
    qualitative: null,
    ref: { text: '0.70 - 1.30', low: 0.7, high: 1.3 },
    status: 'high',
    box: null,
    fieldBoxes: {},
    issues,
    corrected: [],
    accepted,
    added: false,
    readBy: ['text'],
    readOnce: false,
    otherReading: null,
    confidence: null
  }
}

const decimal: ReviewIssue = { field: 'value', kind: 'missing_decimal', severity: 'meaning', message: 'x' }
const unknownTest: ReviewIssue = { field: 'test', kind: 'unknown_test', severity: 'check', message: 'y' }
const unitCheck: ReviewIssue = { field: 'unit', kind: 'unknown_unit', severity: 'check', message: 'z' }

describe('review helpers', () => {
  it('steps through uncertain fields row by row, left to right, skipping accepted rows', () => {
    const rows = [row('a', [unitCheck, decimal, unknownTest]), row('b'), row('c', [decimal], true), row('d', [unitCheck])]
    expect(uncertainFields(rows)).toEqual([
      { resultId: 'a', field: 'test' },
      { resultId: 'a', field: 'value' },
      { resultId: 'a', field: 'unit' },
      { resultId: 'd', field: 'unit' }
    ])
  })

  it('accepts only clear, unaccepted rows in bulk', () => {
    expect(clearRowIds([row('a', [decimal]), row('b'), row('c', [], true), row('d')])).toEqual(['b', 'd'])
  })

  it('a meaning error decides the field word over a check', () => {
    const second: ReviewIssue = { field: 'value', kind: 'implausible', severity: 'check', message: 'w' }
    expect(fieldIssue(row('a', [second, decimal]), 'value')?.kind).toBe('missing_decimal')
    expect(fieldIssue(row('a', [second]), 'unit')).toBeNull()
  })

  it('shows printed text exactly as printed', () => {
    const r = row('a')
    expect(printedText(r, 'value')).toBe('08')
    expect(printedText(r, 'test')).toBe('Créatinine')
    expect(printedText(r, 'labFlag')).toBeNull()
  })

  it('clamps row moves to the list', () => {
    expect(stepIndex(3, 2, 1)).toBe(2)
    expect(stepIndex(3, 0, -1)).toBe(0)
    expect(stepIndex(3, -1, 1)).toBe(0)
    expect(stepIndex(0, 0, 1)).toBe(-1)
  })
})

describe('history chart range steps', () => {
  it('groups consecutive points that share one lab range', () => {
    const a = { text: '70 - 99', low: 70, high: 99 }
    const b = { text: '3.9 - 5.8', low: 70, high: 104 }
    expect(rangeRuns([a, a, b, null, null, a])).toEqual([
      [0, 1],
      [2, 2],
      [3, 4],
      [5, 5]
    ])
    expect(rangeRuns([])).toEqual([])
  })
})

describe('import summary', () => {
  const row = (state: FileRow['state'], extra: Partial<FileRow> = {}): FileRow => ({
    index: 0, fileName: 'a.pdf', state, pagesDone: 0, pageCount: null, failedPages: [], reportId: null, message: null, rows: null, needsReview: null, retryable: false, ...extra
  })
  it('counts progress, then outcomes in words', () => {
    expect(importSummary([row('done'), row('reading'), row('waiting')])).toBe('Importing 2 of 3 files')
    expect(importSummary([row('done'), row('unsupported')])).toBe('1 imported, 1 not supported')
    expect(importSummary([row('done', { failedPages: [2] }), row('interrupted')])).toBe('1 imported, 1 with pages missing, 1 not finished')
  })
  it('says which page is being read, and what Retry can redo', () => {
    expect(readingText({ pagesDone: 1, pageCount: 3 })).toBe('Reading page 2 of 3…')
    expect(readingText({ pagesDone: 0, pageCount: 1 })).toBe('Reading…')
    expect([row('interrupted'), row('failed', { retryable: true }), row('failed'), row('done', { failedPages: [1] }), row('done')].map(canRetry)).toEqual([true, true, false, true, false])
  })
})

describe('DEV ONLY fixture PDF', () => {
  it('is a real PDF whose field boxes cover the printed text', async () => {
    const layout = layoutReport({
      lab: 'Laboratoire Exemple',
      address: 'Invented address',
      patientLine: 'Patient: Test Person',
      dateLine: 'Prélèvement : 04/05/2025',
      heading: ['Analyse', 'Résultat', 'Unité', 'Valeurs', 'Ind.'],
      rows: [
        { name: 'Glycémie à jeun', value: '5,3', unit: 'mmol/L', ref: '3,9 - 5,8', flag: '' },
        { name: 'Créatinine', value: '84', unit: 'µmol/L', ref: '62 - 115', flag: 'H' }
      ],
      comments: ['Second page (invented).']
    })
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
    const task = pdfjs.getDocument({ data: new Uint8Array(pdfBytes(layout.pages)) })
    const doc = await task.promise
    expect(doc.numPages).toBe(2)
    const page = await doc.getPage(1)
    const vp = page.getViewport({ scale: 1 })
    const text = await page.getTextContent()
    const items = text.items as { str: string; transform: number[] }[]
    const value = items.find((i) => i.str === '5,3')!
    expect(items.some((i) => i.str === 'Glycémie à jeun')).toBe(true)
    // pdf.js may normalise the micro sign to the Greek mu.
    expect(items.some((i) => /^[µμ]mol\/L$/.test(i.str))).toBe(true)
    const b = layout.rows[0].fields.value!
    const x = value.transform[4] / vp.width
    const y = 1 - value.transform[5] / vp.height // baseline, from the top
    expect(x).toBeGreaterThanOrEqual(b.x)
    expect(x).toBeLessThanOrEqual(b.x + b.w)
    expect(y).toBeGreaterThanOrEqual(b.y)
    expect(y).toBeLessThanOrEqual(b.y + b.h)
    await task.destroy()
  })
})

describe('review count line', () => {
  it('counts rows to accept, not only flagged ones, so it agrees with the confirm bar', () => {
    const decimal: ReviewIssue = { field: 'value', kind: 'missing_decimal', severity: 'meaning', message: 'm' }
    const r = (id: string, issues: ReviewIssue[] = [], accepted = false, corrected: ReviewRow['corrected'] = []): ReviewRow => ({ ...row(id, issues, accepted), corrected })
    expect(reviewCountLine([r('a'), r('b')])).toBe('2 rows · 2 to accept · none flagged')
    expect(reviewCountLine([r('a', [decimal], false, ['ref']), r('b', [], true)])).toBe('2 rows · 1 to accept · 1 flagged')
    expect(reviewCountLine([r('a', [], true)])).toBe('1 row · all checked · none flagged')
    expect(rowsToAccept([r('a', [], false, ['unit'])])).toBe(0)
  })
})
