// Audit 2026-12-13 (A23, A29, A31): data written by a newer HealthLine is refused without writes; a background
// document read that fails while saving is recorded as failed; page pictures from a rolled-back step are removed;
// a backup names the stored files that were missing; screen calls are refused while HealthLine restarts; test-only
// switches have no effect in the packaged app.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CATALOGUE } from '../../src/main/db/catalogue'
import { encodePng } from '../../src/main/extract/image/decode'
import { DB_FILE, LATEST_SCHEMA_VERSION, NewerDataError } from '../../src/main/db/database'
import { textPdf } from '../support/demo-documents'
import { Store } from '../../src/main/db/store'
import { removeOriginal, sha256, writeOriginal } from '../../src/main/files'
import { writeBackup } from '../../src/main/services/backup'
import { addDocuments, documentsIdle, recoverDocuments } from '../../src/main/services/documents'
import { savePages } from '../../src/main/services/pages'
import { guardWhileRestarting, markRestarting, resetRestartingForTests } from '../../src/main/restart-guard'
import { scrubTestSwitches } from '../../src/main/test-switches'

const root = join(process.cwd(), '.test-data')
let dir: string
let store: Store | null

beforeEach(() => {
  mkdirSync(root, { recursive: true })
  dir = mkdtempSync(join(root, 'reliability-'))
  store = Store.open(dir)
  store.seedCatalogue(CATALOGUE)
})

afterEach(async () => {
  await documentsIdle()
  store?.close()
  rmSync(dir, { recursive: true, force: true })
})

const profile = (s: Store): string => s.createProfile({ name: 'Rami Haddad', dateOfBirth: '1984-03-12', sex: 'male' }).id

describe('data saved by a newer HealthLine (A23)', () => {
  it('refuses to open it, with plain words, and writes nothing', () => {
    store!.close()
    store = null
    const path = join(dir, DB_FILE)
    const raw = new DatabaseSync(path)
    raw.prepare('INSERT INTO schema_version (version, name, applied_at) VALUES (?, ?, ?)').run(LATEST_SCHEMA_VERSION + 1, 'from the future', '2027-01-01T00:00:00.000Z')
    raw.exec('PRAGMA wal_checkpoint(TRUNCATE)')
    raw.close()
    const before = statSync(path).mtimeMs
    const size = statSync(path).size
    let caught: unknown
    try {
      Store.open(dir)
    } catch (err) {
      caught = err
    }
    expect(caught).toBeInstanceOf(NewerDataError)
    expect((caught as Error).message).toBe('This data was saved by a newer HealthLine. Update HealthLine to open it.')
    expect(statSync(path).mtimeMs).toBe(before)
    expect(statSync(path).size).toBe(size)
    const check = new DatabaseSync(path, { readOnly: true })
    expect((check.prepare('SELECT MAX(version) AS v FROM schema_version').get() as { v: number }).v).toBe(LATEST_SCHEMA_VERSION + 1)
    check.close()
  })
})

describe('background document reading (A29a)', () => {
  it('records a reading whose save fails as failed, with no unhandled rejection', async () => {
    const s = store!
    const pid = profile(s)
    const bytes = textPdf([['Invented clinic letter']])
    const file = { name: 'letter.pdf', bytes: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) }
    const real = s.saveDocumentText.bind(s)
    let calls = 0
    const spy = vi.spyOn(s, 'saveDocumentText').mockImplementation((id, r) => {
      calls++
      if (calls === 1) throw new Error('database is locked')
      return real(id, r)
    })
    const unhandled: unknown[] = []
    const onUnhandled = (e: unknown) => unhandled.push(e)
    process.on('unhandledRejection', onUnhandled)
    try {
      const { outcomes } = addDocuments(s, pid, [{ file, kind: 'prescription', title: 'Letter', datedOn: '2026-12-01', author: null, note: null }], {
        readText: async () => ({ pageCount: 1, pages: [{ page: 1, source: 'text', text: 'Invented clinic letter' }], failedPages: [] })
      })
      expect(outcomes[0].kind).toBe('added')
      await documentsIdle()
      await new Promise((r) => setTimeout(r, 20))
      const id = (outcomes[0] as { documentId: string }).documentId
      expect(s.getDocument(id)?.textState).toBe('failed')
      expect(unhandled).toEqual([])
    } finally {
      process.off('unhandledRejection', onUnhandled)
      spy.mockRestore()
    }
    // recoverDocuments uses the same path; nothing is left reading.
    recoverDocuments(s, {})
    await documentsIdle()
  })
})

