import { describe, expect, it } from 'vitest'
import { DERIVED, calculateDerived, roundTo, type DerivedContext, type DerivedOutcome } from '../../src/core/derived'
import { egfrCkdEpi2021 } from '../../src/core/calc'

const ctx: DerivedContext = { sex: 'male', dateOfBirth: '1984-03-12', collectedAt: '2026-11-28', fasting: true }

function calc(testId: string, values: Record<string, number>, c: DerivedContext = ctx): DerivedOutcome | null {
  const def = DERIVED.find((d) => d.testId === testId)!
  return calculateDerived(def, (id, unit) => values[`${id}@${unit}`] ?? null, c)
}
const value = (o: DerivedOutcome | null) => (o && 'value' in o ? [o.value, o.unit] : o)

describe('derived values', () => {
  it('non-HDL in either unit system', () => {
    expect(value(calc('non-hdl', { 'cholesterol-total@mg/dL': 200, 'hdl@mg/dL': 50 }))).toEqual([150, 'mg/dL'])
    expect(value(calc('non-hdl', { 'cholesterol-total@mmol/L': 5.2, 'hdl@mmol/L': 1.3 }))).toEqual([3.9, 'mmol/L'])
  })

  it('Friedewald LDL, and refuses high triglycerides', () => {
    expect(value(calc('ldl', { 'cholesterol-total@mg/dL': 200, 'hdl@mg/dL': 50, 'triglycerides@mg/dL': 150 }))).toEqual([120, 'mg/dL'])
    expect(value(calc('ldl', { 'cholesterol-total@mmol/L': 5.2, 'hdl@mmol/L': 1.3, 'triglycerides@mmol/L': 1.7 }))).toEqual([3.13, 'mmol/L'])
    const high = calc('ldl', { 'cholesterol-total@mg/dL': 260, 'hdl@mg/dL': 40, 'triglycerides@mg/dL': 450 })
    expect(high && 'refused' in high ? high.refused : null).toMatch(/above 400 mg\/dL/)
    // 400 itself is still allowed (the published limit is "above 400").
    expect(value(calc('ldl', { 'cholesterol-total@mg/dL': 260, 'hdl@mg/dL': 40, 'triglycerides@mg/dL': 400 }))).toEqual([140, 'mg/dL'])
  })

  it('triglyceride to HDL ratio in mg/dL', () => {
    expect(value(calc('tg-hdl-ratio', { 'triglycerides@mg/dL': 150, 'hdl@mg/dL': 50 }))).toEqual([3, '{ratio}'])
  })

  it('HOMA-IR', () => {
    expect(value(calc('homa-ir', { 'glucose-fasting@mmol/L': 5.0, 'insulin-fasting@u[IU]/mL': 10 }))).toEqual([2.22, '1'])
  })

  it('AST/ALT ratio', () => {
    expect(value(calc('ast-alt-ratio', { 'ast@U/L': 30, 'alt@U/L': 40 }))).toEqual([0.75, '{ratio}'])
    const zero = calc('ast-alt-ratio', { 'ast@U/L': 30, 'alt@U/L': 0 })
    expect(zero && 'refused' in zero).toBe(true)
  })

  it('transferrin saturation', () => {
    expect(value(calc('transferrin-saturation', { 'iron@ug/dL': 100, 'tibc@ug/dL': 300 }))).toEqual([33, '%'])
    expect(value(calc('transferrin-saturation', { 'iron@umol/L': 18, 'tibc@umol/L': 60 }))).toEqual([30, '%'])
  })

  it('corrected calcium, Payne 1973 as published (coefficient 1.0)', () => {
    expect(value(calc('calcium-corrected', { 'calcium@mg/dL': 8.5, 'albumin@g/dL': 3.0 }))).toEqual([9.5, 'mg/dL'])
    expect(value(calc('calcium-corrected', { 'calcium@mg/dL': 9.6, 'albumin@g/dL': 4.6 }))).toEqual([9, 'mg/dL'])
  })

  it('anion gap without potassium', () => {
    expect(value(calc('anion-gap', { 'sodium@mmol/L': 140, 'chloride@mmol/L': 104, 'bicarbonate@mmol/L': 24 }))).toEqual([12, 'mmol/L'])
  })

  it('eGFR matches the CKD-EPI 2021 function, whole numbers, adults only', () => {
    expect(value(calc('egfr', { 'creatinine@mg/dL': 1.0 }))).toEqual([Math.round(egfrCkdEpi2021(1.0, 42, 'male')), 'mL/min/1.73 m²'])
    const child = calc('egfr', { 'creatinine@mg/dL': 0.5 }, { ...ctx, dateOfBirth: '2015-01-01' })
    expect(child && 'refused' in child ? child.refused : null).toMatch(/adults/)
  })

  it('nothing to say when an input is missing', () => {
    expect(calc('non-hdl', { 'cholesterol-total@mg/dL': 200 })).toBeNull()
    expect(calc('anion-gap', { 'sodium@mmol/L': 140, 'chloride@mmol/L': 104 })).toBeNull()
  })

  it('every definition names a formula and a source', () => {
    for (const d of DERIVED) {
      expect(d.formula.length).toBeGreaterThan(5)
      expect(d.source).toMatch(/\d{4}/)
    }
  })
})

describe('roundTo', () => {
  it('rounds half away from zero without float noise', () => {
    expect(roundTo(2.5, 0)).toBe(3)
    expect(roundTo(-2.5, 0)).toBe(-3)
    expect(roundTo(1.005, 2)).toBe(1.01)
    expect(roundTo(-0.0001, 2)).toBe(0)
  })
})
