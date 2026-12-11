// The table reader on layouts beyond the first samples (synthetic word boxes, no OCR run): column names such as
// Analyte / Outcome / Comment, units printed inside the value or range cell, flags written as words, ranges in
// words ("Up to 200"), dates printed in the header band, and weekday dates in the report details.
import { describe, expect, it } from 'vitest'
import { readReport } from '../../src/main/extract'
import { headerKind } from '../../src/main/extract/layout'
import type { PageReading, TextItem } from '../../src/main/extract/page'
import { CATALOGUE } from '../../src/main/db/catalogue'

/** One word: x from x0 to x1 on the line centred at y (OCR words carry a confidence; text words do not). */
const w = (str: string, x0: number, x1: number, y: number, conf: number | null = 0.95, h = 14): TextItem => ({
  str,
  x0,
  x1,
  top: y - 0.6 * h,
  bottom: y + 0.4 * h,
  h,
  arabic: false,
  ...(conf === null ? {} : { conf })
})
/** Words of one line, each placed from its x0 with a width of 9 per character. */
const line = (y: number, words: [string, number][], conf: number | null = 0.95) => words.map(([s, x]) => w(s, x, x + 9 * s.length, y, conf))
const page = (items: TextItem[], source: 'ocr' | 'text' = 'ocr'): PageReading => ({ page: 1, source, width: 1400, height: 1000, items, meanConf: 0.9 })
const read = (items: TextItem[], source: 'ocr' | 'text' = 'ocr') => readReport([page(items, source)], { catalogue: CATALOGUE })

describe('more column names', () => {
  it('names analyte, outcome and comment columns', () => {
    expect(headerKind('Analyte')).toBe('test')
    expect(headerKind('Outcome')).toBe('result')
    expect(headerKind('Comment')).toBe('flag')
    expect(headerKind('Remarks')).toBe('flag')
    expect(headerKind('Normal values')).toBe('reference')
  })
})

describe('a table with units in the value cell and flags written as words', () => {
  const items = [
    ...line(40, [['Sample', 700], ['date', 765], ['Tue', 900], ['06', 940], ['Oct', 970], ['2026', 1010], ['07:55', 1060]]),
    ...line(70, [['Issued', 700], ['Tue', 900], ['06', 940], ['Oct', 970], ['2026', 1010], ['16:30', 1060]]),
    ...line(100, [['Born', 60], ['12', 200], ['Mar', 225], ['1984', 260], ['-Male', 305]]),
    ...line(150, [['Analyte', 60], ['Outcome', 500], ['Normal', 800], ['values', 865], ['Comment', 1100]]),
    ...line(200, [['Haemoglobin', 60], ['14.6', 500], ['g/dL', 545], ['13.0', 800], ['-', 845], ['17.0', 860]]),
    ...line(250, [['White', 60], ['blood', 115], ['cells', 170], ['11,450', 500], ['/µL', 560], ['4,000', 800], ['-', 850], ['11,000', 865], ['Above', 1100], ['range', 1160]]),
    ...line(300, [['Total', 60], ['cholesterol', 115], ['226', 500], ['mg/dL', 535], ['Up', 800], ['to', 830], ['200', 855], ['Above', 1100], ['range', 1160]]),
    ...line(350, [['HDL', 60], ['cholesterol', 100], ['38', 500], ['mg/dL', 525], ['Above', 800], ['40', 860], ['Below', 1100], ['range', 1160]])
  ]

  it('reads every row: value and unit apart, the range in words, the comment as the flag', () => {
    const r = read(items)
    const rows = r.rows.map((x) => [x.reportedName, x.reportedText, x.value, x.unit, x.refText, x.refLow, x.refHigh, x.labFlag])
    expect(rows).toEqual([
      ['Haemoglobin', '14.6', 14.6, 'g/dL', '13.0 - 17.0', 13, 17, null],
      ['White blood cells', '11,450', 11450, '/µL', '4,000 - 11,000', 4000, 11000, 'Above range'],
      ['Total cholesterol', '226', 226, 'mg/dL', 'Up to 200', null, 200, 'Above range'],
      ['HDL cholesterol', '38', 38, 'mg/dL', 'Above 40', 40, null, 'Below range']
    ])
    // A flag written as words is a readable flag: no "could not read the flag" check.
    expect(r.rows.flatMap((x) => x.issues).filter((i) => i.field === 'labFlag')).toEqual([])
  })

  it('reads weekday dates and labels such as "Sample date", "Issued" and "Born"', () => {
    const r = read(items)
    expect(r.collected?.iso).toBe('2026-10-06T07:55')
    expect(r.reported?.iso).toBe('2026-10-06T16:30')
    expect(r.patient.dateOfBirth?.iso).toBe('1984-03-12')
    expect(r.patient.sex).toBe('male')
  })
})

describe('other places a unit or flag is printed', () => {
  it('splits a unit followed by a flag in the value cell, a flag before the value, and a unit in the range cell', () => {
    const items = [
      ...line(150, [['Test', 60], ['Result', 500], ['Reference', 800]], null),
      ...line(200, [['Glucose,', 60], ['fasting', 140], ['7.1', 500], ['mmol/L', 535], ['H', 600]], null),
      ...line(250, [['Haemoglobin', 60], ['L', 500], ['11.2', 515], ['10.0', 800], ['-', 845], ['17.0', 860], ['g/dL', 905]], null),
      ...line(300, [['Triglycerides', 60], ['148', 500], ['mg/dL', 535], ['Up', 800], ['to', 830], ['150', 855], ['mg/dL', 890]], null)
    ]
    const r = read(items, 'text')
    const rows = r.rows.map((x) => [x.reportedName, x.reportedText, x.value, x.unit, x.refText, x.labFlag])
    expect(rows).toEqual([
      ['Glucose, fasting', '7.1', 7.1, 'mmol/L', null, 'H'],
      ['Haemoglobin', '11.2', 11.2, 'g/dL', '10.0 - 17.0', 'L'],
      ['Triglycerides', '148', 148, 'mg/dL', 'Up to 150', null]
    ])
  })
})

describe('the header band', () => {
  it('never reads the dates printed over the Previous and Current columns as a row, whatever the column order', () => {
    const items = [
      ...line(150, [['Test', 60], ['Ref', 400], ['values', 440], ['Previous', 700], ['Current', 900], ['Unit', 1100]]),
      ...line(172, [['02.04.2026', 700], ['14.10.2026', 900]]),
      ...line(220, [['TSH', 60], ['0.40', 400], ['-', 445], ['4.00', 460], ['2.85', 700], ['3.12', 900], ['µIU/mL', 1100]]),
      ...line(270, [['Ferritin', 60], ['30', 400], ['-', 430], ['400', 445], ['52', 700], ['34', 900], ['ng/mL', 1100]])
    ]
    const r = read(items)
    const rows = r.rows.map((x) => [x.reportedName, x.current, x.reportedText, x.unit])
    expect(rows).toEqual([
      ['TSH', true, '3.12', 'µIU/mL'],
      ['TSH', false, '2.85', 'µIU/mL'],
      ['Ferritin', true, '34', 'ng/mL'],
      ['Ferritin', false, '52', 'ng/mL']
    ])
    expect(r.rows[0].refText).toBe('0.40 - 4.00')
  })
})
