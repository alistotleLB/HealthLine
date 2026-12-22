// Fixes from a real report that imported badly (2026-12-16); the layout itself is tested in overprint-lab.test.ts.
import { describe, expect, it } from 'vitest'
import { dropOverprints } from '../../src/main/extract/pdf'
import { matchTest, unitContradictsTwin } from '../../src/core/match'
import { isKnownUnit } from '../../src/core/plausibility'
import { isUnitlessUnit } from '../../src/core/units'
import { CATALOGUE } from '../../src/main/db/catalogue'
import type { TextItem } from '../../src/main/extract/page'

const item = (str: string, x0: number, top: number, h = 8): TextItem => ({ str, x0, x1: x0 + str.length * 4, top, bottom: top + h, h, arabic: false })

describe('dropOverprints', () => {
  it('drops a second copy drawn a fraction of a point away', () => {
    const out = dropOverprints([item('40 - 65', 336, 337.2), item('40 - 65', 336, 337.4), item('%', 296.8, 337.4)])
    expect(out.map((i) => i.str)).toEqual(['40 - 65', '%'])
  })
  it('keeps the same text in another cell or row', () => {
    const out = dropOverprints([item('0', 214, 358), item('0', 214, 377.5), item('0', 250, 358), item('Negative', 200, 280), item('Negative', 336, 280)])
    expect(out).toHaveLength(5)
  })
})

describe('% or count twins', () => {
  const m = (label: string, unit: string | null, labAliases = []) => matchTest(label, CATALOGUE, labAliases, { unit })
  it('never takes an unreadable unit to mean "absolute"', () => {
    const r = m('Lymph.', 'H %')
    expect(r.testId).toBeNull()
    expect(r.candidates.map((c) => c.testId).sort()).toEqual(['lymphocytes-abs', 'lymphocytes-pct'])
  })
  it('follows a readable unit', () => {
    expect(m('Lymph.', '%').testId).toBe('lymphocytes-pct')
    expect(m('Lymphocytes', '10^3/uL').testId).toBe('lymphocytes-abs')
    expect(m('Mon.', '%').testId).toBe('monocytes-pct')
  })
  it('asks again when a remembered answer contradicts the unit', () => {
    const alias = [{ labName: '', text: 'Lymph.', testId: 'lymphocytes-abs' }]
    const r = matchTest('Lymph.', CATALOGUE, alias as never, { unit: '%' })
    expect(r.testId).toBeNull()
    expect(r.candidates.map((c) => c.testId)).toContain('lymphocytes-pct')
  })
  it('flags a corrected unit that does not fit the chosen test', () => {
    expect(unitContradictsTwin('lymphocytes-abs', '%')).toBe(true)
    expect(unitContradictsTwin('lymphocytes-pct', '%')).toBe(false)
    expect(unitContradictsTwin('lymphocytes-pct', 'K/uL')).toBe(true)
    expect(unitContradictsTwin('lymphocytes-pct', 'H %')).toBe(false)
    expect(unitContradictsTwin('haemoglobin', '%')).toBe(false)
  })
})

describe('two names for one test', () => {
  const id = (label: string, unit: string | null = null) => matchTest(label, CATALOGUE, [], { unit }).testId
  it('decides when every part names the same test', () => {
    expect(id('SGOT - AST', 'U/L')).toBe('ast')
    expect(id('SGPT - ALT', 'U/L')).toBe('alt')
    expect(id('Fe = Iron', 'ug/dl')).toBe('iron')
    expect(id('CRP = C Reactive Protein', 'mg/L')).toBe('crp')
  })
  it('never splits a ratio or a name with a qualifier', () => {
    expect(id('Chol. T / HDL')).toBe('chol-hdl-ratio')
    expect(id('Glucose - Fasting', 'mg/dl')).not.toBe('glucose-random')
    expect(id('Iron - CRP')).toBeNull()
  })
})

describe('units', () => {
  it('knows every unit the converter knows', () => {
    for (const u of ['mil/mm3', 'k/mm3', 'K/uL', '/ HPF']) expect(isKnownUnit(u), u).toBe(true)
    expect(isKnownUnit('H %')).toBe(false)
  })
  it('knows which tests have no unit', () => {
    for (const u of ['1', '[pH]', '{ratio}', '{INR}']) expect(isUnitlessUnit(u), u).toBe(true)
    for (const u of ['mg/dL', '%', null]) expect(isUnitlessUnit(u), String(u)).toBe(false)
  })
})
