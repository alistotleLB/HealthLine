import { contextBridge, ipcRenderer } from 'electron'
import { IPC, type HealthlineApi } from '../shared/api'

const call = (channel: string, ...args: unknown[]) => ipcRenderer.invoke(channel, ...args)

const api: HealthlineApi = {
  app: { info: () => call(IPC.appInfo) },
  profiles: {
    list: () => call(IPC.profilesList),
    create: (input) => call(IPC.profilesCreate, input),
    getActive: () => call(IPC.profilesGetActive),
    setActive: (id) => call(IPC.profilesSetActive, id)
  },
  tests: { catalogue: () => call(IPC.testsCatalogue) },
  home: { latest: (profileId) => call(IPC.homeLatest, profileId) },
  demo: { open: () => call(IPC.demoOpen) },
  import: {
    pickFiles: () => call(IPC.importPickFiles),
    files: (profileId, files) => call(IPC.importFiles, profileId, files)
  },
  review: {
    get: (reportId) => call(IPC.reviewGet, reportId),
    accept: (reportId, resultIds) => call(IPC.reviewAccept, reportId, resultIds),
    correct: (input) => call(IPC.reviewCorrect, input),
    answerDate: (reportId, field, iso) => call(IPC.reviewAnswerDate, reportId, field, iso),
    confirm: (reportId, opts) => call(IPC.reviewConfirm, reportId, opts),
    discard: (reportId) => call(IPC.reviewDiscard, reportId)
  },
  files: { original: (sourceFileId) => call(IPC.filesOriginal, sourceFileId) },
  history: {
    test: (profileId, testId) => call(IPC.historyTest, profileId, testId),
    setDisplayUnit: (profileId, testId, unit) => call(IPC.historySetDisplayUnit, profileId, testId, unit)
  },
  ai: {
    status: () => call(IPC.aiStatus),
    settings: () => call(IPC.aiSettings),
    setSettings: (input) => call(IPC.aiSetSettings, input),
    setKey: (key) => call(IPC.aiSetKey, key),
    clearKey: () => call(IPC.aiClearKey),
    summarize: (profileId, reportId) => call(IPC.aiSummarize, profileId, reportId),
    latestSummary: (profileId, reportId) => call(IPC.aiLatestSummary, profileId, reportId)
  }
}

contextBridge.exposeInMainWorld('healthline', api)
