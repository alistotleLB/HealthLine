import { app, BrowserWindow, shell } from 'electron'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { registerIpc } from './ipc'

// HEALTHLINE_DATA_DIR lets tests run against a throwaway data folder.
if (process.env.HEALTHLINE_DATA_DIR) app.setPath('userData', process.env.HEALTHLINE_DATA_DIR)

function createWindow(): void {
  const win = new BrowserWindow({
    width: 1440,
    height: 1000,
    minWidth: 760,
    minHeight: 560,
    show: false,
    title: 'HealthLine',
    backgroundColor: '#F4F5F7',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  })
  win.once('ready-to-show', () => win.show())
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

app.whenReady().then(() => {
  registerIpc()
  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
