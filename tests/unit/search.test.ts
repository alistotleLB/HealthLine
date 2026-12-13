// Stage 6 part 3: the search across everything (results, lab reports, timeline entries, documents) and the
// whole-number and marking rules it adds to src/core/search.ts.
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { dayWords, markWords, matchesAll, queryWords } from '../../src/core/search'
import { CATALOGUE } from '../../src/main/db/catalogue'
import { ensureDemoProfile } from '../../src/main/db/demo'
import { Store } from '../../src/main/db/store'
import { documentsIdle } from '../../src/main/services/documents'
import { searchDocuments } from '../../src/main/services/documents'
import { searchEverything } from '../../src/main/services/search'
import { addEvent } from '../../src/main/services/timeline'
import type { SearchView } from '../../src/shared/types'

const root = join(process.cwd(), '.test-data')
let store: Store
let dir: string

beforeEach(() => {
  process.env.HEALTHLINE_TODAY = '2026-12-12'
  mkdirSync(root, { recursive: true })
  dir = mkdtempSync(join(root, 'search-'))
  store = Store.open(dir)
  store.seedCatalogue(CATALOGUE)
})

afterEach(async () => {
  await documentsIdle()
  store.close()
  rmSync(dir, { recursive: true, force: true })
  delete process.env.HEALTHLINE_TODAY
})

const hitsOf = (v: SearchView, key: 'results' | 'timeline' | 'documents') => v.groups.find((g) => g.key === key)!.hits

describe('whole numbers and marking', () => {
  it('matches a typed number only as a whole number', () => {
    expect(matchesAll(['LDL 160 mg/dL'], ['160'])).toBe(true)
    expect(matchesAll(['160mg'], ['160'])).toBe(true)
    expect(matchesAll(['1600'], ['160'])).toBe(false)
    expect(matchesAll(['2160'], ['160'])).toBe(false)
    expect(matchesAll(['16.0 g/dL'], ['16'])).toBe(false)
    expect(matchesAll(['15.2'], ['5.2'])).toBe(false)
    expect(matchesAll(['82.4 kg'], ['82.4'])).toBe(true)
    expect(matchesAll(['82,4 kg'], ['82.4'])).toBe(true)
    expect(matchesAll(['12/05/2025'], ['12'])).toBe(true)
    // Figures stay whole inside words too (Codex review): units, blood pressure, decimal commas.
    expect(matchesAll(['1160mg'], ['160mg'])).toBe(false)
    expect(matchesAll(['160mg'], ['160mg'])).toBe(true)
    expect(matchesAll(['120/80 mmHg'], ['20/80'])).toBe(false)
    expect(matchesAll(['120/80 mmHg'], ['120/80'])).toBe(true)
    expect(queryWords('4,1mg')).toEqual(['4.1mg'])
    expect(matchesAll(['4,1mg'], queryWords('4,1mg'))).toBe(true)
    expect(matchesAll(['hba1c'], ['a1c'])).toBe(true)
    // Words are still found inside longer words.
    expect(matchesAll(['Cholesterol, total'], ['chol'])).toBe(true)
  })

  it('marks every place a word appears and keeps the original text', () => {
    expect(markWords('Échographie: échographie normale', ['echographie'])).toEqual([
      { text: 'Échographie', hit: true },
      { text: ': ', hit: false },
      { text: 'échographie', hit: true },
      { text: ' normale', hit: false }
    ])
    expect(markWords('raise to 2000 IU, not 12000', queryWords('2000 iu'))).toEqual([
      { text: 'raise to ', hit: false },
      { text: '2000', hit: true },
      { text: ' ', hit: false },
      { text: 'IU', hit: true },
      { text: ', not 12000', hit: false }
    ])
    expect(markWords('', ['x'])).toEqual([])
    // A short word is marked where it starts a word, not inside others; inside only when nowhere else.
    expect(markWords('Started vitamin D3, Dr Nadim', ['d']).filter((p) => p.hit).map((p) => p.text)).toEqual(['D', 'D'])
    expect(markWords('HbA1c', ['a1c'])).toEqual([
      { text: 'Hb', hit: false },
      { text: 'A1c', hit: true }
    ])
  })

  it('knows the ways a day may be typed', () => {
    expect(dayWords('2025-05-12')).toEqual(['2025-05-12', '12 May 2025', '12 May 2025', '12/05/2025', '12.05.2025'])
    expect(dayWords('2026-12-03')).toContain('3 December 2026')
  })
})

