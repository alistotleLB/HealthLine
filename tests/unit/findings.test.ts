import { describe, expect, it } from 'vitest'
import { findAll, findingsFor, type Series, type SeriesPoint } from '../../src/core/findings'
import type { RangeStatus } from '../../src/shared/types'

function pts(rows: [string, number, RangeStatus, number?][]): SeriesPoint[] {
  return rows.map(([date, value, status, segment], i) => ({ id: `r${i + 1}`, reportId: `rep${i + 1}`, date, value, comparator: null, status, segment: segment ?? 0 }))
}

const series = (testId: string, unit: string, points: SeriesPoint[], variationId = testId): Series => ({ testId, variationId, unit, points })

describe('findings: repeated out of range', () => {
  it('finds three highs in a row up to the latest', () => {
    const f = findingsFor(
      series('ldl', 'mg/dL', pts([
        ['2024-06-18', 118, 'normal'],
        ['2025-03-06', 131, 'high'],
        ['2026-05-12', 136, 'high'],
        ['2026-11-28', 142, 'high']
      ]))
    )
    const r = f.find((x) => x.kind === 'repeated_out_of_range')!
    expect(r.direction).toBe('high')
    expect(r.resultIds).toEqual(['r2', 'r3', 'r4'])
    expect(r.outOfRange).toEqual({ count: 3, inARowToLatest: 3, total: 4, latest: 'high', newerNotCounted: false })
    expect(r.n).toBe(3)
    expect(r.months).toBe(20)
  })

  it('says when the latest is back in range and cites it', () => {
    const f = findingsFor(series('vitd', 'ng/mL', pts([
      ['2025-01-10', 19, 'low'],
      ['2025-11-20', 24, 'low'],
      ['2026-11-28', 34, 'normal']
    ])))
    const r = f.find((x) => x.kind === 'repeated_out_of_range')!
    expect(r.outOfRange).toMatchObject({ inARowToLatest: 0, latest: 'normal' })
    expect(r.resultIds).toEqual(['r1', 'r2', 'r3'])
  })

  it('needs two on the same side; unknown statuses are ignored', () => {
    const f = findingsFor(series('x', 'U/L', pts([
      ['2025-01-01', 50, 'high'],
      ['2025-06-01', 5, 'low'],
      ['2026-01-01', 20, 'unknown']
    ])))
    expect(f.filter((x) => x.kind === 'repeated_out_of_range')).toHaveLength(0)
  })
})

