// Stage 7 part 1: backup and restore. Round trip on a throwaway data folder (back up, wipe, restore: same counts,
// same file hashes, a result's source file still opens), damaged and newer backups refused, a failed swap puts the
// data back, an interrupted swap is undone on start, and automatic backups keep the newest 5.
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync, gzipSync } from 'node:zlib'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CATALOGUE } from '../../src/main/db/catalogue'
import { DatabaseSync } from 'node:sqlite'
import { DB_FILE, migrate } from '../../src/main/db/database'
import { ensureDemoProfile } from '../support/demo'
import { textPdf } from '../support/demo-documents'
import { Store } from '../../src/main/db/store'
import { readOriginal, sha256, writeOriginal } from '../../src/main/files'
import {
  BackupError,
  FOLDER_MISSING,
  RestoreRecoveryError,
  backupFileName,
  databaseFacts,
  isDue,
  latestSchemaVersion,
  madeBy,
  prepareRestore,
  pruneBackups,
  readBackup,
  readSchedule,
  recoverInterruptedRestore,
  runAutomaticBackup,
  setFolder,
  setFrequency,
  swapInRestore,
  writeBackup
} from '../../src/main/services/backup'

/** Names of files whose flush to disk, and whose removal, fail (a full or failing disk). */
const broken = vi.hoisted(() => ({ flush: null as string | null, remove: null as string | null, fds: new Set<number>() }))
vi.mock('node:fs', async (original) => {
  const fs = await original<typeof import('node:fs')>()
  const io = (): never => {
    throw Object.assign(new Error('EIO: i/o error'), { code: 'EIO' })
  }
  const patched = {
    ...fs,
    openSync: ((path: string, ...rest: [string]) => {
      const fd = fs.openSync(path, ...rest)
      if (broken.flush && String(path).endsWith(broken.flush)) broken.fds.add(fd)
      return fd
    }) as typeof fs.openSync,
    closeSync: (fd: number) => {
      broken.fds.delete(fd)
      fs.closeSync(fd)
    },
    fsyncSync: (fd: number) => (broken.fds.has(fd) ? io() : fs.fsyncSync(fd)),
    rmSync: ((path: string, o?: object) => (broken.remove && String(path).endsWith(broken.remove) ? io() : fs.rmSync(path, o))) as typeof fs.rmSync
  }
  return { ...patched, default: patched }
})

const root = join(process.cwd(), '.test-data')
let work: string
let dataDir: string
let store: Store

beforeEach(() => {
  mkdirSync(root, { recursive: true })
  work = mkdtempSync(join(root, 'backup-'))
  dataDir = join(work, 'data')
  store = Store.open(dataDir)
  store.seedCatalogue(CATALOGUE)
})

afterEach(() => {
  broken.flush = null
  broken.remove = null
  store?.close()
  rmSync(work, { recursive: true, force: true })
})

/** A profile with a report whose original PDF is stored, a corrected confirmed result, a setting and a timeline entry. */
function seed(): { resultId: string; sourceFileId: string } {
  ensureDemoProfile(store)
  const p = store.createProfile({ name: 'Rami Haddad', dateOfBirth: '1984-03-12', sex: 'male' })
  const bytes = textPdf([['Invented Lab', 'Ferritin 38 ng/mL']])
  const storedPath = writeOriginal(store, bytes, 'application/pdf', 'ferritin.pdf')
  const sourceFileId = store.addSourceFile({ profileId: p.id, sha256: sha256(bytes), storedPath, mime: 'application/pdf', originalName: 'ferritin.pdf', sizeBytes: bytes.length })
  const report = store.createReport({ profileId: p.id, sourceFileId, labName: 'Invented Lab', collectedAt: '2026-01-10T08:00:00', status: 'confirmed', sourceKind: 'pdf' })
  const resultId = store.addResult({ reportId: report, testId: 'ferritin', reportedName: 'Ferritin', reportedText: '38', value: 38, unit: 'ng/mL', status: 'confirmed', page: 1 })
  store.correctResult(resultId, 'value', 39, 'typed again')
  store.setSetting('test.setting', 'kept')
  return { resultId, sourceFileId }
}

function fileHashes(dir: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const n of readdirSync(join(dir, 'files')).sort()) out[n] = createHash('sha256').update(readFileSync(join(dir, 'files', n))).digest('hex')
  return out
}

const backup = (target: string, now?: Date) => writeBackup({ store, appVersion: '0.13.1', target, tempDir: join(work, 'tmp'), now })

