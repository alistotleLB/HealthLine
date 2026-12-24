import { describe, expect, it } from 'vitest'
import { BIO_VARIATION, changeLimits, changeVerdict, judgeUnit } from '../../src/core/variation'
import { baselineOf, unusualAgainst } from '../../src/core/unusual'

describe('change limits (log-normal RCV, Fokkema 2006, typical imprecision 0.5 x CVI)', () => {
  it('ferritin: CVI 12.9 gives about +48.8% / -32.8%', () => {
    const l = changeLimits('ferritin')!
    expect(l.cva).toBeCloseTo(6.45, 5)
    expect(l.upPct).toBeCloseTo(48.84, 1)
    expect(l.downPct).toBeCloseTo(-32.81, 1)
  })
  it('limits are asymmetric and multiply back to 1', () => {
    const l = changeLimits('crp')!
    expect((1 + l.upPct / 100) * (1 + l.downPct / 100)).toBeCloseTo(1, 10)
    expect(l.upPct).toBeGreaterThan(-l.downPct)
  })
  it('HbA1c is always judged in %, with the NGSP CVI (audit A15)', () => {
    expect(changeLimits('hba1c')!.cvi).toBe(1.2)
    expect(judgeUnit('hba1c', 'mmol/mol')).toBe('%')
    expect(judgeUnit('ferritin', 'ug/L')).toBe('ug/L')
    expect(changeVerdict('hba1c', '%', 5, 5.18)).toMatchObject({ beyond: false })
    expect(changeVerdict('hba1c', 'mmol/mol', 31.15, 33.12)).toMatchObject({ beyond: false }) // +6.3%, the same change
    expect(changeVerdict('hba1c', 'mmol/mol', 31, 35)).toMatchObject({ beyond: true })
  })
  it('no verdict for a test without published variation', () => {
    expect(changeLimits('nt-probnp')).toBeNull()
    expect(changeVerdict('nt-probnp', 'pg/mL', 100, 300)).toBeNull()
  })
  it('verdicts', () => {
    expect(changeVerdict('ferritin', 'ug/L', 45, 61)).toMatchObject({ beyond: false, direction: 'up' }) // +35.6%
    expect(changeVerdict('ferritin', 'ug/L', 45, 70)).toMatchObject({ beyond: true, direction: 'up' }) // +55.6%
    expect(changeVerdict('ferritin', 'ug/L', 61, 28)).toMatchObject({ beyond: true, direction: 'down' }) // -54%
    expect(changeVerdict('sodium', 'mmol/L', 139, 141)).toMatchObject({ beyond: false }) // +1.44%; CVI 0.5 gives a limit of +1.56%
    expect(changeVerdict('sodium', 'mmol/L', 139, 142)).toMatchObject({ beyond: true }) // +2.16%
    expect(changeVerdict('ferritin', 'ug/L', 0, 10)).toBeNull()
  })
  it('every value is a plausible percentage with its EFLM name', () => {
    for (const [id, bv] of Object.entries(BIO_VARIATION)) {
      expect(bv.cvi, id).toBeGreaterThan(0)
      expect(bv.cvi, id).toBeLessThan(60)
      expect(bv.measurand.length, id).toBeGreaterThan(1)
    }
  })
})

describe('unusual results against own history', () => {
  it('flags a likely decimal slip', () => {
    expect(unusualAgainst(0.8, [0.07, 0.08, 0.09, 0.08])).toMatchObject({ kind: 'decimal', n: 4 })
    expect(unusualAgainst(9.4, [94, 90, 101])).toMatchObject({ kind: 'decimal' })
  })
  it('flags a far-off value but not a modest move', () => {
    expect(unusualAgainst(300, [90, 95, 100, 92])).toMatchObject({ kind: 'outlier' })
    expect(unusualAgainst(110, [90, 95, 100, 92])).toBeNull()
  })
  it('a tight series does not flag lab noise', () => {
    expect(unusualAgainst(141, [140, 140, 140, 140])).toBeNull()
  })
  it('says nothing with fewer than 3 other results', () => {
    expect(unusualAgainst(0.8, [0.08, 0.08])).toBeNull()
  })
  it('baseline is the earliest exact result', () => {
    const b = baselineOf([
      { date: '2025-05-04', value: 5, exact: true },
      { date: '2025-02-14', value: 4, exact: false },
      { date: '2025-11-14', value: 6, exact: true }
    ])
    expect(b?.date).toBe('2025-05-04')
  })
})
