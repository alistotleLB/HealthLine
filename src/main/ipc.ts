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
import { searchEverything } from './services/search'
import { buildTestHistory, mergeOwnTest, setDisplayUnit, setTarget } from './services/history'
import { buildAllResults, buildCompare } from './services/sheets'
import { answerLab, renameLab } from './services/labs'
import { answerDuplicate } from './services/duplicates'
import { answerUnread } from './services/unread'
import { dismissBatch, recoverBatches, unfinishedBatches } from './services/batch'
import { recoverAiChecks } from './services/aicheck'
import { importFiles, retryBatch, type ImportDeps } from './services/import'
import { buildLatest } from './services/latest'
import { addQuestion, listQuestions, moveQuestion, removeQuestion, updateQuestion } from './services/questions'
import { listReminders, removeReminder, setReminder } from './services/reminders'
import { historyReview } from './ai/stage5-service'
import {
  addEvent,
  addMeasurement,
  addMedicine,
  buildTimeline,
  changeDose,
  removeEvent,
  removeLastSpan,
  removeMeasurement,
  removeMedicine,
  stopMedicine,
  updateEvent,
  updateMeasurement,
  updateMedicine,
  updateSpan
} from './services/timeline'
import { readPageImage } from './services/pages'
import { buildVisitData } from './services/visit'
import { htmlToPdf, saveVisitPdf, showSavedVisitPdf, visitHtml } from './visit-pdf'
import type { VisitSelection } from '../shared/types'
import {
  addDocuments,
  buildDocuments,
  documentOriginal,
  documentText,
  linkDocument,
  readTextAgain,
  recoverDocuments,
  removeDocument,
  searchDocuments,
  unlinkDocument,
  updateDocument,
  type DocumentDeps
} from './services/documents'
import { addManual, addManualReport } from './services/manual'
import { acceptRows, answerDate, confirmReport, correctRow, discardReport, getReview, removeRow } from './services/review'

let store: Store | null = null

/** The ticks sent for the visit report: two days and four lists of ids (the values themselves never come from here). */
function visitSelection(v: unknown): VisitSelection {
  const o = (v ?? {}) as Record<string, unknown>
  const ids = (x: unknown, what: string): string[] => {
    if (!Array.isArray(x) || x.length > 2000 || !x.every((i) => typeof i === 'string' && i.length > 0 && i.length <= 5000)) throw new Error(`${what} must be a list of ids.`)
    return x as string[]
  }
  return {
    from: text(o.from, 'The first day', 10),
    to: text(o.to, 'The last day', 10),
    findings: ids(o.findings, 'Key changes'),
    tests: ids(o.tests, 'Tests'),
    medicines: ids(o.medicines, 'Medicine changes'),
    questions: ids(o.questions, 'Questions')
  }
}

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

