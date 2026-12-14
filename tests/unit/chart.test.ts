import { describe, expect, it } from 'vitest'
import { bracketPath, CHART_MIN_OUT_SHARE, chartScale, lineRuns, niceStep, tickText, trendMarkerKind, trendZoneStops } from '../../src/core/chart'

describe('niceStep', () => {
  it('picks a 1-2-2.5-5 step with at most six gridlines', () => {
    expect(niceStep(0, 10)).toBe(2)
    expect(niceStep(30, 130)).toBe(25)
    expect(niceStep(0.7, 1.3)).toBe(0.2)
  })
  it('never loops on non-finite bounds or a zero or negative span', () => {
    for (const [lo, hi] of [
      [0, Infinity],
      [-Infinity, 5],
      [NaN, 1],
      [5, 5],
      [6, 5],
      [0, 0],
      [-Number.MAX_VALUE, Number.MAX_VALUE],
      [0, Number.MIN_VALUE]
    ]) {
      const s = niceStep(lo, hi)
      expect(Number.isFinite(s) && s > 0).toBe(true)
    }
  })
})

describe('chartScale', () => {
  it('covers values and range with finite ticks', () => {
    const s = chartScale([38, 61, 84], 30, 400)
    expect(s.y0).toBeLessThanOrEqual(30)
    expect(s.y1).toBeGreaterThanOrEqual(400)
    expect(s.ticks.length).toBeLessThanOrEqual(6)
    expect(s.ticks[0]).toBe(s.y0)
  })
  it('ignores non-finite values (an eGFR of Infinity) and stays safe for one or no value', () => {
    const s = chartScale([90, Infinity, NaN, 95])
    expect(s.ticks.every(Number.isFinite)).toBe(true)
    expect(s.y1).toBeGreaterThan(s.y0)
    for (const vals of [[], [Infinity], [0], [42]]) {
      const t = chartScale(vals)
      expect(t.y1).toBeGreaterThan(t.y0)
      expect(t.ticks.length).toBeGreaterThan(1)
      expect(t.ticks.every(Number.isFinite)).toBe(true)
    }
  })
  it('a huge offset with a tiny span still ends', () => {
    const s = chartScale([1e17, 1e17 + 16])
    expect(s.ticks.length).toBeLessThanOrEqual(25)
  })
})

describe('bounded points on the trend chart', () => {
  it('the line breaks around a bounded point and never joins it', () => {
    const c = (comparator: '<' | '>' | null) => ({ comparator })
    expect(lineRuns([c(null), c(null), c('<'), c(null), c(null), c(null)])).toEqual([[0, 1], [3, 4, 5]])
    expect(lineRuns([c(null), c('<'), c(null)])).toEqual([])
    expect(lineRuns([c('>'), c('<')])).toEqual([])
    expect(lineRuns([c(null), c(null)])).toEqual([[0, 1]])
  })
  it('a bounded point is a bracket opening toward its possible values, never a circle', () => {
    expect(trendMarkerKind(null)).toBe('point')
    expect(trendMarkerKind('<')).toBe('bracket-down')
    expect(trendMarkerKind('<=')).toBe('bracket-down')
    expect(trendMarkerKind('>')).toBe('bracket-up')
    expect(trendMarkerKind('>=')).toBe('bracket-up')
    // SVG y grows downward: "<" arms reach below the bar (lower values), ">" above.
    expect(bracketPath('bracket-down', 50, 100)).toBe('M43 105 V100 H57 V105')
    expect(bracketPath('bracket-up', 50, 100)).toBe('M43 95 V100 H57 V95')
  })
})

describe('chart zones (N-010)', () => {
  it('the axis leaves some red beyond each concerning edge', () => {
    for (const [vals, lo, hi] of [
      [[38, 61, 84, 112, 126], 30, 400],
      [[118, 133, 136, 142], null, 130],
      [[52, 50, 49, 47], 40, null],
      [[90, 92, 91, 93, 96], 70, 99],
      [[0.92, 0.94, 0.96, 0.95, 0.98], 0.7, 1.3],
      [[1.9, 2.2, 2.05, 2.34, 2.1], 0.4, 4]
    ] as [number[], number | null, number | null][]) {
      const s = chartScale(vals, lo, hi)
      const span = s.y1 - s.y0
      if (hi !== null) expect((s.y1 - hi) / span).toBeGreaterThanOrEqual(CHART_MIN_OUT_SHARE)
      if (lo !== null) expect((lo - s.y0) / span).toBeGreaterThanOrEqual(CHART_MIN_OUT_SHARE)
      expect(s.ticks[0]).toBeCloseTo(s.y0)
      expect(s.ticks[s.ticks.length - 1]).toBeCloseTo(s.y1)
    }
  })
  it('never goes below zero for non-negative values', () => {
    const s = chartScale([0.06, 0.08], 0.05, 1)
    expect(s.y0).toBe(0)
  })
  it('trend zones: red beyond the edges, green mid-range, none without a range', () => {
    const z = trendZoneStops({ text: '30 - 400', low: 30, high: 400 }, [38, 61, 84], 0, 500)!
    expect(z[0]).toEqual({ at: 0, tone: 'out' })
    expect(z[1].at).toBeCloseTo(30 / 500)
    expect(z[z.length - 2]).toEqual({ at: expect.closeTo(400 / 500, 6), tone: 'out' })
    expect(z.some((p) => p.tone === 'near')).toBe(true)
    expect(trendZoneStops(null, [1, 2], 0, 3)).toBeNull()
    const open = trendZoneStops({ text: '< 130', low: null, high: 130 }, [118, 142], 100, 160)!
    expect(open[0]).toEqual({ at: 0, tone: 'ok' })
  })
})

describe('axis labels (audit A10)', () => {
  it('shows a gridline at its own value, never rounded to another number', () => {
    expect([0, 2.5, 5, 7.5, 10].map((v) => tickText(v, 2.5))).toEqual(['0.0', '2.5', '5.0', '7.5', '10.0'])
    expect([0, 0.25, 0.5].map((v) => tickText(v, 0.25))).toEqual(['0.00', '0.25', '0.50'])
    expect(tickText(20, 10)).toBe('20')
    expect(tickText(0.4, 0.2)).toBe('0.4')
    expect(tickText(-5, 5)).toBe('−5')
  })
})

describe('tickText with a very small step (Codex review of 1.1.0)', () => {
  it('shows enough decimals to tell the labels apart', () => {
    expect([0.00001, 0.00002].map((v) => tickText(v, 0.00001))).toEqual(['0.00001', '0.00002'])
  })
})
