import { describe, expect, it } from 'vitest'
import { normalizeLabel } from '../../src/core/match'
import { CATALOGUE } from '../../src/main/db/catalogue'

const ICONS = new Set(['droplet', 'blood', 'heart', 'flask', 'gauge', 'sun', 'kidney', 'liver', 'thyroid', 'percent', 'cube', 'pill', 'activity', 'beaker'])
/** Tests allowed to share a bare label on purpose (the matcher asks which one is meant). */
const SHARED_FAMILY = new Set(['glucose-fasting', 'glucose-random'])

/** LOINC check digit: the mod-10 (Luhn) algorithm over the digits before the hyphen. */
function loincCheckDigit(body: string): number {
  let sum = 0
  const digits = body.split('').reverse().map(Number)
  digits.forEach((d, i) => {
    if (i % 2 === 0) {
      const x = d * 2
      sum += x > 9 ? x - 9 : x
    } else sum += d
  })
  return (10 - (sum % 10)) % 10
}

describe('seed catalogue', () => {
  it('has unique ids and about 300 tests', () => {
    const ids = CATALOGUE.map((t) => t.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(CATALOGUE.length).toBeGreaterThanOrEqual(280)
    expect(CATALOGUE.length).toBeLessThanOrEqual(330)
    for (const id of ids) expect(id).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/)
  })

  it('uses only known icons', () => {
    for (const t of CATALOGUE) expect(ICONS.has(t.icon), `${t.id}: ${t.icon}`).toBe(true)
  })

  it('gives every quantitative test a default unit and no unit to qualitative ones', () => {
    for (const t of CATALOGUE) {
      if (t.kind === 'quantitative') expect(t.defaultUnit, t.id).toBeTruthy()
      else expect(t.defaultUnit, t.id).toBeNull()
    }
  })

  it('never puts one alias text on two tests', () => {
    const owner = new Map<string, string>()
    const clashes: string[] = []
    for (const t of CATALOGUE) {
      for (const text of [t.name, ...t.aliases.map((a) => a.text)]) {
        const key = normalizeLabel(text)
        const prev = owner.get(key)
        if (prev && prev !== t.id && !(SHARED_FAMILY.has(prev) && SHARED_FAMILY.has(t.id))) clashes.push(`"${text}": ${prev} / ${t.id}`)
        if (!prev) owner.set(key, t.id)
      }
    }
    expect(clashes).toEqual([])
  })

  it('marks a LOINC code verified exactly when one is given, with a valid check digit', () => {
    for (const t of CATALOGUE) {
      expect(t.loincVerified, t.id).toBe(t.loinc !== null)
      if (!t.loinc) continue
      expect(t.loinc, t.id).toMatch(/^\d+-\d$/)
      const [body, check] = t.loinc.split('-')
      expect(loincCheckDigit(body), `${t.id} ${t.loinc}`).toBe(Number(check))
    }
    const codes = CATALOGUE.filter((t) => t.loinc).map((t) => t.loinc)
    expect(new Set(codes).size).toBe(codes.length)
  })

  it('checks the check-digit routine against known codes', () => {
    expect(loincCheckDigit('2345')).toBe(7)
    expect(loincCheckDigit('718')).toBe(7)
    expect(loincCheckDigit('98979')).toBe(8)
  })
})
