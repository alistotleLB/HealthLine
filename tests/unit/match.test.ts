import { describe, expect, it } from 'vitest'
import { canLearnLabAlias, matchTest, normalizeLabel } from '../../src/core/match'
import { CATALOGUE } from '../../src/main/db/catalogue'

const id = (label: string, ctx = {}) => matchTest(label, CATALOGUE, [], ctx).testId

describe('normalizeLabel', () => {
  it('ignores case, accents and punctuation', () => {
    expect(normalizeLabel('Glycémie à jeun')).toBe('glycemie a jeun')
    expect(normalizeLabel('ALT (SGPT)')).toBe('alt sgpt')
    expect(normalizeLabel('الكيمياء')).toBe(normalizeLabel('الكیمیاء'.replace(/ی/g, 'ي')))
  })
})

describe('matchTest', () => {
  it('matches English, French and Arabic aliases', () => {
    expect(id('SGPT')).toBe('alt')
    expect(id('ALAT')).toBe('alt')
    expect(id('ALT (SGPT)')).toBe('alt')
    expect(id('Créatinine')).toBe('creatinine')
    expect(id('creatinine')).toBe('creatinine')
    expect(id('Ferritine')).toBe('ferritin')
    expect(id('الكرياتينين')).toBe('creatinine')
    expect(id('Leucocytes')).toBe('wbc')
    expect(id('TSH ultrasensible')).toBe('tsh')
    expect(id('Cholesterol, total')).toBe('cholesterol-total')
    expect(id('Hemoglobin A1c')).toBe('hba1c')
    expect(id('ESR (1st hour)')).toBe('esr')
  })

  it('keeps fasting and random glucose apart', () => {
    expect(id('Glycémie à jeun')).toBe('glucose-fasting')
    expect(id('Glucose (fasting)')).toBe('glucose-fasting')
    expect(id('Glucose, fasting')).toBe('glucose-fasting')
    expect(id('Random blood sugar')).toBe('glucose-random')
    expect(id('Glucose, non-fasting')).toBe('glucose-random')
    const bare = matchTest('Glucose', CATALOGUE)
    expect(bare.testId).toBeNull()
    expect(bare.candidates.map((c) => c.testId).sort()).toEqual(['glucose-fasting', 'glucose-random'])
    expect(matchTest('Glycémie', CATALOGUE).testId).toBeNull()
  })

  it("uses the report's printed fasting marker for a bare glucose label", () => {
    expect(id('Glucose', { fasting: true })).toBe('glucose-fasting')
    expect(id('Glucose', { fasting: false })).toBe('glucose-random')
  })

  it('tells % from absolute counts by the printed unit', () => {
    expect(id('Neutrophils', { unit: '%' })).toBe('neutrophils-pct')
    expect(id('Neutrophils', { unit: '10^3/µL' })).toBe('neutrophils-abs')
    expect(id('Lymphocytes', { unit: '%' })).toBe('lymphocytes-pct')
    expect(matchTest('Neutrophils', CATALOGUE).testId).toBeNull()
  })

  it('keeps total and free testosterone apart', () => {
    expect(id('Free testosterone')).toBe('testosterone-free')
    expect(id('Testostérone totale')).toBe('testosterone-total')
  })

  it('reads urine rows in a urinalysis section', () => {
    expect(id('Protein', { section: 'Urinalysis' })).toBe('urine-protein')
    expect(id('Glucose (urine)')).toBe('urine-glucose')
    expect(id('Leukocytes', { section: 'Urinalysis' })).toBe('urine-leukocyte-esterase')
    expect(id('Blood', { section: 'Urinalysis' })).toBe('urine-blood')
    expect(id('Leukocytes')).toBe('wbc')
  })

  it("tries the lab's confirmed aliases first, only for that lab", () => {
    const aliases = [{ text: 'GLY-J', testId: 'glucose-fasting', labName: 'Bayt Zeitoun' }]
    expect(matchTest('GLY-J', CATALOGUE, aliases, { labName: 'Bayt Zeitoun' })).toMatchObject({ testId: 'glucose-fasting', via: 'lab-alias' })
    expect(matchTest('GLY-J', CATALOGUE, aliases, { labName: 'Another lab' }).testId).toBeNull()
  })

  it('returns candidates, not a guess, for unknown labels', () => {
    // Stage 3: "high sensitivity" is read as hs, so this is the hs troponin; bare "Troponin I" stays a question.
    expect(matchTest('Troponin I, high sensitivity', CATALOGUE).testId).toBe('troponin-i-hs')
    expect(matchTest('C-reactive protein, high sensitivity', CATALOGUE).testId).not.toBe('crp')
    expect(matchTest('Troponin I', CATALOGUE).testId).toBeNull()
    expect(matchTest('Zzzz', CATALOGUE)).toEqual({ testId: null, candidates: [], via: 'none' })
  })
})

describe('lab aliases and the fasting family', () => {
  it('a stored lab alias never turns a bare "Glucose" into fasting', () => {
    const aliases = [{ text: 'Glucose', testId: 'glucose-fasting', labName: 'Invented Lab' }]
    const r = matchTest('Glucose', CATALOGUE, aliases, { labName: 'Invented Lab' })
    expect(r.testId).toBeNull()
    expect(canLearnLabAlias('Glucose', 'glucose-fasting')).toBe(false)
    expect(canLearnLabAlias('Glucose à jeun', 'glucose-fasting')).toBe(true)
    expect(canLearnLabAlias('Odd test', 'ferritin')).toBe(true)
  })
})

// Codex review of 0.5.0 (2026-12-12).
describe('0.5.1 matcher fixes', () => {
  it('a negated fasting word never selects fasting insulin', () => {
    expect(matchTest('Insulin (non-fasting)', CATALOGUE, [], { unit: 'µIU/mL' }).testId).toBeNull()
    expect(matchTest('Insulin à jeun', CATALOGUE).testId).toBe('insulin-fasting')
  })
  it('a lab\'s remembered name is checked against this report\'s section', () => {
    const al = [{ text: 'Glucose', testId: 'urine-glucose', labName: 'L' }]
    expect(matchTest('Glucose', CATALOGUE, al, { unit: 'mg/dL', section: 'Chemistry', labName: 'L' }).testId).toBeNull()
    expect(matchTest('Glucose', CATALOGUE, al, { section: 'Urinalysis', labName: 'L' }).testId).toBe('urine-glucose')
  })
  it('a bracketed hs keeps the high-sensitivity test; "TSH us" stays TSH', () => {
    expect(matchTest('cTnI (hs)', CATALOGUE, [], { unit: 'ng/L' }).testId).toBe('troponin-i-hs')
    expect(matchTest('TSH us', CATALOGUE, [], { unit: 'mUI/L' }).testId).toBe('tsh')
  })
  it('microscopy counts outside urine, and units that cannot be the test\'s, are asked', () => {
    expect(matchTest('WBC', CATALOGUE, [], { unit: '/HPF', section: 'Stool' }).testId).toBeNull()
    expect(matchTest('Microalbuminuria', CATALOGUE, [], { unit: 'mg/L', section: 'Urine' }).testId).not.toBe('urine-acr')
  })
})
