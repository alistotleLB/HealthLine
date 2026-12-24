// Leaving Add by hand with typed results asks first, whichever way out is used (audit A22), and links to an item of
// another person say so (audit V1).
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { notHereText } from '../../src/renderer/src/lib/format'
import { ANSWER_MS, CloseGuard, mayCloseNow, STUCK_MS } from '../../src/main/close-guard'
import { answerClosing, leaveOrAsk, manualHasTyped } from '../../src/renderer/src/lib/leaving'
import { registerUnsavedWork, watchUnsavedWork } from '../../src/renderer/src/lib/updates'

let off: (() => void) | null = null
afterEach(() => {
  off?.()
  off = null
})

describe('leaving with unsaved work', () => {
  it('goes at once when nothing is typed', () => {
    const go = vi.fn()
    const ask = vi.fn()
    expect(leaveOrAsk(go, ask)).toBe(true)
    expect(go).toHaveBeenCalledOnce()
    expect(ask).not.toHaveBeenCalled()
  })

  it('asks instead of going while something typed is unsaved, and goes only when told to', () => {
    let typed = true
    off = registerUnsavedWork(() => typed)
    const go = vi.fn()
    let leave: () => void = () => {}
    expect(leaveOrAsk(go, (p) => (leave = p))).toBe(false)
    expect(go).not.toHaveBeenCalled()
    leave()
    expect(go).toHaveBeenCalledOnce()
    typed = false
    expect(leaveOrAsk(go, () => {})).toBe(true)
  })

  it('counts anything typed or chosen on the form, not an empty line', () => {
    const empty = { date: '', lab: ' ', fasting: null, lines: [{ value: ' ', range: '' }] }
    expect(manualHasTyped(empty)).toBe(false)
    expect(manualHasTyped({ ...empty, date: '2026-01-03' })).toBe(true)
    expect(manualHasTyped({ ...empty, lab: 'Invented Lab' })).toBe(true)
    expect(manualHasTyped({ ...empty, fasting: false })).toBe(true)
    expect(manualHasTyped({ ...empty, lines: [{ value: '38', range: '' }] })).toBe(true)
    expect(manualHasTyped({ ...empty, lines: [{ value: '', range: '30-400' }] })).toBe(true)
  })

  it('every way out in the top bar, and both keyboard ways, go through the question', () => {
    const app = readFileSync(join(process.cwd(), 'src/renderer/src/App.tsx'), 'utf8')
    for (const prop of ['onSearch', 'onNavigate', 'onSwitchProfile', 'onNewProfile', 'onDeleteProfile', 'onOpenSettings'])
      expect(new RegExp(`${prop}=\\{\\([^)]*\\) =>\\s*leave\\(`).test(app), prop).toBe(true)
    expect(app).not.toContain("window.location.hash === '#/manual') return")
    const header = readFileSync(join(process.cwd(), 'src/renderer/src/components/Header.tsx'), 'utf8')
    const links = header.match(/<a\s[^>]*>/g) ?? []
    expect(links).toHaveLength(2)
  })
})