describe('backup and restore', () => {
  it('round trip: back up, wipe, restore gives the same rows, the same files and working source links', async () => {
    const { resultId, sourceFileId } = seed()
    const before = databaseFacts(join(dataDir, DB_FILE))
    const hashes = fileHashes(dataDir)
    expect(Object.keys(hashes).length).toBeGreaterThan(1)
    const target = join(work, 'out', backupFileName('manual', new Date(2026, 11, 13, 14, 5)))
    mkdirSync(join(work, 'out'))
    const saved = await backup(target)
    expect(saved.path.endsWith('HealthLine backup 2026-12-13 1405.hlbackup')).toBe(true)
    expect(existsSync(`${target}.part`)).toBe(false)
    expect(saved.summary.results).toBe(before.profiles.reduce((a, p) => a + p.results, 0))
    expect(saved.summary.files).toBe(Object.keys(hashes).length)
    expect(saved.summary.profiles.map((p) => p.name)).toContain('Rami Haddad')

    // A replacement computer: an empty data folder.
    store.close()
    rmSync(dataDir, { recursive: true, force: true })
    store = Store.open(dataDir)
    expect(store.listProfiles()).toHaveLength(0)

    const prepared = await prepareRestore(target, dataDir)
    expect(prepared.summary.results).toBe(saved.summary.results)
    store.close()
    swapInRestore(dataDir, prepared.stagingDir)
    store = Store.open(dataDir)

    expect(databaseFacts(join(dataDir, DB_FILE)).tables).toEqual(before.tables)
    expect(fileHashes(dataDir)).toEqual(hashes)
    expect(existsSync(join(dataDir, 'restore-incoming'))).toBe(false)
    expect(existsSync(join(dataDir, 'restore-previous'))).toBe(false)
    expect(store.getSetting('test.setting')).toBe('kept')
    const r = store.getResult(resultId)
    expect(r?.value).toBe(39)
    expect(r?.reportedText).toBe('38')
    expect(store.listCorrections(resultId)).toHaveLength(1)
    // The chart point's link: result -> report -> source file -> the original bytes.
    const original = readOriginal(store, sourceFileId)
    expect(original.name).toBe('ferritin.pdf')
    expect(sha256(new Uint8Array(original.bytes))).toBe(store.getSourceFile(sourceFileId)?.sha256)
  })

  it('refuses a damaged file, a file that is not a backup, and leaves nothing unpacked', async () => {
    seed()
    const target = join(work, 'good.hlbackup')
    await backup(target)
    const raw = gunzipSync(readFileSync(target))
    raw[raw.length - 10] ^= 0xff // a byte inside the last stored file
    const bad = join(work, 'bad.hlbackup')
    writeFileSync(bad, gzipSync(raw))
    await expect(prepareRestore(bad, dataDir)).rejects.toThrow(/damaged/)
    expect(existsSync(join(dataDir, 'restore-incoming'))).toBe(false)

    const cut = join(work, 'cut.hlbackup')
    writeFileSync(cut, readFileSync(target).subarray(0, 2000))
    await expect(prepareRestore(cut, dataDir)).rejects.toThrow(BackupError)

    const other = join(work, 'other.hlbackup')
    writeFileSync(other, 'hello')
    await expect(prepareRestore(other, dataDir)).rejects.toThrow('This is not a HealthLine backup file.')
  })

  it('refuses a backup from a newer HealthLine', async () => {
    seed()
    store.db.prepare('INSERT INTO schema_version (version, name, applied_at) VALUES (?, ?, ?)').run(latestSchemaVersion() + 1, 'future', new Date().toISOString())
    const target = join(work, 'newer.hlbackup')
    await backup(target)
    await expect(prepareRestore(target, dataDir)).rejects.toThrow(/newer version of HealthLine/)
  })

  it('a failed swap puts the current data back', async () => {
    seed()
    const target = join(work, 'b.hlbackup')
    await backup(target)
    const prepared = await prepareRestore(target, dataDir)
    store.close()
    rmSync(join(prepared.stagingDir, 'files'), { recursive: true, force: true }) // the second rename fails
    const facts = databaseFacts(join(dataDir, DB_FILE))
    const hashes = fileHashes(dataDir)
    expect(() => swapInRestore(dataDir, prepared.stagingDir)).toThrow(/left as it was/)
    expect(databaseFacts(join(dataDir, DB_FILE)).tables).toEqual(facts.tables)
    expect(fileHashes(dataDir)).toEqual(hashes)
    store = Store.open(dataDir)
  })

  it('when the finished mark cannot be flushed to disk, the current data comes back and the message is true', async () => {
    seed()
    const target = join(work, 'c.hlbackup')
    await backup(target)
    store.createProfile({ name: 'Added after the backup', dateOfBirth: '1990-05-05', sex: 'female' })
    const prepared = await prepareRestore(target, dataDir)
    store.close()
    const hashes = fileHashes(dataDir)
    broken.flush = 'swap-done'
    expect(() => swapInRestore(dataDir, prepared.stagingDir)).toThrow(/left as it was/)
    broken.flush = null
    recoverInterruptedRestore(dataDir)
    store = Store.open(dataDir)
    expect(store.listProfiles().map((p) => p.name)).toContain('Added after the backup')
    expect(fileHashes(dataDir)).toEqual(hashes)
  })

  it('when that mark cannot be taken back either, the restore stands and is never reported as undone', async () => {
    seed()
    const target = join(work, 'd.hlbackup')
    await backup(target)
    store.createProfile({ name: 'Added after the backup', dateOfBirth: '1990-05-05', sex: 'female' })
    const prepared = await prepareRestore(target, dataDir)
    store.close()
    broken.flush = 'swap-done'
    broken.remove = 'swap-done'
    expect(() => swapInRestore(dataDir, prepared.stagingDir)).not.toThrow()
    broken.flush = broken.remove = null
    recoverInterruptedRestore(dataDir)
    store = Store.open(dataDir)
    expect(store.listProfiles().map((p) => p.name)).toContain('Rami Haddad')
    expect(store.listProfiles().map((p) => p.name)).not.toContain('Added after the backup')
  })

  it('a swap cut off midway is undone on the next start', async () => {
    seed()
    store.close()
    const hashes = fileHashes(dataDir)
    // As if the power went after the database and files had moved aside and only the new database had moved in.
    const prev = join(dataDir, 'restore-previous')
    mkdirSync(prev)
    const { renameSync } = await import('node:fs')
    renameSync(join(dataDir, DB_FILE), join(prev, DB_FILE))
    renameSync(join(dataDir, 'files'), join(prev, 'files'))
    writeFileSync(join(dataDir, DB_FILE), 'not the real database')
    recoverInterruptedRestore(dataDir)
    expect(existsSync(prev)).toBe(false)
    expect(fileHashes(dataDir)).toEqual(hashes)
    store = Store.open(dataDir)
    expect(store.listProfiles().some((p) => p.name === 'Rami Haddad')).toBe(true)
  })
})

