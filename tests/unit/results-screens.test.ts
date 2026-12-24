// Small decisions of the results screens, moved out of React so they can be tested (audit A46, A52, A65, A66).
import { describe, expect, it } from 'vitest'
import { reportsInARow } from '../../src/renderer/src/lib/format'
import { latestIsStale, markLatestStale } from '../../src/renderer/src/lib/latestStale'
import { PdfSlot, visitCanSave } from '../../src/renderer/src/lib/visitPreview'
import type { VisitSelection } from '../../src/shared/types'

const sel = (from: string): VisitSelection => ({ from, to: '2026-12-20', findings: [], tests: ['hdl'], medicines: [], questions: [] })

describe('Latest after a change made on History (A52)', () => {
  it('reloads once', () => {
    expect(latestIsStale()).toBe(false)
    markLatestStale()
    expect(latestIsStale()).toBe(true)
    expect(latestIsStale()).toBe(false)
  })
})

describe('"in a row" counts reports, not rows (A46)', () => {
  const p = (collectedAt: string, status: 'high' | 'normal') => ({ collectedAt, labName: 'Lab', status })
  it('two high rows of one report are one report', () => {
    expect(reportsInARow([p('2025-01-01', 'normal'), p('2026-01-01', 'high'), p('2026-01-01', 'high')], 'high')).toBe(1)
    expect(reportsInARow([p('2025-01-01', 'high'), p('2026-01-01', 'high'), p('2026-01-01', 'high')], 'high')).toBe(2)
  })
})

describe('Save on the visit report (A65)', () => {
  it('only when the preview was made from the ticks on screen', () => {
    const a = sel('2025-01-01')
    const ready = { state: 'ready' as const, of: a }
    expect(visitCanSave(ready, a, false, false)).toBe(true)
    expect(visitCanSave(ready, sel('2025-01-01'), false, false)).toBe(false) // changed since, preview not started yet
    expect(visitCanSave({ state: 'making', of: a }, a, false, false)).toBe(false)
    expect(visitCanSave({ state: 'error', of: a }, a, false, false)).toBe(false)
    expect(visitCanSave(ready, a, true, false)).toBe(false) // nothing ticked
    expect(visitCanSave(ready, a, false, true)).toBe(false) // saving
  })
})

describe('the open preview PDF (A66)', () => {
  const doc = (log: string[], name: string) => ({ loadingTask: { destroy: async () => void log.push(name) } })
  it('closes the one it replaces, one that is too late, and the last one on leaving', () => {
    const log: string[] = []
    const slot = new PdfSlot()
    const first = slot.start()
    expect(slot.show(first, doc(log, 'a'))).toBe(true)
    const old = slot.start()
    const now = slot.start()
    expect(slot.show(old, doc(log, 'late'))).toBe(false)
    expect(slot.show(now, doc(log, 'b'))).toBe(true)
    expect(log).toEqual(['late', 'a'])
    const after = slot.start()
    slot.close()
    expect(log).toEqual(['late', 'a', 'b'])
    expect(slot.show(after, doc(log, 'after leaving'))).toBe(false)
    expect(log).toEqual(['late', 'a', 'b', 'after leaving'])
  })
})