describe('page pictures of a rolled-back import step (A29c)', () => {
  it('are removed from the files folder', () => {
    const s = store!
    const pid = profile(s)
    const reportId = s.createReport({ profileId: pid, labName: 'Invented Lab', collectedAt: '2026-01-10T08:00:00', status: 'pending_review', sourceKind: 'scan', pages: 1 })
    const png = encodePng({ width: 2, height: 2, channels: 1, data: new Uint8Array([0, 255, 255, 0]) })
    const pngs = () => (existsSync(s.filesDir) ? readdirSync(s.filesDir).filter((f) => f.startsWith('page-')) : [])
    expect(() =>
      s.transaction(() => {
        savePages(s, reportId, {
          kind: 'scan-pdf',
          pageCount: 1,
          pages: [{ page: 1, source: 'ocr', width: 100, height: 140, items: [], image: { imageId: null, rotation: 0, deskewDegrees: 0, perspective: false }, meanConf: 0.9 }],
          images: new Map([[1, png]]),
          failedPages: []
        })
        expect(pngs()).toHaveLength(1)
        throw new Error('a later part of the step failed')
      })
    ).toThrow(/later part/)
    expect(pngs()).toEqual([])
    // Outside a rolled-back step the picture stays.
    savePages(s, reportId, {
      kind: 'scan-pdf',
      pageCount: 1,
      pages: [{ page: 1, source: 'ocr', width: 100, height: 140, items: [], image: { imageId: null, rotation: 0, deskewDegrees: 0, perspective: false }, meanConf: 0.9 }],
      images: new Map([[1, png]]),
      failedPages: []
    })
    expect(pngs()).toHaveLength(1)
  })
})

describe('backups with a missing stored file (A29d)', () => {
  it('saves the rest and names the missing file in the result', async () => {
    const s = store!
    const pid = profile(s)
    const bytes = textPdf([['Invented Lab', 'Ferritin 38 ng/mL']])
    const storedPath = writeOriginal(s, bytes, 'application/pdf', 'ferritin.pdf')
    s.addSourceFile({ profileId: pid, sha256: sha256(bytes), storedPath, mime: 'application/pdf', originalName: 'ferritin.pdf', sizeBytes: bytes.length })
    const kept = writeOriginal(s, bytes, 'application/pdf', 'kept.pdf')
    s.addSourceFile({ profileId: pid, sha256: 'b'.repeat(64), storedPath: kept, mime: 'application/pdf', originalName: 'kept.pdf', sizeBytes: bytes.length })
    removeOriginal(s, storedPath)
    const res = await writeBackup({ store: s, appVersion: '1.0.1', target: join(dir, 'out.hlbackup'), tempDir: join(dir, 'tmp') })
    expect(res.missingFiles).toEqual(['ferritin.pdf'])
    expect(res.summary.files).toBe(1)
  })

  it('reports nothing missing when every file is there', async () => {
    const res = await writeBackup({ store: store!, appVersion: '1.0.1', target: join(dir, 'out.hlbackup'), tempDir: join(dir, 'tmp') })
    expect(res.missingFiles).toEqual([])
  })
})

describe('screen calls while HealthLine restarts (A29b)', () => {
  afterEach(() => resetRestartingForTests())
  it('are refused with plain words once a restore has closed the data', async () => {
    const fn = guardWhileRestarting((a: number) => a + 1)
    expect(await fn(1)).toBe(2)
    markRestarting()
    await expect(async () => fn(1)).rejects.toThrow('HealthLine is restarting. Wait a moment; it opens again by itself.')
  })
})

describe('test-only switches (A31), and the page the window loads (A75)', () => {
  it('are removed in the packaged app and kept in development', () => {
    const env = (): NodeJS.ProcessEnv => ({ HEALTHLINE_AI_STANDIN: '1', HEALTHLINE_TODAY: '2026-01-01', HEALTHLINE_TEST_NO_RELAUNCH: '1', HEALTHLINE_DATA_DIR: 'D:/x', ELECTRON_RENDERER_URL: 'http://localhost:1/', PATH: 'p' })
    const packaged = env()
    scrubTestSwitches(packaged, true)
    expect(packaged).toEqual({ HEALTHLINE_DATA_DIR: 'D:/x', PATH: 'p' })
    const dev = env()
    scrubTestSwitches(dev, false)
    expect(dev).toEqual(env())
  })
})