describe('restore safety', () => {
  it('an older backup is brought up to date before the swap', async () => {
    const latest = latestSchemaVersion()
    const oldDir = join(work, 'old')
    mkdirSync(join(oldDir, 'files'), { recursive: true })
    const db = new DatabaseSync(join(oldDir, DB_FILE))
    migrate(db, latest - 1)
    const target = join(work, 'old.hlbackup')
    await writeBackup({ store: { db, filesDir: join(oldDir, 'files') } as unknown as Store, appVersion: '0.12.0', target, tempDir: join(work, 'tmp') })
    db.close()
    const prepared = await prepareRestore(target, dataDir)
    expect(prepared.summary.schemaVersion).toBe(latest - 1)
    expect(databaseFacts(join(prepared.stagingDir, DB_FILE)).schemaVersion).toBe(latest)
    store.close()
    swapInRestore(dataDir, prepared.stagingDir)
    store = Store.open(dataDir)
    expect(store.schemaVersion()).toBe(latest)
  })

  it('refuses a backup whose database cannot be brought up to date, and changes nothing', async () => {
    seed()
    // The newest migration's row removed while its tables stay: running it again fails.
    store.db.prepare('DELETE FROM schema_version WHERE version = ?').run(latestSchemaVersion())
    const target = join(work, 'broken.hlbackup')
    await backup(target)
    store.db.prepare('INSERT INTO schema_version (version, name, applied_at) VALUES (?, ?, ?)').run(latestSchemaVersion(), 'back', new Date().toISOString())
    await expect(prepareRestore(target, dataDir)).rejects.toThrow(/could not be brought up to date/)
    expect(existsSync(join(dataDir, 'restore-incoming'))).toBe(false)
  })

  it('refuses a backup that says it unpacks to far more than its size', async () => {
    const manifest = {
      format: 1,
      app: 'HealthLine',
      appVersion: '0.13.1',
      schemaVersion: 1,
      createdAt: new Date().toISOString(),
      profiles: [],
      tables: {},
      entries: [{ name: DB_FILE, size: 20 * 1024 * 1024 * 1024, sha256: 'a'.repeat(64) }]
    }
    const json = Buffer.from(JSON.stringify(manifest))
    const head = Buffer.alloc(16)
    Buffer.from('HLBACKUP').copy(head)
    head.writeUInt32LE(1, 8)
    head.writeUInt32LE(json.length, 12)
    const bomb = join(work, 'bomb.hlbackup')
    writeFileSync(bomb, gzipSync(Buffer.concat([head, json, Buffer.alloc(1024)])))
    await expect(prepareRestore(bomb, dataDir)).rejects.toThrow(/far more than its size allows/)
    expect(existsSync(join(dataDir, 'restore-incoming'))).toBe(false)
  })

  it('a rollback cut off midway is finished on the next start without losing the kept data', async () => {
    seed()
    store.close()
    const hashes = fileHashes(dataDir)
    const facts = databaseFacts(join(dataDir, DB_FILE))
    const prev = join(dataDir, 'restore-previous')
    const discard = join(dataDir, 'restore-discard')
    mkdirSync(prev)
    mkdirSync(discard)
    const { renameSync } = await import('node:fs')
    // The kept database is already back; the kept files are still aside, the backup's files are in the data folder
    // and a stray copy of the backup's database sits in restore-discard.
    renameSync(join(dataDir, 'files'), join(prev, 'files'))
    mkdirSync(join(dataDir, 'files'))
    writeFileSync(join(dataDir, 'files', 'from-backup.pdf'), 'x')
    writeFileSync(join(discard, DB_FILE), 'the backup database')
    recoverInterruptedRestore(dataDir)
    expect(existsSync(prev)).toBe(false)
    expect(existsSync(discard)).toBe(false)
    expect(fileHashes(dataDir)).toEqual(hashes)
    expect(databaseFacts(join(dataDir, DB_FILE)).tables).toEqual(facts.tables)
    store = Store.open(dataDir)
  })

  it('when the data cannot be put back, start-up is stopped instead of opening an empty database', async () => {
    seed()
    store.close()
    const prev = join(dataDir, 'restore-previous')
    mkdirSync(prev)
    const { renameSync } = await import('node:fs')
    renameSync(join(dataDir, DB_FILE), join(prev, DB_FILE))
    writeFileSync(join(dataDir, 'restore-discard'), 'a file where a folder must go') // the put-back fails
    expect(() => recoverInterruptedRestore(dataDir)).toThrow(RestoreRecoveryError)
    expect(existsSync(join(prev, DB_FILE))).toBe(true)
    expect(existsSync(join(dataDir, DB_FILE))).toBe(false)
    // Once the obstacle is gone the next start puts it back.
    rmSync(join(dataDir, 'restore-discard'))
    recoverInterruptedRestore(dataDir)
    store = Store.open(dataDir)
    expect(store.listProfiles().some((p) => p.name === 'Rami Haddad')).toBe(true)
  })
})

