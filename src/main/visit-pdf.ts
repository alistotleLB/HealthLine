// Stage 6 part 5: the doctor-visit report as a PDF. The page is built from the store (services/visit.ts), never from
// the renderer's values, printed by Chromium (printToPDF) in a hidden, locked-down window, and saved through the
// native save dialog (the one allowed system dialog). No message boxes: results go back to the app's own screen.
import { readFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { basename, join } from 'node:path'
import { app, BrowserWindow, dialog, shell } from 'electron'
import { pickVisitReport } from '../core/visit'
import type { VisitSaveResult, VisitSelection } from '../shared/types'
import type { Store } from './db/store'
import { buildVisitData } from './services/visit'
import { renderVisitHtml, visitFooterTemplate } from './services/visit-html'

// Inter, the app's own face, embedded so the PDF looks like the app on any computer (no network).
const FONT_FILES: [weight: number, subset: 'latin' | 'latin-ext', range: string][] = [
  [400, 'latin', 'U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD'],
  [500, 'latin', 'U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD'],
  [600, 'latin', 'U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD'],
  [700, 'latin', 'U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD'],
  [400, 'latin-ext', 'U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C0, U+2113, U+2C60-2C7F, U+A720-A7FF'],
  [600, 'latin-ext', 'U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C0, U+2113, U+2C60-2C7F, U+A720-A7FF']
]

let fontCss: string | null = null
function fonts(): string {
  if (fontCss !== null) return fontCss
  const req = createRequire(__filename)
  let css = ''
  for (const [weight, subset, range] of FONT_FILES) {
    try {
      const file = req.resolve(`@fontsource/inter/files/inter-${subset}-${weight}-normal.woff2`)
      const b64 = readFileSync(file).toString('base64')
      css += `@font-face{font-family:'Inter';font-style:normal;font-weight:${weight};font-display:block;src:url(data:font/woff2;base64,${b64}) format('woff2');unicode-range:${range};}`
    } catch {
      // Missing font file: the page falls back to Segoe UI; the values are unaffected.
    }
  }
  fontCss = css
  return css
}

/** The printable HTML for what is ticked, rebuilt from the store. */
function visitHtml(store: Store, profileId: string, selection: VisitSelection): { html: string; empty: boolean; today: string } {
  const data = buildVisitData(store, profileId)
  const report = pickVisitReport(data, selection)
  return { html: renderVisitHtml(report, fonts()), empty: report.empty, today: data.today }
}

// One print at a time: previews come quickly while ticking, and each needs its own hidden window.
let queue: Promise<unknown> = Promise.resolve()

/** Prints HTML to an A4 PDF in a hidden window with no preload, no Node and no navigation. makeHtml runs when its turn
 *  comes, and may throw to give the turn up. */
function htmlToPdf(makeHtml: () => string): Promise<Buffer> {
  const job = queue.then(async () => {
    const html = makeHtml()
    const win = new BrowserWindow({
      show: false,
      width: 794,
      height: 1123,
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false }
    })
    try {
      win.webContents.on('will-navigate', (e) => e.preventDefault())
      win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
      await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`)
      // The page has no script of its own (its CSP forbids one); this only waits for the embedded fonts.
      await win.webContents.executeJavaScript('document.fonts.ready.then(() => true)')
      return await win.webContents.printToPDF({
        pageSize: 'A4',
        printBackground: true,
        preferCSSPageSize: true,
        displayHeaderFooter: true,
        headerTemplate: '<span></span>',
        footerTemplate: visitFooterTemplate()
      })
    } finally {
      win.destroy()
    }
  })
  queue = job.catch(() => undefined)
  return job
}

/** The newest preview made. Save writes this file itself, so what is saved is what was shown (audit A65). */
let shown: { key: string; pdf: Buffer; empty: boolean; today: string } | null = null
const previewKey = (profileId: string, selection: VisitSelection): string => JSON.stringify([profileId, selection])

let previews = 0

/** The preview as a PDF. One that a newer request replaced before its turn is not made (audit A66). */
export async function previewVisitPdf(store: Store, profileId: string, selection: VisitSelection): Promise<Buffer> {
  const n = ++previews
  let made = { empty: false, today: '' }
  const pdf = await htmlToPdf(() => {
    if (n !== previews) throw new Error('A newer preview replaced this one.')
    const { html, empty, today } = visitHtml(store, profileId, selection)
    made = { empty, today }
    return html
  })
  if (n === previews) shown = { key: previewKey(profileId, selection), pdf, ...made }
  return pdf
}

let lastSaved: string | null = null

/** Saves the PDF the preview shows for these ticks, byte for byte. */
export async function saveVisitPdf(profileId: string, selection: VisitSelection, parent: BrowserWindow | null): Promise<VisitSaveResult> {
  // The screen keeps Save off until its preview is ready; this holds even if it didn't.
  if (!shown || shown.key !== previewKey(profileId, selection)) throw new Error('The preview is still being updated. Try again when it is ready.')
  const { pdf, empty, today } = shown
  if (empty) throw new Error('Tick at least one item to include before saving.')
  const options: Electron.SaveDialogOptions = {
    title: 'Save visit report',
    defaultPath: join(app.getPath('documents'), `HealthLine visit report ${today}.pdf`),
    filters: [{ name: 'PDF', extensions: ['pdf'] }],
    properties: ['showOverwriteConfirmation']
  }
  const res = parent ? await dialog.showSaveDialog(parent, options) : await dialog.showSaveDialog(options)
  if (res.canceled || !res.filePath) return { kind: 'cancelled' }
  const path = /\.pdf$/i.test(res.filePath) ? res.filePath : `${res.filePath}.pdf`
  await writeFile(path, pdf)
  lastSaved = path
  return { kind: 'saved', fileName: basename(path), path }
}

/** Opens File Explorer at the report saved last (only that file: the renderer never names a path). */
export function showSavedVisitPdf(): void {
  if (lastSaved) shell.showItemInFolder(lastSaved)
}
