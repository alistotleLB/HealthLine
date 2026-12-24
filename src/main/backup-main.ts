// Stage 7 part 1: the Electron side of backup and restore (native save/open/folder dialogs, File Explorer, the hourly
// check for automatic backups, and the restart after a restore). The work itself is in services/backup.ts.
// No message boxes: every result goes back to the Settings screen.
import { existsSync, mkdirSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { app, BrowserWindow, dialog, shell } from 'electron'
import { markRestarting } from './restart-guard'
import { holdUpdateInstall } from './updater'
import type { BackupFrequency, BackupSaveResult, BackupSchedule, RestorePickResult, RestoreResult } from '../shared/types'
import type { Store } from './db/store'
import {
  BACKUP_EXT,
  BackupError,
  backupFileName,
  checkBackupFolder,
  discardRestore,
  freePath,
  newToken,
  plainFsError,
  prepareRestore,
  pruneBackups,
  readSchedule,
  runAutomaticBackup,
  safetyFolder,
  setFolder,
  setFrequency,
  swapInRestore,
  writeBackup
} from './services/backup'
import { backgroundWorkRunning, databaseWrites, restoreBlocker } from './services/busy'

const HOUR = 3_600_000
let lastSaved: string | null = null
let pending: { token: string; fileName: string } | null = null
/** One backup or restore at a time (by hand, automatic or restore). */
let running: Promise<unknown> | null = null
let restarting = false

function defaultFolder(): string {
  return join(app.getPath('documents'), 'HealthLine backups')
}

function tempDir(): string {
  return join(app.getPath('temp'), 'HealthLine')
}

async function exclusive<T>(fn: () => Promise<T>): Promise<T> {
  if (restarting) throw new BackupError('HealthLine is restarting.')
  if (running) throw new BackupError('A backup is already being saved. Wait for it to finish.')
  const job = fn()
  running = job
  try {
    return await job
  } finally {
    running = null
  }
}

function plain(err: unknown): Error {
  return new Error(err instanceof BackupError ? err.message : plainFsError(err))
}

export async function saveBackupNow(store: Store, parent: BrowserWindow | null): Promise<BackupSaveResult> {
  const now = new Date()
  const options: Electron.SaveDialogOptions = {
    title: 'Save a backup',
    defaultPath: join(app.getPath('documents'), backupFileName('manual', now)),
    filters: [{ name: 'HealthLine backup', extensions: [BACKUP_EXT.slice(1)] }],
    properties: ['showOverwriteConfirmation']
  }
  const res = parent ? await dialog.showSaveDialog(parent, options) : await dialog.showSaveDialog(options)
  if (res.canceled || !res.filePath) return { kind: 'cancelled' }
  const target = res.filePath.toLowerCase().endsWith(BACKUP_EXT) ? res.filePath : `${res.filePath}${BACKUP_EXT}`
  try {
    checkBackupFolder(store.dataDir, dirname(target)) // audit A69
    const { path, summary, missingFiles } = await exclusive(() => writeBackup({ store, appVersion: app.getVersion(), target, tempDir: tempDir(), now }))
    lastSaved = path
    return { kind: 'saved', fileName: basename(path), path, summary, missingFiles }
  } catch (err) {
    throw plain(err)
  }
}

/** File Explorer at the backup saved last; the renderer never names a path. */
export function showSavedBackup(store: Store): void {
  if (lastSaved && existsSync(lastSaved)) return shell.showItemInFolder(lastSaved)
  const s = readSchedule(store, defaultFolder())
  const folder = s.folder ?? s.defaultFolder
  if (s.last?.fileName && existsSync(join(folder, s.last.fileName))) shell.showItemInFolder(join(folder, s.last.fileName))
}

export async function pickRestore(store: Store, parent: BrowserWindow | null): Promise<RestorePickResult> {
  const blocked = restoreBlocker()
  if (blocked) throw new Error(blocked)
  const options: Electron.OpenDialogOptions = {
    title: 'Restore from a backup',
    defaultPath: app.getPath('documents'),
    properties: ['openFile'],
    filters: [
      { name: 'HealthLine backup', extensions: [BACKUP_EXT.slice(1)] },
      { name: 'All files', extensions: ['*'] }
    ]
  }
  const res = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options)
  if (res.canceled || res.filePaths.length === 0) return { kind: 'cancelled' }
  const file = res.filePaths[0]
  // Checked again here: an import may have started while the file picker was open.
  const busy = restoreBlocker()
  if (busy) throw new Error(busy)
  try {
    return await exclusive(async () => {
      pending = null
      const { summary } = await prepareRestore(file, store.dataDir)
      pending = { token: newToken(), fileName: basename(file) }
      return { kind: 'ready', token: pending.token, fileName: pending.fileName, summary, safetyFolder: safetyFolder(store.dataDir) } as const
    })
  } catch (err) {
    throw plain(err)
  }
}

