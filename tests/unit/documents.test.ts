// Stage 6 part 2: the Documents library: adding (checks, duplicates, kinds), text reading for search (pdf.js and
// OCR), links to timeline entries, removal of file + text + links, documents on the timeline, demo documents.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { renameSync } from 'node:fs'
import { deleteReport } from '../../src/main/services/delete-report'
import { discardReport } from '../../src/main/services/review'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { DocumentInput } from '../../src/shared/types'
import { CATALOGUE } from '../../src/main/db/catalogue'
import { ensureDemoProfile } from '../support/demo'
import { textPdf } from '../support/demo-documents'
import { Store } from '../../src/main/db/store'
import { findExcerpt, matchesAll, queryWords } from '../../src/core/search'
import {
  addDocuments,
  buildDocuments,
  documentsIdle,
  documentText,
  linkDocument,
  readDocumentText,
  readTextAgain,
  recoverDocuments,
  removeDocument,
  searchDocuments,
  suggestDate,
  unlinkDocument,
  updateDocument,
  type DocumentDeps
} from '../../src/main/services/documents'
import { addEvent, addMedicine, buildTimeline, changeDose, removeMedicine } from '../../src/main/services/timeline'

const root = join(process.cwd(), '.test-data')
let store: Store
let dir: string
let pid: string

beforeEach(() => {
  process.env.HEALTHLINE_TODAY = '2026-12-12'
  mkdirSync(root, { recursive: true })
  dir = mkdtempSync(join(root, 'documents-'))
  store = Store.open(dir)
  store.seedCatalogue(CATALOGUE)
  pid = store.createProfile({ name: 'Rami Haddad', dateOfBirth: '1984-03-12', sex: 'male' }).id
})

afterEach(async () => {
  await documentsIdle()
  store.close()
  rmSync(dir, { recursive: true, force: true })
  delete process.env.HEALTHLINE_TODAY
})

const details: DocumentInput = { kind: 'prescription', title: 'Atorvastatin 20 mg', datedOn: '2026-12-03', author: 'Dr Nadim Saliba', note: null }
const pdf = (lines: string[]): ArrayBuffer => {
  const b = textPdf([lines])
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer
}
const stub = (text: string): DocumentDeps => ({ readText: async () => ({ pageCount: 1, pages: [{ page: 1, source: 'text', text }], failedPages: [] }) })
const files = (): string[] => readdirSync(join(dir, 'files'))

