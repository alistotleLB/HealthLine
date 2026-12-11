import { describe, expect, it } from 'vitest'
import { changeQuality, concernEdges, concernZones, edgeDistance, rateConcern, zoneStops } from '../../src/core/concern'
import type { RateResult, RefRange } from '../../src/shared/types'

const two: RefRange = { text: '30 - 400', low: 30, high: 400 }
const below: RefRange = { text: '< 130', low: null, high: 130 }
const above: RefRange = { text: '> 40', low: 40, high: null }
const exact = (value: number) => ({ value, comparator: null })
const ok = (perYear: number): RateResult => ({ status: 'ok', perYear, n: 5, months: 29 })

describe('concernEdges', () => {
  it('two-sided: both edges; lower-open: upper only; upper-open: lower only; none: none', () => {
    expect(concernEdges(two)).toEqual({ low: 30, high: 400 })
    expect(concernEdges(below)).toEqual({ low: null, high: 130 })
    expect(concernEdges(above)).toEqual({ low: 40, high: null })
    expect(concernEdges(null)).toEqual({ low: null, high: null })
  })
  it('a lower edge of 0 is not concerning; a negative one is', () => {
    expect(concernEdges({ text: '0 - 5', low: 0, high: 5 })).toEqual({ low: null, high: 5 })
    expect(concernEdges({ text: '-2 - 2', low: -2, high: 2 })).toEqual({ low: -2, high: 2 })
    expect(concernEdges({ text: '> 0', low: 0, high: null })).toEqual({ low: 0, high: null })
    const crp: RefRange = { text: '0 - 5', low: 0, high: 5 }
    expect(changeQuality(exact(1), exact(0.5), crp)).toBe('better')
    expect(rateConcern(ok(-0.5), exact(0.6), crp).concerning).toBe(false)
  })
})

describe('edgeDistance', () => {
  it('is positive inside, negative outside, to the nearest concerning edge', () => {
    expect(edgeDistance(38, two)).toBe(8)
    expect(edgeDistance(390, two)).toBe(10)
    expect(edgeDistance(20, two)).toBe(-10)
    expect(edgeDistance(410, two)).toBe(-10)
    expect(edgeDistance(118, below)).toBe(12)
    expect(edgeDistance(142, below)).toBe(-12)
    expect(edgeDistance(47, above)).toBe(7)
    expect(edgeDistance(38, above)).toBe(-2)
    expect(edgeDistance(5, null)).toBeNull()
    expect(edgeDistance(NaN, two)).toBeNull()
  })
})

describe('changeQuality', () => {
  it('worse when moving toward an edge, better when moving away', () => {
    expect(changeQuality(exact(61), exact(38), two)).toBe('worse') // Ferritin falling toward 30
    expect(changeQuality(exact(131), exact(118), below)).toBe('better') // Triglycerides falling away from 150
    expect(changeQuality(exact(49), exact(47), above)).toBe('worse') // HDL falling toward 40
    expect(changeQuality(exact(93), exact(96), { text: '70 - 99', low: 70, high: 99 })).toBe('worse')
  })
  it('in a two-sided range, crossing the middle toward the far edge is worse', () => {
    expect(changeQuality(exact(160), exact(300), two)).toBe('worse')
    expect(changeQuality(exact(300), exact(200), two)).toBe('better')
  })
  it('outside the range: back toward it is better, further out is worse', () => {
    expect(changeQuality(exact(19), exact(24), { text: '30 - 100', low: 30, high: 100 })).toBe('better')
    expect(changeQuality(exact(136), exact(142), below)).toBe('worse')
  })
  it('neutral when equal, without a range, or with a bounded value', () => {
    expect(changeQuality(exact(50), exact(50), two)).toBe('neutral')
    expect(changeQuality(exact(50), exact(60), null)).toBe('neutral')
    expect(changeQuality({ value: 0.01, comparator: '<' }, exact(0.02), { text: '< 0.04', low: null, high: 0.04 })).toBe('neutral')
    expect(changeQuality(exact(0.3), exact(0.1 + 0.2), two)).toBe('neutral') // float noise is not a change
  })
})

