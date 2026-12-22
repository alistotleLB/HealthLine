// Audit 2026-12-13, findings A3 and A4: pages left out of a reading (blank or failed) must not shift which page
// the reader takes its details and rows from; a value cell holding a range ("10 - 15") is never saved as its first
// number. Synthetic word boxes only.
import { describe, expect, it } from 'vitest'
import { readReport } from '../../src/main/extract'
import type { PageReading, TextItem } from '../../src/main/extract/page'
import { CATALOGUE } from '../../src/main/db/catalogue'

const w = (str: string, x0: number, y: number, conf: number | null, h = 14): TextItem => ({
  str,
  x0,
  x1: x0 + 9 * str.length,
  top: y - 0.6 * h,
  bottom: y + 0.4 * h,
  h,
  arabic: false,
  ...(conf === null ? {} : { conf })
})
const line = (y: number, words: [string, number][], conf: number | null = null) => words.map(([s, x]) => w(s, x, y, conf))
const page = (n: number, items: TextItem[], source: 'ocr' | 'text' = 'text'): PageReading => ({ page: n, source, width: 1400, height: 1000, items, meanConf: 0.9 })

const header = (lab: string) => [
  ...line(40, [[lab, 60], ['Laboratory', 60 + 9 * lab.length + 10]]),
  ...line(70, [['Collected:', 700], ['06/10/2026', 820]]),
  ...line(150, [['Test', 60], ['Result', 500], ['Unit', 650], ['Reference', 800], ['range', 900]])
]
const hb = (y: number) => line(y, [['Haemoglobin', 60], ['14.6', 500], ['g/dL', 650], ['13.0', 800], ['-', 845], ['17.0', 860]])
const continued = (y: number) => [
  ...line(150, [['Test', 60], ['Result', 500], ['Unit', 650], ['Reference', 800], ['range', 900]]),
  ...line(y, [['Glucose', 60], ['5.4', 500], ['mmol/L', 650], ['3.9', 800], ['-', 835], ['5.5', 850]])
]

describe('A3: pages are looked up by page number, not list position', () => {
  it('reads a 2-page file whose page 1 is missing (blank or failed)', () => {
    const r = readReport([page(2, [...header('Cedar'), ...hb(200)])], { catalogue: CATALOGUE })
    expect(r.rows.map((x) => [x.reportedName, x.value, x.fieldBoxes?.value?.page])).toEqual([['Haemoglobin', 14.6, 2]])
    expect(r.labName).toMatch(/Cedar/)
  })

  it('takes the details from the right page when page 2 of 3 is missing', () => {
    // Page 1 has no table (a cover letter naming another lab); the table starts on page 3.
    const cover = line(40, [['Birch', 60], ['Laboratory', 120], ['covering', 240], ['letter', 330]])
    const r = readReport([page(1, cover), page(3, [...header('Cedar'), ...hb(200)])], { catalogue: CATALOGUE })
    expect(r.rows.map((x) => [x.reportedName, x.value])).toEqual([['Haemoglobin', 14.6]])
    expect(r.labName).toMatch(/Cedar/)
    expect(r.rows[0].fieldBoxes?.value?.page).toBe(3)
  })

  it('keeps each row on its own page when a middle page is missing', () => {
    const r = readReport([page(1, [...header('Cedar'), ...hb(200)]), page(3, continued(200))], { catalogue: CATALOGUE })
    expect(r.rows.map((x) => [x.reportedName, x.value, x.fieldBoxes?.value?.page])).toEqual([
      ['Haemoglobin', 14.6, 1],
      ['Glucose', 5.4, 3]
    ])
  })
})

describe('A4: a range printed in the value cell is never saved as a number', () => {
  const urine = (source: 'ocr' | 'text', valueWords: [string, number][]) => {
    const conf = source === 'ocr' ? 0.95 : null
    return readReport(
      [
        page(
          1,
          [
            ...line(40, [['Cedar', 60], ['Laboratory', 120]], conf),
            ...line(70, [['Collected:', 700], ['06/10/2026', 820]], conf),
            ...line(150, [['Test', 60], ['Result', 500], ['Unit', 650], ['Reference', 800], ['range', 900]], conf),
            ...line(200, [['Pus', 60], ['cells', 100], ...valueWords, ['/HPF', 650], ['0', 800], ['-', 820], ['5', 840]], conf),
            ...line(250, [['Haemoglobin', 60], ['14.6', 500], ['g/dL', 650], ['13.0', 800], ['-', 845], ['17.0', 860]], conf)
          ],
          source
        )
      ],
      { catalogue: CATALOGUE }
    )
  }

  for (const source of ['text', 'ocr'] as const) {
    // 2026-12-16: a range of counts per field ("10 - 15" /HPF) is kept as its printed text, both ends, never one
    // number (core/interval.ts). A scan's reading is still checked against the page.
    it(`keeps "10 - 15" /HPF as its printed text, not a number, on a ${source} page`, () => {
      const r = urine(source, [['10', 500], ['-', 525], ['15', 540]])
      const pus = r.rows.find((x) => x.reportedName === 'Pus cells')!
      expect(pus.value).toBeNull()
      expect(pus.reportedText).toBe('10 - 15')
      expect(pus.qualitative).toBe('10 - 15')
      expect(pus.unit).toBe('/HPF')
      expect(pus.labFlag).toBeNull()
      expect(pus.issues.some((i) => i.field === 'value' && i.kind === 'unparsed')).toBe(source === 'ocr')
      // The row below is untouched.
      expect(r.rows.find((x) => x.reportedName === 'Haemoglobin')?.value).toBe(14.6)
    })
  }

  it('never reads "10 -15" or "10 15" as one number', () => {
    for (const words of [
      [['10', 500], ['-15', 525]],
      [['10', 500], ['15', 540]]
    ] as [string, number][][]) {
      const pus = urine('text', words).rows.find((x) => x.reportedName === 'Pus cells')!
      expect(pus.value).toBeNull()
    }
  })

  it('still reads a value followed by a lone "-" mark (no number after it)', () => {
    const pus = urine('text', [['12', 500], ['-', 525]]).rows.find((x) => x.reportedName === 'Pus cells')!
    expect(pus.value).toBe(12)
  })

  it('asks about text after the value that is neither a unit nor a flag, on a text page', () => {
    const pus = urine('text', [['12', 500], ['see', 525], ['note', 560]]).rows.find((x) => x.reportedName === 'Pus cells')!
    expect(pus.value).toBe(12)
    expect(pus.issues.some((i) => i.field === 'value')).toBe(true)
  })
})
