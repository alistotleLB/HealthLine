import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { compareVersions, entriesBetween, introToShow, parseChangelog, releaseNoteItems } from '../../src/core/release'

describe('compareVersions', () => {
  it('orders by major, minor, then patch, as numbers', () => {
    expect(compareVersions('0.15.0', '0.14.9')).toBeGreaterThan(0)
    expect(compareVersions('0.9.0', '0.10.0')).toBeLessThan(0)
    expect(compareVersions('v1.0.0', '1.0.0')).toBe(0)
    expect(compareVersions('1.0.0-beta.1', '1.0.0')).toBe(0)
  })
  it('sorts text that is not a version as oldest', () => {
    expect(compareVersions('junk', '0.0.1')).toBeLessThan(0)
    expect(compareVersions('0.0.1', 'junk')).toBeGreaterThan(0)
  })
})

describe('parseChangelog', () => {
  const md = [
    '# Changelog',
    '',
    '## 0.15.0 (unreleased)',
    '',
    '- Updates: HealthLine finds new versions.',
    '- About: version and updates',
    '  in one place.',
    '',
    '## 0.14.1 - 2026-12-14',
    '* General performance and stability improvements.',
    '## Notes',
    '- not a version item'
  ].join('\n')

  it('reads each version and its items, joining continued lines', () => {
    expect(parseChangelog(md)).toEqual([
      { version: '0.15.0', items: ['Updates: HealthLine finds new versions.', 'About: version and updates in one place.'] },
      { version: '0.14.1', items: ['General performance and stability improvements.'] }
    ])
  })

  it('reads the real CHANGELOG.md shipped with the app, newest first, every entry with items', () => {
    const entries = parseChangelog(readFileSync(resolve(__dirname, '../../CHANGELOG.md'), 'utf8'))
    expect(entries.length).toBeGreaterThan(10)
    const pkg = JSON.parse(readFileSync(resolve(__dirname, '../../package.json'), 'utf8')) as { version: string }
    expect(entries[0].version).toBe(pkg.version)
    for (const e of entries) expect(e.items.length, e.version).toBeGreaterThan(0)
    // At most 5 items in an entry the user sees (Ali's release-notes rule), from this release on.
    expect(entries[0].items.length).toBeLessThanOrEqual(5)
  })
})

describe('entriesBetween', () => {
  const entries = [
    { version: '0.16.0', items: ['c'] },
    { version: '0.15.1', items: ['b'] },
    { version: '0.15.0', items: ['a'] },
    { version: '0.14.0', items: ['z'] }
  ]
  it('keeps versions after the one last seen, up to the running one, newest first', () => {
    expect(entriesBetween(entries, '0.14.0', '0.15.1').map((e) => e.version)).toEqual(['0.15.1', '0.15.0'])
  })
  it('keeps everything up to the running one when nothing was seen', () => {
    expect(entriesBetween(entries, null, '0.15.0').map((e) => e.version)).toEqual(['0.15.0', '0.14.0'])
  })
})

describe('releaseNoteItems', () => {
  it('reads list items from the HTML GitHub gives, as plain text', () => {
    const html = '<h2>What&#39;s new</h2><ul><li><strong>Updates</strong>: finds new versions &amp; more.</li><li>About window</li></ul>'
    expect(releaseNoteItems(html)).toEqual(['Updates: finds new versions & more.', 'About window'])
  })
  it('reads markdown lines and skips headings', () => {
    expect(releaseNoteItems("## What's new\n- **Tour**: a short tour.\n- General performance and stability improvements.\n")).toEqual([
      'Tour: a short tour.',
      'General performance and stability improvements.'
    ])
  })
  it('joins per-version notes and caps the list', () => {
    const notes = [
      { version: '0.16.0', note: '- one\n- two' },
      { version: '0.15.1', note: null }
    ]
    expect(releaseNoteItems(notes)).toEqual(['one', 'two'])
    expect(releaseNoteItems('- 1\n- 2\n- 3', 2)).toEqual(['1', '2'])
  })
  it('never throws on a malformed number entity', () => {
    expect(releaseNoteItems('<li>A &#99999999; B &#x41; C &#;</li>')).toEqual(['A &#99999999; B A C &#;'])
  })
  it('gives nothing for empty notes', () => {
    expect(releaseNoteItems(null)).toEqual([])
    expect(releaseNoteItems('')).toEqual([])
    expect(releaseNoteItems('<p></p>')).toEqual([])
  })
})

describe('introToShow', () => {
  const base = { current: '0.15.0', tourDone: false }
  it('shows the tour on a fresh install', () => {
    expect(introToShow({ ...base, lastSeen: null, hasProfiles: false })).toBe('tour')
  })
  it('never shows the tour twice', () => {
    expect(introToShow({ ...base, lastSeen: null, hasProfiles: false, tourDone: true })).toBe('none')
    expect(introToShow({ ...base, lastSeen: '0.15.0', hasProfiles: false })).toBe('none')
  })
  it('shows What’s new, not the tour, when an older version left records (before 0.15.0 nothing was recorded)', () => {
    expect(introToShow({ ...base, lastSeen: null, hasProfiles: true })).toBe('whats-new')
  })
  it('shows What’s new once after an update', () => {
    expect(introToShow({ ...base, lastSeen: '0.14.0', hasProfiles: true })).toBe('whats-new')
    expect(introToShow({ ...base, lastSeen: '0.14.0', hasProfiles: false })).toBe('whats-new')
    expect(introToShow({ ...base, lastSeen: '0.15.0', hasProfiles: true })).toBe('none')
  })
  it('shows nothing when an older version opens newer data', () => {
    expect(introToShow({ ...base, lastSeen: '0.16.0', hasProfiles: true })).toBe('none')
  })
})
