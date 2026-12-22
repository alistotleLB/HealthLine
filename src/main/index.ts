// First: in the packaged app, test-only HEALTHLINE_* switches are removed before any module reads them.
import './packaged-env'
import { app, BrowserWindow, shell } from 'electron'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { registerIpc } from './ipc'
import { NewerDataError } from './db/database'
import { RestoreRecoveryError } from './services/backup'
import { showStartupProblem } from './startup-problem'
import { startUpdater } from './updater'
import { applyTestSwitches, showWindow, testBehind } from './test-window'

// Test runs: windows open behind Ali's windows and keep drawing while covered (test-window.ts).
applyTestSwitches()

// Where the data lives, set before anything reads userData:
// - HEALTHLINE_DATA_DIR lets tests run against a throwaway data folder;
// - the portable exe (electron-builder sets PORTABLE_EXECUTABLE_DIR) keeps it in "HealthLine data" next to itself;
// - the installed app uses the normal userData folder (%APPDATA%\HealthLine).
const dataDir =
  process.env.HEALTHLINE_DATA_DIR ||
  (process.env.PORTABLE_EXECUTABLE_DIR ? join(process.env.PORTABLE_EXECUTABLE_DIR, 'HealthLine data') : '')
// A folder that can't be written (e.g. the portable exe on a read-only drive or under Program Files) is reported in
// the app's own window once Electron is ready, never with Electron's native error box.
let dataDirProblem: string | null = null
if (dataDir) {
  try {
    mkdirSync(dataDir, { recursive: true })
    app.setPath('userData', dataDir)
  } catch {
    dataDirProblem = dataDir
  }
}

// One HealthLine per data folder: Electron keys the lock on userData (set above), so test runs with
// different HEALTHLINE_DATA_DIR folders still start side by side. A second launch brings the first window forward.
const firstInstance = app.requestSingleInstanceLock()

let mainWindow: BrowserWindow | null = null

function windowIcon(): string {
  return app.isPackaged ? join(process.resourcesPath, 'icon.png') : join(__dirname, '../../build/icon.png')
}

function createWindow(): void {
  const win = new BrowserWindow({
    width: 1440,
    height: 1000,
    minWidth: 760,
    minHeight: 560,
    show: false,
    title: 'HealthLine',
    icon: windowIcon(),
    backgroundColor: '#F4F5F7',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      // The preload is one bundled CommonJS file that needs only 'electron' (contextBridge, ipcRenderer), so it runs
      // in the sandbox.
      sandbox: true,
      ...(testBehind ? { backgroundThrottling: false } : {})
    }
  })
  mainWindow = win
  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null
  })
  win.once('ready-to-show', () => showWindow(win))
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) void shell.openExternal(url)
    return { action: 'deny' }
  })
  // Links inside the page (e.g. in future AI or report text) must never load a remote page in this window,
  // which carries window.healthline. Only the app's own pages may load here; https links go to the browser.
  const rendererDir = join(__dirname, '../renderer')
  const appUrl = (url: string): boolean => {
    const dev = process.env.ELECTRON_RENDERER_URL
    if (dev && url.startsWith(dev)) return true
    if (dev || !url.startsWith('file://')) return false
    try {
      return fileURLToPath(url.split(/[?#]/)[0]).toLowerCase().startsWith(rendererDir.toLowerCase())
    } catch {
      return false
    }
  }
  win.webContents.on('will-navigate', (event, url) => {
    if (appUrl(url)) return
    event.preventDefault()
    if (url.startsWith('https://')) void shell.openExternal(url)
  })
  win.webContents.on('will-redirect', (event, url) => {
    if (!appUrl(url)) event.preventDefault()
  })
  if (process.env.ELECTRON_RENDERER_URL) void win.loadURL(process.env.ELECTRON_RENDERER_URL)
  else void win.loadFile(join(__dirname, '../renderer/index.html'))
}

if (!firstInstance) {
  app.quit()
} else {
  app.on('second-instance', () => {
    const win = mainWindow
    if (!win) return
    if (win.isMinimized()) win.restore()
    if (!win.isVisible()) showWindow(win)
    if (!testBehind) win.focus()
  })
  app.whenReady().then(() => {
    if (dataDirProblem) {
      showStartupProblem("HealthLine can't save its data here", [
        `HealthLine keeps its data in a folder next to itself ("${dataDirProblem}"), and that folder can't be created or written.`,
        'Move HealthLine to a folder you can write to, such as Documents or a USB drive, and open it from there.'
      ])
      return
    }
    try {
      registerIpc()
    } catch (err) {
      // Nothing is opened (no database, no automatic backups) until the problem is solved; the next start tries again.
      if (err instanceof NewerDataError) showStartupProblem('Update HealthLine to open your data', [err.message, 'Your data has not been changed.'])
      else if (err instanceof RestoreRecoveryError) showStartupProblem("HealthLine couldn't finish a restore", [err.message])
      else showStartupProblem("HealthLine couldn't open its data", [(err as Error)?.message || 'Something went wrong.', 'Close other programs and open HealthLine again.'])
      return
    }
    createWindow()
    startUpdater()
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow()
    })
  })
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