describe('adding documents', () => {
  it('keeps the original byte for byte and reads its text with pdf.js', async () => {
    const bytes = pdf(['Prescription (invented)', 'Atorvastatin 20 mg, one tablet daily'])
    const { outcomes, view } = addDocuments(store, pid, [{ ...details, file: { name: 'rx.pdf', bytes } }])
    expect(outcomes).toEqual([{ kind: 'added', fileName: 'rx.pdf', documentId: expect.any(String) }])
    expect(view.documents[0]).toMatchObject({ title: 'Atorvastatin 20 mg', kind: 'prescription', textState: 'reading', mime: 'application/pdf', fileName: 'rx.pdf' })
    await documentsIdle()
    const doc = buildDocuments(store, pid).documents[0]
    expect(doc).toMatchObject({ textState: 'read', pageCount: 1, failedPages: [] })
    const stored = readFileSync(join(dir, 'files', files()[0]))
    expect(Buffer.compare(stored, Buffer.from(bytes))).toBe(0)
    const text = documentText(store, doc.id)
    expect(text).toHaveLength(1)
    expect(text[0].source).toBe('text')
    expect(text[0].text).toContain('Atorvastatin 20 mg, one tablet daily')
  })

  it('checks every detail and every file on its own; one failure never stops the others', () => {
    const ok = { ...details, file: { name: 'a.pdf', bytes: pdf(['one']) } }
    const { outcomes } = addDocuments(
      store,
      pid,
      [
        ok,
        { ...details, kind: 'xray', file: { name: 'b.pdf', bytes: pdf(['two']) } },
        { ...details, datedOn: '2026-12-13', file: { name: 'c.pdf', bytes: pdf(['three']) } },
        { ...details, datedOn: '2026-02-30', file: { name: 'd.pdf', bytes: pdf(['four']) } },
        { ...details, title: '   ', file: { name: 'e.pdf', bytes: pdf(['five']) } },
        { ...details, file: { name: 'f.docx', bytes: new TextEncoder().encode('PK not a pdf').buffer } },
        { ...details, file: { name: 'g.pdf', bytes: new ArrayBuffer(0) } },
        { ...details, file: { name: 'h.pdf' } }
      ],
      stub('x')
    )
    expect(outcomes.map((o) => o.kind)).toEqual(['added', 'failed', 'failed', 'failed', 'failed', 'failed', 'failed', 'failed'])
    const messages = outcomes.flatMap((o) => (o.kind === 'failed' ? [o.message] : []))
    expect(messages).toEqual([
      'Choose what kind of document this is.',
      'The date on the document can’t be in the future.',
      'Choose the date on the document.',
      'Type the title.',
      'HealthLine keeps PDFs and photos (JPEG, PNG, HEIC). This file is neither.',
      'This file is empty or too large (100 MB at most).',
      'This file could not be read.'
    ])
    expect(files()).toHaveLength(1)
  })

  it('refuses the same file twice in a profile, naming the document it already is', () => {
    const bytes = pdf(['same'])
    addDocuments(store, pid, [{ ...details, file: { name: 'a.pdf', bytes } }], stub('x'))
    const { outcomes } = addDocuments(store, pid, [{ ...details, title: 'Other title', file: { name: 'copy.pdf', bytes } }], stub('x'))
    expect(outcomes[0]).toMatchObject({ kind: 'duplicate', message: 'copy.pdf is already in your documents as “Atorvastatin 20 mg” (3 Dec 2026).' })
    expect(files()).toHaveLength(1)
  })

  it('marks text it could not read as failed, and reads it again on request', async () => {
    let fail = true
    const deps: DocumentDeps = {
      readText: async () => {
        if (fail) throw new Error('boom')
        return { pageCount: 2, pages: [{ page: 1, source: 'ocr', text: 'Chest X-ray' }], failedPages: [2] }
      }
    }
    const id = (addDocuments(store, pid, [{ ...details, file: { name: 'a.pdf', bytes: pdf(['a']) } }], deps).outcomes[0] as { documentId: string }).documentId
    await documentsIdle()
    expect(buildDocuments(store, pid).documents[0].textState).toBe('failed')
    fail = false
    expect(readTextAgain(store, id, deps).documents[0].textState).toBe('reading')
    await documentsIdle()
    expect(buildDocuments(store, pid).documents[0]).toMatchObject({ textState: 'read', pageCount: 2, failedPages: [2] })
  })

  it('reads a photo with the local OCR', async () => {
    const photo = readFileSync(join(process.cwd(), 'samples', 'tune', 't08-zeitoun-fr-photo.png'))
    const read = await readDocumentText(new Uint8Array(photo), 'image/png')
    expect(read.pageCount).toBe(1)
    expect(read.pages[0].source).toBe('ocr')
    expect(read.pages[0].text.length).toBeGreaterThan(100)
  }, 120_000)
})

