// Stage 7 part 1: backup and restore. One file, "HealthLine backup YYYY-MM-DD HHMM.hlbackup": a gzip stream of
//   "HLBACKUP" | format version (uint32 LE) | manifest length (uint32 LE) | manifest JSON | entry bytes, in manifest order.
// Entries are a consistent copy of the database (VACUUM INTO, never the live file) and every file under files/.
// Nothing else: the AI key lives in Windows Credential Manager and is not backed up.
// No electron import: every path is passed in, so unit tests run this in plain Node.
import { createHash, randomUUID } from 'node:crypto'
import {
  createReadStream,
  createWriteStream,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  closeSync,
  fsyncSync,
  openSync,
  statSync,
  statfsSync,
  writeFileSync
} from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { tmpdir } from 'node:os'
import { pipeline } from 'node:stream/promises'
import { DatabaseSync } from 'node:sqlite'
import { createGunzip, createGzip } from 'node:zlib'
import { missingFilesSentence } from '../../shared/backup-words'
import type { BackupFrequency, BackupSchedule, BackupSummary } from '../../shared/types'
import { DB_FILE, migrate } from '../db/database'
import type { Store } from '../db/store'

export const BACKUP_EXT = '.hlbackup'
export const BACKUP_FORMAT = 1
const MAGIC = Buffer.from('HLBACKUP', 'ascii')
const MAX_MANIFEST_BYTES = 64 * 1024 * 1024
/** Automatic backups kept in their folder (and "Before restore" copies in theirs). */
export const KEEP_AUTOMATIC = 5

export interface BackupEntry {
  name: string // 'healthline.db' or 'files/<relative path>'
  size: number
  sha256: string
}

export interface BackupManifest {
  format: number
  app: 'HealthLine'
  appVersion: string
  schemaVersion: number
  createdAt: string
  profiles: { name: string; results: number; documents: number }[]
  /** Row count of every table in the database copy; checked again on every read. */
  tables: Record<string, number>
  entries: BackupEntry[]
  /** Names of stored files that were missing when it was made: an incomplete backup when not empty (audit A21). Absent in backups made by 1.4.0 or earlier. */
  missingFiles?: string[]
  /** The copy of HealthLine that made an automatic backup (see copyId, audit A67). Absent in backups made by 1.4.0 or earlier. */
  copyId?: string
}

/** A failure with a sentence that can be shown as it is. */
export class BackupError extends Error {}

/** A restore that could not be put back on start: the database must not be opened or created (see recoverInterruptedRestore). */
export class RestoreRecoveryError extends Error {}

/** Flushes a file to the disk, so a power cut after a rename never leaves a renamed but empty file. */
export function flushFile(path: string): void {
  const fd = openSync(path, 'r+')
  try {
    fsyncSync(fd)
  } finally {
    closeSync(fd)
  }
}

/** Flushes every file under a folder (Windows cannot flush folders themselves). */
export function flushTree(dir: string): void {
  if (!existsSync(dir)) return
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name)
    if (e.isDirectory()) flushTree(p)
    else if (e.isFile()) flushFile(p)
  }
}

/**
 * The most a backup may unpack to, as a multiple of its file size. Originals (PDFs, JPEG/PNG/HEIC photos) are
 * already compressed and gzip barely shrinks them (about 1x); the SQLite copy, which is compacted by VACUUM INTO,
 * shrinks about 3-10x. A real backup is therefore well under 20x; 100x leaves room for a text-heavy database while
 * still refusing a crafted file that would fill the disk (gzip can reach about 1000x on repeated bytes).
 */
export const MAX_EXPANSION = 100
/** Small backups (a fresh install) may expand further: anything under this total is always allowed. */
const EXPANSION_FLOOR_BYTES = 64 * 1024 * 1024
/** Free space kept on the data drive after unpacking. */
export const FREE_SPACE_MARGIN_BYTES = 200 * 1024 * 1024

// ---------- names ----------

