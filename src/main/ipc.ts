// Registers one ipcMain handler per channel in shared/api.ts IPC. Every argument from the renderer is checked here
// or in the service it goes to; the renderer is never trusted with ids, sizes or shapes.
import { stat } from 'node:fs/promises'
import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron'
import { IPC } from '../shared/api'
import type { AiProvider, AppInfo, ImportFile, NewProfile } from '../shared/types'

import { createAiService } from './ai'
import { CATALOGUE } from './db/catalogue'
import { ensureDemoProfile } from './db/demo'
import { Store } from './db/store'
import { readOriginal } from './files'
import { PickedFiles } from './picked'
import { requireProfile, requireReportOf } from './profile-check'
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
  suggestDate,
  unlinkDocument,
  updateDocument,
  type DocumentDeps
} from './services/documents'
import { addManual, addManualReport } from './services/manual'
import { acceptRows, answerDate, confirmReport, correctRow, discardReport, getReview, removeRow } from './services/review'
import { recoverInterruptedRestore } from './services/backup'
import { deleteReport } from './services/delete-report'
import { appRoot, appVersion, decideIntro, markTourDone, readChangelog } from './intro'
import { checkForUpdates, restartToUpdate, updateState } from './updater'
import {
  backupSchedule,
  cancelRestore,
  pickBackupFolder,
  pickRestore,
  restoreBackup,
  saveBackupNow,
  setBackupFrequency,
  showBackupFolder,
  showSavedBackup,
  startBackupSchedule
} from './backup-main'

/** The app's GitHub page; the update feed (electron-builder.yml `publish`) is the same repository. */
export const HOMEPAGE = 'https://github.com/alistotleLB/HealthLine'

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
    // A restore cut off midway (power loss) is put back before the database opens.
    recoverInterruptedRestore(app.getPath('userData'))
    store = Store.open(app.getPath('userData'))
    store.seedCatalogue(CATALOGUE) // idempotent: first run inserts, later runs pick up catalogue updates
  }
  return store
}

const picked = new PickedFiles()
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

/** Documents to add: each item's picked file is read when its turn comes. */
function resolveItems(items: unknown): unknown {
  if (!Array.isArray(items)) return items
  return items.map((it) => {
    const file = (it as { file?: unknown } | null)?.file
    return file && typeof file === 'object' ? { ...(it as object), file: picked.resolve([file])[0] } : it
  })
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
  const paths: string[] = []
  for (const path of res.filePaths.slice(0, MAX_FILES)) if ((await stat(path)).isFile()) paths.push(path)
  // Names and ids only: each file is read when the import reaches it (A28), see picked.ts.
  return picked.register(paths)
}