describe('closing the window (audit A22)', () => {
  const setup = () => {
    vi.useFakeTimers()
    const win = { crashed: vi.fn(() => false), ask: vi.fn(), close: vi.fn(), force: vi.fn() }
    const guard = new CloseGuard(win)
    guard.listen(true)
    return { win, guard }
  }
  afterEach(() => {
    vi.useRealTimers()
  })

  it('closes at once only when there is no page to ask, or the answer is known', () => {
    const asks = { listening: true, crashed: false, settled: false }
    expect(mayCloseNow(asks)).toBe(false)
    expect(mayCloseNow({ ...asks, listening: false })).toBe(true)
    expect(mayCloseNow({ ...asks, crashed: true })).toBe(true)
    expect(mayCloseNow({ ...asks, settled: true })).toBe(true)
  })

  it('typed results keep the window open until the person chooses to leave', () => {
    const { win, guard } = setup()
    off = registerUnsavedWork(() => true)
    let discard: () => void = () => {}
    win.ask.mockImplementation(() => answerClosing((go) => leaveOrAsk(go, (p) => (discard = p)), (a) => guard.answer(a)))
    expect(guard.closing()).toBe(false)
    vi.advanceTimersByTime(ANSWER_MS * 10) // the person may take their time
    expect(win.close).not.toHaveBeenCalled()
    expect(win.force).not.toHaveBeenCalled()
    expect(guard.closing()).toBe(false) // X again: still asked
    discard()
    expect(win.close).toHaveBeenCalledOnce()
    expect(guard.closing()).toBe(true)
  })

  it('with nothing typed it closes straight away', () => {
    const { win, guard } = setup()
    win.ask.mockImplementation(() => answerClosing((go) => leaveOrAsk(go, () => {}), (a) => guard.answer(a)))
    guard.closing()
    expect(win.close).toHaveBeenCalledOnce()
  })

  it('a page that does not answer, or goes away while asked, never keeps it open', () => {
    const { win, guard } = setup()
    guard.closing()
    guard.listen(false)
    vi.advanceTimersByTime(ANSWER_MS)
    expect(win.force).toHaveBeenCalledOnce()
  })

  it('a page that said something is typed is waited for, however slow it is (round 3)', () => {
    const { win, guard } = setup()
    guard.unsaved(true)
    guard.closing()
    vi.advanceTimersByTime(ANSWER_MS + 100)
    expect(win.force).not.toHaveBeenCalled()
    guard.answer('asking')
    vi.advanceTimersByTime(STUCK_MS * 2)
    expect(guard.closing()).toBe(false) // it did answer: never taken for stuck
    vi.advanceTimersByTime(ANSWER_MS)
    expect(win.force).not.toHaveBeenCalled()
  })

  it('a page with typed work that never answers can still be closed by hand, much later (round 3)', () => {
    const { win, guard } = setup()
    guard.unsaved(true)
    expect(guard.closing()).toBe(false)
    vi.advanceTimersByTime(STUCK_MS - 1000)
    expect(guard.closing()).toBe(false)
    vi.advanceTimersByTime(1000)
    expect(win.force).not.toHaveBeenCalled() // never by itself
    guard.closing()
    vi.advanceTimersByTime(0)
    expect(win.force).toHaveBeenCalledOnce()
  })

  it('a page loaded again is asked afresh, never closed for what the old one did not answer (round 4)', () => {
    const { win, guard } = setup()
    guard.unsaved(true)
    guard.closing()
    vi.advanceTimersByTime(STUCK_MS + 1000)
    guard.listen(false) // the page loads again
    guard.unsaved(false)
    guard.listen(true)
    guard.unsaved(true)
    expect(guard.closing()).toBe(false)
    vi.advanceTimersByTime(100)
    expect(win.force).not.toHaveBeenCalled()
    expect(win.ask).toHaveBeenCalledTimes(2)
  })

  it('a page whose work was saved or that is gone closes as before (round 3)', () => {
    const { win, guard } = setup()
    guard.unsaved(true)
    guard.unsaved(false)
    guard.closing()
    vi.advanceTimersByTime(ANSWER_MS)
    expect(win.force).toHaveBeenCalledOnce()
    const other = setup()
    other.guard.unsaved(true)
    other.win.crashed.mockReturnValue(true)
    expect(other.guard.closing()).toBe(true)
  })

  it('the page tells beforehand that something is typed, once each time it changes (round 3)', () => {
    vi.useFakeTimers()
    let typed = false
    const page = new EventTarget()
    const told: boolean[] = []
    const stop = watchUnsavedWork((on) => told.push(on), page)
    expect(told).toEqual([false])
    off = registerUnsavedWork(() => typed)
    typed = true
    for (let i = 0; i < 3; i++) page.dispatchEvent(new Event('input'))
    vi.runAllTimers()
    expect(told).toEqual([false, true])
    typed = false
    page.dispatchEvent(new Event('click'))
    vi.runAllTimers()
    typed = true
    page.dispatchEvent(new Event('change'))
    vi.runAllTimers()
    off() // the screen is left
    vi.runAllTimers()
    expect(told).toEqual([false, true, false, true, false])
    stop()
    typed = true
    page.dispatchEvent(new Event('input'))
    vi.runAllTimers()
    expect(told).toHaveLength(5)
  })

  it('quitting for an update or a shutdown is not held up', () => {
    const { win, guard } = setup()
    guard.settle()
    expect(guard.closing()).toBe(true)
    expect(win.ask).not.toHaveBeenCalled()
  })

  it('the window and the screen are wired to it', () => {
    const main = readFileSync(join(process.cwd(), 'src/main/index.ts'), 'utf8')
    expect(main).toContain('guardClosing(win)')
    expect(main).toMatch(/appUnsavedWork, \(_e, on: unknown\) => guard\.unsaved\(on === true\)/)
    const app = readFileSync(join(process.cwd(), 'src/renderer/src/App.tsx'), 'utf8')
    expect(app).toMatch(/onCloseAsked\(\(\) => answerClosing\(leave,/)
    expect(app).toMatch(/watchUnsavedWork\(\(on\) => void api\.app\.setUnsavedWork\(on\)/)
  })
})

describe('a link to an item that is not this person\u2019s', () => {
  it('says whose list it is missing from', () => {
    expect(notHereText('entry', 'Lina Haddad')).toBe("That entry is not on Lina Haddad's timeline.")
    expect(notHereText('document', 'Lina Haddad')).toBe("That document is not in Lina Haddad's documents.")
  })
})