describe('changing and removing', () => {
  it('edits details with the same checks', () => {
    const id = (addDocuments(store, pid, [{ ...details, file: { name: 'a.pdf', bytes: pdf(['a']) } }], stub('x')).outcomes[0] as { documentId: string }).documentId
    const v = updateDocument(store, id, { kind: 'visit_note', title: 'Cardiology follow-up', datedOn: '2026-11-18', author: '  Dr Lina Khoury ', note: 'Bring ECG' })
    expect(v.documents[0]).toMatchObject({ kind: 'visit_note', title: 'Cardiology follow-up', datedOn: '2026-11-18', author: 'Dr Lina Khoury', note: 'Bring ECG' })
    expect(() => updateDocument(store, id, { ...details, title: 'x'.repeat(121) })).toThrow('Keep the title under 120 characters.')
    expect(() => updateDocument(store, 'nope', details)).toThrow('That document is no longer in HealthLine.')
  })

  it('removes the stored file, the text and the links', async () => {
    const med = addMedicine(store, pid, { kind: 'medicine', name: 'Atorvastatin', dose: '20 mg', frequency: 'daily', startsOn: '2026-12-03', endsOn: null, note: null }).medicines[0]
    const id = (addDocuments(store, pid, [{ ...details, file: { name: 'a.pdf', bytes: pdf(['Atorvastatin']) } }]).outcomes[0] as { documentId: string }).documentId
    await documentsIdle()
    linkDocument(store, id, { type: 'medicine', id: med.id })
    expect(files()).toHaveLength(1)
    expect(removeDocument(store, id).documents).toEqual([])
    expect(files()).toHaveLength(0)
    expect(store.profileDocumentText(pid)).toEqual([])
    expect(store.listDocumentLinks(pid)).toEqual([])
    expect(store.db.prepare('SELECT COUNT(*) AS n FROM document_links').get()).toEqual({ n: 0 })
  })

  it('keeps the document whole when its file cannot be deleted', () => {
    const id = (addDocuments(store, pid, [{ ...details, file: { name: 'a.pdf', bytes: pdf(['a']) } }], stub('x')).outcomes[0] as { documentId: string }).documentId
    // Stand-in for a file Windows refuses to let go: a folder in the way means it cannot be moved aside.
    const name = files()[0]
    mkdirSync(join(dir, 'files', `${name}.deleting`, 'inside'), { recursive: true })
    expect(() => removeDocument(store, id)).toThrow('HealthLine couldn\u2019t delete its copy of \u201cAtorvastatin 20 mg\u201d. Close any program that has it open and try again.')
    expect(buildDocuments(store, pid).documents.map((d) => d.id)).toEqual([id])
    expect(files()).toContain(name)
  })

  it('keeps the document and its file when the entry cannot be deleted (audit A68)', () => {
    const id = (addDocuments(store, pid, [{ ...details, file: { name: 'a.pdf', bytes: pdf(['a']) } }], stub('x')).outcomes[0] as { documentId: string }).documentId
    store.db.exec("CREATE TRIGGER no_delete BEFORE DELETE ON documents BEGIN SELECT RAISE(ABORT, 'disk I/O error'); END")
    expect(() => removeDocument(store, id)).toThrow('disk I/O error')
    expect(buildDocuments(store, pid).documents.map((d) => d.id)).toEqual([id])
    expect(files()).toHaveLength(1)
  })

  /** Runs fn with the database refusing to commit; tells what was in the files folder at that moment. */
  const commitFails = (fn: () => void): string[] => {
    const exec = store.db.exec.bind(store.db)
    let then: string[] = []
    store.db.exec = (sql: string) => {
      if (sql !== 'COMMIT') return exec(sql)
      then = files()
      throw new Error('disk I/O error')
    }
    try {
      fn()
    } finally {
      store.db.exec = exec
    }
    return then
  }

  it('keeps the document and its file when the database cannot commit the deletion (audit A68)', async () => {
    const id = (addDocuments(store, pid, [{ ...details, file: { name: 'a.pdf', bytes: pdf(['a']) } }], stub('x')).outcomes[0] as { documentId: string }).documentId
    await documentsIdle()
    const before = files()
    const bytes = readFileSync(join(dir, 'files', before[0]))
    const during = commitFails(() => expect(() => removeDocument(store, id)).toThrow('disk I/O error'))
    expect(during).toHaveLength(1) // still on the disk, whatever happens next
    expect(buildDocuments(store, pid).documents.map((d) => d.id)).toEqual([id])
    expect(files()).toEqual(before)
    expect(Buffer.compare(readFileSync(join(dir, 'files', before[0])), bytes)).toBe(0)
    removeDocument(store, id)
    expect(files()).toEqual([])
  })

  it('a report, its page pictures and its original are deleted together or not at all (audit of 1.4.0, round 3)', () => {
    /** A waiting report with an original and two page pictures. */
    const report = (tag: string): { id: string; names: string[] } => {
      const names = [`${tag}.pdf`, `page-${tag}1.png`, `page-${tag}2.png`]
      for (const n of names) writeFileSync(join(dir, 'files', n), n)
      const sourceFileId = store.addSourceFile({ profileId: pid, sha256: tag, storedPath: names[0], mime: 'application/pdf', originalName: 'lab.pdf', sizeBytes: 5 })
      const id = store.createReport({ profileId: pid, sourceFileId, labName: 'Lab', collectedAt: '2025-01-10', status: 'pending_review', sourceKind: 'scan' })
      store.addResult({ reportId: id, testId: null, reportedName: 'Ferritin', reportedText: '18', value: 18, status: 'pending' })
      for (const page of [1, 2]) store.saveReportPage({ reportId: id, page, view: 'image', reader: 'ocr', imageId: `${tag}${page}`, imagePath: names[page], failed: null, readingJson: null })
      return { id, names }
    }
    for (const [tag, remove] of [['a', deleteReport], ['b', discardReport]] as const) {
      const { id, names } = report(tag)
      if (remove === deleteReport) store.confirmReport(id)
      const block = join(dir, 'files', `${names[2]}.deleting`) // Windows refuses the second picture
      mkdirSync(join(block, 'inside'), { recursive: true })
      expect(() => remove(store, id)).toThrow('HealthLine couldn\u2019t delete its copy of this report. Close any program that has it open and try again.')
      expect(store.getReport(id)).not.toBeNull()
      expect(store.listReportResults(id)).toHaveLength(1)
      rmSync(block, { recursive: true })
      expect(files().sort()).toEqual([...names].sort())
      commitFails(() => expect(() => remove(store, id)).toThrow('disk I/O error'))
      expect(files().sort()).toEqual([...names].sort())
      remove(store, id)
      expect(store.getReport(id)).toBeNull()
      expect(files()).toEqual([])
    }
  })

  it('finishes or undoes at start a deletion that was cut off (audit A68)', async () => {
    const id = (addDocuments(store, pid, [{ ...details, file: { name: 'a.pdf', bytes: pdf(['a']) } }], stub('x')).outcomes[0] as { documentId: string }).documentId
    await documentsIdle()
    const [name] = files()
    // Cut off before the commit: the entry is still there, so its file comes back.
    renameSync(join(dir, 'files', name), join(dir, 'files', `${name}.deleting`))
    // Cut off after the commit: nothing refers to this one any more, so it goes.
    writeFileSync(join(dir, 'files', '00000000-0000-4000-8000-000000000000.pdf.deleting'), 'x')
    recoverDocuments(store, stub('x'))
    expect(files()).toEqual([name])
    expect(buildDocuments(store, pid).documents.map((d) => d.id)).toEqual([id])
  })

  it('refuses details that are not text instead of erasing them', () => {
    const id = (addDocuments(store, pid, [{ ...details, file: { name: 'a.pdf', bytes: pdf(['a']) } }], stub('x')).outcomes[0] as { documentId: string }).documentId
    expect(() => updateDocument(store, id, { ...details, note: 42 as never })).toThrow('The note must be text.')
    expect(() => updateDocument(store, id, { ...details, author: {} as never })).toThrow('The name of who it is from must be text.')
    expect(buildDocuments(store, pid).documents[0].author).toBe('Dr Nadim Saliba')
  })

  it('drops the text of a document removed while it was being read', async () => {
    let release: () => void = () => {}
    const gate = new Promise<void>((r) => (release = r))
    const deps: DocumentDeps = {
      readText: async () => {
        await gate
        return { pageCount: 1, pages: [{ page: 1, source: 'text', text: 'late' }], failedPages: [] }
      }
    }
    const id = (addDocuments(store, pid, [{ ...details, file: { name: 'a.pdf', bytes: pdf(['a']) } }], deps).outcomes[0] as { documentId: string }).documentId
    removeDocument(store, id)
    release()
    await documentsIdle()
    expect(store.db.prepare('SELECT COUNT(*) AS n FROM document_pages').get()).toEqual({ n: 0 })
  })
})

