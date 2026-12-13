import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Store } from '../../src/main/db/store'
import { decideIntro, LAST_SEEN_KEY, markTourDone, readChangelog } from '../../src/main/intro'

const root = join(process.cwd(), '.test-data')
const opened: { store: Store; dir: string }[] = []

function freshStore(): Store {
  mkdirSync(root, { recursive: true })
  const dir = mkdtempSync(join(root, 'intro-'))
  const store = Store.open(dir)
  opened.push({ store, dir })
  return store
}

afterEach(() => {
  for (const { store, dir } of opened.splice(0)) {
    store.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

const LOG = [
  { version: '0.16.0', items: ['Newer'] },
  { version: '0.15.0', items: ['Tour', 'About'] },
  { version: '0.14.0', items: ['Backup'] }
]

describe('decideIntro', () => {
  it('fresh install: the tour once, then nothing', () => {
    const s = freshStore()
    expect(decideIntro(s, '0.15.0', LOG).show).toBe('tour')
    expect(s.getSetting(LAST_SEEN_KEY)).toBe('0.15.0')
    expect(decideIntro(s, '0.15.0', LOG).show).toBe('none')
  })

  it('a tour skipped before the version was recorded never comes back', () => {
    const s = freshStore()
    markTourDone(s)
    expect(decideIntro(s, '0.15.0', LOG).show).toBe('none')
  })

  it('data from before 0.15.0 (a profile, nothing recorded): What’s new for this version only, never the tour', () => {
    const s = freshStore()
    s.createProfile({ name: 'Test A.', dateOfBirth: '1990-01-01', sex: 'female' })
    expect(decideIntro(s, '0.15.0', LOG)).toEqual({ show: 'whats-new', whatsNew: [LOG[1]] })
  })

  it('data from before 0.15.0 with no profile but a saved setting: What\u2019s new, not the tour', () => {
    const s = freshStore()
    s.setSetting('backup.frequency', 'weekly')
    expect(decideIntro(s, '0.15.0', LOG).show).toBe('whats-new')
  })

  it('after an update: the versions since the one last seen, once', () => {
    const s = freshStore()
    s.setSetting(LAST_SEEN_KEY, '0.14.0')
    expect(decideIntro(s, '0.16.0', LOG)).toEqual({ show: 'whats-new', whatsNew: [LOG[0], LOG[1]] })
    expect(decideIntro(s, '0.16.0', LOG).show).toBe('none')
  })

  it('an update with no changelog entry shows nothing rather than an empty dialog', () => {
    const s = freshStore()
    s.setSetting(LAST_SEEN_KEY, '0.16.0')
    expect(decideIntro(s, '0.17.0', LOG)).toEqual({ show: 'none', whatsNew: [] })
  })

  it('skipped for tests: shows nothing and records nothing', () => {
    const s = freshStore()
    expect(decideIntro(s, '0.15.0', LOG, true).show).toBe('none')
    expect(s.getSetting(LAST_SEEN_KEY)).toBeNull()
  })
})

describe('readChangelog', () => {
  it('reads the CHANGELOG.md next to package.json, and gives nothing when it is missing', () => {
    expect(readChangelog(resolve(__dirname, '../..')).length).toBeGreaterThan(10)
    expect(readChangelog(join(root, 'no-such-folder'))).toEqual([])
  })
})
