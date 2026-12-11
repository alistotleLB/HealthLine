import { describe, expect, it } from 'vitest'
import { convertMeasure, convertRange, normaliseUnit, unitChoices } from '../../src/core/units'
import { EQUATION_RULES, MOLAR_MASS_RULES, SCALE_RULES } from '../../src/core/conversion-rules'
import type { Measure } from '../../src/shared/types'

const m = (value: number, unit: string, decimals?: number, comparator: Measure['comparator'] = null): Measure => ({
  value,
  unit,
  comparator,
  decimals: decimals ?? null
})

function ok(r: ReturnType<typeof convertMeasure>) {
  if ('error' in r) throw new Error(r.error)
  return r
}
const shown = (r: ReturnType<typeof convertMeasure>): string => {
  const { measure } = ok(r)
  return `${measure.comparator ?? ''}${measure.value.toFixed(measure.decimals ?? 0)} ${measure.unit}`
}

describe('normaliseUnit', () => {
  it.each([
    ['mg/dl', 'mg/dL'],
    ['mg/dL', 'mg/dL'],
    ['mg%', 'mg/dL'],
    ['g/L', 'g/L'],
    ['g/l', 'g/L'],
    ['umol/l', 'umol/L'],
    ['µmol/L', 'umol/L'],
    ['μmol/L', 'umol/L'],
    ['mmol/l', 'mmol/L'],
    ['10^3/µL', '10*3/uL'],
    ['10*3/uL', '10*3/uL'],
    ['10³/µL', '10*3/uL'],
    ['K/uL', '10*3/uL'],
    ['x10^9/L', '10*9/L'],
    ['×10⁹/L', '10*9/L'],
    ['G/L', '10*9/L'],
    ['T/L', '10*12/L'],
    ['10^6/µL', '10*6/uL'],
    ['/mm3', '/uL'],
    ['ng/ml', 'ng/mL'],
    ['nmol/l', 'nmol/L'],
    ['IU/L', '[IU]/L'],
    ['UI/L', '[IU]/L'],
    ['mUI/L', 'm[IU]/L'],
    ['µIU/mL', 'u[IU]/mL'],
    ['µUI/mL', 'u[IU]/mL'],
    ['U/L', 'U/L'],
    ['%', '%'],
    ['% (NGSP)', '%'],
    ['mmol/mol', 'mmol/mol'],
    ['mmol/mol Hb', 'mmol/mol'],
    ['pg', 'pg'],
    ['fL', 'fL'],
    ['fl', 'fL'],
    ['mcg/dL', 'ug/dL'],
    ['µg/dL', 'ug/dL'],
    ['mL/min/1.73m²', 'mL/min/{1.73_m2}'],
    [' mg / dl ', 'mg/dL']
  ])('%s -> %s', (printed, canonical) => {
    expect(normaliseUnit(printed)).toBe(canonical)
  })

  it('keeps grams per litre apart from giga per litre', () => {
    expect(normaliseUnit('g/L')).toBe('g/L')
    expect(normaliseUnit('G/L')).toBe('10*9/L')
  })

  it.each(['', '   ', 'bananas', 'mg/furlong', 'xyz/L'])('returns null for %j', (u) => {
    expect(normaliseUnit(u)).toBeNull()
  })
})

describe('BUILD.md section 3 pairs', () => {
  it.each([
    ['glucose-fasting', m(90, 'mg/dL', 0), 'mmol/L', '5.0 mmol/L'],
    ['glucose-random', m(90, 'mg/dL', 0), 'mmol/L', '5.0 mmol/L'],
    ['cholesterol-total', m(200, 'mg/dL', 0), 'mmol/L', '5.17 mmol/L'],
    ['creatinine', m(1.0, 'mg/dL', 1), 'µmol/L', '88.4 umol/L'],
    ['vitamin-d', m(30, 'ng/mL', 0), 'nmol/L', '74.9 nmol/L'],
    ['hba1c', m(6.5, '%', 1), 'mmol/mol', '48 mmol/mol']
  ])('%s conventional -> SI', (testId, measure, to, expected) => {
    expect(shown(convertMeasure(testId, measure, to))).toBe(expected)
  })

  it.each([
    ['glucose-fasting', m(5.0, 'mmol/L', 1), 'mg/dL', 90],
    ['cholesterol-total', m(5.17, 'mmol/L', 2), 'mg/dL', 200],
    ['creatinine', m(88.4, 'µmol/L', 1), 'mg/dL', 1.0],
    ['vitamin-d', m(74.9, 'nmol/L', 1), 'ng/mL', 30],
    ['hba1c', m(48, 'mmol/mol', 0), '%', 6.5]
  ])('%s SI -> conventional', (testId, measure, to, expected) => {
    expect(ok(convertMeasure(testId, measure, to)).measure.value).toBe(expected)
  })

  it('shows the SI -> conventional results at sensible precision', () => {
    expect(shown(convertMeasure('glucose-fasting', m(5.0, 'mmol/L', 1), 'mg/dL'))).toBe('90 mg/dL')
    expect(shown(convertMeasure('cholesterol-total', m(5.17, 'mmol/L', 2), 'mg/dL'))).toBe('200 mg/dL')
    expect(shown(convertMeasure('hba1c', m(48, 'mmol/mol', 0), '%'))).toBe('6.5 %')
    // 88.4 has three significant figures, so the result keeps three.
    expect(shown(convertMeasure('creatinine', m(88.4, 'umol/L', 1), 'mg/dL'))).toBe('1.00 mg/dL')
  })

  it('reports the rule, its version and a cited source', () => {
    const { conversion } = ok(convertMeasure('glucose-fasting', m(90, 'mg/dL', 0), 'mmol/L'))
    expect(conversion).toMatchObject({ from: 'mg/dL', to: 'mmol/L', ruleId: 'glucose-mw', ruleVersion: 1 })
    expect(conversion.factor).toBeCloseTo(10 / 180.16, 8)
    expect(conversion.source).toMatch(/pubchem\.ncbi\.nlm\.nih\.gov\/compound\/5793/)
    const h = ok(convertMeasure('hba1c', m(6.5, '%', 1), 'mmol/mol')).conversion
    expect(h.ruleId).toBe('hba1c-ngsp-to-ifcc')
    expect(h.source).toMatch(/ngsp\.org/)
  })
})

