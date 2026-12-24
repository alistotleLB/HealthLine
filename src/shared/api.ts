// The one bridge between renderer and main. Preload exposes it as window.healthline.
// Channel names are the keys of IPC below; the main process registers one handler per channel.
import type {
  BackupFrequency,
  BackupSaveResult,
  BackupSchedule,
  RestorePickResult,
  RestoreResult,
  AiProvider,
  AiSettings,
  AiStatus,
  AiSummary,
  AiSummaryResult,
  AskAnswer,
  AskResult,
  DoctorQuestion,
  HistoryReview,
  HistoryReviewResult,
  QuestionsResult,
  AppInfo,
  ChangelogEntry,
  IntroDecision,
  UpdateState,
  BatchProgress,
  ManualReportInput,
  ManualReportOutcome,
  CorrectionInput,
  ImportFile,
  PickedList,
  ImportOutcome,
  RetryOutcome,
  LatestResponse,
  ReminderRule,
  RemindersView,
  NewProfile,
  Profile,
  ReviewView,
  TestDef,
  TestHistoryView,
  AllResultsView,
  CompareView,
  PersonalTarget,
  TimelineView,
  TimelineEventInput,
  MedicineInput,
  MeasurementInput,
  DocumentAddInput,
  DocumentAddOutcome,
  DocumentDateSuggestion,
  DocumentInput,
  DocumentLinkRef,
  DocumentsView,
  DocumentSearchHit,
  SearchView,
  VisitData,
  VisitSaveResult,
  VisitSelection
} from './types'