describe('search across everything (demo profile)', () => {
  it('finds a test, the note that mentions it and the document text, each opening where it lives', async () => {
    const demo = ensureDemoProfile(store)
    await documentsIdle()
    const v = searchEverything(store, demo.id, 'LDL')
    expect(v.words).toEqual(['ldl'])
    const [ldl] = hitsOf(v, 'results')
    expect(ldl).toMatchObject({ kind: 'test', title: 'LDL cholesterol', detail: '4 results', count: 4, open: { to: 'history', testId: 'ldl' } })
    // Newest first, at most three, in the result's own unit with its range status.
    expect(ldl.results.map((r) => [r.date, r.measure?.value, r.measure?.unit, r.status])).toEqual([
      ['2026-11-28', 142, 'mg/dL', 'high'],
      ['2026-05-12', 136, 'mg/dL', 'high'],
      ['2025-11-20', 134, 'mg/dL', 'high']
    ])
    const [note] = hitsOf(v, 'timeline')
    expect(note).toMatchObject({ kind: 'note', title: 'Dr Saliba', date: '2026-05-18', open: { to: 'timeline' } })
    expect(note.open).toEqual({ to: 'timeline', entryKey: expect.stringMatching(/^event:/) })
    expect(note.excerpt?.match).toBe('LDL')
    const [doc] = hitsOf(v, 'documents')
    expect(doc).toMatchObject({ kind: 'visit_note', title: 'Check-up: vitamin D and lipids', detail: 'Visit note · Dr Nadim Saliba', open: { to: 'document' } })
    expect(doc.excerpt).toMatchObject({ match: 'LDL', page: 1 })
  })

  it('narrows results by date, lab or range status, and lists reports for a date or lab alone', async () => {
    const demo = ensureDemoProfile(store)
    await documentsIdle()
    const ferritin = hitsOf(searchEverything(store, demo.id, 'ferritin 2026'), 'results')
    expect(ferritin.map((h) => [h.title, h.detail, h.results.map((r) => r.date)])).toEqual([['Ferritin', '2 of 5 results', ['2026-11-28', '2026-05-12']]])

    // A year alone lists that year's lab reports, never every test on them.
    const year = hitsOf(searchEverything(store, demo.id, '2025'), 'results')
    expect(year.every((h) => h.kind === 'report')).toBe(true)
    expect(year.map((h) => h.date)).toEqual(['2025-11-20', '2025-03-06'])
    expect(year[0]).toMatchObject({ title: 'Laboratoire Al-Manara', detail: '11 results · 1 high, 1 low', open: { to: 'report' } })
    expect(hitsOf(searchEverything(store, demo.id, 'al-manara'), 'results').every((h) => h.kind === 'report')).toBe(true)
    expect(hitsOf(searchEverything(store, demo.id, 'november 2025'), 'results').map((h) => h.date)).toEqual(['2025-11-20'])

    expect(hitsOf(searchEverything(store, demo.id, 'vitamin high'), 'results')).toEqual([])
    expect(hitsOf(searchEverything(store, demo.id, 'vitamin low'), 'results').map((h) => h.title)).toEqual(['Vitamin D, 25-OH'])
    // A value finds its result (as printed, whole numbers only).
    expect(hitsOf(searchEverything(store, demo.id, '142'), 'results').map((h) => [h.title, h.detail])).toEqual([
      ['LDL cholesterol', '1 of 4 results'],
      ['Triglycerides', '1 of 4 results']
    ])
    expect(hitsOf(searchEverything(store, demo.id, '14'), 'results').some((h) => h.title === 'LDL cholesterol')).toBe(false)
  })

  it('opens medicines at the matching entry, groups a whole measurement kind, and finds symptoms by their details', async () => {
    const demo = ensureDemoProfile(store)
    await documentsIdle()
    const start = hitsOf(searchEverything(store, demo.id, 'omeprazole'), 'timeline')
    expect(start).toHaveLength(1)
    expect(start[0]).toMatchObject({ kind: 'medicine', date: '2024-09-02', detail: 'Started: 20 mg daily', open: { to: 'timeline', entryKey: expect.stringMatching(/:start$/) } })
    const dose = hitsOf(searchEverything(store, demo.id, 'vitamin D3 2000 IU'), 'timeline').find((h) => h.kind === 'supplement')!
    expect(dose).toMatchObject({ date: '2026-05-20', open: { to: 'timeline', entryKey: expect.stringMatching(/:dose$/) } })

    const weight = hitsOf(searchEverything(store, demo.id, 'weight'), 'timeline')
    expect(weight).toEqual([expect.objectContaining({ kind: 'measurements', title: 'Weight', count: 8, detail: '8 measurements · latest 82.4 kg', open: { to: 'measurement', kind: 'weight' } })])
    const one = hitsOf(searchEverything(store, demo.id, 'weight 82.4'), 'timeline')
    expect(one).toEqual([expect.objectContaining({ kind: 'measurement', date: '2026-12-01', open: { to: 'timeline', entryKey: expect.stringMatching(/^measure:/) } })])

    const meals = hitsOf(searchEverything(store, demo.id, 'after meals'), 'timeline')
    expect(meals.map((h) => [h.kind, h.title, h.detail])).toEqual([['symptom', 'Heartburn', '20 Aug – 15 Nov 2024']])
    expect(meals[0].excerpt?.match).toBe('After')
  })

  it('finds new timeline entries at once and keeps every word required', async () => {
    const demo = ensureDemoProfile(store)
    await documentsIdle()
    addEvent(store, demo.id, { kind: 'symptom', title: 'Migraine', startsOn: '2026-12-10', endsOn: null, details: 'Worse with bright light' })
    expect(hitsOf(searchEverything(store, demo.id, 'migraine light'), 'timeline').map((h) => [h.title, h.detail])).toEqual([['Migraine', 'Ongoing']])
    expect(hitsOf(searchEverything(store, demo.id, 'migraine fever'), 'timeline')).toEqual([])
  })

  it('matches a medicine only when one entry holds every word, and documents by their date', async () => {
    const demo = ensureDemoProfile(store)
    await documentsIdle()
    // 2000 IU started in 2026; the 2025 start was 1000 IU (Codex review: words must not come from two entries).
    expect(hitsOf(searchEverything(store, demo.id, 'vitamin D3 2000 IU 2025'), 'timeline').filter((h) => h.kind === 'supplement')).toEqual([])
    expect(hitsOf(searchEverything(store, demo.id, 'vitamin D3 1000 IU 2025'), 'timeline').filter((h) => h.kind === 'supplement')).toHaveLength(1)
    // The prescription's PDF writes the date 18/05/2026; its own date makes "May 2026" find it.
    expect(hitsOf(searchEverything(store, demo.id, 'prescription may 2026'), 'documents').map((h) => h.title)).toEqual(['Vitamin D3 2000 IU'])
    expect(searchDocuments(store, demo.id, '2024-10-02').length).toBe(1)
  })
})