describe('convertMeasure', () => {
  it('keeps comparators on bounded values', () => {
    expect(shown(convertMeasure('creatinine', m(0.2, 'mg/dL', 1, '<'), 'umol/L'))).toBe('<17.7 umol/L')
    expect(shown(convertMeasure('vitamin-d', m(100, 'ng/mL', 0, '>'), 'nmol/L'))).toBe('>250 nmol/L')
    expect(shown(convertMeasure('hba1c', m(14, '%', 0, '>='), 'mmol/mol'))).toBe('>=130 mmol/mol')
  })

  it('moves the decimal point for plain power-of-ten scaling', () => {
    expect(shown(convertMeasure('albumin', m(4.2, 'g/dL', 1), 'g/L'))).toBe('42 g/L')
    expect(shown(convertMeasure('ferritin', m(85, 'ng/mL', 0), 'µg/L'))).toBe('85 ug/L')
    expect(shown(convertMeasure('crp', m(0.5, 'mg/dL', 1, '<'), 'mg/L'))).toBe('<5 mg/L')
    expect(shown(convertMeasure('glucose-fasting', m(0.9, 'g/L', 1), 'mg/dL'))).toBe('90 mg/dL')
  })

  it('scales cell counts (K/uL <-> 10^9/L)', () => {
    expect(shown(convertMeasure('wbc', m(6.4, 'K/uL', 1), 'x10^9/L'))).toBe('6.4 10*9/L')
    expect(shown(convertMeasure('platelets', m(250, 'G/L', 0), '10^3/µL'))).toBe('250 10*3/uL')
  })

  it('converts French SI glucose g/L to mmol/L through the molar mass', () => {
    expect(shown(convertMeasure('glucose-fasting', m(0.92, 'g/L', 2), 'mmol/L'))).toBe('5.1 mmol/L')
  })

  it('converts the other analyte rules', () => {
    expect(shown(convertMeasure('triglycerides', m(150, 'mg/dL', 0), 'mmol/L'))).toBe('1.69 mmol/L')
    expect(shown(convertMeasure('hdl', m(50, 'mg/dL', 0), 'mmol/L'))).toBe('1.29 mmol/L')
    expect(shown(convertMeasure('ldl', m(3.36, 'mmol/L', 2), 'mg/dL'))).toBe('130 mg/dL')
    expect(shown(convertMeasure('calcium', m(10, 'mg/dL', 0), 'mmol/L'))).toBe('2.50 mmol/L')
    expect(shown(convertMeasure('urea', m(30, 'mg/dL', 0), 'mmol/L'))).toBe('5.0 mmol/L')
    expect(shown(convertMeasure('bun', m(14, 'mg/dL', 0), 'mmol/L'))).toBe('5.0 mmol/L')
    expect(shown(convertMeasure('iron', m(100, 'µg/dL', 0), 'µmol/L'))).toBe('17.9 umol/L')
  })

  it('returns the measure unchanged (canonical unit) when the unit is already the target', () => {
    const r = ok(convertMeasure('glucose-fasting', m(90, 'mg/dl', 0), 'mg/dL'))
    expect(r.measure).toEqual({ value: 90, comparator: null, unit: 'mg/dL', decimals: 0 })
    expect(r.conversion.ruleId).toBe('same-unit')
  })

  it('explains unknown units in a plain sentence', () => {
    const r = convertMeasure('glucose-fasting', m(90, 'bananas', 0), 'mmol/L')
    expect(r).toEqual({ error: 'The unit "bananas" is not one HealthLine recognises.' })
  })

  it('refuses a rule-less analyte and says what is missing', () => {
    const r = convertMeasure('ferritin', m(85, 'ng/mL', 0), 'pmol/L')
    expect('error' in r && r.error).toMatch(/molar mass/)
    const r2 = convertMeasure('tsh', m(2.1, 'mIU/L', 1), 'mmol/L')
    expect('error' in r2).toBe(true)
  })

  it('does not use the HbA1c equation for other tests that use %', () => {
    expect('error' in convertMeasure('haematocrit', m(42, '%', 0), 'mmol/mol')).toBe(true)
  })
})