export function registerIpc(): void {
  const s = getStore()
  app.on('will-quit', () => {
    store?.close()
    store = null
  })

  const ai = createAiService(s, {})

  ipcMain.handle(IPC.appInfo, (): AppInfo => ({ name: 'HealthLine', version: appVersion(), dataDir: s.dataDir, homepage: HOMEPAGE }))
  const changelog = readChangelog(appRoot())
  ipcMain.handle(IPC.appChangelog, () => changelog)
  ipcMain.handle(IPC.appIntro, () => decideIntro(s, appVersion(), changelog, process.env.HEALTHLINE_SKIP_INTRO === '1'))
  ipcMain.handle(IPC.appTourDone, () => markTourDone(s))
  ipcMain.handle(IPC.appOpenHomepage, () => shell.openExternal(HOMEPAGE))
  ipcMain.handle(IPC.updatesState, () => updateState())
  ipcMain.handle(IPC.updatesCheck, () => checkForUpdates())
  ipcMain.handle(IPC.updatesRestart, () => restartToUpdate())
  ipcMain.handle(IPC.profilesList, () => s.listProfiles())
  ipcMain.handle(IPC.profilesCreate, (_e, input: NewProfile) => s.createProfile(input))
  ipcMain.handle(IPC.profilesGetActive, () => s.getActiveProfile())
  ipcMain.handle(IPC.profilesSetActive, (_e, id: unknown) => s.setActiveProfile(requireProfile(s, id)))
  ipcMain.handle(IPC.testsCatalogue, () => s.listTests())
  ipcMain.handle(IPC.homeLatest, (_e, profileId: unknown) => buildLatest(s, requireProfile(s, profileId)))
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
    importFiles(s, requireProfile(s, profileId), picked.resolve(importFileList(files)) as ImportFile[], importDeps(e.sender))
  )
  ipcMain.handle(IPC.importUnfinished, (_e, profileId: unknown) => unfinishedBatches(s, requireProfile(s, profileId)))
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
  ipcMain.handle(IPC.reviewDeleteReport, (_e, reportId: unknown) => deleteReport(s, text(reportId, 'Report id')))
  ipcMain.handle(IPC.reviewRemoveRow, (_e, reportId: unknown, resultId: unknown) => removeRow(s, text(reportId, 'Report id'), text(resultId, 'Row id')))
  ipcMain.handle(IPC.filesOriginal, (_e, sourceFileId: unknown) => readOriginal(s, text(sourceFileId, 'File id')))
  ipcMain.handle(IPC.filesPageImage, (_e, imageId: unknown) => readPageImage(s, text(imageId, 'Image id')))

  // History and units
  ipcMain.handle(IPC.historyTest, (_e, profileId: unknown, testId: unknown) =>
    buildTestHistory(s, requireProfile(s, profileId), text(testId, 'Test id'))
  )
  ipcMain.handle(IPC.historySetDisplayUnit, (_e, profileId: unknown, testId: unknown, unit: unknown) => setDisplayUnit(s, requireProfile(s, profileId), testId, unit))
  ipcMain.handle(IPC.historySetTarget, (_e, profileId: unknown, testId: unknown, target: unknown) => setTarget(s, requireProfile(s, profileId), testId, target))
  ipcMain.handle(IPC.allResultsGet, (_e, profileId: unknown) => buildAllResults(s, requireProfile(s, profileId)))
  ipcMain.handle(IPC.compareGet, (_e, profileId: unknown, a: unknown, b: unknown) => {
    const p = requireProfile(s, profileId)
    return buildCompare(s, p, a === null || a === undefined ? null : requireReportOf(s, p, a), b === null || b === undefined ? null : requireReportOf(s, p, b))
  })
  ipcMain.handle(IPC.historyMergeOwnTest, (_e, profileId: unknown, ownTestId: unknown, intoTestId: unknown) =>
    mergeOwnTest(s, requireProfile(s, profileId), text(ownTestId, 'Test id'), text(intoTestId, 'Test id'))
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
  ipcMain.handle(IPC.aiSummarize, (_e, profileId: unknown, reportId: unknown) => {
    const p = requireProfile(s, profileId)
    return ai.summarize(p, requireReportOf(s, p, reportId))
  })
  ipcMain.handle(IPC.aiLatestSummary, (_e, profileId: unknown, reportId: unknown) => {
    const p = requireProfile(s, profileId)
    return ai.latestSummary(p, requireReportOf(s, p, reportId))
  })
  // Stage 5: Review my history, Ask my records, Questions for my doctor.
  ipcMain.handle(IPC.historyReview, (_e, profileId: unknown) => historyReview(s, requireProfile(s, profileId)))
  ipcMain.handle(IPC.aiReviewHistory, (_e, profileId: unknown) => ai.reviewHistory(requireProfile(s, profileId)))
  ipcMain.handle(IPC.aiSuggestQuestions, (_e, profileId: unknown, keys: unknown) => ai.suggestQuestions(requireProfile(s, profileId), keys as string[]))
  ipcMain.handle(IPC.aiAsk, (_e, profileId: unknown, question: unknown, earlierIds: unknown) =>
    ai.ask(
      requireProfile(s, profileId),
      text(question, 'The question', 2000),
      Array.isArray(earlierIds) ? earlierIds.filter((x): x is string => typeof x === 'string').slice(-3) : []
    )
  )
  ipcMain.handle(IPC.aiAskHistory, (_e, profileId: unknown, alsoIds: unknown) => ai.askHistory(requireProfile(s, profileId), Array.isArray(alsoIds) ? alsoIds.filter((x): x is string => typeof x === 'string') : []))
  ipcMain.handle(IPC.questionsList, (_e, profileId: unknown) => listQuestions(s, requireProfile(s, profileId)))
  ipcMain.handle(IPC.questionsAdd, (_e, profileId: unknown, q: unknown, key: unknown) => addQuestion(s, requireProfile(s, profileId), q, key))
  ipcMain.handle(IPC.questionsUpdate, (_e, id: unknown, q: unknown) => updateQuestion(s, id, q))
  ipcMain.handle(IPC.questionsRemove, (_e, id: unknown) => removeQuestion(s, id))
  ipcMain.handle(IPC.questionsMove, (_e, id: unknown, by: unknown) => moveQuestion(s, id, by))
  ipcMain.handle(IPC.remindersList, (_e, profileId: unknown) => listReminders(s, requireProfile(s, profileId)))
  ipcMain.handle(IPC.remindersSet, (_e, profileId: unknown, testId: unknown, rule: unknown) => setReminder(s, requireProfile(s, profileId), testId, rule))
  ipcMain.handle(IPC.remindersRemove, (_e, profileId: unknown, testId: unknown) => removeReminder(s, requireProfile(s, profileId), testId))
  ipcMain.handle(IPC.timelineGet, (_e, profileId: unknown) => buildTimeline(s, requireProfile(s, profileId)))
  ipcMain.handle(IPC.timelineAddEvent, (_e, profileId: unknown, input: unknown) => addEvent(s, requireProfile(s, profileId), input))
  ipcMain.handle(IPC.timelineUpdateEvent, (_e, id: unknown, input: unknown) => updateEvent(s, id, input))
  ipcMain.handle(IPC.timelineRemoveEvent, (_e, id: unknown) => removeEvent(s, id))
  ipcMain.handle(IPC.timelineAddMedicine, (_e, profileId: unknown, input: unknown) => addMedicine(s, requireProfile(s, profileId), input))
  ipcMain.handle(IPC.timelineUpdateMedicine, (_e, id: unknown, input: unknown) => updateMedicine(s, id, input))
  ipcMain.handle(IPC.timelineChangeDose, (_e, id: unknown, input: unknown) => changeDose(s, id, input))
  ipcMain.handle(IPC.timelineStopMedicine, (_e, id: unknown, on: unknown) => stopMedicine(s, id, on))
  ipcMain.handle(IPC.timelineUpdateSpan, (_e, id: unknown, input: unknown) => updateSpan(s, id, input))
  ipcMain.handle(IPC.timelineRemoveLastSpan, (_e, id: unknown) => removeLastSpan(s, id))
  ipcMain.handle(IPC.timelineRemoveMedicine, (_e, id: unknown) => removeMedicine(s, id))
  ipcMain.handle(IPC.timelineAddMeasurement, (_e, profileId: unknown, input: unknown) => addMeasurement(s, requireProfile(s, profileId), input))
  ipcMain.handle(IPC.timelineUpdateMeasurement, (_e, id: unknown, input: unknown) => updateMeasurement(s, id, input))
  ipcMain.handle(IPC.timelineRemoveMeasurement, (_e, id: unknown) => removeMeasurement(s, id))

  // Documents (Stage 6 part 2). Text is read in the background; every open window hears when one is done.
  const docDeps: DocumentDeps = {
    changed: (profileId, documentId) => {
      for (const w of BrowserWindow.getAllWindows()) if (!w.webContents.isDestroyed()) w.webContents.send(IPC.documentsChanged, { profileId, documentId })
    }
  }
  recoverDocuments(s, docDeps)
  ipcMain.handle(IPC.documentsList, (_e, profileId: unknown) => buildDocuments(s, requireProfile(s, profileId)))
  ipcMain.handle(IPC.documentsPickFiles, (e) => pickFiles(BrowserWindow.fromWebContents(e.sender), 'documents'))
  ipcMain.handle(IPC.documentsAdd, (_e, profileId: unknown, items: unknown) => addDocuments(s, requireProfile(s, profileId), resolveItems(items), docDeps))
  ipcMain.handle(IPC.documentsUpdate, (_e, id: unknown, input: unknown) => updateDocument(s, id, input))
  ipcMain.handle(IPC.documentsRemove, (_e, id: unknown) => removeDocument(s, id))
  ipcMain.handle(IPC.documentsReadAgain, (_e, id: unknown) => readTextAgain(s, id, docDeps))
  ipcMain.handle(IPC.documentsSuggestDate, (_e, file: unknown) => suggestDate(picked.resolve([file])[0], docDeps))
  ipcMain.handle(IPC.documentsLink, (_e, id: unknown, target: unknown) => linkDocument(s, id, target))
  ipcMain.handle(IPC.documentsUnlink, (_e, id: unknown, target: unknown) => unlinkDocument(s, id, target))
  ipcMain.handle(IPC.documentsText, (_e, id: unknown) => documentText(s, id))
  ipcMain.handle(IPC.documentsOriginal, (_e, id: unknown) => documentOriginal(s, id))
  ipcMain.handle(IPC.documentsSearch, (_e, profileId: unknown, query: unknown) => searchDocuments(s, requireProfile(s, profileId), query))
  ipcMain.handle(IPC.searchEverything, (_e, profileId: unknown, query: unknown) => searchEverything(s, requireProfile(s, profileId), query))
  ipcMain.handle(IPC.visitData, (_e, profileId: unknown) => buildVisitData(s, requireProfile(s, profileId)))
  ipcMain.handle(IPC.visitPreview, async (_e, profileId: unknown, selection: unknown) => {
    const pdf = await htmlToPdf(visitHtml(s, requireProfile(s, profileId), visitSelection(selection)).html)
    return pdf.buffer.slice(pdf.byteOffset, pdf.byteOffset + pdf.byteLength)
  })
  ipcMain.handle(IPC.visitSave, (e, profileId: unknown, selection: unknown) =>
    saveVisitPdf(s, requireProfile(s, profileId), visitSelection(selection), BrowserWindow.fromWebContents(e.sender))
  )
  ipcMain.handle(IPC.visitShowSaved, () => showSavedVisitPdf())

  // Backup and restore (Stage 7 part 1). Paths come only from native dialogs in main; the renderer sends a token or a choice.
  const win = (e: Electron.IpcMainInvokeEvent): BrowserWindow | null => BrowserWindow.fromWebContents(e.sender)
  ipcMain.handle(IPC.backupSaveNow, (e) => saveBackupNow(s, win(e)))
  ipcMain.handle(IPC.backupShowSaved, () => showSavedBackup(s))
  ipcMain.handle(IPC.backupPickRestore, (e) => pickRestore(s, win(e)))
  ipcMain.handle(IPC.backupRestore, (_e, token: unknown) =>
    restoreBackup(s, text(token, 'The restore', 100), () => {
      store?.close()
      store = null
    })
  )
  ipcMain.handle(IPC.backupCancelRestore, (_e, token: unknown) => cancelRestore(s, text(token, 'The restore', 100)))
  ipcMain.handle(IPC.backupSchedule, () => backupSchedule(s))
  ipcMain.handle(IPC.backupSetFrequency, (_e, frequency: unknown) => {
    if (frequency !== 'off' && frequency !== 'daily' && frequency !== 'weekly') throw new Error('Choose off, every day or every week.')
    return setBackupFrequency(s, frequency)
  })
  ipcMain.handle(IPC.backupPickFolder, (e) => pickBackupFolder(s, win(e)))
  ipcMain.handle(IPC.backupShowFolder, () => showBackupFolder(s))
  startBackupSchedule(s)
}
