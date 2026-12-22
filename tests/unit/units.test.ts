import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { convertMeasure, convertRange, ENZYME_TESTS, normaliseUnit, unitChoices } from '../../src/core/units'
import {
  CREATININE_RATIO_RULES,
  ENZYME_IU_RULE,
  EQUATION_RULES,
  KATAL_RULE,
  MOLAR_MASS_RULES,
  NO_RULES,
  RULES_VERSION,
  SCALE_RULES,
  VALENCE_RULES
} from '../../src/core/conversion-rules'
import { isKnownUnit } from '../../src/core/plausibility'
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
    [' mg / dl ', 'mg/dL'],
    // Rules version 2 spellings.
    ['M/mm³', '10*6/uL'],
    ['M/mm3', '10*6/uL'],
    ['K/mm³', '10*3/uL'],
    ['/mm³', '/uL'],
    ['cells/µL', '/uL'],
    ['mm', 'mm/h'],
    ['mm/1st hour', 'mm/h'],
    ['mm/1h', 'mm/h'],
    ['mm/hr', 'mm/h'],
    ['mEq/L', 'meq/L'],
    ['meq/l', 'meq/L'],
    ['µUI/mL', 'u[IU]/mL'],
    ['uUI/mL', 'u[IU]/mL'],
    ['mUI/mL', 'm[IU]/mL'],
    ['UI/mL', '[IU]/mL'],
    ['U/mL', 'U/mL'],
    ['kU/L', 'kU/L'],
    ['ng/dl', 'ng/dL'],
    ['pg/ml', 'pg/mL'],
    ['µg/l', 'ug/L'],
    ['µkat/L', 'ukat/L'],
    ['ukat/l', 'ukat/L'],
    ['mg/g', 'mg/g'],
    ['mg/g creat', 'mg/g'],
    ['mg/mmol', 'mg/mmol'],
    ['g/24h', 'g/(24.h)'],
    ['mg/24h', 'mg/(24.h)'],
    ['mg/24 hr', 'mg/(24.h)'],
    ['/HPF', '/[HPF]'],
    ['/hpf', '/[HPF]']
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