export interface HealthlineApi {
  app: {
    info(): Promise<AppInfo>
    /** Every CHANGELOG.md entry shipped with the app, newest first (About's "See what's new"). */
    changelog(): Promise<ChangelogEntry[]>
    /** What to show on opening: the first-run tour, What's new or nothing. Records this version as seen. */
    intro(): Promise<IntroDecision>
    /** The tour was finished or skipped (it never shows by itself again). */
    tourDone(): Promise<void>
    /** Opens the app's GitHub page in the browser. */
    openHomepage(): Promise<void>
    /** The window is being closed: answer with answerClose at once, or it closes after a few seconds. Returns an unsubscribe function. */
    onCloseAsked(listener: () => void): () => void
    /** 'close' lets the window go; 'asking' keeps it open while the screen asks the person first. */
    answerClose(answer: 'close' | 'asking'): Promise<void>
    /** Something typed on the screen isn't saved (or no longer): told beforehand, so a page too slow to answer onCloseAsked is
     *  waited for instead of closed. */
    setUnsavedWork(on: boolean): Promise<void>
  }
  /** Updates through GitHub Releases. Checked on start; downloads in the background; installs only on "Restart to update". */
  updates: {
    state(): Promise<UpdateState>
    check(): Promise<UpdateState>
    /** Closes HealthLine, installs the downloaded update and opens it again. Only in the 'ready' state. */
    restart(): Promise<void>
    onState(listener: (state: UpdateState) => void): () => void
  }
  profiles: {
    list(): Promise<Profile[]>
    create(input: NewProfile): Promise<Profile>
    getActive(): Promise<Profile | null>
    setActive(id: string): Promise<void>
    /** Deletes the person and everything recorded for them, with the stored files. Refused while an import or document reading runs. */
    delete(id: string): Promise<void>
  }
  tests: { catalogue(): Promise<TestDef[]> }
  home: { latest(profileId: string): Promise<LatestResponse> }
  /** Stage 4: every confirmed result as a cumulative sheet (tests by category, reports newest first). */
  allResults: { get(profileId: string): Promise<AllResultsView | null> }
  /** Stage 4: two confirmed reports side by side. Without ids: the latest lab report and the one before it. Null with fewer than 2 reports. */
  compare: { get(profileId: string, reportA?: string | null, reportB?: string | null): Promise<CompareView | null> }
  import: {
    /** Native open-file picker (the one allowed system dialog). Empty list when cancelled. */
    pickFiles(): Promise<PickedList>
    /** Imports into the profile as pending reports. One outcome per file, in order; a failure never undoes the others. */
    files(profileId: string, files: ImportFile[]): Promise<ImportOutcome[]>
    /** Live progress of running batches (per file and per page). Returns an unsubscribe function. */
    onProgress(listener: (batch: BatchProgress) => void): () => void
    /** Batches with failed or interrupted items (kept across restarts). */
    unfinished(profileId: string): Promise<BatchProgress[]>
    /** Redoes only the failed or interrupted files and pages of a batch; finished files are left alone. */
    retry(batchId: string): Promise<RetryOutcome[]>
    /** Clears a batch's failed items from the list without retrying. */
    dismiss(batchId: string): Promise<void>
  }
  manual: {
    /** A paper report copied by hand, saved as ONE confirmed report (sourceKind 'manual').
     *  confirmed=false only checks every line (nothing saved); confirmed=true saves the typed lines when each is
     *  clear or marked right, else returns the checks again. Empty lines are left out. */
    addReport(input: ManualReportInput, confirmed: boolean): Promise<ManualReportOutcome>
  }
  review: {
    get(reportId: string): Promise<ReviewView>
    accept(reportId: string, resultIds: string[]): Promise<ReviewView>
    correct(input: CorrectionInput): Promise<ReviewView>
    answerDate(reportId: string, field: 'collectedAt' | 'reportDate', iso: string): Promise<ReviewView>
    /** Confirms the report (or, for a report already added with rows waiting, adds those rows once checked).
     *  patientConfirmed must be true when the view had a patientWarning. Throws with a plain message when blocked. */
    confirm(reportId: string, opts: { patientConfirmed: boolean }): Promise<{ confirmed: number }>
    /** Removes a pending report, its results and its stored file. */
    discard(reportId: string): Promise<void>
    /** A27: deletes a confirmed report with its results, page images and stored file. Can't be undone. */
    deleteReport(reportId: string): Promise<void>
    /** Removes one row (pending or already added) from its report; the page and the other rows stay. */
    removeRow(reportId: string, resultId: string): Promise<ReviewView>
    /** Runs the AI vision cross-check on a scanned report's pages now (when it did not run at import). */
    checkWithAi(reportId: string): Promise<ReviewView>
    answerDuplicate(reportId: string, resultId: string, answer: 'keep_both' | 'skip_new'): Promise<ReviewView>
    /** Whether this report and the one with the same number are versions of one report (ReviewView.amendQuestion). */
    answerAmendment(reportId: string, same: boolean): Promise<ReviewView>
    /** A printed line HealthLine did not read: 'add' makes a row from its text to correct; 'dismissed' = not a result. */
    answerUnread(reportId: string, id: string, answer: 'dismissed' | 'add'): Promise<ReviewView>
  }
  files: {
    /**
     * Files dropped on the window, handed over by their place on disk so none is loaded in the window. One entry per
     * file, in order; null when it has no place on disk or is not a file (the window then reads it itself).
     */
    dropped(files: File[]): Promise<(ImportFile | null)[]>
    /** The stored original, unchanged, for the page viewer. */
    original(sourceFileId: string): Promise<{ mime: string; name: string; bytes: ArrayBuffer }>
    /** A straightened page image (PNG) made from a scan or photo, as the readers saw it. */
    pageImage(imageId: string): Promise<{ mime: string; bytes: ArrayBuffer }>
  }
  history: {
    test(profileId: string, testId: string): Promise<TestHistoryView>
    /** null = the test's default unit. Applies to Latest and history at once. */
    setDisplayUnit(profileId: string, testId: string, unit: string | null): Promise<void>
    /** N-020: an own test is a known test: its results join that test's series and each lab remembers the name. */
    mergeOwnTest(profileId: string, ownTestId: string, intoTestId: string): Promise<TestHistoryView>
    /** Stage 4: the personal target range a doctor gave (in `target.unit`); null clears it. Returns the history again. */
    setTarget(profileId: string, testId: string, target: { low: number | null; high: number | null; unit: string; note: string | null } | null): Promise<TestHistoryView>
    /** Stage 5: Review my history. HealthLine's findings (no model call), with the newest AI wording laid over them. */
    review(profileId: string): Promise<HistoryReview>
  }
  labs: {
    /** N-020: corrects the name of the lab a report is filed under (every report of that lab follows). */
    rename(reportId: string, name: string): Promise<void>
    /** N-020: answers "Is this the same lab as …?" for a report. Same: its lab joins the known lab. */
    answer(reportId: string, same: boolean): Promise<void>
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
    /** Stage 5: the AI rewords HealthLine's findings (Review my history); saved like every AI output. */
    reviewHistory(profileId: string): Promise<HistoryReviewResult>
    /** Stage 5: AI drafts one question per chosen finding and adds them to the list (marked as AI drafts). */
    suggestQuestions(profileId: string, findingKeys: string[]): Promise<QuestionsResult>
    /** Stage 5: Ask my records. Answers only from confirmed results; every sentence cites them. */
    ask(profileId: string, question: string, earlierIds?: string[]): Promise<AskResult>
    /** Stage 5: earlier answers, newest first (at most 20), then any of `alsoIds` older than those (to refresh "outdated"). */
    askHistory(profileId: string, alsoIds?: string[]): Promise<AskAnswer[]>
  }
  /** Stage 5: Questions for my doctor. Every call returns the whole list in order. */
  questions: {
    list(profileId: string): Promise<DoctorQuestion[]>
    add(profileId: string, text: string, findingKey: string | null): Promise<DoctorQuestion[]>
    update(id: string, text: string): Promise<DoctorQuestion[]>
    remove(id: string): Promise<DoctorQuestion[]>
    move(id: string, by: -1 | 1): Promise<DoctorQuestion[]>
  }
  /** Stage 6: Timeline. Every change returns the whole view again. Dates are yyyy-mm-dd and never in the future. */
  timeline: {
    get(profileId: string): Promise<TimelineView>
    addEvent(profileId: string, input: TimelineEventInput): Promise<TimelineView>
    updateEvent(id: string, input: TimelineEventInput): Promise<TimelineView>
    removeEvent(id: string): Promise<TimelineView>
    /** A medicine or supplement with its first dose. */
    addMedicine(profileId: string, input: MedicineInput): Promise<TimelineView>
    /** Name, kind and note only; doses and dates change through the span calls. */
    updateMedicine(id: string, input: { kind: MedicineInput['kind']; name: string; note: string | null }): Promise<TimelineView>
    /** From `on`, the new dose: the open span ends the day before and a new one starts on `on`. */
    changeDose(medicineId: string, input: { dose: string; frequency: string | null; on: string }): Promise<TimelineView>
    /** `on` is the last day taken. */
    stopMedicine(medicineId: string, on: string): Promise<TimelineView>
    /** Corrects one span's dose, frequency or dates; refused when it would overlap a neighbour. */
    updateSpan(spanId: string, input: { dose: string; frequency: string | null; startsOn: string; endsOn: string | null }): Promise<TimelineView>
    /** Undoes the last dose change (the last span goes; the one before takes its end). Refused for the only span. */
    removeLastSpan(medicineId: string): Promise<TimelineView>
    /** Removes the medicine and all its doses. */
    removeMedicine(id: string): Promise<TimelineView>
    addMeasurement(profileId: string, input: MeasurementInput): Promise<TimelineView>
    updateMeasurement(id: string, input: MeasurementInput): Promise<TimelineView>
    removeMeasurement(id: string): Promise<TimelineView>
  }
  /** Stage 6 part 2: the Documents library. Every change returns the whole library again (newest first). */
  documents: {
    list(profileId: string): Promise<DocumentsView>
    /** Native open-file picker for documents (PDFs and photos). Empty list when cancelled. */
    pickFiles(): Promise<PickedList>
    /** One outcome per file, in order. Text is read afterwards in the background (see onChanged). */
    add(profileId: string, items: DocumentAddInput[]): Promise<{ outcomes: DocumentAddOutcome[]; view: DocumentsView }>
    update(id: string, input: DocumentInput): Promise<DocumentsView>
    /** Removes the document, its stored file, its text and its links. */
    remove(id: string): Promise<DocumentsView>
    /** Reads the text again (after a failure). */
    readAgain(id: string): Promise<DocumentsView>
    /** Reads a file before it is added and suggests the date printed on it; null when none is found. */
    suggestDate(file: ImportFile): Promise<DocumentDateSuggestion | null>
    link(id: string, target: DocumentLinkRef): Promise<DocumentsView>
    unlink(id: string, target: DocumentLinkRef): Promise<DocumentsView>
    /** The text read from the document, page by page (for search; never results). */
    text(id: string): Promise<{ page: number; source: 'text' | 'ocr'; text: string }[]>
    /** The stored original, unchanged; `view` is a PNG for HEIC photos, which a page cannot show. */
    original(id: string): Promise<{ mime: string; name: string; bytes: ArrayBuffer; view?: { mime: string; bytes: ArrayBuffer } }>
    /** Documents matching every word typed (case and accents ignored), newest first. Empty query: none. */
    search(profileId: string, query: string): Promise<DocumentSearchHit[]>
    /** A document's text finished reading (or failed). Returns an unsubscribe function. */
    onChanged(listener: (e: { profileId: string; documentId: string }) => void): () => void
  }
  /** Stage 6 part 3: one search across confirmed results, lab reports, timeline entries and documents. */
  search: {
    /** Every item matching every word typed (case and accents ignored; numbers as whole numbers). Empty query: no hits. */
    everything(profileId: string, query: string): Promise<SearchView>
  }
  /** Stage 6 part 5: the doctor-visit report. Values are always built in main; the renderer only sends what is ticked. */
  visit: {
    /** Everything that can go in the report, with HealthLine's values (display units) and the date presets. */
    data(profileId: string): Promise<VisitData>
    /** The PDF exactly as it would be saved, for the page preview. */
    preview(profileId: string, selection: VisitSelection): Promise<ArrayBuffer>
    /** Native save dialog, then writes the PDF. Refused when nothing is ticked. */
    save(profileId: string, selection: VisitSelection): Promise<VisitSaveResult>
    /** Opens File Explorer at the report saved last. */
    showSaved(): Promise<void>
  }
  /** Stage 6 part 6: retest reminders, inside the app only. One per test; every call returns the whole list. */
  reminders: {
    list(profileId: string): Promise<RemindersView>
    /** Adds or replaces the test's reminder. Refused for a calculated value, a date in the past, or months outside 1-60. */
    set(profileId: string, testId: string, rule: ReminderRule): Promise<RemindersView>
    remove(profileId: string, testId: string): Promise<RemindersView>
  }
  /** Stage 7 part 1: backup and restore. Paths are chosen in main (native dialogs); the renderer never sends one. */
  backup: {
    /** Native save dialog, then writes the backup and checks it from disk before reporting it saved. */
    saveNow(): Promise<BackupSaveResult>
    /** Opens File Explorer at the backup saved last (by hand or automatically). */
    showSaved(): Promise<void>
    /** Native open dialog, then checks and unpacks the backup beside the data. Nothing is replaced yet. */
    pickRestore(): Promise<RestorePickResult>
    /** Saves a "Before restore" copy of the current data, swaps the backup in and restarts HealthLine. */
    restore(token: string): Promise<RestoreResult>
    /** Throws away an unpacked backup that was not restored. */
    cancelRestore(token: string): Promise<void>
    schedule(): Promise<BackupSchedule>
    /** Turning it on saves the first automatic backup straight away when one is due. */
    setFrequency(frequency: BackupFrequency): Promise<BackupSchedule>
    /** Native folder picker for automatic backups. */
    pickFolder(): Promise<BackupSchedule>
    /** Opens File Explorer at the automatic backups folder. */
    showFolder(): Promise<void>
  }
}

