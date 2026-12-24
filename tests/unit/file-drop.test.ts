// Dropped and picked files: the person at the moment of the drop (audit A7), what is left out and how it is said
// (audit A40), and limits checked before any file is loaded (audit A42).
import { describe, expect, it } from 'vitest'
import { chooseFiles, leftOutText, MAX_FILE_BYTES, MAX_FILES } from '../../src/core/file-limits'
import { receiveDrop, type DroppedFile, type DropPlace } from '../../src/renderer/src/lib/drop'
import type { ImportFile } from '../../src/shared/types'

const loaded: string[] = []
const file = (name: string, size = 10, gone = false): DroppedFile => ({
  name,
  size,
  arrayBuffer: async () => {
    loaded.push(name)
    if (gone) throw new Error('NotFoundError')
    return new ArrayBuffer(size)
  }
})
const many = (n: number) => Array.from({ length: n }, (_, i) => file(`r${i + 1}.pdf`))

/** The app during a drop: what it shows, and what it was told to do. */
function app(over: Partial<DropPlace<DroppedFile, string | null, string>> = {}) {
  loaded.length = 0
  const state = { person: 'Rami' as string | null, docs: null as string | null }
  const did = { imports: [] as { person: string | null; names: string[] }[], documents: [] as { docs: string; names: string[] }[], told: [] as string[][] }
  const at: DropPlace<DroppedFile, string | null, string> = {
    person: () => state.person,
    documents: () => state.docs,
    register: async (files) => files.map((f): ImportFile => ({ name: f.name, bytes: new ArrayBuffer(0), pickedId: `id-${f.name}` })),
    toImport: (files, person) => void did.imports.push({ person, names: files.map((f) => f.name) }),
    toDocuments: (docs, files) => void did.documents.push({ docs, names: files.map((f) => f.name) }),
    tell: (title, body) => void did.told.push([title, body]),
    ...over
  }
  return { state, did, at }
}

describe('dropped files', () => {
  it('go to the person shown when they were dropped, not the one switched to meanwhile (A7)', async () => {
    const { state, did, at } = app()
    const done = receiveDrop([file('a.pdf')], at)
    state.person = 'Nour'
    await done
    expect(did.imports).toEqual([{ person: 'Rami', names: ['a.pdf'] }])
  })

  it('are not lost without a word when Documents is left meanwhile', async () => {
    const { state, did, at } = app()
    state.docs = 'Rami’s documents'
    const done = receiveDrop([file('a.pdf')], at)
    state.docs = 'Nour’s documents'
    await done
    expect(did.documents).toEqual([])
    expect(did.imports).toEqual([])
    expect(did.told).toEqual([['The files were not added', expect.stringContaining('drop them again')]])
  })

  it('are limited before anything is loaded, and what is left out is said (A40, A42)', async () => {
    const { did, at } = app({ register: async (files) => files.map(() => null) })
    await receiveDrop([file('huge.pdf', MAX_FILE_BYTES + 1), ...many(MAX_FILES + 2)], at)
    expect(loaded).toHaveLength(MAX_FILES)
    expect(loaded).not.toContain('huge.pdf')
    expect(did.imports[0].names).toHaveLength(MAX_FILES)
    expect(did.told).toEqual([['Some files were left out', expect.stringMatching(/The first 50 were taken and 2 were left out.*“huge\.pdf” is larger than 100 MB/)]])
  })

  it('are never loaded in the window when main can read them from disk', async () => {
    const { did, at } = app()
    await receiveDrop(many(3), at)
    expect(loaded).toEqual([])
    expect(did.told).toEqual([])
  })

  it('are taken without a folder dropped among them', async () => {
    const { did, at } = app({ register: async () => Promise.reject(new Error('no')) })
    await receiveDrop([file('a.pdf'), file('Results 2025', 0, true)], at)
    expect(did.imports[0].names).toEqual(['a.pdf'])
    expect(did.told[0][1]).toContain('“Results 2025” couldn’t be read')
  })
})

describe('the words for what was left out (A40)', () => {
  it('says how many and what to do, and nothing when all were taken', () => {
    expect(leftOutText(chooseFiles(many(MAX_FILES)).leftOut)).toBeNull()
    expect(leftOutText(chooseFiles(many(MAX_FILES + 1)).leftOut)).toBe('HealthLine takes up to 50 files at a time. The first 50 were taken and 1 was left out. Add it next.')
    const big = ['a', 'b', 'c', 'd', 'e'].map((n) => file(n, MAX_FILE_BYTES + 1))
    expect(leftOutText(chooseFiles(big).leftOut)).toBe('“a”, “b”, “c” and 2 more are larger than 100 MB. Split them into smaller files and add those.')
  })
})