describe('links and the timeline', () => {
  it('links to timeline entries of the same profile only, and loses the link when the entry goes', () => {
    const v = addMedicine(store, pid, { kind: 'medicine', name: 'Atorvastatin', dose: '10 mg', frequency: 'daily', startsOn: '2026-02-03', endsOn: null, note: null })
    const med = v.medicines[0]
    changeDose(store, med.id, { dose: '20 mg', frequency: 'daily', on: '2026-12-01' })
    const sym = addEvent(store, pid, { kind: 'symptom', title: 'Abdominal pain', startsOn: '2026-08-28', endsOn: null, details: null }).events[0]
    const id = (addDocuments(store, pid, [{ ...details, file: { name: 'a.pdf', bytes: pdf(['a']) } }], stub('x')).outcomes[0] as { documentId: string }).documentId

    let doc = linkDocument(store, id, { type: 'medicine', id: med.id }).documents[0]
    doc = linkDocument(store, id, { type: 'event', id: sym.id }).documents[0]
    linkDocument(store, id, { type: 'medicine', id: med.id }) // twice is once
    expect(buildDocuments(store, pid).documents[0].links).toEqual([
      { type: 'event', id: sym.id, entryKind: 'symptom', label: 'Abdominal pain (symptom)', date: '2026-08-28' },
      { type: 'medicine', id: med.id, entryKind: 'medicine', label: 'Atorvastatin (medicine)', date: '2026-02-03' }
    ])
    expect(doc.links).toHaveLength(2)

    const other = store.createProfile({ name: 'Someone else', dateOfBirth: '1990-01-01', sex: 'female' }).id
    const theirs = addMedicine(store, other, { kind: 'medicine', name: 'X', dose: '1', frequency: null, startsOn: '2026-01-01', endsOn: null, note: null }).medicines[0]
    expect(() => linkDocument(store, id, { type: 'medicine', id: theirs.id })).toThrow('That timeline entry is no longer there.')
    expect(() => linkDocument(store, id, { type: 'report', id: 'nope' })).toThrow('That timeline entry is no longer there.')
    expect(() => linkDocument(store, id, { type: 'document', id } as never)).toThrow('Choose a timeline entry to link.')

    // On the timeline: the document is its own row; the medicine link shows on the dose change nearest 3 Dec.
    const tl = buildTimeline(store, pid)
    expect(tl.documents).toEqual([{ id, kind: 'prescription', title: 'Atorvastatin 20 mg', datedOn: '2026-12-03' }])
    const docRow = tl.entries.find((e) => e.kind === 'document')!
    expect(docRow).toMatchObject({ date: '2026-12-03', title: 'Atorvastatin 20 mg', detail: 'Prescription · Dr Nadim Saliba', docs: [] })
    const withDoc = tl.entries.filter((e) => e.docs.length)
    expect(withDoc.map((e) => [e.key.split(':').pop(), e.date])).toEqual([
      ['dose', '2026-12-01'],
      [sym.id, '2026-08-28']
    ])

    unlinkDocument(store, id, { type: 'event', id: sym.id })
    removeMedicine(store, med.id)
    expect(buildDocuments(store, pid).documents[0].links).toEqual([])
    expect(store.db.prepare('SELECT COUNT(*) AS n FROM document_links').get()).toEqual({ n: 0 })
  })
})