export const IPC = {
  appInfo: 'app:info',
  appChangelog: 'app:changelog',
  appIntro: 'app:intro',
  appTourDone: 'app:tourDone',
  appOpenHomepage: 'app:openHomepage',
  /** main -> renderer: the window is being closed. */
  appCloseAsked: 'app:closeAsked',
  /** These three are registered per window (main/index.ts), not in ipc.ts. */
  appCloseListening: 'app:closeListening',
  appAnswerClose: 'app:answerClose',
  appUnsavedWork: 'app:unsavedWork',
  updatesState: 'updates:state',
  updatesCheck: 'updates:check',
  updatesRestart: 'updates:restart',
  /** main -> renderer: the update state changed. */
  updatesChanged: 'updates:changed',
  profilesList: 'profiles:list',
  profilesCreate: 'profiles:create',
  profilesGetActive: 'profiles:getActive',
  profilesSetActive: 'profiles:setActive',
  testsCatalogue: 'tests:catalogue',
  homeLatest: 'home:latest',
  profilesDelete: 'profiles:delete',
  importPickFiles: 'import:pickFiles',
  importFiles: 'import:files',
  importProgress: 'import:progress', // main -> renderer event
  importUnfinished: 'import:unfinished',
  importRetry: 'import:retry',
  importDismiss: 'import:dismiss',
  manualAddReport: 'manual:addReport',
  reviewCheckWithAi: 'review:checkWithAi',
  reviewAnswerDuplicate: 'review:answerDuplicate',
  reviewAnswerAmendment: 'review:answerAmendment',
  reviewAnswerUnread: 'review:answerUnread',
  filesPageImage: 'files:pageImage',
  filesDropped: 'files:dropped',
  reviewGet: 'review:get',
  reviewAccept: 'review:accept',
  reviewCorrect: 'review:correct',
  reviewAnswerDate: 'review:answerDate',
  reviewConfirm: 'review:confirm',
  reviewDiscard: 'review:discard',
  reviewDeleteReport: 'review:deleteReport',
  reviewRemoveRow: 'review:removeRow',
  filesOriginal: 'files:original',
  historyTest: 'history:test',
  historySetDisplayUnit: 'history:setDisplayUnit',
  historyMergeOwnTest: 'history:mergeOwnTest',
  labsRename: 'labs:rename',
  labsAnswer: 'labs:answer',
  aiStatus: 'ai:status',
  aiSettings: 'ai:settings',
  aiSetSettings: 'ai:setSettings',
  aiSetKey: 'ai:setKey',
  aiClearKey: 'ai:clearKey',
  aiSummarize: 'ai:summarize',
  aiLatestSummary: 'ai:latestSummary',
  allResultsGet: 'allResults:get',
  compareGet: 'compare:get',
  historySetTarget: 'history:setTarget',
  historyReview: 'history:review',
  aiReviewHistory: 'ai:reviewHistory',
  aiSuggestQuestions: 'ai:suggestQuestions',
  aiAsk: 'ai:ask',
  aiAskHistory: 'ai:askHistory',
  questionsList: 'questions:list',
  questionsAdd: 'questions:add',
  questionsUpdate: 'questions:update',
  questionsRemove: 'questions:remove',
  questionsMove: 'questions:move',
  timelineGet: 'timeline:get',
  timelineAddEvent: 'timeline:addEvent',
  timelineUpdateEvent: 'timeline:updateEvent',
  timelineRemoveEvent: 'timeline:removeEvent',
  timelineAddMedicine: 'timeline:addMedicine',
  timelineUpdateMedicine: 'timeline:updateMedicine',
  timelineChangeDose: 'timeline:changeDose',
  timelineStopMedicine: 'timeline:stopMedicine',
  timelineUpdateSpan: 'timeline:updateSpan',
  timelineRemoveLastSpan: 'timeline:removeLastSpan',
  timelineRemoveMedicine: 'timeline:removeMedicine',
  timelineAddMeasurement: 'timeline:addMeasurement',
  timelineUpdateMeasurement: 'timeline:updateMeasurement',
  timelineRemoveMeasurement: 'timeline:removeMeasurement',
  documentsList: 'documents:list',
  documentsPickFiles: 'documents:pickFiles',
  documentsAdd: 'documents:add',
  documentsUpdate: 'documents:update',
  documentsRemove: 'documents:remove',
  documentsReadAgain: 'documents:readAgain',
  documentsSuggestDate: 'documents:suggestDate',
  documentsLink: 'documents:link',
  documentsUnlink: 'documents:unlink',
  documentsText: 'documents:text',
  documentsOriginal: 'documents:original',
  documentsSearch: 'documents:search',
  documentsChanged: 'documents:changed', // main -> renderer event
  searchEverything: 'search:everything',
  visitData: 'visit:data',
  visitPreview: 'visit:preview',
  visitSave: 'visit:save',
  visitShowSaved: 'visit:showSaved',
  remindersList: 'reminders:list',
  remindersSet: 'reminders:set',
  remindersRemove: 'reminders:remove',
  backupSaveNow: 'backup:saveNow',
  backupShowSaved: 'backup:showSaved',
  backupPickRestore: 'backup:pickRestore',
  backupRestore: 'backup:restore',
  backupCancelRestore: 'backup:cancelRestore',
  backupSchedule: 'backup:schedule',
  backupSetFrequency: 'backup:setFrequency',
  backupPickFolder: 'backup:pickFolder',
  backupShowFolder: 'backup:showFolder'
} as const

declare global {
  interface Window {
    healthline: HealthlineApi
  }
}