export function cancelRestore(store: Store, token: string): void {
  if (!pending || pending.token !== token || running) return
  pending = null
  discardRestore(store.dataDir)
}

/**
 * Saves a "Before restore" copy of the current data, closes the database, swaps the backup in and restarts.
 * HEALTHLINE_TEST_NO_RELAUNCH=1 (tests only) exits without starting again, so the test can open the app itself.
 */
export async function restoreBackup(store: Store, token: string, closeStore: () => void): Promise<RestoreResult> {
  if (!pending || pending.token !== token) throw new Error('Choose the backup again.')
  const busy = restoreBlocker()
  if (busy) throw new Error(busy)
  let writesBefore = 0
  try {
    await exclusive(async () => {
      writesBefore = databaseWrites(store)
      const folder = safetyFolder(store.dataDir)
      try {
        mkdirSync(folder, { recursive: true })
        const saved = await writeBackup({ store, appVersion: app.getVersion(), target: freePath(folder, backupFileName('safety', new Date())), tempDir: tempDir() })
        await pruneBackups(folder, 'safety', null, saved)
      } catch (err) {
        throw new BackupError(`Nothing was changed: HealthLine could not save a copy of your current data first. ${plainFsError(err)}`)
      }
    })
  } catch (err) {
    throw plain(err)
  }
  // An import or document reading that started while the safety copy was being saved: its rows would be in neither
  // the copy nor the restored data. Stop here (the backup stays chosen). From the check to closing the database
  // nothing else can run, so nothing slips in after it.
  const late = restoreBlocker()
  if (late) throw new Error(`Nothing was changed. ${late}`)
  // Work that started and finished while the copy was being saved is not running any more, but it wrote rows the
  // copy may not have: stop here too, so nothing is lost (the backup stays chosen; restoring again makes a new copy).
  if (databaseWrites(store) !== writesBefore)
    throw new Error('Nothing was changed. HealthLine saved something new while it was making the safety copy. Choose Restore again.')
  // From here the app restarts whatever happens: the database is closed.
  restarting = true
  markRestarting() // screen calls get a plain "restarting" message from here (restart-guard.ts)
  pending = null
  let result: RestoreResult = { kind: 'restarting', restored: true, message: null }
  try {
    closeStore()
    swapInRestore(store.dataDir)
  } catch (err) {
    result = { kind: 'restarting', restored: false, message: plainFsError(err) }
  }
  // A downloaded update waits for the next quit; this restart must not install it (it would close the reopened app).
  holdUpdateInstall()
  setTimeout(() => {
    // The portable build runs from an unpacked copy; restart the portable exe itself so its data folder stays the same.
    const portable = process.env.PORTABLE_EXECUTABLE_FILE
    if (process.env.HEALTHLINE_TEST_NO_RELAUNCH !== '1') app.relaunch(portable ? { execPath: portable, args: process.argv.slice(1) } : undefined)
    app.exit(0)
  }, 1500)
  return result
}

export function backupSchedule(store: Store): BackupSchedule {
  return readSchedule(store, defaultFolder(), running !== null)
}

async function runDue(store: Store): Promise<void> {
  // Busy with an import or document reading: the next hourly check tries again.
  if (running || restarting || backgroundWorkRunning()) return
  try {
    await exclusive(() => runAutomaticBackup({ store, appVersion: app.getVersion(), tempDir: tempDir(), defaultFolder: defaultFolder() }))
  } catch {
    // Recorded in settings by runAutomaticBackup; a busy app simply tries again next hour.
  }
}

export function setBackupFrequency(store: Store, frequency: BackupFrequency): BackupSchedule {
  setFrequency(store, frequency)
  if (frequency !== 'off') void runDue(store)
  return backupSchedule(store)
}

export async function pickBackupFolder(store: Store, parent: BrowserWindow | null): Promise<BackupSchedule> {
  const s = readSchedule(store, defaultFolder())
  const options: Electron.OpenDialogOptions = {
    title: 'Folder for automatic backups',
    defaultPath: s.folder && existsSync(s.folder) ? s.folder : app.getPath('documents'),
    properties: ['openDirectory', 'createDirectory']
  }
  const res = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options)
  if (!res.canceled && res.filePaths[0]) {
    setFolder(store, res.filePaths[0])
    if (s.frequency !== 'off') void runDue(store)
  }
  return backupSchedule(store)
}

export async function showBackupFolder(store: Store): Promise<void> {
  const s = readSchedule(store, defaultFolder())
  const folder = s.folder ?? s.defaultFolder
  if (existsSync(folder)) await shell.openPath(folder)
}

/** Checks on start (after a short pause, so opening the app stays quick) and every hour while the app is open. */
export function startBackupSchedule(store: Store): void {
  setTimeout(() => void runDue(store), 15_000)
  setInterval(() => void runDue(store), HOUR)
}
