import { describe, expect, it } from 'vitest'
import { checkPlausibility, checkUnit, isKnownUnit } from '../../src/core/plausibility'

const base = { comparator: null, decimals: 0, refLow: null, refHigh: null }

describe('checkPlausibility', () => {
  it('passes ordinary values', () => {
    expect(checkPlausibility({ ...base, testId: 'glucose-fasting', value: 98, text: '98', unit: 'mg/dL' })).toEqual([])
    expect(checkPlausibility({ ...base, testId: 'glucose-fasting', value: 5.6, text: '5,6', decimals: 1, unit: 'mmol/L' })).toEqual([])
    expect(checkPlausibility({ ...base, testId: 'creatinine', value: 88, text: '88', unit: 'µmol/L' })).toEqual([])
    expect(checkPlausibility({ ...base, testId: 'creatinine', value: 88, text: '88', unit: 'μmol/L' })).toEqual([])
    // A critical value is still physically possible.
    expect(checkPlausibility({ ...base, testId: 'glucose-random', value: 4.52, text: '4,52', decimals: 2, unit: 'g/L' })).toEqual([])
  })
  it('flags a lost decimal point', () => {
    expect(checkPlausibility({ ...base, testId: 'creatinine', value: 8, text: '08', unit: 'mg/dL' })[0]).toMatchObject({ kind: 'missing_decimal', severity: 'meaning' })
    expect(checkPlausibility({ ...base, testId: 'creatinine', value: 102, text: '102', unit: 'mg/dL' })[0]).toMatchObject({ kind: 'missing_decimal' })
    expect(checkPlausibility({ ...base, testId: 'potassium', value: 43, text: '43', unit: 'mmol/L' })[0]).toMatchObject({ kind: 'missing_decimal' })
  })
  it('flags impossible values', () => {
    expect(checkPlausibility({ ...base, testId: 'sodium', value: 14, text: '14', unit: 'mmol/L' })[0]).toMatchObject({ kind: 'implausible', field: 'value' })
    expect(checkPlausibility({ ...base, testId: 'haematocrit', value: 4.31, text: '4.31', decimals: 2, unit: '%' })[0]).toMatchObject({ kind: 'implausible' })
  })
  it('uses the lab range when no bounds are known', () => {
    expect(checkPlausibility({ ...base, testId: null, value: 500, text: '500', unit: 'mg/L', refHigh: 5 })[0]).toMatchObject({ kind: 'missing_decimal' })
    expect(checkPlausibility({ ...base, testId: null, value: 6, text: '6', unit: 'mg/L', refHigh: 5 })).toEqual([])
  })
  it('flags a likely dropped "<" on detection-limit values', () => {
    expect(checkPlausibility({ ...base, testId: 'crp', value: 0.1, text: '0.1', decimals: 1, unit: 'mg/L' })[0]).toMatchObject({ kind: 'dropped_comparator' })
    expect(checkPlausibility({ ...base, testId: 'crp', value: 0.1, comparator: '<', text: '<0.1', decimals: 1, unit: 'mg/L' })).toEqual([])
    expect(checkPlausibility({ ...base, testId: 'crp', value: 1.8, text: '1.8', decimals: 1, unit: 'mg/L' })).toEqual([])
  })
  it('skips qualitative and unknown-unit rows', () => {
    expect(checkPlausibility({ ...base, testId: 'urine-protein', value: null, text: 'Negative', unit: null })).toEqual([])
    expect(checkPlausibility({ ...base, testId: 'glucose-fasting', value: 9999, text: '9999', unit: 'bananas' })).toEqual([])
  })
})

describe('unit spellings', () => {
  it('recognises the spellings labs print', () => {
    for (const u of ['mg/dL', 'mg/dl', 'mmol/L', 'µmol/L', 'μmol/L', 'umol/l', '/mm³', 'M/mm³', 'x10^6/μL', '10*3/uL', 'K/uL', 'mUI/L', 'μIU/mL', 'mL/min/1.73m²', '%', 'g/L', 'mg%']) {
      expect(isKnownUnit(u), u).toBe(true)
    }
  })
  it('raises unknown_unit for anything else', () => {
    expect(checkUnit('mg/dk')[0]).toMatchObject({ kind: 'unknown_unit', field: 'unit', severity: 'check' })
    expect(checkUnit('mg/dL')).toEqual([])
    expect(checkUnit(null)).toEqual([])
  })
})

describe('superscript units (audit A15)', () => {
  it('recognises ×10 powers printed with superscripts', () => {
    for (const u of ['10³/µL', 'x10³/µL', '×10³/µL', '10⁹/L', 'x10⁹/L', '10⁶/µL', '10¹²/L']) expect(isKnownUnit(u), u).toBe(true)
  })
  it('still checks plausibility for them, so a lost decimal point is caught', () => {
    const issues = checkPlausibility({ testId: 'wbc', value: 6500, comparator: null, text: '6500', decimals: 0, unit: '10³/µL', refLow: 4, refHigh: 11 })
    expect(issues.map((i) => i.kind)).toEqual(['missing_decimal'])
  })
})

describe('one plausibility table for every test Review checks (audit A32)', () => {
  it('knows the tests the old Review table knew, in any unit HealthLine converts', () => {
    const at = (testId: string, value: number, unit: string) =>
      checkPlausibility({ testId, value, comparator: null, text: String(value), decimals: 1, unit, refLow: null, refHigh: null }).map((i) => i.kind)
    expect(at('glucose-fasting', 9000.5, 'mg/dL')).toEqual(['implausible'])
    expect(at('glucose-fasting', 95.5, 'mg/dL')).toEqual([])
    expect(at('glucose-fasting', 500.5, 'mmol/L')).toEqual(['implausible'])
    expect(at('cholesterol-total', 5000.5, 'mg/dL')).toEqual(['implausible'])
    expect(at('vitamin-d', 900.5, 'ng/mL')).toEqual(['implausible'])
  })
})