const pad = (n: number): string => String(n).padStart(2, '0')
/** "2026-12-13 1405" in local time. */
export function stamp(now: Date): string {
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}${pad(now.getMinutes())}`
}

export type BackupKind = 'manual' | 'auto' | 'safety'
const PREFIX: Record<BackupKind, string> = { manual: 'HealthLine backup', auto: 'HealthLine automatic backup', safety: 'Before restore' }

export function backupFileName(kind: BackupKind, now: Date): string {
  return `${PREFIX[kind]} ${stamp(now)}${BACKUP_EXT}`
}

/** Only files this feature named are ever pruned. */
export function madeBy(kind: 'auto' | 'safety', fileName: string): boolean {
  const re = new RegExp(`^${PREFIX[kind]} \\d{4}-\\d{2}-\\d{2} \\d{4}(?: \\(\\d+\\))?\\.hlbackup$`)
  return re.test(fileName)
}

/** folder/name, or "name (2)" etc. when that file is already there. */
export function freePath(folder: string, name: string): string {
  const stem = name.slice(0, -BACKUP_EXT.length)
  let path = join(folder, name)
  for (let i = 2; existsSync(path) || existsSync(`${path}.part`); i++) path = join(folder, `${stem} (${i})${BACKUP_EXT}`)
  return path
}

/** The "Before restore" copies sit next to the data folder, never inside it. */
export function safetyFolder(dataDir: string): string {
  return join(dirname(dataDir), `${basename(dataDir)} safety backups`)
}

const COPY_ID_FILE = 'backup-copy-id'
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'

/**
 * A random mark for this data folder, so the installed and the portable copy can share a backup folder and each
 * delete only its own old backups (audit A67). It is a file of its own, not a setting: a restore replaces the
 * settings, and would hand one copy's mark to the other. Null when it cannot be kept: then nothing is ever deleted.
 */
export function copyId(dataDir: string): string | null {
  const path = join(dataDir, COPY_ID_FILE)
  try {
    if (existsSync(path)) {
      const id = readFileSync(path, 'utf8').trim()
      if (new RegExp(`^${UUID}$`).test(id)) return id
    }
    const id = randomUUID()
    writeFileSync(path, id)
    return id
  } catch {
    return null
  }
}

function realPath(path: string): string {
  try {
    return realpathSync.native(path)
  } catch {
    return resolve(path)
  }
}

const INSIDE_DATA = "HealthLine's own data folder, where a restore could delete it"

/** True for the data folder itself and anything in it (also through a link or in other letter case). */
export function insideDataFolder(dataDir: string, folder: string): boolean {
  const rel = relative(realPath(dataDir), realPath(folder))
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel))
}

/** Backups never go into the app's own data folder: each one would hold the earlier ones (audit A69). */
export function checkBackupFolder(dataDir: string, folder: string): void {
  if (insideDataFolder(dataDir, folder)) throw new BackupError(`That folder is inside ${INSIDE_DATA}. Choose another folder.`)
}

// ---------- database facts ----------

let knownSchema: number | null = null
/** The newest schema this build of HealthLine knows (its migrations applied to an empty database). */
export function latestSchemaVersion(): number {
  if (knownSchema === null) {
    const db = new DatabaseSync(':memory:')
    try {
      knownSchema = migrate(db)
    } finally {
      db.close()
    }
  }
  return knownSchema
}

interface DbFacts {
  schemaVersion: number
  tables: Record<string, number>
  profiles: BackupManifest['profiles']
}

/** Opens a database copy read-only, checks its integrity and counts what it holds. */
export function databaseFacts(path: string): DbFacts {
  let db: DatabaseSync
  try {
    db = new DatabaseSync(path, { readOnly: true })
  } catch {
    throw new BackupError('The database in the backup could not be opened.')
  }
  try {
    const check = db.prepare('PRAGMA integrity_check').all() as { integrity_check: string }[]
    if (check.length !== 1 || check[0].integrity_check !== 'ok') throw new BackupError('The database in the backup is damaged.')
    const names = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as { name: string }[]).map((r) => r.name)
    if (!names.includes('schema_version') || !names.includes('profiles')) throw new BackupError('The backup does not hold a HealthLine database.')
    const tables: Record<string, number> = {}
    for (const n of names) tables[n] = Number((db.prepare(`SELECT COUNT(*) AS c FROM "${n.replace(/"/g, '""')}"`).get() as { c: number }).c)
    const schemaVersion = Number((db.prepare('SELECT MAX(version) AS v FROM schema_version').get() as { v: number | null }).v ?? 0)
    const docs = names.includes('documents') ? '(SELECT COUNT(*) FROM documents d WHERE d.profile_id = p.id)' : '0'
    const profiles = (
      db
        .prepare(
          `SELECT p.name AS name, (SELECT COUNT(*) FROM results r JOIN reports q ON q.id = r.report_id
             WHERE r.profile_id = p.id AND r.status = 'confirmed' AND q.status = 'confirmed') AS results, ${docs} AS documents
           FROM profiles p ORDER BY p.created_at, p.name`
        )
        .all() as { name: string; results: number; documents: number }[]
    ).map((r) => ({ name: String(r.name), results: Number(r.results), documents: Number(r.documents) }))
    return { schemaVersion, tables, profiles }
  } finally {
    db.close()
  }
}

// ---------- writing ----------

function listFiles(dir: string, rel = ''): string[] {
  if (!existsSync(dir)) return []
  const out: string[] = []
  for (const e of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const r = rel ? `${rel}/${e.name}` : e.name
    if (e.isDirectory()) out.push(...listFiles(join(dir, e.name), r))
    else if (e.isFile()) out.push(r)
  }
  return out
}

async function hashFile(path: string): Promise<{ size: number; sha256: string }> {
  const h = createHash('sha256')
  let size = 0
  for await (const chunk of createReadStream(path)) {
    h.update(chunk as Buffer)
    size += (chunk as Buffer).length
  }
  return { size, sha256: h.digest('hex') }
}

/** Plain words for a file-system failure. */
export function plainFsError(err: unknown): string {
  if (err instanceof BackupError) return err.message
  const code = (err as NodeJS.ErrnoException)?.code
  if (code === 'ENOSPC') return 'There is not enough space on that drive.'
  if (code === 'EACCES' || code === 'EPERM' || code === 'EROFS') return 'HealthLine is not allowed to save there. Choose another folder.'
  if (code === 'ENOENT') return 'The folder is not there.'
  if (code === 'EBUSY') return 'A file is in use by another program. Close it and try again.'
  return (err as Error)?.message || 'Something went wrong.'
}