describe('search rules', () => {
  it('searches only confirmed results of the chosen profile', () => {
    const a = store.createProfile({ name: 'Rami Haddad', dateOfBirth: '1984-03-12', sex: 'male' })
    const b = store.createProfile({ name: 'Maya Haddad', dateOfBirth: '1986-07-01', sex: 'female' })
    const confirmed = store.createReport({ profileId: a.id, labName: 'Qadisha Lab', collectedAt: '2025-05-04T08:00:00', status: 'pending_review', sourceKind: 'pdf' })
    store.addResult({ reportId: confirmed, testId: 'potassium', reportedName: 'Potassium', reportedText: '4,1', value: 4.1, unit: 'mmol/L', refText: '3,5 - 5,1', refLow: 3.5, refHigh: 5.1, status: 'pending' })
    store.confirmReport(confirmed)
    const pending = store.createReport({ profileId: a.id, labName: 'Pending Lab', collectedAt: '2025-06-01T08:00:00', status: 'pending_review', sourceKind: 'pdf' })
    store.addResult({ reportId: pending, testId: 'glucose-fasting', reportedName: 'Glucose', reportedText: '400', value: 400, unit: 'mg/dL', status: 'pending' })
    const other = store.createReport({ profileId: b.id, labName: 'Zeitoun Lab', collectedAt: '2025-05-04T08:00:00', status: 'pending_review', sourceKind: 'pdf' })
    store.addResult({ reportId: other, testId: 'potassium', reportedName: 'Potassium', reportedText: '5,0', value: 5, unit: 'mmol/L', status: 'pending' })
    store.confirmReport(other)

    const k = hitsOf(searchEverything(store, a.id, 'potassium'), 'results')
    expect(k.map((h) => [h.title, h.results.map((r) => r.labName)])).toEqual([['Potassium', ['Qadisha Lab']]])
    expect(k[0].results[0].measure).toMatchObject({ value: 4.1, unit: 'mmol/L' })
    expect(searchEverything(store, a.id, '4,1').groups[0].hits).toHaveLength(1)
    expect(searchEverything(store, a.id, 'glucose').groups[0].hits).toEqual([])
    expect(searchEverything(store, a.id, 'pending lab').groups[0].hits).toEqual([])
    expect(searchEverything(store, a.id, 'zeitoun').groups[0].hits).toEqual([])
  })

  it('finds a corrected value by its working value only, and a value equal to the report day', () => {
    const p = store.createProfile({ name: 'Rami Haddad', dateOfBirth: '1984-03-12', sex: 'male' })
    const r = store.createReport({ profileId: p.id, labName: 'Qadisha Lab', collectedAt: '2025-05-12T08:00:00', status: 'pending_review', sourceKind: 'pdf' })
    const g = store.addResult({ reportId: r, testId: 'glucose-fasting', reportedName: 'Glucose', reportedText: '400', value: 400, unit: 'mg/dL', status: 'pending', position: 0 })
    store.addResult({ reportId: r, testId: 'potassium', reportedName: 'Potassium', reportedText: '12', value: 12, unit: 'mmol/L', status: 'pending', position: 1 })
    store.correctResult(g, 'value', 140)
    store.confirmReport(r)
    expect(searchEverything(store, p.id, '400').groups[0].hits).toEqual([])
    expect(searchEverything(store, p.id, '140').groups[0].hits.map((h) => h.title)).toEqual(['Glucose, fasting'])
    // "12" is both the day of the report and a value: the report and the result are both found.
    expect(searchEverything(store, p.id, '12').groups[0].hits.map((h) => h.kind + ':' + h.title)).toEqual(['test:Potassium', 'report:Qadisha Lab'])
  })

  it('returns three empty groups for an empty query and refuses bad input', () => {
    const p = store.createProfile({ name: 'Rami Haddad', dateOfBirth: '1984-03-12', sex: 'male' })
    const v = searchEverything(store, p.id, '   ')
    expect(v.groups.map((g) => [g.key, g.total])).toEqual([['results', 0], ['timeline', 0], ['documents', 0]])
    expect(() => searchEverything(store, 'nobody', 'ldl')).toThrow('That profile does not exist.')
    expect(() => searchEverything(store, p.id, 'x'.repeat(201))).toThrow('Type at most 200 characters to search.')
    expect(() => searchEverything(store, p.id, 42)).toThrow('Type at most 200 characters to search.')
  })
})