describe('rateConcern', () => {
  it('Ferritin falling fast toward the lower edge is concerning', () => {
    const r = rateConcern(ok(-41), exact(38), two)
    expect(r.concerning).toBe(true)
    expect(r.reason).toBe('Falling quickly toward the lower limit of the lab range (30).')
    expect(r.reason).not.toMatch(/\d{4}|year \d|by \d/) // no dates, no projection
  })
  it('LDL already above and still rising is concerning', () => {
    const r = rateConcern(ok(11), exact(142), below)
    expect(r).toEqual({ concerning: true, reason: 'Already above the lab range and still rising each year.' })
  })
  it('outside and moving back is not concerning', () => {
    expect(rateConcern(ok(-5), exact(142), below).concerning).toBe(false)
    expect(rateConcern(ok(3), exact(24), { text: '30 - 100', low: 30, high: 100 }).concerning).toBe(false)
    expect(rateConcern(ok(-8), exact(24), { text: '30 - 100', low: 30, high: 100 }).concerning).toBe(true)
  })
  it('uses 25% of the distance left as the threshold', () => {
    // 150 left to 400: 37.5 a year is the line (above the 37 floor, 10% of the width).
    expect(rateConcern(ok(37.5), exact(250), two).concerning).toBe(true)
    expect(rateConcern(ok(37.4), exact(250), two).concerning).toBe(false)
  })
  it('moving toward an open side is never concerning', () => {
    expect(rateConcern(ok(-12), exact(118), below).concerning).toBe(false)
    expect(rateConcern(ok(5), exact(47), above).concerning).toBe(false)
  })
  it('ignores rates below 10% of the range width, or 5% of a one-sided edge (lab noise near an edge)', () => {
    const hb: RefRange = { text: '13.5 - 17.5', low: 13.5, high: 17.5 }
    expect(rateConcern(ok(-0.2), exact(13.9), hb).concerning).toBe(false)
    expect(rateConcern(ok(-0.4), exact(13.9), hb).concerning).toBe(true)
    expect(rateConcern(ok(5), exact(142), below).concerning).toBe(false) // under 5% of 130
  })
  it('needs a real trend, an exact value and a range', () => {
    expect(rateConcern({ status: 'too_thin', n: 3, months: 12 }, exact(38), two).concerning).toBe(false)
    expect(rateConcern(ok(-41), { value: 38, comparator: '<' }, two).concerning).toBe(false)
    expect(rateConcern(ok(-41), exact(38), null).concerning).toBe(false)
    expect(rateConcern(ok(-41), null, two).concerning).toBe(false)
    expect(rateConcern(ok(0), exact(38), two).concerning).toBe(false)
  })
})

describe('zones', () => {
  it('two-sided: red beyond both edges, gradual over 20% of the range width inside each', () => {
    const z = concernZones({ text: '100 - 200', low: 100, high: 200 }, 80, 220)!
    expect(z).toEqual({ low: 100, high: 200, lowFade: 20, highFade: 20 })
    const s = zoneStops(z, 80, 220)
    const at = (x: number): number => (x - 80) / 140
    expect(s.map((p) => p.tone)).toEqual(['out', 'out', 'near', 'ok', 'ok', 'near', 'out', 'out'])
    expect(s[1].at).toBeCloseTo(at(100))
    expect(s[2].at).toBeCloseTo(at(110))
    expect(s[3].at).toBeCloseTo(at(120))
    expect(s[4].at).toBeCloseTo(at(180))
    expect(s[6].at).toBeCloseTo(at(200))
    expect(s[7].at).toBe(1)
  })
  it('lower-open: the low side is never red; fade over 20% of the edge-to-scale-start distance', () => {
    const z = concernZones(below, 0, 160)!
    expect(z.low).toBeNull()
    expect(z.highFade).toBeCloseTo(26)
    const s = zoneStops(z, 0, 160)
    expect(s[0]).toEqual({ at: 0, tone: 'ok' })
    expect(s.filter((p) => p.tone === 'out').every((p) => p.at >= 130 / 160 - 1e-9)).toBe(true)
  })
  it('upper-open: the high side is never red', () => {
    const z = concernZones(above, 30, 60)!
    expect(z.high).toBeNull()
    expect(z.lowFade).toBeCloseTo(4)
    const s = zoneStops(z, 30, 60)
    expect(s[s.length - 1]).toEqual({ at: 1, tone: 'ok' })
    expect(s.filter((p) => p.tone === 'out').every((p) => p.at <= 10 / 30 + 1e-9)).toBe(true)
  })
  it('no range: no zones; offsets never decrease even when edges sit off the scale', () => {
    expect(concernZones(null, 0, 1)).toBeNull()
    const s = zoneStops(concernZones(two, 0, 1000)!, 100, 200)
    for (let i = 1; i < s.length; i++) expect(s[i].at).toBeGreaterThanOrEqual(s[i - 1].at)
    expect(s.every((p) => p.at >= 0 && p.at <= 1)).toBe(true)
  })
})
