import { describe, expect, it } from 'vitest'
import { printedDecimals } from '../../src/main/services/latest'

describe('printedDecimals keeps the precision the lab printed', () => {
  it('keeps trailing zeros', () => {
    expect(printedDecimals('2.10', 2.1)).toBe(2)
    expect(printedDecimals('0.40', 0.4)).toBe(2)
  })
  it('reads decimal commas and bounded values', () => {
    expect(printedDecimals('5,6', 5.6)).toBe(1)
    expect(printedDecimals('<0.010', 0.01)).toBe(3)
  })
  it('treats thousands separators as whole numbers', () => {
    expect(printedDecimals('7,800', 7800)).toBe(0)
    expect(printedDecimals('38', 38)).toBe(0)
  })
  it('returns null when the text does not match the value', () => {
    expect(printedDecimals('2.15', 2.1)).toBeNull()
    expect(printedDecimals('', 3)).toBeNull()
  })
})
