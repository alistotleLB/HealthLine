import { describe, expect, it, vi } from 'vitest'
import { Conversations, canTryAi, refreshed, type Turn } from '../../src/renderer/src/lib/conversations'
import { applyFor, failureToShow, openPanel, type PanelState } from '../../src/renderer/src/lib/summaryPanel'
import type { AiStatus, AiSummary, AskAnswer } from '../../src/shared/types'

const ready: AiStatus = { state: 'ready', provider: 'anthropic', model: 'm' }
const down: AiStatus = { state: 'unavailable', message: 'No internet.' }
const summary = (id: string, outdated = false): AiSummary => ({ id, text: id, model: 'm', createdAt: '2026-12-24T10:00:00Z', outdated, evidence: [] })
const answer = (id: string, outdated = false) => ({ id, outdated }) as AskAnswer

// Audit A24
describe('AI summary panel', () => {
  it('ignores an answer meant for a report that is no longer on screen', () => {
    let s: PanelState = openPanel('p/a', null)
    const late = applyFor('p/a', { summary: summary('of a'), view: { kind: 'status', status: ready, from: 'generate' } })
    s = openPanel('p/b', null) // another report arrives while a's summary is being written
    s = late(s)
    expect(s).toEqual({ key: 'p/b', view: { kind: 'loading' }, summary: null })
    // Back on report a, it may show.
    expect(late(openPanel('p/a', null)).summary?.id).toBe('of a')
  })

  // Audit A23
  it('an old failure does not cover an up-to-date summary; a failed try, or nothing to show, does say so', () => {
    const at = (from: 'check' | 'generate', sum: AiSummary | null): PanelState => ({ key: 'k', summary: sum, view: { kind: 'status', status: down, from } })
    expect(failureToShow(at('check', summary('x')))).toBeNull()
    expect(failureToShow(at('check', summary('x', true)))).toEqual(down)
    expect(failureToShow(at('check', null))).toEqual(down)
    expect(failureToShow(at('generate', summary('x')))).toEqual(down)
  })
})

describe('Ask my records conversations', () => {
  // Audit A61
  it('an answer that arrives after the screen was left lands in its own conversation', () => {
    const c = new Conversations()
    const screen = vi.fn()
    const leave = c.subscribe(screen)
    c.update('p1', (t) => [...t, { key: 't1', question: 'Q?', state: 'asking' }])
    expect(screen).toHaveBeenCalledTimes(1)
    leave()
    c.update('p2', () => [])
    c.update('p1', (turns) => turns.map((t): Turn => ({ key: t.key, question: t.question, state: 'answered', answer: answer('a1') })))
    expect(screen).toHaveBeenCalledTimes(1)
    expect(c.get('p1').map((t) => t.state)).toEqual(['answered'])
    expect(c.get('p2')).toEqual([])
    // The same list until something changes, as React needs.
    expect(c.get('nobody')).toBe(c.get(null))
  })

  it('refreshes "outdated" and drops answers that are no longer stored', () => {
    const turn = (id: string): Turn => ({ key: id, question: 'Q?', state: 'answered', answer: answer(id) })
    const asking: Turn = { key: 'x', question: 'Q?', state: 'asking' }
    const out = refreshed([turn('kept'), turn('changed'), turn('deleted'), turn('new'), asking], ['kept', 'changed', 'deleted'], [answer('kept'), answer('changed', true)])
    expect(out.map((t) => t.key)).toEqual(['kept', 'changed', 'new', 'x'])
    expect(out[1]).toMatchObject({ answer: { outdated: true } })
  })

  // Audit A23
  it('asking stays possible after a failure, not without a key', () => {
    expect(canTryAi(down)).toBe(true)
    expect(canTryAi(ready)).toBe(true)
    expect(canTryAi({ state: 'off', reason: 'no_key', message: '' })).toBe(false)
    expect(canTryAi(null)).toBe(false)
  })
})
