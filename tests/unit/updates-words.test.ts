import { describe, expect, it } from 'vitest'
import { updateWords } from '../../src/renderer/src/lib/updates'

const now = new Date(2026, 11, 13, 15, 0)

describe('updateWords', () => {
  it('says every state in plain words, with the button that fits', () => {
    expect(updateWords(null).line).toBe('Checking for updates…')
    expect(updateWords({ state: 'checking' })).toMatchObject({ action: null })
    expect(updateWords({ state: 'up-to-date', checkedAt: new Date(2026, 11, 13, 14, 2).toISOString() }, now)).toEqual({
      line: 'HealthLine is up to date.',
      detail: 'Checked today at 14:02.',
      action: 'check'
    })
    expect(updateWords({ state: 'downloading', version: '0.16.0', percent: 42 }).line).toBe('Downloading 0.16.0… 42%')
    expect(updateWords({ state: 'ready', version: '0.16.0', notes: [] })).toMatchObject({ line: 'HealthLine 0.16.0 is ready to install.', action: 'restart' })
    expect(updateWords({ state: 'error', message: "Couldn't check." })).toMatchObject({ line: "Couldn't check.", action: 'retry' })
  })
  it('names a check on another day by its date', () => {
    expect(updateWords({ state: 'up-to-date', checkedAt: new Date(2026, 11, 10, 9, 5).toISOString() }, now).detail).toBe('Checked 10 Dec at 09:05.')
  })
  it('tells the portable version it never updates itself, with no button', () => {
    expect(updateWords({ state: 'unsupported', reason: 'portable' })).toMatchObject({ line: 'This portable version doesn’t update itself.', action: null })
  })
})