export interface WriteBackupOptions {
  store: Store
  appVersion: string
  /** Where the finished file goes. A ".part" file is written beside it and renamed once checked. */
  target: string
  /** A folder for the database copy (deleted afterwards). */
  tempDir: string
  now?: Date
  /** Automatic backups: the mark of the copy that makes it (copyId). */
  copyId?: string | null
}

/** Every stored file the database points at. `name` is what the person calls it (page pictures are named by page);
 *  null for the kept original of an unfinished import, which is not part of the records. */
function storedFiles(dbPath: string): { path: string; name: string | null }[] {
  const db = new DatabaseSync(dbPath, { readOnly: true })
  try {
    const tables = new Set((db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((r) => r.name))
    const rows: { path: string; name: string | null }[] = []
    const add = (table: string, sql: string) => {
      if (tables.has(table)) rows.push(...(db.prepare(sql).all() as { path: string; name: string | null }[]))
    }
    add('source_files', 'SELECT stored_path AS path, original_name AS name FROM source_files')
    add('documents', 'SELECT stored_path AS path, original_name AS name FROM documents')
    add('report_pages', "SELECT image_path AS path, 'Page ' || page || ' picture' AS name FROM report_pages WHERE image_path IS NOT NULL")
    // A finished import whose report was deleted needs its original no more (audit A71).
    add('import_batch_files', "SELECT stored_path AS path, NULL AS name FROM import_batch_files WHERE stored_path IS NOT NULL AND NOT (state = 'done' AND report_id IS NULL)")
    return rows
  } finally {
    db.close()
  }
}

/**
 * Stored files the database points at that are not there (deleted or moved by hand): a backup is still saved, and
 * their names are reported so the person knows they are not in it. `there` holds paths below files/.
 */
function missingStoredFiles(dbPath: string, there: Set<string>): string[] {
  const missing = storedFiles(dbPath).flatMap((r) => (r.name !== null && !there.has(basename(r.path)) ? [r.name] : []))
  return [...new Set(missing)]
}

const OWN_FILE = new RegExp(`^(?:page-)?${UUID}\\.[a-z0-9.]+$`)

/**
 * Whether a file in the files folder goes into a backup. One that HealthLine named itself and nothing refers to any
 * more is left over from a deletion Windows refused: it must not come back with a restore (audit A71). Backups saved
 * in there are left out too (audit A69). Anything else is kept.
 */
function belongsInBackup(rel: string, inUse: Set<string>): boolean {
  const name = basename(rel)
  return inUse.has(name) || !(OWN_FILE.test(name) || /\.hlbackup(?:\.part)?$/i.test(name))
}

/** Writes a backup, then checks it from disk. Resolves only when it is saved and checked; on failure no file is left. */
export async function writeBackup(opts: WriteBackupOptions): Promise<{ path: string; summary: BackupSummary; manifest: BackupManifest; missingFiles: string[] }> {
  const { store, target } = opts
  mkdirSync(opts.tempDir, { recursive: true })
  const work = mkdtempSync(join(opts.tempDir, 'hl-backup-'))
  const part = `${target}.part`
  try {
    const dbCopy = join(work, DB_FILE)
    store.db.exec(`VACUUM INTO '${dbCopy.replace(/'/g, "''")}'`)
    const facts = databaseFacts(dbCopy)
    const plan: { name: string; path: string }[] = [{ name: DB_FILE, path: dbCopy }]
    const inUse = new Set(storedFiles(dbCopy).map((r) => basename(r.path)))
    const onDisk = listFiles(store.filesDir).filter((rel) => belongsInBackup(rel, inUse))
    for (const rel of onDisk) plan.push({ name: `files/${rel}`, path: join(store.filesDir, ...rel.split('/')) })
    const missingFiles = missingStoredFiles(dbCopy, new Set(onDisk))
    const entries: BackupEntry[] = []
    for (const p of plan) entries.push({ name: p.name, ...(await hashFile(p.path)) })
    const manifest: BackupManifest = {
      format: BACKUP_FORMAT,
      app: 'HealthLine',
      appVersion: opts.appVersion,
      schemaVersion: facts.schemaVersion,
      createdAt: (opts.now ?? new Date()).toISOString(),
      profiles: facts.profiles,
      tables: facts.tables,
      entries,
      missingFiles,
      ...(opts.copyId ? { copyId: opts.copyId } : {})
    }
    const json = Buffer.from(JSON.stringify(manifest), 'utf8')
    const head = Buffer.alloc(MAGIC.length + 8)
    MAGIC.copy(head, 0)
    head.writeUInt32LE(BACKUP_FORMAT, MAGIC.length)
    head.writeUInt32LE(json.length, MAGIC.length + 4)
    async function* body(): AsyncGenerator<Buffer> {
      yield head
      yield json
      for (const p of plan) for await (const chunk of createReadStream(p.path)) yield chunk as Buffer
    }
    rmSync(part, { force: true })
    await pipeline(body, createGzip({ level: 6 }), createWriteStream(part, { flags: 'wx' }))
    flushFile(part) // on disk before it is read back and renamed

    // Check before reporting success: read the file back from disk, every entry's size and sha256, the database's
    // integrity and its row counts.
    const failedCheck = new BackupError('The saved backup did not pass its check, so it was deleted. Try again; if it keeps failing, choose another drive.')
    let checked: { manifest: BackupManifest }
    try {
      checked = await readBackup(part, { workDir: join(work, 'check'), extractFiles: false })
    } catch {
      throw failedCheck
    }
    if (JSON.stringify(checked.manifest) !== JSON.stringify(manifest)) throw failedCheck
    renameSync(part, target)
    return { path: target, manifest, summary: summarize(manifest, statSync(target).size, facts.profiles, missingFiles), missingFiles }
  } catch (err) {
    rmSync(part, { force: true })
    throw err instanceof BackupError ? err : new BackupError(plainFsError(err))
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}

/** Counts and missing files come from the database in the backup, never from its list of contents (audit A70). */
function summarize(m: BackupManifest, sizeBytes: number, profiles: BackupManifest['profiles'], missingFiles: string[]): BackupSummary {
  return {
    createdAt: m.createdAt,
    appVersion: m.appVersion,
    schemaVersion: m.schemaVersion,
    profiles,
    results: profiles.reduce((a, p) => a + p.results, 0),
    documents: profiles.reduce((a, p) => a + p.documents, 0),
    files: m.entries.length - 1,
    missingFiles,
    sizeBytes
  }
}

// ---------- reading ----------

const damaged = (why: string): BackupError => new BackupError(`This backup is damaged (${why}). Use another backup.`)

/** Exact-size reads over a stream of chunks. */
class ByteReader {
  private buf: Buffer = Buffer.alloc(0)
  private readonly it: AsyncIterator<Buffer>
  private done = false
  constructor(src: AsyncIterable<Buffer>) {
    this.it = src[Symbol.asyncIterator]()
  }
  private async fill(): Promise<boolean> {
    if (this.done) return false
    let r: IteratorResult<Buffer>
    try {
      r = await this.it.next()
    } catch {
      throw damaged('it could not be unpacked')
    }
    if (r.done) {
      this.done = true
      return false
    }
    this.buf = this.buf.length ? Buffer.concat([this.buf, r.value]) : r.value
    return true
  }
  async exact(n: number): Promise<Buffer> {
    while (this.buf.length < n) if (!(await this.fill())) throw damaged('it ends too early')
    const out = this.buf.subarray(0, n)
    this.buf = this.buf.subarray(n)
    return out
  }
  async *take(n: number): AsyncGenerator<Buffer> {
    let left = n
    while (left > 0) {
      if (this.buf.length === 0 && !(await this.fill())) throw damaged('it ends too early')
      const k = Math.min(left, this.buf.length)
      const chunk = this.buf.subarray(0, k)
      this.buf = this.buf.subarray(k)
      left -= k
      yield chunk
    }
  }
  async atEnd(): Promise<boolean> {
    while (this.buf.length === 0) if (!(await this.fill())) return true
    return false
  }
}

const SAFE_NAME = /^files\/(?:[^/\\:*?"<>|\x00-\x1f]+\/)*[^/\\:*?"<>|\x00-\x1f]+$/

function checkManifest(raw: unknown): BackupManifest {
  const m = raw as BackupManifest
  if (!m || typeof m !== 'object' || m.app !== 'HealthLine') throw new BackupError('This is not a HealthLine backup file.')
  const okNum = (n: unknown): boolean => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0
  if (!okNum(m.schemaVersion) || typeof m.appVersion !== 'string' || typeof m.createdAt !== 'string' || !Array.isArray(m.entries) || !Array.isArray(m.profiles))
    throw damaged('its list of contents is not readable')
  if (!m.tables || typeof m.tables !== 'object') throw damaged('its list of contents is not readable')
  const seen = new Set<string>()
  for (const e of m.entries) {
    if (!e || typeof e.name !== 'string' || !okNum(e.size) || typeof e.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(e.sha256)) throw damaged('its list of contents is not readable')
    const parts = e.name.split('/')
    if ((e.name !== DB_FILE && !SAFE_NAME.test(e.name)) || parts.some((p) => p === '.' || p === '..') || seen.has(e.name.toLowerCase()))
      throw damaged('it names a file HealthLine would not write')
    seen.add(e.name.toLowerCase())
  }
  if (m.entries[0]?.name !== DB_FILE) throw damaged('the database is missing')
  for (const p of m.profiles) if (!p || typeof p.name !== 'string' || !okNum(p.results) || !okNum(p.documents)) throw damaged('its list of contents is not readable')
  return m
}

/** The start of a backup: its format and its list of contents, checked. */
async function readContents(reader: ByteReader): Promise<BackupManifest> {
  let head: Buffer
  try {
    head = await reader.exact(MAGIC.length + 8)
  } catch {
    throw new BackupError('This is not a HealthLine backup file.')
  }
  if (!head.subarray(0, MAGIC.length).equals(MAGIC)) throw new BackupError('This is not a HealthLine backup file.')
  const format = head.readUInt32LE(MAGIC.length)
  if (format > BACKUP_FORMAT) throw new BackupError('This backup was made by a newer version of HealthLine. Update HealthLine first, then restore it.')
  const len = head.readUInt32LE(MAGIC.length + 4)
  if (len === 0 || len > MAX_MANIFEST_BYTES) throw damaged('its list of contents is not readable')
  let raw: unknown
  try {
    raw = JSON.parse((await reader.exact(len)).toString('utf8'))
  } catch (err) {
    if (err instanceof BackupError) throw err
    throw damaged('its list of contents is not readable')
  }
  return checkManifest(raw)
}

/** Unpacks a backup file as a stream; `done` closes it. */
function unpack(file: string): { reader: ByteReader; done: () => void } {
  const src = createReadStream(file)
  const gz = createGunzip()
  src.on('error', (e) => gz.destroy(e))
  src.pipe(gz)
  return {
    reader: new ByteReader(gz as AsyncIterable<Buffer>),
    done: () => {
      gz.destroy()
      src.destroy()
    }
  }
}

/** Only the list of contents, without checking the rest; null when it can't be read. */
async function manifestOf(file: string): Promise<BackupManifest | null> {
  const { reader, done } = unpack(file)
  try {
    return await readContents(reader)
  } catch {
    return null
  } finally {
    done()
  }
}

export interface ReadOptions {
  /** The database copy is written here as healthline.db (and the files under files/ when extractFiles). */
  workDir: string
  extractFiles: boolean
  /** Refuse a backup from a newer schema than this before unpacking anything. */
  knownSchema?: number
}

/** Reads a backup from disk and checks every entry's size and sha256, then the database's integrity and row counts. */
export async function readBackup(file: string, opts: ReadOptions): Promise<{ manifest: BackupManifest; summary: BackupSummary }> {
  let size: number
  try {
    size = statSync(file).size
  } catch (err) {
    throw new BackupError(`The backup file could not be read. ${plainFsError(err)}`)
  }
  const { reader, done } = unpack(file)
  try {
    const manifest = await readContents(reader)
    if (opts.knownSchema !== undefined && manifest.schemaVersion > opts.knownSchema)
      throw new BackupError(
        `This backup was made by a newer version of HealthLine (${manifest.appVersion}). Update HealthLine first, then restore it.`
      )

    const total = manifest.entries.reduce((a, e) => a + e.size, 0)
    if (total > Math.max(size * MAX_EXPANSION, EXPANSION_FLOOR_BYTES)) throw damaged('it says it holds far more than its size allows')
    if (opts.extractFiles) {
      let free = Number.POSITIVE_INFINITY
      try {
        const fs = statfsSync(existsSync(opts.workDir) ? opts.workDir : dirname(opts.workDir))
        free = fs.bavail * fs.bsize
      } catch {
        // Unknown free space: the write itself reports a full drive.
      }
      if (total + FREE_SPACE_MARGIN_BYTES > free)
        throw new BackupError(`There is not enough free space to restore it: it needs about ${Math.ceil((total + FREE_SPACE_MARGIN_BYTES) / 1024 / 1024)} MB. Free some space and try again.`)
    }

    mkdirSync(opts.workDir, { recursive: true })
    for (const e of manifest.entries) {
      const isDb = e.name === DB_FILE
      const dest = isDb ? join(opts.workDir, DB_FILE) : opts.extractFiles ? join(opts.workDir, ...e.name.split('/')) : null
      const h = createHash('sha256')
      let n = 0
      const bytes = async function* (): AsyncGenerator<Buffer> {
        for await (const chunk of reader.take(e.size)) {
          h.update(chunk)
          n += chunk.length
          if (n > e.size) throw damaged('a stored file is larger than it says') // take() never yields more; kept as a guard
          yield chunk
        }
      }
      if (dest) {
        mkdirSync(dirname(dest), { recursive: true })
        await pipeline(bytes, createWriteStream(dest)) // a failed write stops everything here (audit A20)
      } else for await (const chunk of bytes()) void chunk
      if (n !== e.size || h.digest('hex') !== e.sha256) throw damaged(`${isDb ? 'the database' : 'a stored file'} does not match its check sum`)
      if (dest) {
        // What was read from the backup is right; what reached the disk is read back and must be the same.
        const written = await hashFile(dest)
        if (written.size !== e.size || written.sha256 !== e.sha256)
          throw new BackupError('A file from the backup was not saved whole on this computer. Check the drive and its free space, then try again.')
      }
    }
    if (!(await reader.atEnd())) throw damaged('it has extra data at the end')

    const facts = databaseFacts(join(opts.workDir, DB_FILE))
    if (facts.schemaVersion !== manifest.schemaVersion || JSON.stringify(facts.tables) !== JSON.stringify(sortKeys(manifest.tables)))
      throw damaged('the database does not match its list of contents')
    if (opts.knownSchema !== undefined && facts.schemaVersion > opts.knownSchema)
      throw new BackupError(`This backup was made by a newer version of HealthLine (${manifest.appVersion}). Update HealthLine first, then restore it.`)
    // By their place in files/, where HealthLine looks for them: one in a folder of its own would not be found again.
    const names = new Set(manifest.entries.map((e) => e.name.slice('files/'.length)))
    return { manifest, summary: summarize(manifest, size, facts.profiles, missingStoredFiles(join(opts.workDir, DB_FILE), names)) }
  } finally {
    done()
  }
}

function sortKeys(o: Record<string, number>): Record<string, number> {
  const out: Record<string, number> = {}
  for (const k of Object.keys(o).sort()) out[k] = o[k]
  return out
}

// ---------- restore ----------

export const INCOMING_DIR = 'restore-incoming'
const PREVIOUS_DIR = 'restore-previous'
const SWAP_DONE = 'swap-done'
const DISCARD_DIR = 'restore-discard'
const SWAPPED = [DB_FILE, `${DB_FILE}-wal`, `${DB_FILE}-shm`, 'files']

/** Checks a backup fully and unpacks it into <dataDir>/restore-incoming (same drive, so the swap is a rename). */
export async function prepareRestore(file: string, dataDir: string): Promise<{ stagingDir: string; manifest: BackupManifest; summary: BackupSummary }> {
  const stagingDir = join(dataDir, INCOMING_DIR)
  rmSync(stagingDir, { recursive: true, force: true })
  try {
    const { manifest, summary } = await readBackup(file, { workDir: stagingDir, extractFiles: true, knownSchema: latestSchemaVersion() })
    mkdirSync(join(stagingDir, 'files'), { recursive: true })
    migrateStaged(join(stagingDir, DB_FILE))
    flushTree(stagingDir) // the database and every file are on disk before anything is swapped
    return { stagingDir, manifest, summary }
  } catch (err) {
    rmSync(stagingDir, { recursive: true, force: true })
    throw err instanceof BackupError ? err : new BackupError(plainFsError(err))
  }
}

/**
 * Brings an older backup's database up to this build's schema before the swap, with the app's own migrations and the
 * same settings openDatabase uses, so a backup that cannot be opened is refused now rather than after the swap.
 */
function migrateStaged(path: string): void {
  let db: DatabaseSync | null = null
  try {
    db = new DatabaseSync(path)
    db.exec('PRAGMA journal_mode = DELETE') // one file, nothing left in a -wal beside it
    db.exec('PRAGMA foreign_keys = ON')
    migrate(db)
    const check = db.prepare('PRAGMA integrity_check').all() as { integrity_check: string }[]
    if (check.length !== 1 || check[0].integrity_check !== 'ok') throw new Error('integrity')
  } catch {
    throw new BackupError('This backup could not be brought up to date for this version of HealthLine, so nothing was changed. Use another backup.')
  } finally {
    db?.close()
  }
}

export function discardRestore(dataDir: string): void {
  rmSync(join(dataDir, INCOMING_DIR), { recursive: true, force: true })
}

/** Puts back whatever an unfinished swap moved aside. A finished swap only has its leftovers removed. */
function rollBack(dataDir: string): void {
  const prev = join(dataDir, PREVIOUS_DIR)
  if (!existsSync(prev)) return
  if (!existsSync(join(prev, SWAP_DONE))) {
    // When the old one is in restore-previous, whatever is in the data folder came from the backup. It is moved
    // aside first and deleted only once every kept item is back, so nothing is deleted before its replacement is in place.
    const discard = join(dataDir, DISCARD_DIR)
    mkdirSync(discard, { recursive: true })
    for (const name of SWAPPED) {
      const kept = join(prev, name)
      if (!existsSync(kept)) continue
      const current = join(dataDir, name)
      if (existsSync(current)) {
        rmSync(join(discard, name), { recursive: true, force: true }) // an earlier attempt's copy of the backup's item
        renameSync(current, join(discard, name))
      }
      renameSync(kept, current)
    }
  }
  rmSync(prev, { recursive: true, force: true })
  rmSync(join(dataDir, DISCARD_DIR), { recursive: true, force: true })
}

/** Deletes a file if it is there; false when it is still there afterwards. */
function takeBack(path: string): boolean {
  try {
    rmSync(path, { force: true })
  } catch {
    // Judged by what is on disk, below.
  }
  return !existsSync(path)
}

/**
 * Swaps the unpacked backup in: the current database and files folder move aside, the backup's move in, then the
 * old ones are deleted. The database must be closed first. A failure midway puts everything back as it was; a crash
 * midway is put back by recoverInterruptedRestore on the next start.
 */
export function swapInRestore(dataDir: string, stagingDir = join(dataDir, INCOMING_DIR)): void {
  if (!existsSync(join(stagingDir, DB_FILE))) throw new BackupError('The unpacked backup is missing. Choose the backup again.')
  const prev = join(dataDir, PREVIOUS_DIR)
  rollBack(dataDir)
  mkdirSync(prev, { recursive: true })
  try {
    for (const name of SWAPPED) if (existsSync(join(dataDir, name))) renameSync(join(dataDir, name), join(prev, name))
    renameSync(join(stagingDir, DB_FILE), join(dataDir, DB_FILE))
    renameSync(join(stagingDir, 'files'), join(dataDir, 'files'))
    writeFileSync(join(prev, SWAP_DONE), '')
    flushFile(join(prev, SWAP_DONE)) // the marker is on disk before the old copies are deleted
  } catch (err) {
    // A mark that never reached the disk for certain must not make the roll back (or the next start) take the swap
    // for finished and delete the old copies. When it cannot be taken back the swap is complete as it stands: every
    // item is in place and the mark is there, so the restore is done and is never reported as undone.
    if (!takeBack(join(prev, SWAP_DONE))) return
    try {
      rollBack(dataDir)
    } catch {
      throw new BackupError(`The restore could not finish. HealthLine will put your data back when it starts again. ${plainFsError(err)}`)
    }
    throw new BackupError(`The restore could not finish, so your data was left as it was. ${plainFsError(err)}`)
  }
  try {
    rmSync(prev, { recursive: true, force: true })
    rmSync(stagingDir, { recursive: true, force: true })
  } catch {
    // Leftovers are removed on the next start.
  }
}

/**
 * Run before the database is opened: finishes or undoes a restore that was cut off, and clears an unused unpack.
 * Throws RestoreRecoveryError when the data could not be put back: the caller must then not open (or create) the
 * database, which would start an empty one beside the kept data; the next start tries again.
 */
export function recoverInterruptedRestore(dataDir: string): void {
  let reason = ''
  try {
    rollBack(dataDir)
  } catch (err) {
    reason = plainFsError(err)
  }
  const prev = join(dataDir, PREVIOUS_DIR)
  if (existsSync(prev) && !existsSync(join(prev, SWAP_DONE)))
    throw new RestoreRecoveryError(
      `HealthLine couldn't finish putting back your data after a restore was interrupted. Your data is safe in the folder "${prev}". Close other programs that may be using files in the HealthLine data folder (or restart the computer), then open HealthLine again.${reason ? ` (${reason})` : ''}`
    )
  try {
    rmSync(join(dataDir, INCOMING_DIR), { recursive: true, force: true })
    if (existsSync(prev)) rmSync(prev, { recursive: true, force: true })
  } catch {
    // Leftovers of a finished restore or an unused unpack: tried again on the next start.
  }
}

// ---------- automatic backups ----------

/** A backup that was just written, read back whole and found good (what writeBackup returns). */
export interface VerifiedBackup {
  path: string
  missingFiles: string[]
}

/** What a full read of a backup finds: whole with every original, whole without some, or not readable. */
async function verifyBackup(path: string): Promise<'complete' | 'incomplete' | 'damaged'> {
  let work: string | null = null
  try {
    work = mkdtempSync(join(tmpdir(), 'hl-check-'))
    const { summary } = await readBackup(path, { workDir: work, extractFiles: false })
    return summary.missingFiles.length === 0 ? 'complete' : 'incomplete'
  } catch {
    return 'damaged'
  } finally {
    if (work) rmSync(work, { recursive: true, force: true })
  }
}

/**
 * Deletes the oldest backups this copy of HealthLine made beyond the newest KEEP_AUTOMATIC, but always keeps its last
 * complete one (audit A21). A backup only goes when a newer one has been read whole and found good, and one that may
 * be complete only when that newer one is complete: a list of contents alone proves nothing, as the rest can be
 * damaged. `verified` is the backup just written, so usually none has to be read again. Never touched: other files, another copy's automatic backups, and automatic ones that don't say
 * who made them (made by 1.4.0 or earlier, or not readable): they can't be told apart (audit A67). "Before restore" copies
 * have a folder per data folder, so all of them are this copy's. Never throws: tidying up must not fail a backup.
 */
export async function pruneBackups(folder: string, kind: 'auto' | 'safety', owner: string | null = null, verified: VerifiedBackup | null = null): Promise<string[]> {
  const removed: string[] = []
  try {
    const mine: { name: string; t: number; saysIncomplete: boolean; found: 'complete' | 'incomplete' | 'damaged' | null }[] = []
    for (const e of readdirSync(folder, { withFileTypes: true })) {
      if (!e.isFile() || !madeBy(kind, e.name)) continue
      const path = join(folder, e.name)
      const m = await manifestOf(path)
      if (kind === 'auto' && (owner === null || m?.copyId !== owner)) continue
      const found = verified && basename(verified.path) === e.name ? (verified.missingFiles.length === 0 ? 'complete' : 'incomplete') : null
      mine.push({ name: e.name, t: statSync(path).mtimeMs, saysIncomplete: Array.isArray(m?.missingFiles) && m.missingFiles.length > 0, found })
    }
    mine.sort((a, b) => b.t - a.t || b.name.localeCompare(a.name))
    if (mine.length <= KEEP_AUTOMATIC) return removed
    // From the newest: the first good one, and the first good one that is complete too.
    let good = -1
    let complete = -1
    for (let i = 0; i < mine.length && complete < 0; i++) {
      const f = mine[i]
      if (good >= 0 && f.saysIncomplete) continue // can't be the complete one: not worth reading
      f.found ??= await verifyBackup(join(folder, f.name))
      if (f.found !== 'damaged' && good < 0) good = i
      if (f.found === 'complete') complete = i
    }
    if (good < 0) return removed
    for (const [i, f] of mine.entries()) {
      if (i < KEEP_AUTOMATIC || i <= good || i === complete) continue
      // Newer than the last complete one (or there is none): it goes only when it is known to miss originals.
      if ((complete < 0 || i < complete) && !f.saysIncomplete && f.found !== 'incomplete') continue
      try {
        rmSync(join(folder, f.name), { force: true })
        removed.push(f.name)
      } catch {
        // In use or read-only: try again after the next backup.
      }
    }
  } catch {
    // The folder went away meanwhile: nothing more to tidy.
  }
  return removed
}

const KEY_FREQUENCY = 'backup.frequency'
const KEY_FOLDER = 'backup.folder'
const KEY_LAST = 'backup.lastAuto'
const KEY_LAST_SAVED = 'backup.lastAutoSavedAt'
/** '1' after the folder changed, until a backup is saved in the new one: due whatever the schedule says (audit A72). */
const KEY_NEW_FOLDER = 'backup.newFolder'
export const FOLDER_MISSING = "couldn't save, the folder isn't there"

type LastAuto = NonNullable<BackupSchedule['last']>

export function readSchedule(store: Store, defaultFolder: string, running = false): BackupSchedule {
  const f = store.getSetting(KEY_FREQUENCY)
  let last: LastAuto | null = null
  try {
    const raw = store.getSetting(KEY_LAST)
    if (raw) last = JSON.parse(raw) as LastAuto
  } catch {
    last = null
  }
  return {
    frequency: f === 'daily' || f === 'weekly' ? f : 'off',
    folder: store.getSetting(KEY_FOLDER),
    defaultFolder,
    last,
    lastSavedAt: store.getSetting(KEY_LAST_SAVED),
    running
  }
}

export function setFrequency(store: Store, frequency: BackupFrequency): void {
  store.setSetting(KEY_FREQUENCY, frequency)
}

/** Refuses a folder inside the app's own data folder. */
export function setFolder(store: Store, folder: string): void {
  checkBackupFolder(store.dataDir, folder)
  if (folder !== store.getSetting(KEY_FOLDER)) store.setSetting(KEY_NEW_FOLDER, '1')
  store.setSetting(KEY_FOLDER, folder)
}

/** Daily: 23 hours since the last saved one; weekly: 7 days less an hour (so a backup at the same time each day or week). */
export function isDue(frequency: BackupFrequency, lastSavedAt: string | null, now: Date): boolean {
  if (frequency === 'off') return false
  if (!lastSavedAt) return true
  const last = Date.parse(lastSavedAt)
  if (!Number.isFinite(last)) return true
  const hours = (now.getTime() - last) / 3_600_000
  return hours < 0 || hours >= (frequency === 'daily' ? 23 : 7 * 24 - 1)
}

export interface AutoOptions {
  store: Store
  appVersion: string
  tempDir: string
  defaultFolder: string
  now?: Date
  /** Run even if not due (tests). */
  force?: boolean
}

/** Saves an automatic backup when one is due. A missing folder (an unplugged drive) is recorded, never created. */
export async function runAutomaticBackup(opts: AutoOptions): Promise<{ ran: boolean; ok: boolean; path: string | null }> {
  const { store } = opts
  const now = opts.now ?? new Date()
  const sched = readSchedule(store, opts.defaultFolder)
  if (sched.frequency === 'off' || (!opts.force && store.getSetting(KEY_NEW_FOLDER) !== '1' && !isDue(sched.frequency, sched.lastSavedAt, now))) return { ran: false, ok: false, path: null }
  const folder = sched.folder ?? opts.defaultFolder
  const record = (last: LastAuto): void => store.setSetting(KEY_LAST, JSON.stringify(last))
  if (sched.folder === null) {
    try {
      mkdirSync(folder, { recursive: true })
    } catch {
      // Reported below as a missing folder.
    }
  }
  if (!existsSync(folder) || !statSync(folder).isDirectory()) {
    record({ at: now.toISOString(), ok: false, fileName: null, message: FOLDER_MISSING })
    return { ran: true, ok: false, path: null }
  }
  try {
    const owner = copyId(store.dataDir)
    const { path, missingFiles } = await writeBackup({ store, appVersion: opts.appVersion, target: freePath(folder, backupFileName('auto', now)), tempDir: opts.tempDir, now, copyId: owner })
    // A folder inside the data folder, chosen before that was refused: a backup there is better than none, with a warning.
    const warnings = [missingFilesSentence(missingFiles), insideDataFolder(store.dataDir, folder) ? `This folder is inside ${INSIDE_DATA}. Choose another folder.` : ''].filter(Boolean)
    record({ at: now.toISOString(), ok: true, fileName: basename(path), message: warnings.length ? warnings.join(' ') : null })
    store.setSetting(KEY_LAST_SAVED, now.toISOString())
    // Only once the folder in use is the one just saved to: it may have been changed again meanwhile.
    if ((readSchedule(store, opts.defaultFolder).folder ?? opts.defaultFolder) === folder) store.setSetting(KEY_NEW_FOLDER, '0')
    await pruneBackups(folder, 'auto', owner, { path, missingFiles })
    return { ran: true, ok: true, path }
  } catch (err) {
    const msg = plainFsError(err)
    record({ at: now.toISOString(), ok: false, fileName: null, message: `couldn't save. ${msg}` })
    return { ran: true, ok: false, path: null }
  }
}

/** A token for the unpacked backup waiting for "Replace and restore". */
export function newToken(): string {
  return randomUUID()
}
