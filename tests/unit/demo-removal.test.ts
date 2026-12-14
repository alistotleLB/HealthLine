// 1.3.0: the demo profile is no longer offered; an old untouched demo is deleted at start-up with its files, and a demo
// holding anything the person added stays. Also Store.deleteProfile (cascade, settings, files, active profile).
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { ensureDemoProfile, isUntouchedDemo, removeUntouchedDemo } from '../../src/main/db/demo'
import { Store } from '../../src/main/db/store'

const root = join(process.cwd(), '.test-data')
const opened: { store: Store; dir: string }[] = []

function freshStore(): Store {
  mkdirSync(root, { recursive: true })
  const dir = mkdtempSync(join(root, 'demo-removal-'))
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

describe('removeUntouchedDemo', () => {
  it('deletes an untouched demo with its documents, files and settings; the active profile moves on', () => {
    const s = freshStore()
    const own = s.createProfile({ name: 'Maya K.', dateOfBirth: '1990-05-02', sex: 'female' })
    const demo = ensureDemoProfile(s)
    s.setActiveProfile(demo.id)
    expect(readdirSync(s.filesDir).length).toBe(4)
    expect(isUntouchedDemo(s, demo.id)).toBe(true)

    expect(removeUntouchedDemo(s)).toBe(true)
    expect(s.listProfiles().map((p) => p.name)).toEqual(['Maya K.'])
    expect(s.getActiveProfile()?.id).toBe(own.id)
    expect(readdirSync(s.filesDir)).toEqual([])
    expect(s.getSetting('demo_timeline_v1:' + demo.id)).toBeNull()
    expect(s.getSetting('demo_documents_v1:' + demo.id)).toBeNull()
    expect(s.listMedicines(demo.id)).toEqual([])
    expect(removeUntouchedDemo(s)).toBe(false) // nothing left to do
  })

  it('with no other profile, none is active afterwards', () => {
    const s = freshStore()
    s.setActiveProfile(ensureDemoProfile(s).id)
    expect(removeUntouchedDemo(s)).toBe(true)
    expect(s.listProfiles()).toEqual([])
    expect(s.getActiveProfile()).toBeNull()
  })

  it('keeps the other profile’s data and files', () => {
    const s = freshStore()
    const own = s.createProfile({ name: 'Maya K.', dateOfBirth: '1990-05-02', sex: 'female' })
    s.addMeasurement(own.id, { kind: 'weight', value: 61, value2: null, unit: 'kg', measuredOn: '2026-12-01', note: null })
    writeFileSync(join(s.filesDir, 'own.pdf'), 'x')
    s.addDocument({ profileId: own.id, kind: 'other', title: 'Mine', datedOn: '2026-12-01', author: null, note: null, sha256: 'a'.repeat(64), storedPath: 'own.pdf', mime: 'application/pdf', originalName: 'mine.pdf', sizeBytes: 1 })
    const before = s.profileFingerprint(own.id)
    ensureDemoProfile(s)
    expect(removeUntouchedDemo(s)).toBe(true)
    expect(readdirSync(s.filesDir)).toEqual(['own.pdf'])
    expect(s.profileFingerprint(own.id)).toEqual(before)
  })

  it('still deletes a demo the person only removed invented entries from (or an older, smaller demo)', () => {
    const s = freshStore()
    const demo = ensureDemoProfile(s)
    s.deleteMeasurement(s.listMeasurements(demo.id)[0].id)
    s.deleteTimelineEvent(s.listTimelineEvents(demo.id)[0].id)
    s.removeReminder(demo.id, 'ldl')
    expect(removeUntouchedDemo(s)).toBe(true)
  })

  const touches: [string, (s: Store, id: string) => void][] = [
    ['a measurement', (s, id) => s.addMeasurement(id, { kind: 'weight', value: 80, value2: null, unit: 'kg', measuredOn: '2026-12-10', note: null })],
    [
      'a measurement swapped for one of their own',
      (s, id) => {
        s.deleteMeasurement(s.listMeasurements(id)[0].id)
        s.addMeasurement(id, { kind: 'weight', value: 80, value2: null, unit: 'kg', measuredOn: '2026-12-10', note: null })
      }
    ],
    ['a timeline note', (s, id) => s.addTimelineEvent({ profileId: id, kind: 'note', title: 'Mine', startsAt: '2026-12-10', endsAt: null, details: null })],
    [
      'an invented note rewritten in their own words',
      (s, id) => {
        const e = s.listTimelineEvents(id).find((x) => x.kind === 'note')!
        s.updateTimelineEvent(e.id, { ...e, details: 'What my doctor really said.' })
      }
    ],
    [
      'a changed dose',
      (s, id) => {
        const span = s.listMedicines(id)[0].spans[0]
        s.updateSpan(span.id, { ...span, dose: '5000 IU' })
      }
    ],
    ['a medicine', (s, id) => s.addMedicine(id, { kind: 'medicine', name: 'Metformin', note: null }, { dose: '500 mg', frequency: 'daily', startsOn: '2026-01-01', endsOn: null })],
    ['a question for the doctor', (s, id) => s.addQuestion({ profileId: id, text: 'Ask about my ferritin', source: 'person' })],
    ['a unit choice', (s, id) => s.setDisplayUnit(id, 'glucose-fasting', 'mmol/L')],
    [
      'a report from another lab',
      (s, id) =>
        s.createReport({ profileId: id, labName: 'My lab', labLocation: null, collectedAt: '2026-12-01T08:00:00', reportDate: '2026-12-01', fasting: null, pages: 1, status: 'confirmed', sourceKind: 'manual' })
    ],
    [
      'a document of their own',
      (s, id) =>
        s.addDocument({ profileId: id, kind: 'other', title: 'Mine', datedOn: '2026-12-01', author: null, note: null, sha256: 'b'.repeat(64), storedPath: 'mine.pdf', mime: 'application/pdf', originalName: 'mine.pdf', sizeBytes: 1 })
    ]
  ]
  for (const [what, touch] of touches) {
    it(`keeps a demo holding ${what}`, () => {
      const s = freshStore()
      const demo = ensureDemoProfile(s)
      touch(s, demo.id)
      expect(isUntouchedDemo(s, demo.id)).toBe(false)
      expect(removeUntouchedDemo(s)).toBe(false)
      expect(s.listProfiles().map((p) => p.id)).toEqual([demo.id])
      expect(readdirSync(s.filesDir).length).toBeGreaterThanOrEqual(4)
    })
  }

  it('a store with no demo is left alone', () => {
    const s = freshStore()
    s.createProfile({ name: 'Maya K.', dateOfBirth: '1990-05-02', sex: 'female' })
    expect(removeUntouchedDemo(s)).toBe(false)
    expect(s.listProfiles()).toHaveLength(1)
  })
})
