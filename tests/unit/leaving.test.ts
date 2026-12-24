// Leaving Add by hand with typed results asks first, whichever way out is used (audit A22), and links to an item of
// another person say so (audit V1).
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { notHereText } from '../../src/renderer/src/lib/format'
import { leaveOrAsk, manualHasTyped } from '../../src/renderer/src/lib/leaving'
import { registerUnsavedWork } from '../../src/renderer/src/lib/updates'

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

describe('a link to an item that is not this person\u2019s', () => {
  it('says whose list it is missing from', () => {
    expect(notHereText('entry', 'Lina Haddad')).toBe("That entry is not on Lina Haddad's timeline.")
    expect(notHereText('document', 'Lina Haddad')).toBe("That document is not in Lina Haddad's documents.")
  })
})
