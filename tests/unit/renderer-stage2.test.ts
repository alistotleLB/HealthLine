// Renderer review helpers for Stage 2: bulk accept with "read once" rows, step order with readings that
// differ, the side-by-side reading line, the one-key choice, page jumps and the AI check sentence.
import { describe, expect, it } from 'vitest'
import type { ReviewIssue, ReviewRow } from '../../src/shared/types'
import {
  aiCheckSentence,
  clearRowIds,
  isUncertain,
  pageOfRow,
  readingChoiceOpen,
  readingLine,
  stepUncertain,
  uncertainFields
} from '../../src/renderer/src/lib/review'

function row(id: string, extra: Partial<ReviewRow> = {}): ReviewRow {
  return {
    resultId: id,
    position: 0,
    section: null,
    reportedName: 'Glucose',
    reportedText: '5.9',
    printedUnit: 'mmol/L',
    printedRef: '3.9 - 5.5',
    printedFlag: null,
    testId: 'glucose-fasting',
    testName: 'Glucose, fasting',
    candidates: [],
    measure: { value: 5.9, comparator: null, unit: 'mmol/L', decimals: 1 },
    qualitative: null,
    ref: { text: '3.9 - 5.5', low: 3.9, high: 5.5 },
    status: 'high',
    box: null,
    fieldBoxes: {},
    issues: [],
    corrected: [],
    accepted: false,
    added: false,
    readBy: ['ocr'],
    readOnce: false,
    otherReading: null,
    confidence: 0.9,
    ...extra
  }
}

const disagree: ReviewIssue = { field: 'value', kind: 'readers_disagree', severity: 'meaning', message: 'The two readings differ.' }
const lowConf: ReviewIssue = { field: 'unit', kind: 'low_confidence', severity: 'check', message: 'Hard to read.' }
const vision = (fields: Record<string, string | null>) => ({ reader: 'vision' as const, fields })

describe('bulk accept', () => {
  it('includes clear read-once rows but never rows with issues', () => {
    const rows = [
      row('once', { readOnce: true }),
      row('both', { readBy: ['ocr', 'vision'] }),
      row('meaning', { readBy: ['ocr', 'vision'], issues: [disagree], otherReading: vision({ value: '5,9' }) }),
      row('check', { readOnce: true, issues: [lowConf] }),
      row('done', { readOnce: true, accepted: true })
    ]
    expect(clearRowIds(rows)).toEqual(['once', 'both'])
  })
})

describe('stepping through uncertain fields', () => {
  it('visits a readers_disagree row first when the view puts meaning errors first, fields left to right', () => {
    const rows = [
      row('a', { issues: [disagree, { ...disagree, field: 'ref' }], otherReading: vision({ value: '5,9', ref: '3,9 - 5,5' }) }),
      row('b', { issues: [lowConf] })
    ]
    const list = uncertainFields(rows)
    expect(list).toEqual([
      { resultId: 'a', field: 'value' },
      { resultId: 'a', field: 'ref' },
      { resultId: 'b', field: 'unit' }
    ])
    expect(stepUncertain(list, null, 1)).toEqual(list[0])
    expect(stepUncertain(list, list[2], 1)).toEqual(list[0])
    expect(stepUncertain(list, list[0], -1)).toEqual(list[2])
    expect(stepUncertain([], null, 1)).toBeNull()
  })

  it('counts only flagged fields as uncertain, and a kept reading as settled', () => {
    // Only an issue marks a field: a kept reading (its readers_disagree issue gone) never opens the choice again.
    const unflagged = row('u', { otherReading: vision({ unit: 'pmol/L' }) })
    expect(isUncertain(unflagged, 'unit')).toBe(false)
    expect(readingChoiceOpen(unflagged, 'unit')).toBe(false)
    // The cross-check flagged the value only; after keeping the unit reading its issue is gone, so it is settled.
    const kept = row('k', { issues: [disagree], otherReading: vision({ value: '5,9', unit: 'pmol/L' }) })
    expect(isUncertain(kept, 'value')).toBe(true)
    expect(isUncertain(kept, 'unit')).toBe(false)
  })
})

describe('the two readings', () => {
  it('reads "Scan read 59 · AI read 5,9" and offers the one-key choice until accepted', () => {
    const r = row('a', { reportedText: '59', issues: [disagree], otherReading: vision({ value: '5,9' }) })
    expect(readingLine(r, 'value')).toBe('Scan read 59 · AI read 5,9')
    expect(readingChoiceOpen(r, 'value')).toBe(true)
    expect(readingChoiceOpen({ ...r, accepted: true }, 'value')).toBe(false)
    expect(readingLine(r, 'unit')).toBeNull()
  })

  it('names an empty reading and never offers a one-key choice for the test name', () => {
    const r = row('a', { printedFlag: null, issues: [{ ...disagree, field: 'labFlag' }, { ...disagree, field: 'test' }], otherReading: vision({ labFlag: 'H', test: 'Glucose' }) })
    expect(readingLine(r, 'labFlag')).toBe('Scan read nothing · AI read H')
    expect(readingChoiceOpen(r, 'test')).toBe(false)
  })

  it('shows the vision reading as the shown one when OCR is the other reader', () => {
    const r = row('a', { issues: [disagree], otherReading: { reader: 'ocr', fields: { value: '59' } } })
    expect(readingLine(r, 'value')).toBe('AI read 5.9 · Scan read 59')
  })
})

describe('pages and the AI check', () => {
  it('jumps to the page of the row, or of its first field box', () => {
    expect(pageOfRow(row('a', { box: { page: 2, x: 0, y: 0, w: 1, h: 0.1 } }))).toBe(2)
    expect(pageOfRow(row('a', { fieldBoxes: { unit: { page: 3, x: 0, y: 0, w: 1, h: 1 } } }))).toBe(3)
    expect(pageOfRow(row('a'))).toBeNull()
  })

  it('says nothing when the check is not needed or done, and explains not run and failed', () => {
    expect(aiCheckSentence('not_needed', null)).toBeNull()
    expect(aiCheckSentence('done', null)).toBeNull()
    expect(aiCheckSentence('not_run', null)).toMatch(/read once/)
    expect(aiCheckSentence('failed', 'No connection.')).toBe("The AI check didn't finish: No connection. Rows were read once, from the scan alone.")
    expect(aiCheckSentence('running', null)).toMatch(/Checking/)
  })
})
