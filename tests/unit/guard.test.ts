import { describe, expect, it } from 'vitest'
import { allowedNumbers, changesIn, findingNumbers, numbersAllowed, recordNumbers } from '../../src/main/ai/guard'

// A number used as a change must be a change HealthLine worked out, not any number in the input (Sol review, 1.1.2).
describe('number guard: changes', () => {
  // LDL 130 then 142 over 12 months; HealthLine worked out +12 (9.2%) and 11.8 per year.
  const history = {
    results: [{ value: 130 }, { value: 142 }],
    months: 12,
    calculated: { changeFromPrevious: { abs: 12, pct: 9.2 }, rate: { perYear: 11.8 } }
  }
  const noChanges = { results: [{ value: 130 }, { value: 142 }], months: 12, count: 30 }

  it('finds numbers used as changes, and only those', () => {
    expect(changesIn('LDL rose by 12 mg/dL to 142.').map((c) => c.n)).toEqual([12])
    expect(changesIn('An increase of about 9.2% since May.').map((c) => c.n)).toEqual([9.2])
    expect(changesIn('It is 12 mg/dL higher than last time.').map((c) => c.n)).toEqual([12])
    expect(changesIn('Change: +12 (−9%).').map((c) => [c.n, c.minus])).toEqual([[12, false], [9, true]])
    expect(changesIn('It went down 0.4 a year.').map((c) => c.n)).toEqual([0.4])
    // Values, ranges, dates and counts are not changes.
    expect(changesIn('LDL rose from 130 to 142 over 12 months.')).toEqual([])
    expect(changesIn('Range 3.5-5.0, collected 2026-05-12.')).toEqual([])
    expect(changesIn('It rose 3 times in a row and fell 2 years later.')).toEqual([])
    expect(changesIn('Glucose went up to 7.1.')).toEqual([])
  })

  it('keeps a change HealthLine worked out', () => {
    const allowed = recordNumbers(history)
    expect(numbersAllowed('LDL rose by 12 mg/dL since the last report.', allowed)).toBe(true)
    expect(numbersAllowed('That is an increase of 9.2%.', allowed)).toBe(true)
    expect(numbersAllowed('It is rising by about 11.8 mg/dL a year.', allowed)).toBe(true)
    expect(numbersAllowed('LDL rose from 130 to 142 over 12 months.', allowed)).toBe(true)
  })

  it('drops a change that only matches some other number', () => {
    // 12 is a change here, 30 is only a count: "down by 30" is a change the app never worked out.
    const allowed = recordNumbers(noChanges)
    expect(numbersAllowed('LDL rose from 130 to 142 over 12 months.', allowed)).toBe(true)
    expect(numbersAllowed('LDL rose by 12 mg/dL.', allowed)).toBe(false)
    expect(numbersAllowed('A drop of 30 points.', allowed)).toBe(false)
    expect(numbersAllowed('It is 130 higher than before.', allowed)).toBe(false)
    expect(numbersAllowed('Change: +12.', allowed)).toBe(false)
    // The months (12) can't stand in for the change, even when the change itself is known.
    expect(numbersAllowed('LDL rose by 142 mg/dL.', recordNumbers(history))).toBe(false)
  })

  it('takes a change printed in the app wording', () => {
    const allowed = allowedNumbers({ appWording: 'Ferritin fell from 126 to 38 ng/mL (-88 ng/mL, -70%).' })
    expect(numbersAllowed('Ferritin fell by 88 ng/mL.', allowed)).toBe(true)
    expect(numbersAllowed('A fall of 70%.', allowed)).toBe(true)
    expect(numbersAllowed('Ferritin fell by 126.', allowed)).toBe(false)
  })

  it('lets a negative value stand as itself', () => {
    const allowed = recordNumbers({ results: [{ value: -2 }] })
    expect(numbersAllowed('Base excess was -2 mmol/L.', allowed)).toBe(true)
    expect(numbersAllowed('Base excess was +2 mmol/L.', allowed)).toBe(false)
  })

  it('keeps changes through a finding scope, less the uncited values', () => {
    const f = { appWording: 'TSH went down from 3.4 to 1.9 (-1.5).', results: 4 }
    const own = findingNumbers(f, new Set([3.4]))
    expect(own.changes.has(1.5)).toBe(true)
    expect(own.has(3.4)).toBe(false)
    expect(numbersAllowed('TSH went down by 1.5.', recordNumbers({}).addAll(own))).toBe(true)
  })
})
