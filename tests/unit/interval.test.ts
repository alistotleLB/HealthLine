import { describe, expect, it } from 'vitest'
import { intervalOf, intervalStatus, isPerFieldUnit, readInterval } from '../../src/core/interval'
import { intervalRulerGeometry } from '../../src/core/ruler'

const ref = (low: number | null, high: number | null, text = `${low ?? ''} - ${high ?? ''}`) => ({ text, low, high })

describe('readInterval', () => {
  it('reads two plain numbers, lower first', () => {
    expect(readInterval('0 - 2')).toEqual({ low: 0, high: 2 })
    expect(readInterval('2–4')).toEqual({ low: 2, high: 4 })
    expect(readInterval('10 - 20')).toEqual({ low: 10, high: 20 })
  })
  it('refuses anything else', () => {
    for (const t of ['2', '< 2', '2 - 0', '2 - 2', '0,5 - 1', 'Few', '1 - 2 - 3', '-1 - 2', '']) expect(readInterval(t), t).toBeNull()
  })
})

describe('isPerFieldUnit', () => {
  it('knows counts per microscope field', () => {
    for (const u of ['/HPF', '/ HPF', '/hpf', '/LPF', '/[HPF]', 'per HPF', '/champ']) expect(isPerFieldUnit(u), u).toBe(true)
    for (const u of ['mg/dL', '%', '/uL', 'HPF', null, '']) expect(isPerFieldUnit(u), String(u)).toBe(false)
  })
})

describe('intervalOf', () => {
  it('reads only word results with a per-field unit', () => {
    expect(intervalOf({ value: null, qualitative: '0 - 2', unit: '/ HPF' })).toEqual({ low: 0, high: 2 })
    expect(intervalOf({ value: null, qualitative: '10 - 15', unit: 'mg/dL' })).toBeNull()
    expect(intervalOf({ value: null, qualitative: 'Few', unit: '/HPF' })).toBeNull()
    expect(intervalOf({ value: 2, qualitative: null, unit: '/HPF' })).toBeNull()
  })
})

describe('intervalStatus', () => {
  it('is in range only when both ends are inside', () => {
    expect(intervalStatus({ low: 0, high: 2 }, ref(0, 3))).toEqual({ status: 'normal', partly: null })
    expect(intervalStatus({ low: 0, high: 3 }, ref(0, 3))).toEqual({ status: 'normal', partly: null })
  })
  it('is high or low when both ends are beyond the same edge', () => {
    expect(intervalStatus({ low: 4, high: 6 }, ref(0, 3))).toEqual({ status: 'high', partly: null })
    expect(intervalStatus({ low: 1, high: 2 }, ref(5, 10))).toEqual({ status: 'low', partly: null })
  })
  it('says partly above or below when it crosses an edge, and never in range', () => {
    expect(intervalStatus({ low: 2, high: 4 }, ref(0, 3))).toEqual({ status: 'unknown', partly: 'above' })
    expect(intervalStatus({ low: 3, high: 6 }, ref(5, 10))).toEqual({ status: 'unknown', partly: 'below' })
  })
  it('honours a strict printed limit ("< 3")', () => {
    expect(intervalStatus({ low: 0, high: 3 }, ref(null, 3, '< 3'))).toEqual({ status: 'unknown', partly: 'above' })
    expect(intervalStatus({ low: 3, high: 5 }, ref(null, 3, '< 3'))).toEqual({ status: 'high', partly: null })
  })
  it('has no verdict without a range', () => {
    expect(intervalStatus({ low: 0, high: 2 }, null)).toEqual({ status: 'unknown', partly: null })
  })
})

describe('intervalRulerGeometry', () => {
  it('spans both ends and says so in words', () => {
    const g = intervalRulerGeometry({ low: 2, high: 4, unit: '/HPF', ref: ref(0, 3), status: 'unknown', partly: 'above' })
    expect(g.marker.kind).toBe('span')
    expect(g.marker.end!).toBeGreaterThan(g.marker.pos)
    expect(g.label).toBe('between 2 and 4 /HPF, partly above the lab range 0 to 3')
  })
})