describe('convertRange', () => {
  it('converts both ends and rebuilds the text', () => {
    const r = convertRange('glucose-fasting', { text: '70 - 100', low: 70, high: 100 }, 'mg/dL', 'mmol/L')
    expect('error' in r ? r.error : r.ref).toEqual({ text: '3.9 - 5.6', low: 3.9, high: 5.6 })
  })

  it('keeps open ends open and the strictness of the operator', () => {
    const below = convertRange('cholesterol-total', { text: '< 200', low: null, high: 200 }, 'mg/dL', 'mmol/L')
    expect('ref' in below && below.ref).toEqual({ text: '< 5.17', low: null, high: 5.17 })
    const atMost = convertRange('hba1c', { text: '≤ 5.7', low: null, high: 5.7 }, '%', 'mmol/mol')
    expect('ref' in atMost && atMost.ref).toEqual({ text: '≤ 39', low: null, high: 39 })
    const above = convertRange('hdl', { text: '> 40', low: 40, high: null }, 'mg/dL', 'mmol/L')
    expect('ref' in above && above.ref).toEqual({ text: '> 1.03', low: 1.03, high: null })
    const fr = convertRange('vitamin-d', { text: 'supérieur à 30', low: 30, high: null }, 'ng/mL', 'nmol/L')
    expect('ref' in fr && fr.ref.text).toBe('> 74.9')
  })

  it('reads printed decimals from the text (decimal comma included)', () => {
    const r = convertRange('glucose-fasting', { text: '0,70 - 1,10', low: 0.7, high: 1.1 }, 'g/L', 'mg/dL')
    expect('ref' in r && r.ref).toEqual({ text: '70 - 110', low: 70, high: 110 })
    const c = convertRange('creatinine', { text: '0.60 - 1.20', low: 0.6, high: 1.2 }, 'mg/dL', 'umol/L')
    expect('ref' in c && c.ref.text).toBe('53.0 - 106')
  })

  it('returns an error when no rule exists', () => {
    expect(convertRange('ferritin', { text: '30 - 400', low: 30, high: 400 }, 'ng/mL', 'nmol/L')).toHaveProperty('error')
  })
})

describe('unitChoices', () => {
  it('offers the usual units for an analyte with a rule', () => {
    expect(unitChoices('glucose-fasting', ['mg/dl', 'g/L'])).toEqual(['mg/dL', 'mmol/L', 'g/L'])
    expect(unitChoices('hba1c', ['%'])).toEqual(['%', 'mmol/mol'])
  })

  it('offers plain-scaling partners', () => {
    expect(unitChoices('wbc', ['K/uL'])).toEqual(['10*3/uL', '10*9/L'])
    expect(unitChoices('ferritin', ['ng/mL'])).toEqual(['ng/mL', 'ug/L'])
  })

  it('only offers units every result can reach', () => {
    // Haematocrit in % has no rule to anything else.
    expect(unitChoices('haematocrit', ['%'])).toEqual(['%'])
    expect(unitChoices('tsh', ['mIU/L', 'pmol/L'])).toEqual([])
  })

  it('is empty for unknown units or no results', () => {
    expect(unitChoices('glucose-fasting', ['bananas'])).toEqual([])
    expect(unitChoices('glucose-fasting', [])).toEqual([])
  })
})

describe('rule table', () => {
  it('every rule has a version and cites a URL', () => {
    for (const r of [...SCALE_RULES, ...MOLAR_MASS_RULES, ...EQUATION_RULES]) {
      expect(r.version).toBeGreaterThanOrEqual(1)
      expect(r.source).toMatch(/https:\/\//)
    }
  })

  it('rule ids are unique and every analyte test id has only one molar-mass rule', () => {
    const ids = [...SCALE_RULES, ...MOLAR_MASS_RULES, ...EQUATION_RULES].map((r) => r.id)
    expect(new Set(ids).size).toBe(ids.length)
    const testIds = MOLAR_MASS_RULES.flatMap((r) => r.testIds)
    expect(new Set(testIds).size).toBe(testIds.length)
  })
})

describe('power-of-ten moves of whole numbers', () => {
  it('does not turn trailing zeros into decimals (6800 /uL is 6.8, not 6.800)', () => {
    expect(shown(convertMeasure('wbc', m(6800, '/uL', 0), '10*3/uL'))).toBe('6.8 10*3/uL')
    expect(shown(convertMeasure('platelets', m(248000, '/uL', 0), '10*3/uL'))).toBe('248 10*3/uL')
    expect(shown(convertMeasure('wbc', m(6850, '/uL', 0), '10*3/uL'))).toBe('6.85 10*3/uL')
    const r = convertRange('wbc', { text: '4,000 - 11,000', low: 4000, high: 11000 }, '/uL', '10*3/uL')
    expect('error' in r ? r.error : r.ref).toEqual({ text: '4.0 - 11.0', low: 4, high: 11 })
  })
})