async function pickFiles(win: BrowserWindow | null, what: 'reports' | 'documents' = 'reports'): Promise<ImportFile[]> {
  const options: Electron.OpenDialogOptions = {
    title: what === 'reports' ? 'Import lab reports' : 'Add documents',
    properties: ['openFile', 'multiSelections'],
    filters: [
      { name: what === 'reports' ? 'Lab reports' : 'Documents (PDF and photos)', extensions: ['pdf', 'jpg', 'jpeg', 'png', 'heic'] },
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
  // Batches left unfinished by a previous run (closed or crashed mid-import) show their files as interrupted.
  recoverBatches(s)
  // An AI check left 'running' by that run can never finish: it becomes 'failed', so Review offers it again.
  recoverAiChecks(s)
  const importDeps = (sender: Electron.WebContents): ImportDeps => ({
    emit: (batch) => {
      if (!sender.isDestroyed()) sender.send(IPC.importProgress, batch)
    },
    aiCheck: async (st, reportId) => (await import('./services/aicheck')).runAiCheck(st, ai, reportId),
    // N-018: scans and photos are read by the AI model chosen in Settings when it is on.
    aiRows: { provider: () => ai.provider() }
  })
  ipcMain.handle(IPC.importFiles, (e, profileId: unknown, files: unknown) =>
    importFiles(s, text(profileId, 'Profile id'), importFileList(files), importDeps(e.sender))
  )
  ipcMain.handle(IPC.importUnfinished, (_e, profileId: unknown) => unfinishedBatches(s, text(profileId, 'Profile id')))
  ipcMain.handle(IPC.importRetry, (e, batchId: unknown) => retryBatch(s, text(batchId, 'Import id'), importDeps(e.sender)))
  ipcMain.handle(IPC.importDismiss, (_e, batchId: unknown) => dismissBatch(s, text(batchId, 'Import id')))
  ipcMain.handle(IPC.manualAdd, (_e, input: unknown, confirmed: unknown) => addManual(s, input, confirmed === true))
  // Shape checks (profile, date, lab, line list and each field's type and length) are done by addManualReport.
  ipcMain.handle(IPC.manualAddReport, (_e, input: unknown, confirmed: unknown) => {
    if (typeof confirmed !== 'boolean') throw new Error('Confirmed must be true or false.')
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('A hand-entered report needs a date and its lines.')
    return addManualReport(s, input, confirmed)
  })
  ipcMain.handle(IPC.reviewGet, (_e, reportId: unknown) => getReview(s, text(reportId, 'Report id')))
  ipcMain.handle(IPC.reviewAccept, (_e, reportId: unknown, resultIds: unknown) => acceptRows(s, text(reportId, 'Report id'), resultIds))
  ipcMain.handle(IPC.reviewCorrect, (_e, input: unknown) => correctRow(s, input))
  ipcMain.handle(IPC.reviewAnswerDate, (_e, reportId: unknown, field: unknown, iso: unknown) => answerDate(s, text(reportId, 'Report id'), field, iso))
  ipcMain.handle(IPC.reviewConfirm, (_e, reportId: unknown, opts: unknown) => confirmReport(s, text(reportId, 'Report id'), opts))
  ipcMain.handle(IPC.reviewAnswerDuplicate, (_e, reportId: unknown, resultId: unknown, answer: unknown) =>
    answerDuplicate(s, text(reportId, 'Report id'), text(resultId, 'Row id'), answer)
  )
  ipcMain.handle(IPC.reviewAnswerUnread, (_e, reportId: unknown, id: unknown, answer: unknown) => {
    if (answer !== 'dismissed' && answer !== 'add') throw new Error('The answer must be dismissed or add.')
    return answerUnread(s, text(reportId, 'Report id'), text(id, 'Line id'), answer)
  })
  ipcMain.handle(IPC.reviewCheckWithAi, async (_e, reportId: unknown) => {
    const id = text(reportId, 'Report id')
    await (await import('./services/aicheck')).runAiCheck(s, ai, id)
    return getReview(s, id)
  })
  ipcMain.handle(IPC.reviewDiscard, (_e, reportId: unknown) => discardReport(s, text(reportId, 'Report id')))
  ipcMain.handle(IPC.reviewRemoveRow, (_e, reportId: unknown, resultId: unknown) => removeRow(s, text(reportId, 'Report id'), text(resultId, 'Row id')))
  ipcMain.handle(IPC.filesOriginal, (_e, sourceFileId: unknown) => readOriginal(s, text(sourceFileId, 'File id')))
  ipcMain.handle(IPC.filesPageImage, (_e, imageId: unknown) => readPageImage(s, text(imageId, 'Image id')))

  // History and units
  ipcMain.handle(IPC.historyTest, (_e, profileId: unknown, testId: unknown) =>
    buildTestHistory(s, text(profileId, 'Profile id'), text(testId, 'Test id'))
  )
  ipcMain.handle(IPC.historySetDisplayUnit, (_e, profileId: unknown, testId: unknown, unit: unknown) => setDisplayUnit(s, profileId, testId, unit))
  ipcMain.handle(IPC.historySetTarget, (_e, profileId: unknown, testId: unknown, target: unknown) => setTarget(s, profileId, testId, target))
  ipcMain.handle(IPC.allResultsGet, (_e, profileId: unknown) => buildAllResults(s, text(profileId, 'Profile id')))
  ipcMain.handle(IPC.compareGet, (_e, profileId: unknown, a: unknown, b: unknown) =>
    buildCompare(s, text(profileId, 'Profile id'), a === null || a === undefined ? null : text(a, 'Report id'), b === null || b === undefined ? null : text(b, 'Report id'))
  )
  ipcMain.handle(IPC.historyMergeOwnTest, (_e, profileId: unknown, ownTestId: unknown, intoTestId: unknown) =>
    mergeOwnTest(s, text(profileId, 'Profile id'), text(ownTestId, 'Test id'), text(intoTestId, 'Test id'))
  )

  // Lab names (N-020)
  ipcMain.handle(IPC.labsRename, (_e, reportId: unknown, name: unknown) => renameLab(s, reportId, name))
  ipcMain.handle(IPC.labsAnswer, (_e, reportId: unknown, same: unknown) => answerLab(s, reportId, same))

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
  // Stage 5: Review my history, Ask my records, Questions for my doctor.
  ipcMain.handle(IPC.historyReview, (_e, profileId: unknown) => historyReview(s, text(profileId, 'Profile id')))
  ipcMain.handle(IPC.aiReviewHistory, (_e, profileId: unknown) => ai.reviewHistory(text(profileId, 'Profile id')))
  ipcMain.handle(IPC.aiSuggestQuestions, (_e, profileId: unknown, keys: unknown) => ai.suggestQuestions(text(profileId, 'Profile id'), keys as string[]))
  ipcMain.handle(IPC.aiAsk, (_e, profileId: unknown, question: unknown, earlierIds: unknown) =>
    ai.ask(
      text(profileId, 'Profile id'),
      text(question, 'The question', 2000),
      Array.isArray(earlierIds) ? earlierIds.filter((x): x is string => typeof x === 'string').slice(-3) : []
    )
  )
  ipcMain.handle(IPC.aiAskHistory, (_e, profileId: unknown) => ai.askHistory(text(profileId, 'Profile id')))
  ipcMain.handle(IPC.questionsList, (_e, profileId: unknown) => listQuestions(s, text(profileId, 'Profile id')))
  ipcMain.handle(IPC.questionsAdd, (_e, profileId: unknown, q: unknown, key: unknown) => addQuestion(s, text(profileId, 'Profile id'), q, key))
  ipcMain.handle(IPC.questionsUpdate, (_e, id: unknown, q: unknown) => updateQuestion(s, id, q))
  ipcMain.handle(IPC.questionsRemove, (_e, id: unknown) => removeQuestion(s, id))
  ipcMain.handle(IPC.questionsMove, (_e, id: unknown, by: unknown) => moveQuestion(s, id, by))
  ipcMain.handle(IPC.remindersList, (_e, profileId: unknown) => listReminders(s, text(profileId, 'Profile id')))
  ipcMain.handle(IPC.remindersSet, (_e, profileId: unknown, testId: unknown, rule: unknown) => setReminder(s, profileId, testId, rule))
  ipcMain.handle(IPC.remindersRemove, (_e, profileId: unknown, testId: unknown) => removeReminder(s, profileId, testId))
  ipcMain.handle(IPC.timelineGet, (_e, profileId: unknown) => buildTimeline(s, text(profileId, 'Profile id')))
  ipcMain.handle(IPC.timelineAddEvent, (_e, profileId: unknown, input: unknown) => addEvent(s, text(profileId, 'Profile id'), input))
  ipcMain.handle(IPC.timelineUpdateEvent, (_e, id: unknown, input: unknown) => updateEvent(s, id, input))
  ipcMain.handle(IPC.timelineRemoveEvent, (_e, id: unknown) => removeEvent(s, id))
  ipcMain.handle(IPC.timelineAddMedicine, (_e, profileId: unknown, input: unknown) => addMedicine(s, text(profileId, 'Profile id'), input))
  ipcMain.handle(IPC.timelineUpdateMedicine, (_e, id: unknown, input: unknown) => updateMedicine(s, id, input))
  ipcMain.handle(IPC.timelineChangeDose, (_e, id: unknown, input: unknown) => changeDose(s, id, input))
  ipcMain.handle(IPC.timelineStopMedicine, (_e, id: unknown, on: unknown) => stopMedicine(s, id, on))
  ipcMain.handle(IPC.timelineUpdateSpan, (_e, id: unknown, input: unknown) => updateSpan(s, id, input))
  ipcMain.handle(IPC.timelineRemoveLastSpan, (_e, id: unknown) => removeLastSpan(s, id))
  ipcMain.handle(IPC.timelineRemoveMedicine, (_e, id: unknown) => removeMedicine(s, id))
  ipcMain.handle(IPC.timelineAddMeasurement, (_e, profileId: unknown, input: unknown) => addMeasurement(s, text(profileId, 'Profile id'), input))
  ipcMain.handle(IPC.timelineUpdateMeasurement, (_e, id: unknown, input: unknown) => updateMeasurement(s, id, input))
  ipcMain.handle(IPC.timelineRemoveMeasurement, (_e, id: unknown) => removeMeasurement(s, id))

  // Documents (Stage 6 part 2). Text is read in the background; every open window hears when one is done.
  const docDeps: DocumentDeps = {
    changed: (profileId, documentId) => {
      for (const w of BrowserWindow.getAllWindows()) if (!w.webContents.isDestroyed()) w.webContents.send(IPC.documentsChanged, { profileId, documentId })
    }
  }
  recoverDocuments(s, docDeps)
  ipcMain.handle(IPC.documentsList, (_e, profileId: unknown) => buildDocuments(s, text(profileId, 'Profile id')))
  ipcMain.handle(IPC.documentsPickFiles, (e) => pickFiles(BrowserWindow.fromWebContents(e.sender), 'documents'))
  ipcMain.handle(IPC.documentsAdd, (_e, profileId: unknown, items: unknown) => addDocuments(s, text(profileId, 'Profile id'), items, docDeps))
  ipcMain.handle(IPC.documentsUpdate, (_e, id: unknown, input: unknown) => updateDocument(s, id, input))
  ipcMain.handle(IPC.documentsRemove, (_e, id: unknown) => removeDocument(s, id))
  ipcMain.handle(IPC.documentsReadAgain, (_e, id: unknown) => readTextAgain(s, id, docDeps))
  ipcMain.handle(IPC.documentsLink, (_e, id: unknown, target: unknown) => linkDocument(s, id, target))
  ipcMain.handle(IPC.documentsUnlink, (_e, id: unknown, target: unknown) => unlinkDocument(s, id, target))
  ipcMain.handle(IPC.documentsText, (_e, id: unknown) => documentText(s, id))
  ipcMain.handle(IPC.documentsOriginal, (_e, id: unknown) => documentOriginal(s, id))
  ipcMain.handle(IPC.documentsSearch, (_e, profileId: unknown, query: unknown) => searchDocuments(s, profileId, query))
  ipcMain.handle(IPC.searchEverything, (_e, profileId: unknown, query: unknown) => searchEverything(s, profileId, query))
  ipcMain.handle(IPC.visitData, (_e, profileId: unknown) => buildVisitData(s, text(profileId, 'Profile id')))
  ipcMain.handle(IPC.visitPreview, async (_e, profileId: unknown, selection: unknown) => {
    const pdf = await htmlToPdf(visitHtml(s, text(profileId, 'Profile id'), visitSelection(selection)).html)
    return pdf.buffer.slice(pdf.byteOffset, pdf.byteOffset + pdf.byteLength)
  })
  ipcMain.handle(IPC.visitSave, (e, profileId: unknown, selection: unknown) =>
    saveVisitPdf(s, text(profileId, 'Profile id'), visitSelection(selection), BrowserWindow.fromWebContents(e.sender))
  )
  ipcMain.handle(IPC.visitShowSaved, () => showSavedVisitPdf())
}