describe('demo documents', () => {
  it('gives the demo profile four invented documents with text and links, once', () => {
    const demo = ensureDemoProfile(store)
    ensureDemoProfile(store)
    const docs = buildDocuments(store, demo.id).documents
    expect(docs.map((d) => [d.datedOn, d.kind, d.title])).toEqual([
      ['2026-05-18', 'visit_note', 'Check-up: vitamin D and lipids'],
      ['2026-05-18', 'prescription', 'Vitamin D3 2000 IU'],
      ['2025-10-15', 'other', 'Flu vaccination record'],
      ['2024-10-02', 'imaging', 'Abdominal ultrasound']
    ])
    expect(docs.every((d) => d.textState === 'read')).toBe(true)
    expect(docs.find((d) => d.kind === 'prescription')!.links.map((l) => l.label)).toEqual(['Vitamin D3 (supplement)'])
    expect(docs.find((d) => d.kind === 'imaging')!.links.map((l) => l.label)).toEqual(['Heartburn (symptom)'])
    expect(docs.find((d) => d.kind === 'visit_note')!.links.map((l) => [l.label, l.date])).toEqual([['Dr Saliba (doctor’s note)', '2026-05-18']])
    expect(store.profileDocumentText(demo.id).some((p) => p.text.includes('Gallbladder: no stones.'))).toBe(true)
    expect(existsSync(join(dir, 'files'))).toBe(true)
    expect(files()).toHaveLength(4)
  })
})

