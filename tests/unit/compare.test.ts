import { describe, expect, it } from 'vitest'
import { crossCheck, normLabel, normText } from '../../src/main/extract/compare'
import type { ExtractedReport, ExtractedRow } from '../../src/main/extract/types'

function row(position: number, name: string, text: string, extra: Partial<ExtractedRow> = {}): ExtractedRow {
  return {
    position,
    section: null,
    reportedName: name,
    labelAlt: null,
    reportedText: text,
    value: Number(text.replace(',', '.')),
    comparator: null,
    decimals: null,
    qualitative: null,
    unit: 'mg/dL',
    refText: '70 - 100',
    refLow: 70,
    refHigh: 100,
    labFlag: null,
    current: true,
    testId: null,
    candidates: [],
    box: { page: 1, x: 0.1, y: 0.1 + position * 0.05, w: 0.8, h: 0.03 },
    fieldBoxes: {},
    issues: [],
    ...extra
  }
}

function report(rows: ExtractedRow[]): ExtractedReport {
  return {
    kind: 'scan-pdf',
    language: 'en',
    pageCount: 1,
    layoutKey: null,
    labName: 'Test lab',
    labLocation: null,
    accession: null,
    amended: false,
    patient: { name: null, dateOfBirth: null, sex: null },
    collected: null,
    reported: null,
    fasting: null,
    comments: [],
    rows
  }
}

const ocrRows = () => [row(0, 'Glucose', '98'), row(1, 'Urea', '30'), row(2, 'Creatinine', '0.9', { unit: 'mg/dL', refText: '0.7 - 1.3' })]

describe('crossCheck', () => {
  it('marks agreeing rows as read by both, with no issues', () => {
    const vis = ocrRows().map((r) => ({ ...r, reportedName: r.reportedName.toUpperCase(), refText: r.refText!.replace(/ /g, '') }))
    const out = crossCheck(report(ocrRows()), report(vis))
    expect(out.rows).toHaveLength(3)
    for (const r of out.rows) expect(r).toMatchObject({ readBy: ['ocr', 'vision'], otherReading: null, issues: [] })
  })

  it('flags one changed digit as readers_disagree on the value, keeping the OCR text shown', () => {
    const vis = ocrRows()
    vis[1] = { ...vis[1], reportedText: '36', value: 36 }
    const out = crossCheck(report(ocrRows()), report(vis))
    const urea = out.rows.find((r) => r.reportedName === 'Urea')!
    expect(urea.reportedText).toBe('30')
    expect(urea.readBy).toEqual(['ocr', 'vision'])
    expect(urea.otherReading).toEqual({ reader: 'vision', fields: { value: '36' } })
    expect(urea.issues).toEqual([expect.objectContaining({ field: 'value', kind: 'readers_disagree', severity: 'meaning' })])
    expect(out.rows.filter((r) => r.issues.length > 0)).toHaveLength(1)
  })

  it('adds a row only vision found, with its own text and box, as read_by_one', () => {
    const vis = [...ocrRows().slice(0, 2), row(2, 'Sodium', '140', { unit: 'mmol/L', box: { page: 1, x: 0.1, y: 0.22, w: 0.8, h: 0.03 } }), { ...ocrRows()[2], position: 3 }]
    const out = crossCheck(report(ocrRows()), report(vis))
    expect(out.rows.map((r) => r.reportedName)).toEqual(['Glucose', 'Urea', 'Sodium', 'Creatinine'])
    const na = out.rows[2]
    expect(na).toMatchObject({ readBy: ['vision'], reportedText: '140', unit: 'mmol/L', position: 3 })
    expect(na.box!.y).toBe(0.22)
    expect(na.issues).toEqual([expect.objectContaining({ kind: 'read_by_one', severity: 'meaning' })])
    expect(out.rows[3]).toMatchObject({ readBy: ['ocr', 'vision'], issues: [], position: 2 })
  })

  it('marks a row only OCR found as read_by_one', () => {
    const vis = [ocrRows()[0], ocrRows()[2]]
    const out = crossCheck(report(ocrRows()), report(vis))
    const urea = out.rows.find((r) => r.reportedName === 'Urea')!
    expect(urea.readBy).toEqual(['ocr'])
    expect(urea.issues).toEqual([expect.objectContaining({ kind: 'read_by_one' })])
    expect(out.rows.filter((r) => r.readBy?.length === 2)).toHaveLength(2)
  })

  it('pairs a row whose label was read differently by order, and reports the label difference', () => {
    const vis = ocrRows()
    vis[1] = { ...vis[1], reportedName: 'Uree' }
    const out = crossCheck(report(ocrRows()), report(vis))
    const urea = out.rows[1]
    expect(urea.readBy).toEqual(['ocr', 'vision'])
    expect(urea.otherReading).toEqual({ reader: 'vision', fields: { test: 'Uree' } })
  })

  it('compares unit, range and flag, and never matches a previous-column row with a current one', () => {
    const vis = ocrRows()
    vis[0] = { ...vis[0], unit: 'mmol/L', labFlag: 'H' }
    const ocr = [...ocrRows(), row(3, 'Glucose', '91', { current: false })]
    const out = crossCheck(report(ocr), report(vis))
    expect(out.rows[0].otherReading?.fields).toEqual({ unit: 'mmol/L', labFlag: 'H' })
    expect(out.rows.find((r) => !r.current)).toMatchObject({ readBy: ['ocr'], issues: [expect.objectContaining({ kind: 'read_by_one' })] })
  })

  it('without a vision reading marks rows read by OCR only, with no AI issues', () => {
    const out = crossCheck(report(ocrRows()), null)
    for (const r of out.rows) expect(r).toMatchObject({ readBy: ['ocr'], otherReading: null, issues: [] })
  })

  it('leaves printed-text rows and pages outside the check alone', () => {
    const ocr = [row(0, 'Glucose', '98', { readBy: ['text'] }), row(1, 'Urea', '30', { box: { page: 2, x: 0, y: 0, w: 1, h: 0.1 } })]
    const out = crossCheck(report(ocr), report([]), [2])
    expect(out.rows[0]).toBe(ocr[0])
    expect(out.rows[1].readBy).toEqual(['ocr'])
  })

  it('normalises labels and text', () => {
    expect(normLabel('Glucose (fasting)')).toBe(normLabel('GLUCOSE  fasting'))
    expect(normText('< 0.01')).toBe(normText('<0.01'))
    expect(normText('3,9 – 5,8')).toBe(normText('3,9-5,8'))
    expect(normText('5,9')).not.toBe(normText('59'))
  })
})