describe('rules version 2', () => {
  it('is RULES_VERSION 2', () => {
    expect(RULES_VERSION).toBe(2)
  })

  it('still keeps grams per litre apart from giga per litre with the new spellings', () => {
    expect(normaliseUnit('g/l')).toBe('g/L')
    expect(normaliseUnit('G/L')).toBe('10*9/L')
    expect(normaliseUnit('mmol/L')).toBe('mmol/L')
    expect(normaliseUnit('mEq/L')).toBe('meq/L')
  })

  it('plausibility knows the new spellings', () => {
    for (const u of ['µkat/L', 'mm', 'mm/1st hour', 'M/mm³', 'K/mm³', 'mEq/L', 'g/24h', 'mg/24h', 'cells/µL', '/HPF', 'mg/g', 'mg/mmol']) {
      expect(isKnownUnit(u)).toBe(true)
    }
  })

  // Worked pairs, computed by hand from the PubChem molar mass cited in each rule.
  // mol/L = (g/L) / M. The result keeps the printed significant figures (at least 3), capped at the unit's decimals.
  it.each([
    // 300 ng/dL = 3.0e-6 g/L; / 288.4 = 10.40e-9 mol/L
    ['testosterone-total', m(300, 'ng/dL', 0), 'nmol/L', '10.4 nmol/L'],
    // 65 pg/mL = 6.5e-8 g/L; / 288.4 = 225.4e-12 mol/L
    ['testosterone-free', m(65, 'pg/mL', 0), 'pmol/L', '225 pmol/L'],
    // 100 pg/mL = 1e-7 g/L; / 272.4 = 367.1e-12
    ['estradiol', m(100, 'pg/mL', 0), 'pmol/L', '367 pmol/L'],
    // 10 ng/mL = 1e-5 g/L; / 314.5 = 31.80e-9
    ['progesterone', m(10, 'ng/mL', 0), 'nmol/L', '31.8 nmol/L'],
    // 15 ug/dL = 1.5e-4 g/L; / 362.5 = 413.8e-9
    ['cortisol', m(15, 'ug/dL', 0), 'nmol/L', '414 nmol/L'],
    // 200 ug/dL = 2e-3 g/L; / 368.5 = 5.427e-6
    ['dhea-s', m(200, 'µg/dL', 0), 'µmol/L', '5.43 umol/L'],
    // 400 pg/mL = 4e-7 g/L; / 1355.4 (cyanocobalamin) = 295.1e-12
    ['vitamin-b12', m(400, 'pg/mL', 0), 'pmol/L', '295 pmol/L'],
    // 10 ng/mL = 1e-5 g/L; / 441.4 (folic acid) = 22.66e-9
    ['folate', m(10, 'ng/mL', 0), 'nmol/L', '22.7 nmol/L'],
    // 1.2 ng/dL = 1.2e-8 g/L; / 776.87 = 15.45e-12
    ['ft4', m(1.2, 'ng/dL', 1), 'pmol/L', '15.4 pmol/L'],
    // 8.0 ug/dL = 8e-5 g/L; / 776.87 = 103.0e-9
    ['t4-total', m(8.0, 'ug/dL', 1), 'nmol/L', '103 nmol/L'],
    // 3.1 pg/mL = 3.1e-9 g/L; / 650.97 = 4.762e-12 (pmol/L shown to 1 decimal)
    ['ft3', m(3.1, 'pg/mL', 1), 'pmol/L', '4.8 pmol/L'],
    // 120 ng/dL = 1.2e-6 g/L; / 650.97 = 1.843e-9
    ['t3-total', m(120, 'ng/dL', 0), 'nmol/L', '1.84 nmol/L'],
    // 1.5 mg/L / 135.19 = 11.10e-6
    ['homocysteine', m(1.5, 'mg/L', 1), 'umol/L', '11.1 umol/L'],
    // 50 ug/dL = 5e-4 g/L; / 17.031 (NH3) = 29.36e-6 (umol/L shown whole)
    ['ammonia', m(50, 'ug/dL', 0), 'umol/L', '29 umol/L'],
    // 18 mg/dL = 0.18 g/L; / 90.08 (lactic acid) = 1.998e-3 (mmol/L shown to 1 decimal)
    ['lactate', m(18, 'mg/dL', 0), 'mmol/L', '2.0 mmol/L'],
    // 30 mg/g x 113.12 / 1000 = 3.394 mg/mmol (shown to 1 decimal)
    ['urine-acr', m(30, 'mg/g', 0), 'mg/mmol', '3.4 mg/mmol']
  ])('%s worked pair', (testId, measure, to, expected) => {
    expect(shown(convertMeasure(testId, measure, to))).toBe(expected)
  })

  it.each([
    ['testosterone-total', m(10.4, 'nmol/L', 1), 'ng/dL', '300 ng/dL'],
    ['testosterone-free', m(225, 'pmol/L', 0), 'pg/mL', '64.9 pg/mL'],
    ['estradiol', m(367, 'pmol/L', 0), 'pg/mL', '100 pg/mL'],
    ['progesterone', m(31.8, 'nmol/L', 1), 'ng/mL', '10.0 ng/mL'],
    ['cortisol', m(414, 'nmol/L', 0), 'ug/dL', '15.0 ug/dL'],
    ['vitamin-b12', m(295, 'pmol/L', 0), 'pg/mL', '400 pg/mL'],
    ['folate', m(22.7, 'nmol/L', 1), 'ng/mL', '10.0 ng/mL'],
    ['ft4', m(15.4, 'pmol/L', 1), 'ng/dL', '1.20 ng/dL'],
    ['t3-total', m(1.84, 'nmol/L', 2), 'ng/dL', '120 ng/dL'],
    ['lactate', m(2.0, 'mmol/L', 1), 'mg/dL', '18 mg/dL'],
    ['urine-acr', m(3.4, 'mg/mmol', 1), 'mg/g', '30 mg/g']
  ])('%s round trip back within printed precision', (testId, measure, to, expected) => {
    expect(shown(convertMeasure(testId, measure, to))).toBe(expected)
  })

  it('cites PubChem for each new analyte rule', () => {
    const r = ok(convertMeasure('testosterone-total', m(300, 'ng/dL', 0), 'nmol/L')).conversion
    expect(r).toMatchObject({ ruleId: 'testosterone-total-mw', ruleVersion: 1 })
    // ng/dL -> nmol/L: (1e-8 g/L per ng/dL) / 288.4 / (1e-9 mol/L per nmol/L) = 10 / 288.4 = 0.034674
    expect(r.factor).toBeCloseTo(10 / 288.4, 12)
    expect(r.source).toMatch(/pubchem\.ncbi\.nlm\.nih\.gov\/compound\/6013/)
    const b12 = ok(convertMeasure('vitamin-b12', m(400, 'pg/mL', 0), 'pmol/L')).conversion
    expect(b12.source).toMatch(/compound\/5311498/)
    const acr = ok(convertMeasure('urine-acr', m(30, 'mg/g', 0), 'mg/mmol')).conversion
    expect(acr.factor).toBeCloseTo(0.11312, 8)
    expect(acr.source).toMatch(/compound\/588/)
  })

  it('keeps comparators and converts ranges with the new rules', () => {
    // <5 pg/mL = 5e-9 g/L / 272.4 = 18.36 pmol/L
    expect(shown(convertMeasure('estradiol', m(5, 'pg/mL', 0, '<'), 'pmol/L'))).toBe('<18 pmol/L')
    expect(shown(convertMeasure('cortisol', m(50, 'ug/dL', 0, '>'), 'nmol/L'))).toBe('>1379 nmol/L')
    const r = convertRange('testosterone-total', { text: '264 - 916', low: 264, high: 916 }, 'ng/dL', 'nmol/L')
    // 264 / 28.84 = 9.154; 916 / 28.84 = 31.76
    expect('ref' in r && r.ref).toEqual({ text: '9.15 - 31.8', low: 9.15, high: 31.8 })
    const acr = convertRange('urine-acr', { text: '< 30', low: null, high: 30 }, 'mg/g', 'mg/mmol')
    expect('ref' in acr && acr.ref).toEqual({ text: '< 3.4', low: null, high: 3.4 })
    const na = convertRange('sodium', { text: '135 - 145', low: 135, high: 145 }, 'mEq/L', 'mmol/L')
    expect('ref' in na && na.ref.text).toBe('135 - 145')
  })

  describe('enzymes: IU = U, and katal', () => {
    it('treats IU/L as U/L for enzyme tests only', () => {
      const r = ok(convertMeasure('alt', m(40, 'IU/L', 0), 'U/L'))
      expect(shown(convertMeasure('alt', m(40, 'IU/L', 0), 'U/L'))).toBe('40 U/L')
      expect(r.conversion.ruleId).toBe('enzyme-iu-is-u')
      expect(r.conversion.factor).toBe(1)
      expect(shown(convertMeasure('ggt', m(25, 'UI/L', 0), 'U/L'))).toBe('25 U/L')
      expect(shown(convertMeasure('ck-mb', m(12, 'U/L', 0), 'IU/L'))).toBe('12 [IU]/L')
      for (const id of ['alt', 'ast', 'alp', 'ggt', 'ldh', 'ck', 'amylase', 'lipase', 'cholinesterase', 'ck-mb']) expect(ENZYME_TESTS.has(id)).toBe(true)
    })

    it('never treats hormone IU as enzyme U, and hormone IU never converts to mass', () => {
      for (const id of ['tsh', 'lh', 'fsh', 'insulin-fasting', 'prolactin']) {
        expect(ENZYME_TESTS.has(id)).toBe(false)
        expect('error' in convertMeasure(id, m(2, 'IU/L', 0), 'U/L')).toBe(true)
      }
      expect('error' in convertMeasure('tsh', m(2.1, 'mIU/L', 1), 'ng/mL')).toBe(true)
      expect('error' in convertMeasure('lh', m(5, 'mIU/mL', 0), 'ng/mL')).toBe(true)
    })

    it('lets the caller mark a new test id as an enzyme', () => {
      expect('error' in convertMeasure('new-enzyme', m(10, 'IU/L', 0), 'U/L')).toBe(true)
      expect(shown(convertMeasure('new-enzyme', m(10, 'IU/L', 0), 'U/L', { enzyme: true }))).toBe('10 U/L')
      expect(unitChoices('new-enzyme', ['IU/L', 'U/L'], { enzyme: true })).toContain('U/L')
    })

    it('converts U/L <-> ukat/L (1 U/L = 1/60 ukat/L)', () => {
      const r = ok(convertMeasure('alt', m(60, 'U/L', 0), 'µkat/L'))
      expect(r.conversion.factor).toBeCloseTo(1 / 60, 12)
      expect(r.conversion.factor).toBeCloseTo(0.016667, 6)
      expect(r.conversion.ruleId).toBe('enzyme-u-katal')
      expect(shown(convertMeasure('alt', m(60, 'U/L', 0), 'µkat/L'))).toBe('1.00 ukat/L')
      expect(shown(convertMeasure('alt', m(0.5, 'µkat/L', 1), 'U/L'))).toBe('30.0 U/L')
      const iu = ok(convertMeasure('ast', m(30, 'IU/L', 0), 'ukat/L'))
      expect(iu.conversion.ruleId).toBe('enzyme-iu-is-u+enzyme-u-katal')
      expect(iu.measure.value).toBe(0.5)
      // Katal is still enzyme-only: a hormone in IU cannot become katal.
      expect('error' in convertMeasure('tsh', m(1, 'mIU/L', 0), 'ukat/L')).toBe(true)
      const range = convertRange('alt', { text: '< 40', low: null, high: 40 }, 'U/L', 'µkat/L')
      expect('ref' in range && range.ref).toEqual({ text: '< 0.667', low: null, high: 0.667 })
    })
  })

  describe('equivalents (valence)', () => {
    it('mEq/L = mmol/L for monovalent ions', () => {
      for (const id of ['sodium', 'potassium', 'chloride', 'bicarbonate']) {
        const r = ok(convertMeasure(id, m(140, 'mEq/L', 0), 'mmol/L'))
        expect(r.measure.value).toBe(140)
        expect(r.conversion.ruleId).toBe(`${id}-valence`)
        expect(r.conversion.source).toMatch(/ucum\.org/)
      }
      expect(shown(convertMeasure('potassium', m(4.1, 'mmol/L', 1), 'mEq/L'))).toBe('4.1 meq/L')
    })

    it('mEq/L = 2 x mmol/L for calcium and magnesium (valence 2)', () => {
      expect(shown(convertMeasure('calcium', m(5.0, 'mEq/L', 1), 'mmol/L'))).toBe('2.50 mmol/L')
      expect(shown(convertMeasure('magnesium', m(0.85, 'mmol/L', 2), 'mEq/L'))).toBe('1.70 meq/L')
      // 5.0 mEq/L = 2.5 mmol/L x 40.08 = 100.2 mg/L = 10.0 mg/dL
      const r = ok(convertMeasure('calcium', m(5.0, 'mEq/L', 1), 'mg/dL'))
      expect(shown(convertMeasure('calcium', m(5.0, 'mEq/L', 1), 'mg/dL'))).toBe('10.0 mg/dL')
      // Rules are listed in the order they are applied: valence (eq -> mol), then molar mass (mol -> g).
      expect(r.conversion.ruleId).toBe('calcium-valence+calcium-aw')
    })

    it('refuses equivalents for tests without a valence rule', () => {
      const r = convertMeasure('iron', m(10, 'mEq/L', 0), 'mmol/L')
      expect('error' in r && r.error).toMatch(/charge/)
      expect('error' in convertMeasure('potassium', m(4, 'mEq/L', 0), 'mg/dL')).toBe(true)
    })
  })

  describe('documented refusals', () => {
    it('Lp(a) mg/dL <-> nmol/L', () => {
      const r = convertMeasure('lpa', m(50, 'mg/dL', 0), 'nmol/L')
      expect('error' in r && r.error).toMatch(/apo\(a\)/)
      expect('error' in convertRange('lpa', { text: '< 125', low: null, high: 125 }, 'nmol/L', 'mg/dL')).toBe(true)
      // Plain scaling within one kind still works.
      expect(shown(convertMeasure('lpa', m(50, 'mg/dL', 0), 'mg/L'))).toBe('500 mg/L')
    })

    it('prolactin ng/mL <-> mIU/L', () => {
      const r = convertMeasure('prolactin', m(20, 'ng/mL', 0), 'mIU/L')
      expect('error' in r && r.error).toMatch(/WHO prolactin standard/)
      expect('error' in convertMeasure('prolactin', m(400, 'mIU/L', 0), 'ng/mL')).toBe(true)
      expect(shown(convertMeasure('prolactin', m(20, 'ng/mL', 0), 'µg/L'))).toBe('20 ug/L')
    })

    it('insulin uIU/mL <-> pmol/L', () => {
      const r = convertMeasure('insulin-fasting', m(10, 'µIU/mL', 0), 'pmol/L')
      expect('error' in r && r.error).toMatch(/6\.00 or 6\.945/)
      expect(shown(convertMeasure('insulin-fasting', m(10, 'µUI/mL', 0), 'mIU/L'))).toBe('10 m[IU]/L')
    })

    it('every refusal is one plain sentence with a cited source', () => {
      for (const n of NO_RULES) {
        expect(n.reason.trim().split(/\.\s/).length).toBe(1)
        expect(n.reason.endsWith('.')).toBe(true)
        expect(n.source).toMatch(/https:\/\//)
      }
    })
  })

  it('offers usual units for the new rules', () => {
    expect(unitChoices('urine-acr', ['mg/g'])).toEqual(['mg/g', 'mg/mmol'])
    expect(unitChoices('testosterone-total', ['ng/dL'])).toEqual(['ng/dL', 'nmol/L'])
    expect(unitChoices('alt', ['U/L', 'IU/L'])).toContain('U/L')
    expect(unitChoices('lpa', ['mg/dL', 'nmol/L'])).toEqual([])
  })

  it('every new rule has a version and a URL', () => {
    for (const r of [ENZYME_IU_RULE, KATAL_RULE, ...VALENCE_RULES, ...CREATININE_RATIO_RULES]) {
      expect(r.version).toBeGreaterThanOrEqual(1)
      expect(r.source).toMatch(/https:\/\//)
    }
    const ids = [...SCALE_RULES, ENZYME_IU_RULE, KATAL_RULE, ...MOLAR_MASS_RULES, ...EQUATION_RULES, ...VALENCE_RULES, ...CREATININE_RATIO_RULES, ...NO_RULES].map((r) => r.id)
    expect(new Set(ids).size).toBe(ids.length)
  })
})

// Codex review of 0.5.0 (2026-12-12): a detection limit never rounds to zero.
describe('0.5.1 conversion rounding', () => {
  it('keeps "<1 pmol/L" estradiol positive in pg/mL', () => {
    const r = convertMeasure('estradiol', { value: 1, comparator: '<', unit: 'pmol/L' }, 'pg/mL')
    if ('error' in r) throw new Error(r.error)
    expect(r.measure.value).toBeGreaterThan(0)
    expect(r.measure.comparator).toBe('<')
  })
})

describe('docs/CONVERSIONS.md keeps up with the rule table', () => {
  const doc = readFileSync(join(__dirname, '..', '..', 'docs', 'CONVERSIONS.md'), 'utf8').replace(/\r\n/g, '\n')
  const all = [...SCALE_RULES, ENZYME_IU_RULE, KATAL_RULE, ...MOLAR_MASS_RULES, ...EQUATION_RULES, ...VALENCE_RULES, ...CREATININE_RATIO_RULES, ...NO_RULES]
  /** The table row or paragraph that names the rule. */
  const partFor = (id: string): string =>
    doc
      .split(/\n(?=\||#|- )|\n\n/)
      .filter((p) => new RegExp(`(?:\\| |\`)${id}(?: \\||\`)`).test(p))
      .join('\n')

  it('names the current rules version', () => {
    expect(doc).toContain(`RULES_VERSION = ${RULES_VERSION}`)
  })

  it('lists every rule by id, with every source link it cites', () => {
    const missing = all.flatMap((r) => [
      ...(partFor(r.id) ? [] : [r.id]),
      ...(r.source.match(/https:\/\/[^\s;,)]+/g) ?? []).filter((u) => !doc.includes(u)).map((u) => `${r.id}: ${u}`)
    ])
    expect(missing).toEqual([])
  })

  it('states each rule\'s own number beside it', () => {
    const wrong = [
      ...MOLAR_MASS_RULES.filter((r) => !partFor(r.id).includes(String(r.molarMass))).map((r) => `${r.id}: ${r.molarMass}`),
      ...CREATININE_RATIO_RULES.filter((r) => !partFor(r.id).includes(String(r.creatinineMolarMass))).map((r) => `${r.id}: ${r.creatinineMolarMass}`),
      ...EQUATION_RULES.filter((r) => !partFor(r.id).includes(String(r.slope)) || !partFor(r.id).includes(String(Math.abs(r.intercept)))).map((r) => `${r.id}: ${r.slope}, ${r.intercept}`),
      ...VALENCE_RULES.filter((r) => !new RegExp(`\\b${r.valence}\\b`).test(partFor(r.id).replace(/https:\S+/g, ''))).map((r) => `${r.id}: ${r.valence}`)
    ]
    expect(wrong).toEqual([])
  })
})