describe('search', () => {
  it('ignores case and accents, needs every word, and keeps the original text in excerpts', () => {
    expect(queryWords('  Échographie,  ABDOMEN abdomen ')).toEqual(['echographie', 'abdomen'])
    expect(matchesAll(['Échographie abdominale', 'Dr Khoury'], ['echographie', 'khoury'])).toBe(true)
    expect(matchesAll(['Échographie abdominale'], ['echographie', 'khoury'])).toBe(false)
    expect(matchesAll(['anything'], [])).toBe(false)
    const text = 'Indication: douleurs.\nFoie: taille normale. Vésicule biliaire sans calcul. Conclusion: échographie normale.'
    expect(findExcerpt(text, ['vesicule'], 20)).toEqual({ before: '…taille normale. ', match: 'Vésicule', after: ' biliaire sans…' })
    expect(findExcerpt(text, ['indication'], 11)).toEqual({ before: '', match: 'Indication', after: ': douleurs.…' })
    expect(findExcerpt(text, ['scanner'])).toBeNull()
  })

  it('finds documents by their details or their text, with the page and an excerpt for text matches', () => {
    const demo = ensureDemoProfile(store)
    const docs = buildDocuments(store, demo.id).documents
    const id = (t: string) => docs.find((d) => d.title === t)!.id
    expect(searchDocuments(store, demo.id, 'gallbladder')).toEqual([
      { documentId: id('Abdominal ultrasound'), inText: { page: 1, excerpt: { before: '…normal size and echotexture. ', match: 'Gallbladder', after: ': no stones. Pancreas and…' } } }
    ])
    expect(searchDocuments(store, demo.id, 'SALIBA').map((h) => [h.documentId, h.inText])).toEqual([
      [id('Check-up: vitamin D and lipids'), null],
      [id('Vitamin D3 2000 IU'), null]
    ])
    expect(searchDocuments(store, demo.id, 'imaging').map((h) => h.documentId)).toEqual([id('Abdominal ultrasound')])
    expect(searchDocuments(store, demo.id, 'weight 82.9')[0].inText?.page).toBe(2)
    expect(searchDocuments(store, demo.id, 'saliba gallbladder')).toEqual([])
    // The excerpt shows the word the title doesn't already explain.
    expect(searchDocuments(store, demo.id, 'ultrasound gallbladder')[0].inText?.excerpt.match).toBe('Gallbladder')
    // Every word counts, however many are typed.
    expect(queryWords('a b c d e f g h i')).toHaveLength(9)
    expect(searchDocuments(store, demo.id, 'normal liver gallbladder stones pancreas kidneys conclusion ultrasound xyzzy')).toEqual([])
    expect(searchDocuments(store, demo.id, '   ')).toEqual([])
    expect(() => searchDocuments(store, demo.id, 'x'.repeat(201))).toThrow('Type at most 200 characters to search.')
  })
})

