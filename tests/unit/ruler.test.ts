import { describe, expect, it } from 'vitest'
import { MIN_OUT_SHARE, rulerGeometry, rulerScale } from '../../src/core/ruler'
import type { RulerGeometry } from '../../src/core/ruler'

/** Share of the track that is solid red below the lower edge and above the upper edge. */
function redShares(g: RulerGeometry): { below: number; above: number } {
  const s = g.stops!
  const below = s[0].tone === 'out' ? s[1].at : 0
  const above = s[s.length - 1].tone === 'out' ? 1 - s[s.length - 2].at : 0
  return { below, above }
}

describe('rulerGeometry', () => {
  it('closed range with a normal value: padding widened so each edge has 10% red beyond it', () => {
    const g = rulerGeometry({ value: 38, comparator: null, unit: 'ng/mL', ref: { text: '30 - 400', low: 30, high: 400 }, status: 'normal' })
    // 10% padding would leave 37/444 = 8.3% beyond each edge; both sides widen to 46.25 = 0.1 x 370 / 0.8.
    expect(g.min).toBeCloseTo(-16.25)
    expect(g.max).toBeCloseTo(446.25)
    expect(g.band!.start).toBeCloseTo(0.1)
    expect(g.band!.end).toBeCloseTo(0.9)
    expect(g.marker).toEqual({ pos: expect.closeTo(54.25 / 462.5, 6), kind: 'point' })
    expect(g.edges).toEqual([expect.closeTo(0.1, 6), expect.closeTo(0.9, 6)])
    expect(redShares(g).below).toBeCloseTo(0.1)
    expect(redShares(g).above).toBeCloseTo(0.1)
    expect(g.status).toBe('normal')
    expect(g.label).toBe('38 ng/mL, inside the lab range 30 to 400')
  })

  it('includes other values in the scale and keeps plain 10% padding when the edges already have room', () => {
    const g = rulerGeometry({ value: 5, comparator: null, unit: 'x', ref: { text: '4 - 6', low: 4, high: 6 }, status: 'normal', otherValues: [10] })
    // points 4..10, span 6, pad 0.6; 6 has 4.6 of 7.2 beyond it, but 4 needs 10%: min = (4 - 0.1 x 10.6) / 0.9
    expect(g.max).toBeCloseTo(10.6)
    expect(g.min).toBeCloseTo((4 - 1.06) / 0.9)
    expect(redShares(g).below).toBeCloseTo(0.1)
  })

  it('a far-out value keeps its own 10% padding', () => {
    const s = rulerScale([2, 20], { text: '4 - 6', low: 4, high: 6 })
    expect(s.min).toBeCloseTo(0.2)
    expect(s.max).toBeCloseTo(21.8)
  })

  it('high value: solid red from the upper edge to the end of the track, marker inside it', () => {
    const g = rulerGeometry({ value: 6, comparator: null, unit: 'mmol/L', ref: { text: '3.5 - 5.0', low: 3.5, high: 5 }, status: 'high' })
    const pos = (x: number): number => (x - g.min) / (g.max - g.min)
    const s = g.stops!
    expect(s[s.length - 2]).toEqual({ at: expect.closeTo(pos(5), 6), tone: 'out' })
    expect(g.marker.pos).toBeGreaterThan(pos(5))
    expect(g.marker.pos).toBeCloseTo(pos(6))
    expect(g.label).toBe('6 mmol/L, above the lab range 3.5 to 5')
  })

  it('low value: sits in the solid red below the lower edge', () => {
    const g = rulerGeometry({ value: 3, comparator: null, unit: 'mmol/L', ref: { text: '3.5 - 5.0', low: 3.5, high: 5 }, status: 'low' })
    expect(g.stops![1]).toEqual({ at: expect.closeTo(g.band!.start, 6), tone: 'out' })
    expect(g.marker.pos).toBeLessThan(g.band!.start)
    expect(g.label).toBe('3 mmol/L, below the lab range 3.5 to 5')
  })

  it('lower-open range starts the band at the track start and the scale at 0', () => {
    const g = rulerGeometry({ value: 142, comparator: null, unit: 'mg/dL', ref: { text: '< 130', low: null, high: 130 }, status: 'high' })
    expect(g.min).toBe(0)
    expect(g.band!.start).toBe(0)
    expect(g.band!.end).toBeCloseTo(130 / g.max)
    expect(g.edges).toEqual([expect.closeTo(130 / g.max, 6)])
    expect(g.stops![0]).toEqual({ at: 0, tone: 'ok' }) // the open low side is never red
    expect(g.label).toBe('142 mg/dL, above the lab range of below 130')
    // Padding comes from the drawn span 0..142, so the value is not jammed against the end.
    expect(g.max).toBeCloseTo(142 * 1.1)
    expect(g.marker.pos).toBeCloseTo(1 / 1.1)
    expect(redShares(g).above).toBeGreaterThanOrEqual(MIN_OUT_SHARE - 1e-9)
  })

  it('lower-open range with a negative value keeps padding below', () => {
    const g = rulerGeometry({ value: -2, comparator: null, unit: 'mmol/L', ref: { text: '< 2', low: null, high: 2 }, status: 'normal' })
    expect(g.min).toBeCloseTo(-2.4)
    expect(g.band!.start).toBe(0)
  })

  it('upper-open range runs the band to the track end', () => {
    const g = rulerGeometry({ value: 38, comparator: null, unit: 'mg/dL', ref: { text: '> 40', low: 40, high: null }, status: 'low' })
    expect(g.band!.end).toBe(1)
    expect(g.band!.start).toBeGreaterThan(g.marker.pos)
    expect(g.stops![g.stops!.length - 1]).toEqual({ at: 1, tone: 'ok' }) // the open high side is never red
    expect(redShares(g).below).toBeGreaterThanOrEqual(MIN_OUT_SHARE - 1e-9)
    expect(g.label).toBe('38 mg/dL, below the lab range of above 40')
  })

  it('bounded "<" value is a left bracket', () => {
    const g = rulerGeometry({ value: 0.01, comparator: '<', unit: 'ng/mL', ref: { text: '0.05 - 1', low: 0.05, high: 1 }, status: 'low' })
    expect(g.marker.kind).toBe('bracket-left')
    expect(g.label).toBe('less than 0.01 ng/mL, below the lab range 0.05 to 1')
    expect(redShares(g).below).toBeGreaterThanOrEqual(MIN_OUT_SHARE - 1e-9)
  })

  it('bounded markers for every comparator', () => {
    const base = { value: 5, unit: 'u', ref: null, status: 'unknown' as const }
    expect(rulerGeometry({ ...base, comparator: '<=' }).marker.kind).toBe('bracket-left')
    expect(rulerGeometry({ ...base, comparator: '>' }).marker.kind).toBe('bracket-right')
    expect(rulerGeometry({ ...base, comparator: '>=' }).marker.kind).toBe('bracket-right')
    expect(rulerGeometry({ ...base, comparator: '>' }).label).toBe('more than 5 u, no lab range given')
  })

  it('no range: no band, no alarm, marker in the middle', () => {
    const g = rulerGeometry({ value: 7, comparator: null, unit: '', ref: null, status: 'unknown' })
    expect(g.band).toBeNull()
    expect(g.stops).toBeNull()
    expect(g.edges).toEqual([])
    expect(g.marker.pos).toBeCloseTo(0.5)
    expect(g.label).toBe('7, no lab range given')
  })

  it('the red edges show whatever the status, even when the position is unclear', () => {
    const g = rulerGeometry({ value: 5, comparator: '<', unit: 'mg/L', ref: { text: '3 - 10', low: 3, high: 10 }, status: 'unknown' })
    expect(redShares(g).below).toBeGreaterThanOrEqual(MIN_OUT_SHARE - 1e-9)
    expect(redShares(g).above).toBeGreaterThanOrEqual(MIN_OUT_SHARE - 1e-9)
    expect(g.label).toBe('less than 5 mg/L, position against the lab range 3 to 10 is unclear')
  })

  it('all positions stay within 0..1', () => {
    const g = rulerGeometry({ value: 1e6, comparator: null, unit: 'x', ref: { text: '< 1', low: null, high: 1 }, status: 'high' })
    for (const p of [g.band!.start, g.band!.end, ...g.stops!.map((x) => x.at), ...g.edges, g.marker.pos]) {
      expect(p).toBeGreaterThanOrEqual(0)
      expect(p).toBeLessThanOrEqual(1)
    }
  })

  it('every row with a range shows red beyond each concerning edge, flagged or not', () => {
    const cases: [number, string][] = [
      [38, '30 - 400'], [13.9, '13.5 - 17.5'], [142, '< 130'], [47, '> 40'], [118, '< 150'], [96, '70 - 99'],
      [5.6, '< 5.7'], [2.1, '0.40 - 4.00'], [24, '30 - 100'], [0.98, '0.70 - 1.30'], [31, '< 41'], [1e6, '< 1'], [-5, '> 0']
    ]
    for (const [value, text] of cases) {
      const m = /^([\d.]+) - ([\d.]+)$/.exec(text)
      const ref = m ? { text, low: Number(m[1]), high: Number(m[2]) } : text.startsWith('<') ? { text, low: null, high: Number(text.slice(2)) } : { text, low: Number(text.slice(2)), high: null }
      const g = rulerGeometry({ value, comparator: null, unit: 'u', ref, status: 'normal' })
      const r = redShares(g)
      if (ref.low !== null) expect(r.below).toBeGreaterThanOrEqual(MIN_OUT_SHARE - 1e-9)
      if (ref.high !== null) expect(r.above).toBeGreaterThanOrEqual(MIN_OUT_SHARE - 1e-9)
      for (let i = 1; i < g.stops!.length; i++) expect(g.stops![i].at).toBeGreaterThanOrEqual(g.stops![i - 1].at)
    }
  })
})
