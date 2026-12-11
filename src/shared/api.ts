// The one bridge between renderer and main. Preload exposes it as window.healthline.
// Channel names are the keys of IPC below; the main process registers one handler per channel.
import type {
  AiProvider,
  AiSettings,
  AiStatus,
  AiSummary,
  AiSummaryResult,
  AppInfo,
  CorrectionInput,
  ImportFile,
  ImportOutcome,
  LatestResponse,
  NewProfile,
  Profile,
  ReviewView,
  TestDef,
  TestHistoryView
} from './types'

export interface HealthlineApi {
  app: { info(): Promise<AppInfo> }
  profiles: {
    list(): Promise<Profile[]>
    create(input: NewProfile): Promise<Profile>
    getActive(): Promise<Profile | null>
    setActive(id: string): Promise<void>
  }
  tests: { catalogue(): Promise<TestDef[]> }
  home: { latest(profileId: string): Promise<LatestResponse> }
  demo: { open(): Promise<Profile> } // creates the demo profile if missing, makes it active
  import: {
    /** Native open-file picker (the one allowed system dialog). Empty list when cancelled. */
    pickFiles(): Promise<ImportFile[]>
    /** Imports into the profile as pending reports. One outcome per file, in order; a failure never undoes the others. */
    files(profileId: string, files: ImportFile[]): Promise<ImportOutcome[]>
  }
  review: {
    get(reportId: string): Promise<ReviewView>
    accept(reportId: string, resultIds: string[]): Promise<ReviewView>
    correct(input: CorrectionInput): Promise<ReviewView>
    answerDate(reportId: string, field: 'collectedAt' | 'reportDate', iso: string): Promise<ReviewView>
    /** Confirms the report. patientConfirmed must be true when the view had a patientWarning. Throws with a plain message when blocked. */
    confirm(reportId: string, opts: { patientConfirmed: boolean }): Promise<{ confirmed: number }>
    /** Removes a pending report, its results and its stored file. */
    discard(reportId: string): Promise<void>
  }
  files: {
    /** The stored original, unchanged, for the page viewer. */
    original(sourceFileId: string): Promise<{ mime: string; name: string; bytes: ArrayBuffer }>
  }
  history: {
    test(profileId: string, testId: string): Promise<TestHistoryView>
    /** null = the test's default unit. Applies to Latest and history at once. */
    setDisplayUnit(profileId: string, testId: string, unit: string | null): Promise<void>
  }
  ai: {
    status(): Promise<AiStatus>
    settings(): Promise<AiSettings>
    setSettings(input: { provider: AiProvider; model: string }): Promise<AiSettings>
    /** Stores the key in Windows Credential Manager; the key never comes back to the renderer. */
    setKey(key: string): Promise<AiSettings>
    clearKey(): Promise<AiSettings>
    /** Summary of a confirmed report against the profile's confirmed history. Saved with date, model and exact input. */
    summarize(profileId: string, reportId: string): Promise<AiSummaryResult>
    latestSummary(profileId: string, reportId: string): Promise<AiSummary | null>
  }
}

export const IPC = {
  appInfo: 'app:info',
  profilesList: 'profiles:list',
  profilesCreate: 'profiles:create',
  profilesGetActive: 'profiles:getActive',
  profilesSetActive: 'profiles:setActive',
  testsCatalogue: 'tests:catalogue',
  homeLatest: 'home:latest',
  demoOpen: 'demo:open',
  importPickFiles: 'import:pickFiles',
  importFiles: 'import:files',
  reviewGet: 'review:get',
  reviewAccept: 'review:accept',
  reviewCorrect: 'review:correct',
  reviewAnswerDate: 'review:answerDate',
  reviewConfirm: 'review:confirm',
  reviewDiscard: 'review:discard',
  filesOriginal: 'files:original',
  historyTest: 'history:test',
  historySetDisplayUnit: 'history:setDisplayUnit',
  aiStatus: 'ai:status',
  aiSettings: 'ai:settings',
  aiSetSettings: 'ai:setSettings',
  aiSetKey: 'ai:setKey',
  aiClearKey: 'ai:clearKey',
  aiSummarize: 'ai:summarize',
  aiLatestSummary: 'ai:latestSummary'
} as const

declare global {
  interface Window {
    healthline: HealthlineApi
  }
}
