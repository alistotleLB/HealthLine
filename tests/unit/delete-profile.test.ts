// 1.4.0 "Delete profile": Store.deleteProfile (cascade, settings, active profile) and services/delete-profile.ts
// (stored files removed after the commit; refused while an import or document reading runs).
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Store } from '../../src/main/db/store'
import { markRunning } from '../../src/main/services/batch'
import { deleteProfileAndFiles } from '../../src/main/services/delete-profile'
import { ensureDemoProfile } from '../support/demo'

const root = join(process.cwd(), '.test-data')
const opened: { store: Store; dir: string }[] = []

function freshStore(): Store {
  mkdirSync(root, { recursive: true })
  const dir = mkdtempSync(join(root, 'delete-profile-'))
  const store = Store.open(dir)
  mkdirSync(store.filesDir, { recursive: true })
  opened.push({ store, dir })
  return store
}

afterEach(() => {
  markRunning('test-batch', false)
  for (const { store, dir } of opened.splice(0)) {
    store.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

function maya(s: Store): string {
  const own = s.createProfile({ name: 'Maya K.', dateOfBirth: '1990-05-02', sex: 'female' })
  s.addMeasurement(own.id, { kind: 'weight', value: 61, value2: null, unit: 'kg', measuredOn: '2026-12-01', note: null })
  writeFileSync(join(s.filesDir, 'own.pdf'), 'x')
  s.addDocument({ profileId: own.id, kind: 'other', title: 'Mine', datedOn: '2026-12-01', author: null, note: null, sha256: 'a'.repeat(64), storedPath: 'own.pdf', mime: 'application/pdf', originalName: 'mine.pdf', sizeBytes: 1 })
  return own.id
}

describe('deleteProfileAndFiles', () => {
  it('deletes the person, their rows, files and settings; the other profile keeps everything and becomes active', () => {
    const s = freshStore()
    const own = maya(s)
    const demo = ensureDemoProfile(s)
    s.setActiveProfile(demo.id)
    s.setSetting('demo_timeline_v1:' + demo.id, 'x')
    expect(readdirSync(s.filesDir)).toHaveLength(5)

    deleteProfileAndFiles(s, demo.id)
    expect(s.listProfiles().map((p) => p.name)).toEqual(['Maya K.'])
    expect(s.getActiveProfile()?.id).toBe(own)
    expect(readdirSync(s.filesDir)).toEqual(['own.pdf'])
    expect(s.getSetting('demo_timeline_v1:' + demo.id)).toBeNull()
    expect(s.listMedicines(demo.id)).toEqual([])
    expect(s.listMeasurements(own)).toHaveLength(1)
    expect(s.listDocuments(own)).toHaveLength(1)
  })

  it('the last profile: none left and none active', () => {
    const s = freshStore()
    const own = maya(s)
    s.setActiveProfile(own)
    deleteProfileAndFiles(s, own)
    expect(s.listProfiles()).toEqual([])
    expect(s.getActiveProfile()).toBeNull()
    expect(readdirSync(s.filesDir)).toEqual([])
  })

  it('is refused while an import runs, and changes nothing', () => {
    const s = freshStore()
    const own = maya(s)
    markRunning('test-batch', true)
    expect(() => deleteProfileAndFiles(s, own)).toThrow('Wait for the import to finish, then delete the profile.')
    expect(s.listProfiles()).toHaveLength(1)
    expect(readdirSync(s.filesDir)).toEqual(['own.pdf'])
  })

  it('a profile that does not exist is refused', () => {
    const s = freshStore()
    expect(() => deleteProfileAndFiles(s, 'nope')).toThrow('That profile does not exist.')
  })
})
