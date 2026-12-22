import { describe, expect, it } from 'vitest'
import { chooseNormalTier, continuesTiers, parseTierLine } from '../../src/core/tiers'

const t = (s: string) => parseTierLine(s)!
const tiers = (...lines: string[]) => lines.map(t)

describe('parseTierLine', () => {
  it('reads a level name and its range as printed', () => {
    expect(parseTierLine('Desirable: < 200')).toMatchObject({ label: 'Desirable', rangeText: '< 200', range: { low: null, high: 200 } })
    expect(parseTierLine('Borderline:130 - 159')).toMatchObject({ label: 'Borderline', rangeText: '130 - 159', range: { low: 130, high: 159 } })
    expect(parseTierLine('Fasting Nl.: 70 - 110')).toMatchObject({ label: 'Fasting Nl.', range: { low: 70, high: 110 } })
    expect(parseTierLine('High: >= 240')).toMatchObject({ range: { low: 240, high: null } })
  })
  it('refuses plain ranges, prose and names with digits', () => {
    expect(parseTierLine('70 - 110')).toBeNull()
    expect(parseTierLine('See comment: below')).toBeNull()
    expect(parseTierLine('Day 3: 2 - 5')).toBeNull()
    expect(parseTierLine('Note: results may vary between methods and labs')).toBeNull()
  })
})

describe('chooseNormalTier', () => {
  it('picks the healthy level by its name, wherever it is printed', () => {
    expect(chooseNormalTier(tiers('Desirable: < 200', 'Borderline: 200 - 239', 'High: >= 240'), 'cholesterol-total')).toBe(0)
    expect(chooseNormalTier(tiers('Deficiency: < 25', 'Insufficiency: 25 - 74', 'Sufficiency: 75 - 250', 'Toxicity: > 250'), 'vitamin-d')).toBe(2)
    expect(chooseNormalTier(tiers('Normal: < 5.7', 'Prediabetes: 5.7 - 6.4', 'Diabetes: > 6.4'), 'hba1c')).toBe(0)
  })
  it('uses a fasting level only for the fasting test', () => {
    const g = tiers('Fasting Nl.: 70 - 110', 'Fasting Impaired: 110 - 125', 'Fasting Diab.: > 125', 'Post Prandial: < 140')
    expect(chooseNormalTier(g, 'glucose-fasting')).toBe(0)
    expect(chooseNormalTier(g, 'glucose-random')).toBeNull()
    expect(chooseNormalTier(g, null)).toBeNull()
  })
  it('needs every printed condition met, not only the first', () => {
    expect(chooseNormalTier(tiers('Female fasting normal: 70 - 100'), 'glucose-fasting')).toBeNull()
    expect(chooseNormalTier(tiers('Child fasting normal: 60 - 100'), 'glucose-fasting')).toBeNull()
    expect(chooseNormalTier(tiers('Fasting random normal: 70 - 100'), 'glucose-fasting')).toBeNull()
    expect(chooseNormalTier(tiers('Fasting normal: 70 - 100'), 'glucose-fasting')).toBe(0)
  })
  it('never decides by sex or age, or when no level or several are named normal', () => {
    expect(chooseNormalTier(tiers('Male normal: 13 - 18', 'Female normal: 12 - 16'), 'haemoglobin')).toBeNull()
    expect(chooseNormalTier(tiers('Low risk: < 1', 'High risk: > 3'), 'crp')).toBeNull()
    expect(chooseNormalTier(tiers('Normal: < 5', 'Optimal: < 3'), 'x')).toBeNull()
  })
})

describe('continuesTiers', () => {
  const c = (a: string, b: string) => continuesTiers(t(a), t(b))
  it('follows a ladder that starts where the last level ended, or one printed step on', () => {
    expect(c('Borderline: 200 - 239', 'High: >= 240')).toBe(true)
    expect(c('Prediabetes: 5.7 - 6.4', 'Diabetes: > 6.4')).toBe(true)
    expect(c('Insufficiency: 25 - 74', 'Sufficiency: 75 - 250')).toBe(true)
    expect(c('Normal: < 5.7', 'Prediabetes: 5.7 - 6.4')).toBe(true)
  })
  it('does not join levels that leave a gap or go backwards', () => {
    expect(c('Borderline: 200 - 239', 'Desirable: >=60')).toBe(false)
    expect(c('Desirable: >=60', 'High Risk: < 40')).toBe(false)
    expect(c('Normal: < 5.7', 'High: > 9')).toBe(false)
  })
  it('accepts a descending ladder', () => {
    expect(continuesTiers(t('High: > 60'), t('Normal: 40 - 60'))).toBe(true)
  })
})
