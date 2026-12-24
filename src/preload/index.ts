import { contextBridge, ipcRenderer, webUtils } from 'electron'
import { IPC, type HealthlineApi } from '../shared/api'

const call = (channel: string, ...args: unknown[]) => ipcRenderer.invoke(channel, ...args)

/** A dropped file's path; '' when it has none. The page itself never sees the path. */
const pathOf = (f: File): string => {
  try {
    return webUtils.getPathForFile(f)
  } catch {
    return ''
  }
}

const api: HealthlineApi = {
  app: {
    info: () => call(IPC.appInfo),
    changelog: () => call(IPC.appChangelog),
    intro: () => call(IPC.appIntro),
    tourDone: () => call(IPC.appTourDone),
    openHomepage: () => call(IPC.appOpenHomepage),
    onCloseAsked: (listener) => {
      const handler = (): void => listener()
      ipcRenderer.on(IPC.appCloseAsked, handler)
      void call(IPC.appCloseListening, true)
      return () => {
        ipcRenderer.removeListener(IPC.appCloseAsked, handler)
        void call(IPC.appCloseListening, false)
      }
    },
    answerClose: (answer) => call(IPC.appAnswerClose, answer),
    setUnsavedWork: (on) => call(IPC.appUnsavedWork, on)
  },
  updates: {
    state: () => call(IPC.updatesState),
    check: () => call(IPC.updatesCheck),
    restart: () => call(IPC.updatesRestart),
    onState: (listener) => {
      const handler = (_e: unknown, st: Parameters<typeof listener>[0]) => listener(st)
      ipcRenderer.on(IPC.updatesChanged, handler)
      return () => {
        ipcRenderer.removeListener(IPC.updatesChanged, handler)
      }
    }
  },
  profiles: {
    list: () => call(IPC.profilesList),
    create: (input) => call(IPC.profilesCreate, input),
    getActive: () => call(IPC.profilesGetActive),
    setActive: (id) => call(IPC.profilesSetActive, id),
    delete: (id) => call(IPC.profilesDelete, id)
  },
  tests: { catalogue: () => call(IPC.testsCatalogue) },
  home: { latest: (profileId) => call(IPC.homeLatest, profileId) },
  allResults: { get: (profileId) => call(IPC.allResultsGet, profileId) },
  compare: { get: (profileId, reportA, reportB) => call(IPC.compareGet, profileId, reportA ?? null, reportB ?? null) },
  import: {
    pickFiles: () => call(IPC.importPickFiles),
    files: (profileId, files) => call(IPC.importFiles, profileId, files),
    onProgress: (listener) => {
      const handler = (_e: unknown, batch: Parameters<typeof listener>[0]) => listener(batch)
      ipcRenderer.on(IPC.importProgress, handler)
      return () => {
        ipcRenderer.removeListener(IPC.importProgress, handler)
      }
    },
    unfinished: (profileId) => call(IPC.importUnfinished, profileId),
    retry: (batchId) => call(IPC.importRetry, batchId),
    dismiss: (batchId) => call(IPC.importDismiss, batchId)
  },
  manual: {
    addReport: (input, confirmed) => call(IPC.manualAddReport, input, confirmed)
  },
  review: {
    get: (reportId) => call(IPC.reviewGet, reportId),
    accept: (reportId, resultIds) => call(IPC.reviewAccept, reportId, resultIds),
    correct: (input) => call(IPC.reviewCorrect, input),
    answerDate: (reportId, field, iso) => call(IPC.reviewAnswerDate, reportId, field, iso),
    confirm: (reportId, opts) => call(IPC.reviewConfirm, reportId, opts),
    discard: (reportId) => call(IPC.reviewDiscard, reportId),
    deleteReport: (reportId) => call(IPC.reviewDeleteReport, reportId),
    removeRow: (reportId, resultId) => call(IPC.reviewRemoveRow, reportId, resultId),
    checkWithAi: (reportId) => call(IPC.reviewCheckWithAi, reportId),
    answerDuplicate: (reportId, resultId, answer) => call(IPC.reviewAnswerDuplicate, reportId, resultId, answer),
    answerAmendment: (reportId, same) => call(IPC.reviewAnswerAmendment, reportId, same),
    answerUnread: (reportId, id, answer) => call(IPC.reviewAnswerUnread, reportId, id, answer)
  },
  files: {
    dropped: (files) => call(IPC.filesDropped, files.map(pathOf)),
    original: (sourceFileId) => call(IPC.filesOriginal, sourceFileId),
    pageImage: (imageId) => call(IPC.filesPageImage, imageId)
  },
  history: {
    test: (profileId, testId) => call(IPC.historyTest, profileId, testId),
    setDisplayUnit: (profileId, testId, unit) => call(IPC.historySetDisplayUnit, profileId, testId, unit),
    mergeOwnTest: (profileId, ownTestId, intoTestId) => call(IPC.historyMergeOwnTest, profileId, ownTestId, intoTestId),
    setTarget: (profileId, testId, target) => call(IPC.historySetTarget, profileId, testId, target),
    review: (profileId) => call(IPC.historyReview, profileId)
  },
  labs: {
    rename: (reportId, name) => call(IPC.labsRename, reportId, name),
    answer: (reportId, same) => call(IPC.labsAnswer, reportId, same)
  },
  ai: {
    status: () => call(IPC.aiStatus),
    settings: () => call(IPC.aiSettings),
    setSettings: (input) => call(IPC.aiSetSettings, input),
    setKey: (key) => call(IPC.aiSetKey, key),
    clearKey: () => call(IPC.aiClearKey),
    summarize: (profileId, reportId) => call(IPC.aiSummarize, profileId, reportId),
    latestSummary: (profileId, reportId) => call(IPC.aiLatestSummary, profileId, reportId),
    reviewHistory: (profileId) => call(IPC.aiReviewHistory, profileId),
    suggestQuestions: (profileId, keys) => call(IPC.aiSuggestQuestions, profileId, keys),
    ask: (profileId, question, earlierIds) => call(IPC.aiAsk, profileId, question, earlierIds ?? []),
    askHistory: (profileId, alsoIds) => call(IPC.aiAskHistory, profileId, alsoIds ?? [])
  },
  questions: {
    list: (profileId) => call(IPC.questionsList, profileId),
    add: (profileId, text, findingKey) => call(IPC.questionsAdd, profileId, text, findingKey),
    update: (id, text) => call(IPC.questionsUpdate, id, text),
    remove: (id) => call(IPC.questionsRemove, id),
    move: (id, by) => call(IPC.questionsMove, id, by)
  },
  timeline: {
    get: (profileId) => call(IPC.timelineGet, profileId),
    addEvent: (profileId, input) => call(IPC.timelineAddEvent, profileId, input),
    updateEvent: (id, input) => call(IPC.timelineUpdateEvent, id, input),
    removeEvent: (id) => call(IPC.timelineRemoveEvent, id),
    addMedicine: (profileId, input) => call(IPC.timelineAddMedicine, profileId, input),
    updateMedicine: (id, input) => call(IPC.timelineUpdateMedicine, id, input),
    changeDose: (medicineId, input) => call(IPC.timelineChangeDose, medicineId, input),
    stopMedicine: (medicineId, on) => call(IPC.timelineStopMedicine, medicineId, on),
    updateSpan: (spanId, input) => call(IPC.timelineUpdateSpan, spanId, input),
    removeLastSpan: (medicineId) => call(IPC.timelineRemoveLastSpan, medicineId),
    removeMedicine: (id) => call(IPC.timelineRemoveMedicine, id),
    addMeasurement: (profileId, input) => call(IPC.timelineAddMeasurement, profileId, input),
    updateMeasurement: (id, input) => call(IPC.timelineUpdateMeasurement, id, input),
    removeMeasurement: (id) => call(IPC.timelineRemoveMeasurement, id)
  },
  documents: {
    list: (profileId) => call(IPC.documentsList, profileId),
    pickFiles: () => call(IPC.documentsPickFiles),
    add: (profileId, items) => call(IPC.documentsAdd, profileId, items),
    update: (id, input) => call(IPC.documentsUpdate, id, input),
    remove: (id) => call(IPC.documentsRemove, id),
    readAgain: (id) => call(IPC.documentsReadAgain, id),
    suggestDate: (file) => call(IPC.documentsSuggestDate, file),
    link: (id, target) => call(IPC.documentsLink, id, target),
    unlink: (id, target) => call(IPC.documentsUnlink, id, target),
    text: (id) => call(IPC.documentsText, id),
    original: (id) => call(IPC.documentsOriginal, id),
    search: (profileId, query) => call(IPC.documentsSearch, profileId, query),
    onChanged: (listener) => {
      const handler = (_e: unknown, ev: Parameters<typeof listener>[0]) => listener(ev)
      ipcRenderer.on(IPC.documentsChanged, handler)
      return () => {
        ipcRenderer.removeListener(IPC.documentsChanged, handler)
      }
    }
  },
  search: {
    everything: (profileId, query) => call(IPC.searchEverything, profileId, query)
  },
  visit: {
    data: (profileId) => call(IPC.visitData, profileId),
    preview: (profileId, selection) => call(IPC.visitPreview, profileId, selection),
    save: (profileId, selection) => call(IPC.visitSave, profileId, selection),
    showSaved: () => call(IPC.visitShowSaved)
  },
  reminders: {
    list: (profileId) => call(IPC.remindersList, profileId),
    set: (profileId, testId, rule) => call(IPC.remindersSet, profileId, testId, rule),
    remove: (profileId, testId) => call(IPC.remindersRemove, profileId, testId)
  },
  backup: {
    saveNow: () => call(IPC.backupSaveNow),
    showSaved: () => call(IPC.backupShowSaved),
    pickRestore: () => call(IPC.backupPickRestore),
    restore: (token) => call(IPC.backupRestore, token),
    cancelRestore: (token) => call(IPC.backupCancelRestore, token),
    schedule: () => call(IPC.backupSchedule),
    setFrequency: (frequency) => call(IPC.backupSetFrequency, frequency),
    pickFolder: () => call(IPC.backupPickFolder),
    showFolder: () => call(IPC.backupShowFolder)
  }
}

contextBridge.exposeInMainWorld('healthline', api)
