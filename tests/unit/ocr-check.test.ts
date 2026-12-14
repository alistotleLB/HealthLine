// The silent OCR check of an AI rows reading (src/main/ai/ocr-check.ts), on a hand-made synthetic line:
// when OCR clearly reads another number in the value's box, the row is always doubted, even when the AI's number
// is printed elsewhere on the same line (the previous result, a range bound).
import { describe, expect, it } from 'vitest'
import { ocrCheck } from '../../src/main/ai/ocr-check'
import type { PageReading, TextItem } from '../../src/main/extract/page'
import type { VisionRow } from '../../src/main/ai/vision-rows'

const W = 1000
const H = 1000
const item = (str: string, x0: number, x1: number, conf = 0.97): TextItem => ({ str, x0, x1, top: 500, bottom: 520, h: 17, arabic: false, conf })

/** "Glucose | 5.4 | mmol/L | 3.9-6.1 | 5.8" (name, result, unit, range, previous result). */
function page(result = '5.4', conf = 0.97): PageReading {
  return {
    page: 1,
    source: 'ocr',
    width: W,
    height: H,
    items: [item('Glucose', 50, 160), item(result, 300, 340, conf), item('mmol/L', 380, 450), item('3.9-6.1', 520, 600), item('5.8', 700, 740)]
  }
}

const row = (value: string): VisionRow => ({
  section: null,
  label: 'Glucose',
  labelAlt: null,
  value,
  unit: 'mmol/L',
  reference: '3.9-6.1',
  flag: null,
  column: 'current',
  previousDate: null,
  rowBox: [50, 500, 740, 520],
  valueBox: [300, 500, 340, 520]
})

describe('ocrCheck: OCR clearly reads another value in the value box', () => {
  it('leaves a matching row clear', () => {
    expect(ocrCheck(row('5.4'), page(), { decimalComma: false }).loose).toBe(false)
  })

  it('doubts an AI value that is the previous result printed on the same line', () => {
    const c = ocrCheck(row('5.8'), page(), { decimalComma: false })
    expect(c.loose).toBe(true)
    expect(c.strict).toBe(true)
  })

  it('doubts an AI value that equals a bound of the printed range', () => {
    expect(ocrCheck(row('6.1'), page(), { decimalComma: false }).loose).toBe(true)
    expect(ocrCheck(row('3.9'), page(), { decimalComma: false }).loose).toBe(true)
  })

  it('doubts a different comparator read clearly in the value box', () => {
    expect(ocrCheck(row('5.4'), page('<5.4'), { decimalComma: false }).loose).toBe(true)
    expect(ocrCheck(row('<5.8'), page('5.8'), { decimalComma: false }).loose).toBe(true)
  })

  it('an unclear OCR reading in the value box does not overrule a value found on the line', () => {
    // OCR is unsure what it read there: the AI value, printed exactly on the line, is not doubted for it.
    expect(ocrCheck(row('5.4'), page('5.4', 0.5), { decimalComma: false }).loose).toBe(false)
  })
})