describe('findings: sustained change', () => {
  const ferritin = pts([
    ['2024-06-18', 126, 'normal'],
    ['2025-03-06', 112, 'normal'],
    ['2025-11-20', 84, 'normal'],
    ['2026-05-12', 61, 'normal'],
    ['2026-11-28', 38, 'normal']
  ])

  it('finds a fall at every test, still inside the range', () => {
    const f = findingsFor(series('ferritin', 'ng/mL', ferritin))
    const s = f.find((x) => x.kind === 'sustained_change')!
    expect(s.direction).toBe('falling')
    expect(s.allInRange).toBe(true)
    expect(s.n).toBe(5)
    expect(s.months).toBe(29)
    expect(s.from).toEqual({ id: 'r1', value: 126 })
    expect(s.to).toEqual({ id: 'r5', value: 38 })
    // A sustained change replaces the baseline shift for the same test.
    expect(f.some((x) => x.kind === 'baseline_shift')).toBe(false)
  })

  it('needs four exact results over at least 12 months, all the same way', () => {
    expect(findingsFor(series('ferritin', 'ng/mL', ferritin.slice(0, 3))).some((x) => x.kind === 'sustained_change')).toBe(false)
    const mixed = pts([
      ['2024-01-01', 100, 'normal'],
      ['2024-07-01', 90, 'normal'],
      ['2025-01-01', 95, 'normal'],
      ['2025-07-01', 60, 'normal']
    ])
    expect(findingsFor(series('ferritin', 'ng/mL', mixed)).some((x) => x.kind === 'sustained_change')).toBe(false)
    const short = pts([
      ['2025-01-01', 100, 'normal'],
      ['2025-03-01', 90, 'normal'],
      ['2025-05-01', 80, 'normal'],
      ['2025-07-01', 60, 'normal']
    ])
    expect(findingsFor(series('ferritin', 'ng/mL', short)).some((x) => x.kind === 'sustained_change')).toBe(false)
  })

  it('ignores steady drift smaller than usual variation', () => {
    // Sodium varies very little day to day, but 139 -> 138.6 is still within it.
    const tiny = pts([
      ['2024-01-01', 139.0, 'normal'],
      ['2024-07-01', 138.9, 'normal'],
      ['2025-01-01', 138.8, 'normal'],
      ['2025-07-01', 138.6, 'normal']
    ])
    expect(findingsFor(series('sodium', 'mmol/L', tiny)).some((x) => x.kind === 'sustained_change')).toBe(false)
  })

  it('uses only the last segment after a method change', () => {
    const p = pts([
      ['2023-01-01', 200, 'normal', 0],
      ['2024-01-01', 126, 'normal', 1],
      ['2024-07-01', 112, 'normal', 1],
      ['2025-01-01', 84, 'normal', 1],
      ['2025-07-01', 61, 'normal', 1]
    ])
    const s = findingsFor(series('ferritin', 'ng/mL', p)).find((x) => x.kind === 'sustained_change')!
    expect(s.resultIds).toEqual(['r2', 'r3', 'r4', 'r5'])
  })

  it('leaves bounded values out of the change', () => {
    const p = pts([
      ['2024-01-01', 126, 'normal'],
      ['2024-07-01', 112, 'normal'],
      ['2025-01-01', 84, 'normal'],
      ['2025-07-01', 61, 'normal']
    ])
    p.push({ id: 'b', reportId: 'repb', date: '2026-01-01', value: 400, comparator: '>', status: 'normal', segment: 0 })
    const s = findingsFor(series('ferritin', 'ng/mL', p)).find((x) => x.kind === 'sustained_change')!
    expect(s.resultIds).not.toContain('b')
  })
})

describe('findings: baseline shift and one unusual result', () => {
  it('finds a shift from your first result inside the range when it is beyond usual variation', () => {
    const f = findingsFor(series('ferritin', 'ng/mL', pts([
      ['2024-01-01', 150, 'normal'],
      ['2025-01-01', 160, 'normal'],
      ['2026-01-01', 60, 'normal']
    ])))
    const b = f.find((x) => x.kind === 'baseline_shift')!
    expect(b.direction).toBe('falling')
    expect(b.resultIds).toEqual(['r1', 'r3'])
    expect(b.n).toBe(3)
    expect(b.months).toBe(24)
  })

  it('gives no baseline shift for a test without published variation', () => {
    const f = findingsFor(series('own-zzz', 'U/L', pts([
      ['2024-01-01', 150, 'normal'],
      ['2026-01-01', 60, 'normal']
    ])))
    expect(f).toHaveLength(0)
  })

  it('finds one unusual result after earlier in-range ones', () => {
    const f = findingsFor(series('alt', 'U/L', pts([
      ['2024-06-18', 28, 'normal'],
      ['2025-03-06', 31, 'normal'],
      ['2025-11-20', 29, 'normal'],
      ['2026-05-12', 30, 'normal'],
      ['2026-11-28', 58, 'high']
    ])))
    const u = f.find((x) => x.kind === 'single_unusual')!
    expect(u.direction).toBe('high')
    expect(u.earlierInRange).toBe(4)
    expect(u.to).toEqual({ id: 'r5', value: 58 })
  })

  it('orders current repeated out-of-range first', () => {
    const all = findAll([
      series('alt', 'U/L', pts([
        ['2024-06-18', 28, 'normal'],
        ['2025-03-06', 31, 'normal'],
        ['2026-11-28', 58, 'high']
      ])),
      series('ldl', 'mg/dL', pts([
        ['2025-03-06', 131, 'high'],
        ['2026-11-28', 142, 'high']
      ]))
    ])
    expect(all.map((f) => f.kind)).toEqual(['repeated_out_of_range', 'single_unusual'])
    expect(new Set(all.map((f) => f.key)).size).toBe(all.length)
  })
})
