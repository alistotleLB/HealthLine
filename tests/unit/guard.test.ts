import { describe, expect, it } from 'vitest'
import { allowedNumbers, changesIn, numbersAllowed } from '../../src/main/ai/guard'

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
    const allowed = allowedNumbers(history)
    expect(numbersAllowed('LDL rose by 12 mg/dL since the last report.', allowed)).toBe(true)
    expect(numbersAllowed('That is an increase of 9.2%.', allowed)).toBe(true)
    expect(numbersAllowed('It is rising by about 11.8 mg/dL a year.', allowed)).toBe(true)
    expect(numbersAllowed('LDL rose from 130 to 142 over 12 months.', allowed)).toBe(true)
  })

  it('drops a change that only matches some other number', () => {
    // 12 is a change here, 30 is only a count: "down by 30" is a change the app never worked out.
    const allowed = allowedNumbers(noChanges)
    expect(numbersAllowed('LDL rose from 130 to 142 over 12 months.', allowed)).toBe(true)
    expect(numbersAllowed('LDL rose by 12 mg/dL.', allowed)).toBe(false)
    expect(numbersAllowed('A drop of 30 points.', allowed)).toBe(false)
    expect(numbersAllowed('It is 130 higher than before.', allowed)).toBe(false)
    expect(numbersAllowed('Change: +12.', allowed)).toBe(false)
    // The months (12) can't stand in for the change, even when the change itself is known.
    expect(numbersAllowed('LDL rose by 142 mg/dL.', allowedNumbers(history))).toBe(false)
  })

  it('takes a change printed in the app wording', () => {
    const allowed = allowedNumbers({ appWording: 'Ferritin fell from 126 to 38 ng/mL (-88 ng/mL, -70%).' })
    expect(numbersAllowed('Ferritin fell by 88 ng/mL.', allowed)).toBe(true)
    expect(numbersAllowed('A fall of 70%.', allowed)).toBe(true)
    expect(numbersAllowed('Ferritin fell by 126.', allowed)).toBe(false)
  })

  it('lets a negative value stand as itself', () => {
    const allowed = allowedNumbers({ results: [{ value: -2 }] })
    expect(numbersAllowed('Base excess was -2 mmol/L.', allowed)).toBe(true)
    expect(numbersAllowed('Base excess was +2 mmol/L.', allowed)).toBe(false)
  })

  // Audit A57: a random code such as "a130-..." must not make 130 usable.
  it('never takes numbers from internal codes', () => {
    const allowed = allowedNumbers({ findings: [{ key: 'ldl:sustained:314', resultIds: ['aa-271'], evidence: [{ resultId: 'bb-828', value: '5' }] }] })
    for (const n of [314, 271, 828]) expect(numbersAllowed(`It was ${n}.`, allowed)).toBe(false)
    expect(numbersAllowed('It was 5.', allowed)).toBe(true)
  })
})

// 1.2.0 (Opus review): a change must agree in direction and kind, and only the change fields themselves count.
describe('number guard: direction and kind of a change', () => {
  const fall = allowedNumbers({ changeFromPrevious: { by: -88, percent: -70 } })

  it('keeps a change stated the way HealthLine worked it out', () => {
    expect(numbersAllowed('Ferritin fell by 88 ng/mL.', fall)).toBe(true)
    expect(numbersAllowed('Ferritin dropped 70%.', fall)).toBe(true)
    expect(numbersAllowed('Change: \u221288 ng/mL (\u221270%).', fall)).toBe(true)
    expect(numbersAllowed('A change of 88 ng/mL.', fall)).toBe(true)
  })

  it('drops a change in the wrong direction or of the wrong kind', () => {
    expect(numbersAllowed('Ferritin rose by 88 ng/mL.', fall)).toBe(false)
    expect(numbersAllowed('Change: +88 ng/mL.', fall)).toBe(false)
    expect(numbersAllowed('Ferritin fell by 70 ng/mL.', fall)).toBe(false)
    expect(numbersAllowed('Ferritin fell by 88%.', fall)).toBe(false)
  })

  it('counts, months, limits and their explanation are not changes', () => {
    const input = allowedNumbers({
      rate: { perYear: 11.8, n: 4, months: 20 },
      changeFromPrevious: { abs: 5, pct: 26.3, usualVariation: { beyondUsual: false, risePct: 49, fallPct: -33, basis: 'a change beyond +49% or \u221233%' } }
    })
    expect(numbersAllowed('It is rising by 11.8 a year.', input)).toBe(true)
    expect(numbersAllowed('It rose by 20.', input)).toBe(false)
    expect(numbersAllowed('It rose by 49%.', input)).toBe(false)
    expect(numbersAllowed('It fell by 33%.', input)).toBe(false)
    expect(numbersAllowed('It rose by 5, an increase of 26.3%.', input)).toBe(true)
  })

  it('reads direction and kind from the words', () => {
    expect(changesIn('It fell by 23 ng/mL and rose 5%.').map((c) => [c.n, c.dir, c.kind])).toEqual([
      [23, 'down', 'amt'],
      [5, 'up', 'pct']
    ])
    expect(changesIn('A difference of 4.').map((c) => c.dir)).toEqual(['none'])
  })
})

describe('number guard: tests measured in %', () => {
  it('an amount of a % test may be written with %, and "percent" counts as %', () => {
    const a1c = allowedNumbers({ unit: '%', results: [{ value: '5.5' }, { value: '5.6', changeFromPrevious: { by: 0.1, percent: 2 } }] })
    expect(numbersAllowed('HbA1c went up by 0.1 %, which is a change of 2 percent.', a1c)).toBe(true)
    expect(numbersAllowed('HbA1c went down by 0.1 %.', a1c)).toBe(false)
    // In another unit a % still has to be HealthLine's percentage.
    const ldl = allowedNumbers({ unit: 'mg/dL', results: [{ changeFromPrevious: { by: 6, percent: 4 } }] })
    expect(numbersAllowed('LDL rose by 6%.', ldl)).toBe(false)
    expect(numbersAllowed('LDL rose by 4 percent.', ldl)).toBe(true)
  })
})
