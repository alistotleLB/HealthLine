// Updates through GitHub Releases (electron-updater). Checks a few seconds after start, downloads in the background
// and installs only when the user presses "Restart to update" (or, as electron-updater does, when HealthLine is
// closed with an update downloaded). Every change of state goes to the window, which shows it in About and Settings.
//
// The portable exe never updates itself, and a copy not built by the installer (development, tests) has no update
// feed: both report 'unsupported'. HEALTHLINE_UPDATE_STANDIN=up-to-date|ready|downloading|error|portable plays a fixed
// sequence instead of contacting GitHub, for tests and screenshots (never in a release).
// HEALTHLINE_UPDATE_DEV_CONFIG=<app-update.yml> runs the REAL electron-updater in an unpackaged copy against the feed
// that file names (the end-to-end tests serve one on localhost), so check, download and ready are tested for real.
//
// electron-updater is imported statically: it is CommonJS and defines `autoUpdater` as a lazy getter, which a dynamic
// import() does not see (the named export comes back undefined). The getter only runs in startReal().
import { app, BrowserWindow } from 'electron'
import { autoUpdater } from 'electron-updater'
import { IPC } from '../shared/api'
import type { UpdateState } from '../shared/types'
import { releaseNoteItems } from '../core/release'

const FIRST_CHECK_DELAY_MS = 4000
const COULD_NOT_CHECK = "Couldn't check for updates. Check your internet connection, or try again later."

let state: UpdateState = { state: 'idle' }
let restartNow: (() => void) | null = null
let checkNow: (() => Promise<void>) | null = null

function set(next: UpdateState): void {
  state = next
  for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send(IPC.updatesChanged, next)
}

export function updateState(): UpdateState {
  return state
}

export async function checkForUpdates(): Promise<UpdateState> {
  // A check is never started over a download or a ready update: those already know the answer.
  if (checkNow && state.state !== 'checking' && state.state !== 'downloading' && state.state !== 'ready') await checkNow()
  return state
}

/**
 * Before HealthLine restarts for another reason (a restore): a downloaded update must not install itself on that exit
 * (electron-updater installs on quit), or the installer would close the reopened HealthLine. It installs next time.
 */
export function holdUpdateInstall(): void {
  if (started) autoUpdater.autoInstallOnAppQuit = false
}

let started = false
let restarting = false
/**
 * One press at a time: a second quitAndInstall would make electron-updater start a second installer as HealthLine
 * quits. An install that fails to start reports an error, which allows another press.
 */
export function restartToUpdate(): void {
  if (state.state !== 'ready' || !restartNow || restarting) return
  restarting = true
  restartNow()
}

/** Sets up updating for this run. Call once, after the window is created. */
export function startUpdater(): void {
  // The stand-in is for tests only: an installed HealthLine ignores it.
  const standin = app.isPackaged ? undefined : process.env.HEALTHLINE_UPDATE_STANDIN
  if (standin) return startStandin(standin)
  if (process.env.PORTABLE_EXECUTABLE_DIR) return set({ state: 'unsupported', reason: 'portable' })
  const devConfig = process.env.HEALTHLINE_UPDATE_DEV_CONFIG
  if (!app.isPackaged && !devConfig) return set({ state: 'unsupported', reason: 'dev' })
  startReal(app.isPackaged ? null : (devConfig ?? null))
}

function startReal(devConfig: string | null): void {
  if (devConfig) {
    autoUpdater.forceDevUpdateConfig = true
    autoUpdater.updateConfigPath = devConfig
    autoUpdater.disableDifferentialDownload = true
  }
  started = true
  autoUpdater.autoDownload = true
  autoUpdater.autoInstallOnAppQuit = true
  autoUpdater.logger = null
  let version = ''
  autoUpdater.on('checking-for-update', () => set({ state: 'checking' }))
  autoUpdater.on('update-not-available', () => set({ state: 'up-to-date', checkedAt: new Date().toISOString() }))
  autoUpdater.on('update-available', (info) => {
    version = info.version
    set({ state: 'downloading', version, percent: 0 })
  })
  autoUpdater.on('download-progress', (p) => set({ state: 'downloading', version, percent: Math.max(0, Math.min(100, Math.floor(p.percent))) }))
  autoUpdater.on('update-downloaded', (info) => {
    // Never throw here: electron-updater arms install-on-quit only after this listener returns.
    let notes: string[] = []
    try {
      notes = releaseNoteItems(info.releaseNotes)
    } catch {
      notes = []
    }
    set({ state: 'ready', version: info.version, notes })
  })
  autoUpdater.on('error', () => {
    // A failure after the download finished (an installer that would not start) leaves the ready update in place
    // and allows another press of Restart to update.
    restarting = false
    if (state.state !== 'ready') set({ state: 'error', message: COULD_NOT_CHECK })
  })
  checkNow = async () => {
    try {
      const result = await autoUpdater.checkForUpdates()
      // The download runs on after the check; its failure is reported through the 'error' event above, and its
      // promise must not reject unhandled.
      result?.downloadPromise?.catch(() => undefined)
    } catch {
      if (state.state !== 'ready') set({ state: 'error', message: COULD_NOT_CHECK })
    }
  }
  // Silent install, then HealthLine opens again: the user already chose "Restart to update" in the app.
  restartNow = () => autoUpdater.quitAndInstall(true, true)
  setTimeout(() => void checkNow?.(), devConfig ? 300 : FIRST_CHECK_DELAY_MS)
}

const STANDIN_NOTES = [
  'Updates: HealthLine finds new versions by itself and shows its progress in About.',
  'About: your version, updates and what’s new in one place.',
  'General performance and stability improvements.'
]

function startStandin(kind: string): void {
  if (kind === 'portable') return set({ state: 'unsupported', reason: 'portable' })
  const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
  let runs = 0
  checkNow = async () => {
    runs++
    set({ state: 'checking' })
    await wait(300)
    // 'error' fails the first check only, so "Try again" can be tested.
    if (kind === 'error' && runs === 1) return set({ state: 'error', message: COULD_NOT_CHECK })
    if (kind === 'up-to-date' || kind === 'error') return set({ state: 'up-to-date', checkedAt: new Date().toISOString() })
    set({ state: 'downloading', version: '9.9.0', percent: 0 })
    await wait(150)
    set({ state: 'downloading', version: '9.9.0', percent: 42 })
    if (kind === 'downloading') return
    await wait(150)
    set({ state: 'ready', version: '9.9.0', notes: STANDIN_NOTES })
  }
  // Tests read this flag from the main process instead of HealthLine quitting.
  restartNow = () => {
    ;(globalThis as { healthlineRestartRequested?: boolean }).healthlineRestartRequested = true
  }
  setTimeout(() => void checkNow?.(), 500)
}
