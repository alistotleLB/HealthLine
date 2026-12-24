import { describe, expect, it } from 'vitest'
import { pageList, rangeText, unitLabel } from '../../src/renderer/src/lib/format'

describe('unitLabel', () => {
  it.each([
    ['10*3/uL', '10³/µL'],
    ['10*9/L', '10⁹/L'],
    ['m[IU]/L', 'mIU/L'],
    ['u[IU]/mL', 'µIU/mL'],
    ['umol/L', 'µmol/L'],
    ['ug/L', 'µg/L'],
    ['mg/dL', 'mg/dL'],
    ['U/L', 'U/L'],
    ['mL/min/{1.73_m2}', 'mL/min/{1.73_m2}'],
    ['', '']
  ])('%s -> %s', (code, label) => expect(unitLabel(code)).toBe(label))
})

describe('rangeText', () => {
  it('swaps decimal commas when they give the parsed limits', () => {
    expect(rangeText({ text: '0,27 - 4,20', low: 0.27, high: 4.2 })).toBe('0.27 - 4.20')
    expect(rangeText({ text: '< 5,6', low: null, high: 5.6 })).toBe('< 5.6')
  })
  it('keeps thousands commas as printed', () => {
    expect(rangeText({ text: '4,000 - 11,000', low: 4000, high: 11000 })).toBe('4,000 - 11,000')
  })
  it('leaves ranges without commas alone', () => {
    expect(rangeText({ text: '70 - 100', low: 70, high: 100 })).toBe('70 - 100')
  })
})

describe('page lists', () => {
  it('shortens runs of pages', () => {
    expect(pageList([3, 7, 8, 101, 102, 103])).toBe('3, 7, 8, 101 to 103')
    expect(pageList([5])).toBe('5')
  })
})