describe('automatic backups', () => {
  it('is due daily after 23 hours and weekly after 7 days', () => {
    const now = new Date('2026-12-13T12:00:00Z')
    expect(isDue('off', null, now)).toBe(false)
    expect(isDue('daily', null, now)).toBe(true)
    expect(isDue('daily', '2026-12-12T14:00:00Z', now)).toBe(false)
    expect(isDue('daily', '2026-12-12T12:00:00Z', now)).toBe(true)
    expect(isDue('weekly', '2026-12-08T12:00:00Z', now)).toBe(false)
    expect(isDue('weekly', '2026-12-06T12:00:00Z', now)).toBe(true)
  })

  it('keeps the newest 5 it made and never touches other files', async () => {
    seed()
    const folder = join(work, 'usb')
    mkdirSync(folder)
    writeFileSync(join(folder, 'My notes.txt'), 'mine')
    writeFileSync(join(folder, 'HealthLine backup 2020-01-01 0000.hlbackup'), 'a backup made by hand')
    setFrequency(store, 'daily')
    setFolder(store, folder)
    for (let i = 0; i < 7; i++) {
      const now = new Date(2026, 11, 1 + i, 9, 0)
      const r = await runAutomaticBackup({ store, appVersion: '0.13.1', tempDir: join(work, 'tmp'), defaultFolder: join(work, 'default'), now })
      expect(r).toMatchObject({ ran: true, ok: true })
      utimesSync(r.path!, now, now)
      pruneBackups(folder, 'auto')
    }
    const left = readdirSync(folder).sort()
    expect(left.filter((n) => madeBy('auto', n))).toEqual([3, 4, 5, 6, 7].map((d) => `HealthLine automatic backup 2026-12-0${d} 0900.hlbackup`))
    expect(left).toContain('My notes.txt')
    expect(left).toContain('HealthLine backup 2020-01-01 0000.hlbackup')
    const s = readSchedule(store, join(work, 'default'))
    expect(s.last).toMatchObject({ ok: true, fileName: 'HealthLine automatic backup 2026-12-07 0900.hlbackup' })
    // Not due again an hour later.
    const again = await runAutomaticBackup({ store, appVersion: '0.13.1', tempDir: join(work, 'tmp'), defaultFolder: join(work, 'default'), now: new Date(2026, 11, 7, 10, 0) })
    expect(again.ran).toBe(false)
    // An automatic backup is a full backup that reads back.
    const { summary } = await readBackup(join(folder, left.filter((n) => madeBy('auto', n))[4]), { workDir: join(work, 'check'), extractFiles: false })
    expect(summary.profiles.map((p) => p.name)).toContain('Rami Haddad')
  })

  it('reports a missing folder in settings and does not create it', async () => {
    seed()
    const gone = join(work, 'unplugged')
    setFrequency(store, 'weekly')
    setFolder(store, gone)
    const r = await runAutomaticBackup({ store, appVersion: '0.13.1', tempDir: join(work, 'tmp'), defaultFolder: join(work, 'default') })
    expect(r).toMatchObject({ ran: true, ok: false })
    expect(existsSync(gone)).toBe(false)
    const s = readSchedule(store, join(work, 'default'))
    expect(s.last).toMatchObject({ ok: false, message: FOLDER_MISSING })
    expect(s.lastSavedAt).toBeNull()
  })
})