describe('suggesting the date (Ali, 2026-12-13)', () => {
  it('finds the labelled date with the real reader and reads the file only once when it is then added', async () => {
    const bytes = pdf(['Cedar Imaging Centre (invented)', 'Patient date of birth 14/07/1985', 'Date of examination: 18/11/2026'])
    let reads = 0
    const counting: DocumentDeps = { readText: async (b, m) => (reads++, readDocumentText(b, m)) }
    expect(await suggestDate({ name: 'us.pdf', bytes }, counting)).toEqual({ day: '2026-11-18', printed: '18/11/2026', page: 1 })
    const { outcomes } = addDocuments(store, pid, [{ ...details, kind: 'blood_test', datedOn: '2026-11-18', file: { name: 'us.pdf', bytes } }], counting)
    expect(outcomes[0].kind).toBe('added')
    await documentsIdle()
    expect(reads).toBe(1)
    expect(buildDocuments(store, pid).documents[0]).toMatchObject({ kind: 'blood_test', textState: 'read' })
  })

  it('suggests nothing when no usable date is printed, and refuses files that are not documents', async () => {
    expect(await suggestDate({ name: 'a.pdf', bytes: pdf(['Next visit 2027-02-01']) }, stub('Next visit 2027-02-01'))).toBeNull()
    expect(await suggestDate({ name: 'a.txt', bytes: new TextEncoder().encode('Date: 2026-01-01').buffer }, stub('Date: 2026-01-01'))).toBeNull()
    await expect(suggestDate({ name: 'a.pdf', bytes: new ArrayBuffer(0) })).rejects.toThrow(/empty/)
  })
})

describe('reading one file at a time (audit A42, A43)', () => {
  const page = (text: string) => ({ pageCount: 1, pages: [{ page: 1, source: 'text' as const, text }], failedPages: [] })
  /** A reader that records how many readings ran at once and how often each file was read. */
  const watched = () => {
    let now = 0
    const seen = { most: 0, reads: 0 }
    const deps: DocumentDeps = {
      readText: async () => {
        seen.reads++
        seen.most = Math.max(seen.most, ++now)
        await new Promise((r) => setTimeout(r, 5))
        now--
        return page('Date: 18/11/2026')
      }
    }
    return { seen, deps }
  }
  const lots = (n: number, tag: string) => Array.from({ length: n }, (_, i) => ({ name: `${tag}${i}.pdf`, bytes: pdf([`${tag} ${i}`]) }))

  it('reads files for date suggestions one after another, and loads each only when its turn comes', async () => {
    const { seen, deps } = watched()
    let loaded = 0
    const lazy = lots(4, 'turn').map((f) => ({ name: f.name, get bytes() { loaded++; return f.bytes } }))
    const all = lazy.map((f) => suggestDate(f, deps))
    await all[0]
    expect(loaded).toBeLessThan(4)
    expect((await Promise.all(all)).every((s) => s?.day === '2026-11-18')).toBe(true)
    expect(seen).toEqual({ most: 1, reads: 4 })
  })

  it('reads each of 50 files once, whether its suggestion came before or after it was added', async () => {
    const { seen, deps } = watched()
    const batch = lots(50, 'once')
    const suggestions = batch.map((f) => suggestDate(f, deps))
    await suggestions[30]
    addDocuments(store, pid, batch.map((file) => ({ ...details, file })), deps)
    await Promise.all([...suggestions, documentsIdle()])
    // A file added first and asked about afterwards is not read again either.
    const [late] = lots(1, 'late')
    addDocuments(store, pid, [{ ...details, file: late }], deps)
    await documentsIdle()
    expect(await suggestDate(late, deps)).toMatchObject({ day: '2026-11-18' })
    expect(seen).toEqual({ most: 1, reads: 51 })
  })

  it('reads the file again when asked to', async () => {
    const { seen, deps } = watched()
    const { outcomes } = addDocuments(store, pid, [{ ...details, file: lots(1, 'again')[0] }], deps)
    await documentsIdle()
    readTextAgain(store, (outcomes[0] as { documentId: string }).documentId, deps)
    await documentsIdle()
    expect(seen.reads).toBe(2)
  })

  it('reads the first 100 pages of a long document and says which were left', async () => {
    const b = textPdf(Array.from({ length: 103 }, (_, i) => [`Sheet number ${i + 1}`]))
    const read = await readDocumentText(new Uint8Array(b), 'application/pdf')
    expect(read.pages).toHaveLength(100)
    expect(read).toMatchObject({ pageCount: 103, failedPages: [101, 102, 103] })
  })
})
