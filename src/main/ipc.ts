// Registers one ipcMain handler per channel in shared/api.ts IPC. Every argument from the renderer is checked here
// or in the service it goes to; the renderer is never trusted with ids, sizes or shapes.
import { readFile, stat } from 'node:fs/promises'
import { basename } from 'node:path'
import { app, BrowserWindow, dialog, ipcMain } from 'electron'
import { IPC } from '../shared/api'
import type { AiProvider, AppInfo, ImportFile, NewProfile } from '../shared/types'
import { createAiService } from './ai'
import { CATALOGUE } from './db/catalogue'
import { ensureDemoProfile } from './db/demo'
import { Store } from './db/store'
import { readOriginal } from './files'
import { buildTestHistory, setDisplayUnit } from './services/history'
import { importFiles } from './services/import'
import { buildLatest } from './services/latest'
import { acceptRows, answerDate, confirmReport, correctRow, discardReport, getReview } from './services/review'

let store: Store | null = null

/** The store, opened once at userData (HEALTHLINE_DATA_DIR overrides userData in index.ts). */
export function getStore(): Store {
  if (!store) {
    store = Store.open(app.getPath('userData'))
    store.seedCatalogue(CATALOGUE) // idempotent: first run inserts, later runs pick up catalogue updates
  }
  return store
}

const MAX_PICKED_BYTES = 100 * 1024 * 1024
const MAX_FILES = 50

function text(v: unknown, what: string, max = 200): string {
  if (typeof v !== 'string' || v.length === 0 || v.length > max) throw new Error(`${what} must be text.`)
  return v
}

function importFileList(v: unknown): ImportFile[] {
  if (!Array.isArray(v)) throw new Error('Files must be a list.')
  if (v.length > MAX_FILES) throw new Error(`Import at most ${MAX_FILES} files at a time.`)
  // Shapes are checked per file by the import service, which turns a bad entry into a failed outcome for that file.
  return v as ImportFile[]
}

async function pickFiles(win: BrowserWindow | null): Promise<ImportFile[]> {
  const options: Electron.OpenDialogOptions = {
    title: 'Import lab reports',
    properties: ['openFile', 'multiSelections'],
    filters: [
      { name: 'Lab reports', extensions: ['pdf', 'jpg', 'jpeg', 'png', 'heic'] },
      { name: 'All files', extensions: ['*'] }
    ]
  }
  const res = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
  if (res.canceled) return []
  const out: ImportFile[] = []
  for (const path of res.filePaths.slice(0, MAX_FILES)) {
    const info = await stat(path)
    if (!info.isFile()) continue
    // Too-large files are passed as empty so the import reports them per file rather than failing the batch.
    const buf = info.size > MAX_PICKED_BYTES ? Buffer.alloc(0) : await readFile(path)
    out.push({ name: basename(path), bytes: buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer })
  }
  return out
}

export function registerIpc(): void {
  const s = getStore()
  app.on('will-quit', () => {
    store?.close()
    store = null
  })

  const ai = createAiService(s, {})

  ipcMain.handle(IPC.appInfo, (): AppInfo => ({ name: 'HealthLine', version: app.getVersion(), dataDir: s.dataDir }))
  ipcMain.handle(IPC.profilesList, () => s.listProfiles())
  ipcMain.handle(IPC.profilesCreate, (_e, input: NewProfile) => s.createProfile(input))
  ipcMain.handle(IPC.profilesGetActive, () => s.getActiveProfile())
  ipcMain.handle(IPC.profilesSetActive, (_e, id: unknown) => s.setActiveProfile(text(id, 'Profile id')))
  ipcMain.handle(IPC.testsCatalogue, () => s.listTests())
  ipcMain.handle(IPC.homeLatest, (_e, profileId: unknown) => buildLatest(s, text(profileId, 'Profile id')))
  ipcMain.handle(IPC.demoOpen, () => {
    const profile = ensureDemoProfile(s)
    s.setActiveProfile(profile.id)
    return profile
  })

  // Import and review
  ipcMain.handle(IPC.importPickFiles, (e) => pickFiles(BrowserWindow.fromWebContents(e.sender)))
  ipcMain.handle(IPC.importFiles, (_e, profileId: unknown, files: unknown) => importFiles(s, text(profileId, 'Profile id'), importFileList(files)))
  ipcMain.handle(IPC.reviewGet, (_e, reportId: unknown) => getReview(s, text(reportId, 'Report id')))
  ipcMain.handle(IPC.reviewAccept, (_e, reportId: unknown, resultIds: unknown) => acceptRows(s, text(reportId, 'Report id'), resultIds))
  ipcMain.handle(IPC.reviewCorrect, (_e, input: unknown) => correctRow(s, input))
  ipcMain.handle(IPC.reviewAnswerDate, (_e, reportId: unknown, field: unknown, iso: unknown) => answerDate(s, text(reportId, 'Report id'), field, iso))
  ipcMain.handle(IPC.reviewConfirm, (_e, reportId: unknown, opts: unknown) => confirmReport(s, text(reportId, 'Report id'), opts))
  ipcMain.handle(IPC.reviewDiscard, (_e, reportId: unknown) => discardReport(s, text(reportId, 'Report id')))
  ipcMain.handle(IPC.filesOriginal, (_e, sourceFileId: unknown) => readOriginal(s, text(sourceFileId, 'File id')))

  // History and units
  ipcMain.handle(IPC.historyTest, (_e, profileId: unknown, testId: unknown) =>
    buildTestHistory(s, text(profileId, 'Profile id'), text(testId, 'Test id'))
  )
  ipcMain.handle(IPC.historySetDisplayUnit, (_e, profileId: unknown, testId: unknown, unit: unknown) => setDisplayUnit(s, profileId, testId, unit))

  // AI (the service checks its own inputs too)
  ipcMain.handle(IPC.aiStatus, () => ai.status())
  ipcMain.handle(IPC.aiSettings, () => ai.settings())
  ipcMain.handle(IPC.aiSetSettings, (_e, input: unknown) => {
    const i = input as { provider?: unknown; model?: unknown } | null
    if (!i || typeof i !== 'object') throw new Error('AI settings need a provider and a model.')
    return ai.setSettings({ provider: text(i.provider, 'Provider', 20) as AiProvider, model: text(i.model, 'Model', 100) })
  })
  ipcMain.handle(IPC.aiSetKey, (_e, key: unknown) => ai.setKey(text(key, 'The key', 400)))
  ipcMain.handle(IPC.aiClearKey, () => ai.clearKey())
  ipcMain.handle(IPC.aiSummarize, (_e, profileId: unknown, reportId: unknown) => ai.summarize(text(profileId, 'Profile id'), text(reportId, 'Report id')))
  ipcMain.handle(IPC.aiLatestSummary, (_e, profileId: unknown, reportId: unknown) =>
    ai.latestSummary(text(profileId, 'Profile id'), text(reportId, 'Report id'))
  )
}
