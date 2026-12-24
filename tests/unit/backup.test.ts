// Stage 7 part 1: backup and restore. Round trip on a throwaway data folder (back up, wipe, restore: same counts,
// same file hashes, a result's source file still opens), damaged and newer backups refused, a failed swap puts the
// data back, an interrupted swap is undone on start, and automatic backups keep the newest 5.
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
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
  copyId,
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
const broken = vi.hoisted(() => ({
  flush: null as string | null,
  remove: null as string | null,
  /** Unpacked files whose writing fails with an error, or silently loses its bytes. */
  write: null as string | null,
  lose: null as string | null,
  fds: new Set<number>()
}))
vi.mock('node:fs', async (original) => {
  const fs = await original<typeof import('node:fs')>()
  const { Writable } = await import('node:stream')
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
    createWriteStream: ((path: string, ...rest: []) => {
      const hit = (end: string | null): boolean => end !== null && String(path).includes('restore-incoming') && String(path).endsWith(end)
      if (hit(broken.write)) return new Writable({ write: (_c, _e, cb) => cb(Object.assign(new Error('EIO: i/o error'), { code: 'EIO' })) })
      if (hit(broken.lose)) {
        fs.writeFileSync(path, '')
        return new Writable({ write: (_c, _e, cb) => cb() })
      }
      return fs.createWriteStream(path, ...rest)
    }) as unknown as typeof fs.createWriteStream,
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
  broken.write = null
  broken.lose = null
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
      await pruneBackups(folder, 'auto', copyId(dataDir))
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

describe('audit of 1.4.0: backups', () => {
  const auto = (st: Store, folder: string, now: Date, force = true) =>
    runAutomaticBackup({ store: st, appVersion: '1.4.0', tempDir: join(work, 'tmp'), defaultFolder: folder, now, force })
  /** One automatic backup on a day of May 2026, with that day as its file date. */
  const autoOn = async (st: Store, folder: string, day: number): Promise<string> => {
    const now = new Date(2026, 4, day, 9, 0)
    const r = await auto(st, folder, now)
    expect(r).toMatchObject({ ran: true, ok: true })
    utimesSync(r.path!, now, now)
    return r.path!
  }
  /** A backup file with its list of contents changed. */
  const rewrite = (from: string, to: string, change: (m: Record<string, unknown>) => void): void => {
    const raw = gunzipSync(readFileSync(from))
    const len = raw.readUInt32LE(12)
    const m = JSON.parse(raw.subarray(16, 16 + len).toString('utf8')) as Record<string, unknown>
    change(m)
    const json = Buffer.from(JSON.stringify(m))
    const head = Buffer.from(raw.subarray(0, 16))
    head.writeUInt32LE(json.length, 12)
    writeFileSync(to, gzipSync(Buffer.concat([head, json, raw.subarray(16 + len)])))
  }
  const storedFile = (sourceFileId: string): string => join(dataDir, 'files', store.getSourceFile(sourceFileId)!.storedPath)

  it('A20: a file that could not be written while unpacking stops the restore', async () => {
    seed()
    const target = join(work, 'a20.hlbackup')
    await backup(target)
    for (const how of ['write', 'lose'] as const) {
      broken[how] = '.pdf'
      await expect(prepareRestore(target, dataDir)).rejects.toThrow(BackupError)
      expect(existsSync(join(dataDir, 'restore-incoming'))).toBe(false)
      broken[how] = null
    }
    expect((await prepareRestore(target, dataDir)).summary.results).toBeGreaterThan(0)
  })

  it('A21: incomplete automatic backups never push out the last complete one', async () => {
    const { sourceFileId } = seed()
    const folder = join(work, 'auto')
    setFrequency(store, 'daily')
    await autoOn(store, folder, 1)
    const complete = await autoOn(store, folder, 2)
    rmSync(storedFile(sourceFileId))
    const incomplete: string[] = []
    for (let d = 3; d <= 9; d++) incomplete.push(await autoOn(store, folder, d))
    const left = readdirSync(folder).sort().map((n) => join(folder, n))
    expect(left).toEqual([complete, ...incomplete.slice(-5)])
    expect(readSchedule(store, folder).last?.message).toContain('ferritin.pdf')
  })

  /** Damages the body of a backup; its list of contents stays readable. */
  const damageBody = (path: string): void => {
    const t = statSync(path).mtime
    const raw = gunzipSync(readFileSync(path))
    raw[raw.length - 5] ^= 0xff
    writeFileSync(path, gzipSync(raw))
    utimesSync(path, t, t)
  }

  it('A21: a newer backup with a damaged body never pushes out the last one that can be restored', async () => {
    const { sourceFileId } = seed()
    const folder = join(work, 'auto')
    setFrequency(store, 'daily')
    const good = await autoOn(store, folder, 1)
    const bad = await autoOn(store, folder, 2)
    damageBody(bad)
    rmSync(storedFile(sourceFileId))
    const incomplete: string[] = []
    for (let d = 3; d <= 9; d++) incomplete.push(await autoOn(store, folder, d))
    const left = readdirSync(folder).sort().map((n) => join(folder, n))
    expect(left).toContain(good)
    expect(left.filter((p) => incomplete.includes(p))).toEqual(incomplete.slice(-5))
  })

  it('A21: with only damaged newer backups, nothing older is deleted', async () => {
    seed()
    const folder = join(work, 'auto')
    setFrequency(store, 'daily')
    const made: string[] = []
    for (let d = 1; d <= 5; d++) made.push(await autoOn(store, folder, d))
    for (const p of made.slice(1)) damageBody(p)
    const last = join(folder, backupFileName('auto', new Date(2026, 4, 6, 9, 0)))
    copyFileSync(made[4], last)
    expect(await pruneBackups(folder, 'auto', copyId(dataDir))).toEqual([])
    expect(existsSync(made[0])).toBe(true)
  })

  it('A21: a safety backup that does not say what it misses is not taken for complete', async () => {
    const { sourceFileId } = seed()
    const folder = join(work, 'safety')
    mkdirSync(folder)
    const at = (day: number): string => join(folder, backupFileName('safety', new Date(2026, 4, day, 9, 0)))
    const save = async (day: number): Promise<void> => {
      await backup(at(day))
      utimesSync(at(day), new Date(2026, 4, day), new Date(2026, 4, day))
    }
    await save(1)
    rmSync(storedFile(sourceFileId))
    for (let d = 2; d <= 7; d++) {
      await save(d)
      rewrite(at(d), at(d), (m) => delete m.missingFiles) // as 1.4.0 wrote it
      utimesSync(at(d), new Date(2026, 4, d), new Date(2026, 4, d))
    }
    await pruneBackups(folder, 'safety')
    expect(readdirSync(folder).sort().map((n) => join(folder, n))).toEqual([1, 3, 4, 5, 6, 7].map(at))
  })

  it('round 3: an original in the wrong folder of the backup does not make it a complete one', async () => {
    const { sourceFileId } = seed()
    const folder = join(work, 'safety')
    mkdirSync(folder)
    const at = (day: number): string => join(folder, backupFileName('safety', new Date(2026, 4, day, 9, 0)))
    const here = storedFile(sourceFileId)
    for (let d = 1; d <= 7; d++) {
      if (d === 2) {
        mkdirSync(join(dataDir, 'files', 'archive'))
        renameSync(here, join(dataDir, 'files', 'archive', basename(here))) // moved by hand: HealthLine doesn't find it there
      }
      await backup(at(d))
      if (d > 1) rewrite(at(d), at(d), (m) => delete m.missingFiles)
      utimesSync(at(d), new Date(2026, 4, d), new Date(2026, 4, d))
    }
    await pruneBackups(folder, 'safety')
    expect(existsSync(at(1))).toBe(true)
    expect((await prepareRestore(at(7), dataDir)).summary.missingFiles).toEqual(['ferritin.pdf'])
    expect((await prepareRestore(at(1), dataDir)).summary.missingFiles).toEqual([])
  })

  it('A71: the original of a deleted report stays out of backups, though its finished import names it', async () => {
    const { sourceFileId } = seed()
    const file = store.getSourceFile(sourceFileId)!
    const report = store.listReports(file.profileId, 'confirmed').find((r) => r.sourceFileId === sourceFileId)!
    const batch = (id: string, reportId: string | null): void => {
      store.db.prepare("INSERT INTO import_batches (id, profile_id, started_at) VALUES (?, ?, '2026-01-01')").run(id, file.profileId)
      store.db.prepare("INSERT INTO import_batch_files (batch_id, idx, file_name, stored_path, state, report_id) VALUES (?, 0, 'ferritin.pdf', ?, 'done', ?)").run(id, file.storedPath, reportId)
    }
    batch('b1', report.id)
    store.deleteConfirmedReport(report.id) // its file could not be removed
    expect(store.getBatch('b1')!.files[0].storedPath).toBeNull()
    batch('b2', null) // as an earlier version left it
    const names = (await backup(join(work, 'a71b.hlbackup'))).manifest.entries.map((e) => e.name)
    expect(names).not.toContain(`files/${file.storedPath}`)
  })

  it('A21, A70: restoring says which originals are missing and counts what the database holds, for older backups too', async () => {
    const { sourceFileId } = seed()
    const before = (await backup(join(work, 'whole.hlbackup'))).summary
    expect(before.missingFiles).toEqual([])
    rmSync(storedFile(sourceFileId))
    const target = join(work, 'incomplete.hlbackup')
    const made = await backup(target)
    expect(made.manifest.missingFiles).toEqual(['ferritin.pdf'])
    expect((await prepareRestore(target, dataDir)).summary.missingFiles).toEqual(['ferritin.pdf'])
    // A backup from before the mark, whose list of contents gives other counts.
    const old = join(work, 'older.hlbackup')
    rewrite(target, old, (m) => {
      delete m.missingFiles
      m.profiles = [{ name: 'Rami Haddad', results: 999, documents: 999 }]
    })
    const { summary } = await prepareRestore(old, dataDir)
    expect(summary.missingFiles).toEqual(['ferritin.pdf'])
    expect(summary.profiles).toEqual(before.profiles)
    expect(summary.results).toBe(before.results)
  })

  it('A70: results of a replaced report are not counted', async () => {
    const { resultId } = seed()
    const rami = async (name: string) => (await backup(join(work, name))).summary.profiles.find((p) => p.name === 'Rami Haddad')!
    expect((await rami('one.hlbackup')).results).toBe(1)
    store.db.prepare("UPDATE reports SET status = 'superseded' WHERE id = ?").run(store.getResult(resultId)!.reportId)
    expect((await rami('two.hlbackup')).results).toBe(0)
  })

  it('A67: two copies sharing a folder only delete their own old backups, and leave the ones they cannot tell apart', async () => {
    seed()
    const folder = join(work, 'shared')
    mkdirSync(folder)
    const portable = Store.open(join(work, 'portable'))
    try {
      portable.createProfile({ name: 'Lina Haddad', dateOfBirth: '1990-05-05', sex: 'female' })
      setFrequency(store, 'daily')
      setFrequency(portable, 'daily')
      // Made before this version: no mark of the copy that made it.
      const old = join(folder, backupFileName('auto', new Date(2026, 3, 1, 9, 0)))
      await backup(old)
      utimesSync(old, new Date(2026, 3, 1), new Date(2026, 3, 1))
      const theirs: string[] = []
      for (let d = 1; d <= 5; d++) theirs.push(await autoOn(portable, folder, d))
      const mine: string[] = []
      for (let d = 6; d <= 12; d++) mine.push(await autoOn(store, folder, d))
      const left = readdirSync(folder).sort().map((n) => join(folder, n))
      expect(left).toEqual([old, ...theirs, ...mine.slice(-5)])
    } finally {
      portable.close()
    }
  })

  it('A67: the mark belongs to the data folder, so restoring the other copy\u2019s backup does not take it over', async () => {
    seed()
    const mine = copyId(dataDir)
    expect(mine).toMatch(/^[0-9a-f-]{36}$/)
    const target = join(work, 'theirs.hlbackup')
    await backup(target)
    await prepareRestore(target, dataDir)
    store.close()
    swapInRestore(dataDir)
    store = Store.open(dataDir)
    expect(copyId(dataDir)).toBe(mine)
    expect(copyId(join(work, 'elsewhere'))).toBeNull() // no folder to keep it in: nothing can be told apart
  })

  it('A69: a folder inside the app\u2019s own data is refused, and backups already in there are not backed up again', async () => {
    seed()
    const inside = join(dataDir, 'files', 'my backups')
    mkdirSync(inside)
    expect(() => setFolder(store, inside)).toThrow(/own data folder/)
    expect(() => setFolder(store, dataDir.toUpperCase())).toThrow(/own data folder/)
    expect(readSchedule(store, 'x').folder).toBeNull()
    setFolder(store, `${dataDir} safety`) // a folder beside it is fine
    // Chosen before this version: still saved there, with a warning, and never inside the next one.
    store.setSetting('backup.folder', inside)
    setFrequency(store, 'daily')
    await autoOn(store, inside, 1)
    const r = await auto(store, inside, new Date(2026, 4, 2, 9, 0))
    expect(readSchedule(store, 'x').last?.message).toMatch(/own data folder/)
    const { manifest } = await readBackup(r.path!, { workDir: join(work, 'check'), extractFiles: false })
    expect(manifest.entries.filter((e) => e.name.includes('.hlbackup'))).toEqual([])
  })

  it('A71: a file nothing refers to any more is not backed up again; anything else in the folder is', async () => {
    const { sourceFileId } = seed()
    const left = writeOriginal(store, textPdf([['Deleted']]), 'application/pdf', 'deleted.pdf')
    writeFileSync(join(dataDir, 'files', 'page-00000000-0000-4000-8000-000000000000.png'), 'x')
    writeFileSync(join(dataDir, 'files', 'put here by hand.txt'), 'mine')
    // The kept original of an import that failed is still needed for its Retry.
    const p = store.listProfiles()[0]
    const waiting = writeOriginal(store, textPdf([['Waiting']]), 'application/pdf', 'waiting.pdf')
    store.db.prepare("INSERT INTO import_batches (id, profile_id, started_at) VALUES ('b1', ?, '2026-01-01')").run(p.id)
    store.db.prepare("INSERT INTO import_batch_files (batch_id, idx, file_name, stored_path, state) VALUES ('b1', 0, 'waiting.pdf', ?, 'failed')").run(waiting)
    const names = (await backup(join(work, 'a71.hlbackup'))).manifest.entries.map((e) => e.name)
    expect(names).not.toContain(`files/${left}`)
    expect(names.some((n) => n.startsWith('files/page-00000000'))).toBe(false)
    expect(names).toContain('files/put here by hand.txt')
    expect(names).toContain(`files/${waiting}`)
    expect(names).toContain(`files/${store.getSourceFile(sourceFileId)!.storedPath}`)
  })

  it('A72: a new folder gets its first backup straight away, and only then waits for the next one', async () => {
    seed()
    const first = join(work, 'first')
    const second = join(work, 'second')
    mkdirSync(first)
    setFrequency(store, 'weekly')
    setFolder(store, first)
    expect((await auto(store, first, new Date(2026, 4, 1, 9, 0), false)).ran).toBe(true)
    setFolder(store, first) // the same folder again changes nothing
    expect((await auto(store, first, new Date(2026, 4, 1, 10, 0), false)).ran).toBe(false)
    setFolder(store, second) // not there yet (a drive not plugged in): still owed
    expect(await auto(store, first, new Date(2026, 4, 1, 11, 0), false)).toMatchObject({ ran: true, ok: false })
    mkdirSync(second)
    expect(await auto(store, first, new Date(2026, 4, 1, 12, 0), false)).toMatchObject({ ran: true, ok: true })
    expect(readdirSync(second)).toHaveLength(1)
    expect((await auto(store, first, new Date(2026, 4, 1, 13, 0), false)).ran).toBe(false)
  })
})
