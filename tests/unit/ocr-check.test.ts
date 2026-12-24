// The silent OCR check of an AI rows reading (src/main/ai/ocr-check.ts), on a hand-made synthetic line:
// when OCR clearly reads another number in the value's box, the row is always doubted, even when the AI's number
// is printed elsewhere on the same line (the previous result, a range bound).
import { describe, expect, it } from 'vitest'
import { ocrCheck, unitOnLine } from '../../src/main/ai/ocr-check'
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

describe('the scan check, round 3 of the 1.4.0 audit', () => {
  /** One line: a name, the result at its place, then the other words after it (or before it, for a unit column on the left). */
  const loose = (value: string, unit: string, printed: string, after: string[], before: string[] = []): boolean => {
    const items = [item('Name', 20, 90), ...before.map((w, i) => item(w, 120 + i * 60, 170 + i * 60)), item(printed, 300, 340), ...after.map((w, i) => item(w, 380 + i * 80, 450 + i * 80))]
    return ocrCheck({ ...row(value), unit, reference: null }, { ...page(), items }, { decimalComma: false }).loose
  }

  it('doubts one end of a range of counts', () => {
    expect(loose('4', '/HPF', '4–8', ['/HPF'])).toBe(true)
    expect(loose('4', '/HPF', '4 - 8', ['/HPF'])).toBe(true)
    expect(loose('4', '/HPF', '4', ['/HPF', '0–8'])).toBe(false)
    expect(loose('4–8', '/HPF', '4-8', ['/HPF'])).toBe(false)
  })

  it('sees a power of ten however it is spaced', () => {
    for (const words of [['10', '^', '3', '/uL'], ['10 ^ 3 /uL'], ['10^3', '/uL'], ['x10', '*', '3', '/uL'], ['10³/uL'], ['103/uL']]) {
      expect(loose('5.2', '/uL', '5.2', words), words.join(' ')).toBe(true)
    }
    expect(loose('5.2', 'cells/uL', '5.2', ['10', '^', '3', 'cells/uL'])).toBe(true)
    expect(loose('5.2', '10^3/uL', '5.2', ['10', '^', '3', '/uL'])).toBe(false)
  })

  it('does not take the result itself for a power of ten', () => {
    for (const v of ['10', '100', '103', '109', '1012', '5.4']) {
      expect(loose(v, 'mg/dL', v, ['mg/dL']), v).toBe(false)
      expect(loose(v, 'mg/dL', `${v} mg/dL`, []), v).toBe(false)
      expect(loose(v, 'mg/dL', `${v}mg/dL`, []), v).toBe(false)
      expect(loose(v, '/uL', v, ['/uL']), v).toBe(false)
      expect(unitOnLine('mg/dL', [{ str: 'Glucose' }, { str: v }, { str: 'mg/dL' }]), v).toBe(true)
    }
    expect(loose('6 100', '/mm3', '6 100', ['/mm3'])).toBe(false)
    expect(loose('103', '10³/uL', '103', ['/uL'])).toBe(true)
  })

  it('compares the unit printed beside the result, not one farther along the line', () => {
    expect(loose('5', 'g/L', '5', ['mg/L', '3-7', '0.005', 'g/L'])).toBe(true)
    expect(loose('5', 'g/L', '5mg/L', ['3-7', 'g/L'])).toBe(true)
    expect(loose('5', 'mg/L', '5', ['mg/L', '3-7', '0.005', 'g/L'])).toBe(false)
  })

  it('leaves the usual layouts alone: range before the unit, unit before the result, two results on a line', () => {
    expect(loose('5.4', 'mmol/L', '5.4', ['H', '3.9-6.1', 'mmol/L'])).toBe(false)
    expect(loose('5.4', 'mmol/L', '5.4', ['3.9-6.1', '98', 'mg/dL'], ['mmol/L'])).toBe(false)
    expect(loose('5.4', 'mmol/L', '5.4', ['12/03/2025', 'mmol/L'])).toBe(false)
    expect(loose('55', '%', '55', ['%', '4.2', '10^9/L'])).toBe(false)
    expect(loose('4.2', '10^9/L', '4.2', ['x', '10', '^', '9', '/L', '55', '%'])).toBe(false)
  })
})
