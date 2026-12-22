// The app's own message when HealthLine cannot start (never Electron's native error box): a small locked-down window
// with plain words, in the app's colours. No preload, no script, no navigation.
import { app, BrowserWindow } from 'electron'
import { showWindow, testBehind } from './test-window'

const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

export function showStartupProblem(title: string, lines: string[]): void {
  const win = new BrowserWindow({
    width: 560,
    height: 360,
    resizable: true,
    title: 'HealthLine',
    backgroundColor: '#F4F5F7',
    autoHideMenuBar: true,
    show: false,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false, ...(testBehind ? { backgroundThrottling: false } : {}) }
  })
  win.once('ready-to-show', () => showWindow(win))
  win.webContents.on('will-navigate', (e) => e.preventDefault())
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.on('closed', () => app.quit())
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><title>HealthLine</title>
<style>body{margin:0;padding:32px;font:15px/1.5 "Segoe UI",system-ui,sans-serif;color:#14171C;background:#F4F5F7}h1{font-size:20px;margin:0 0 12px;padding-bottom:8px;border-bottom:2px solid #14171C}p{margin:0 0 10px;overflow-wrap:anywhere}</style></head>
<body><h1>${esc(title)}</h1>${lines.map((l) => `<p>${esc(l)}</p>`).join('')}<p>Close this window when you have read it.</p></body></html>`
  void win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`)
}