describe('restore waits for background work (A13)', () => {
  it('names what to wait for while an import or document reading runs, and nothing once it is done', async () => {
    const { markRunning } = await import('../../src/main/services/batch')
    const { restoreBlocker, backgroundWorkRunning } = await import('../../src/main/services/busy')
    const { addDocuments, documentsIdle } = await import('../../src/main/services/documents')
    expect(restoreBlocker()).toBeNull()
    markRunning('batch-in-progress', true)
    expect(restoreBlocker()).toBe('Wait for the import to finish, then restore.')
    expect(backgroundWorkRunning()).toBe(true)
    markRunning('batch-in-progress', false)
    expect(restoreBlocker()).toBeNull()

    const dataDir = mkdtempSync(join(root, 'busy-'))
    const store = Store.open(dataDir)
    try {
      const p = store.createProfile({ name: 'Rami Haddad', dateOfBirth: '1984-03-12', sex: 'male' })
      let finish: () => void = () => undefined
      const gate = new Promise<void>((r) => (finish = r))
      const readText = async () => {
        await gate
        return { pageCount: 1, pages: [{ page: 1, source: 'text' as const, text: 'Synthetic letter' }], failedPages: [] }
      }
      const pdf = textPdf([['Synthetic letter']])
      const out = addDocuments(store, p.id, [{ file: { name: 'letter.pdf', bytes: pdf.slice().buffer }, title: 'Letter', datedOn: '2025-11-04', kind: 'visit_note' }], { readText })
      expect(out.outcomes[0].kind).toBe('added')
      expect(restoreBlocker()).toBe('Wait for HealthLine to finish reading your documents, then restore.')
      finish()
      await documentsIdle()
      expect(restoreBlocker()).toBeNull()
    } finally {
      store.close()
      rmSync(dataDir, { recursive: true, force: true })
    }
  })
})

describe('restore notices work that finished during the safety copy (Codex review of 1.1.0)', () => {
  it('the write count moves when anything is saved, and not when the backup copy is read', async () => {
    const { databaseWrites } = await import('../../src/main/services/busy')
    const dataDir = mkdtempSync(join(root, 'writes-'))
    const store = Store.open(dataDir)
    try {
      const before = databaseWrites(store)
      store.db.exec(`VACUUM INTO '${join(dataDir, 'copy.sqlite').replace(/'/g, "''")}'`)
      expect(databaseWrites(store)).toBe(before)
      store.createProfile({ name: 'Rami Haddad', dateOfBirth: '1984-03-12', sex: 'male' })
      expect(databaseWrites(store)).toBeGreaterThan(before)
    } finally {
      store.close()
      rmSync(dataDir, { recursive: true, force: true })
    }
  })
})
