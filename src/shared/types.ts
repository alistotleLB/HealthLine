// Shared data contract between the main process (data layer) and the renderer.
// Rule 1: only confirmed results feed charts, calculations and the AI.
// Rule 2: the reported text is never altered; corrections live beside it.

export type Sex = 'female' | 'male'
export type Comparator = '<' | '<=' | '>' | '>='
export type Lang = 'en' | 'fr' | 'ar'

export interface Profile {
  id: string
  name: string
  dateOfBirth: string // ISO date, yyyy-mm-dd
  sex: Sex
  isDemo: boolean
  createdAt: string
}

export interface NewProfile {
  name: string
  dateOfBirth: string
  sex: Sex
}

/** What a sample is (N-033): blood (serum, plasma or whole blood), urine, semen, stool or anything else. */
export type SampleKind = 'blood' | 'urine' | 'semen' | 'stool' | 'other'

/** One biomarker identity in the catalogue. */
export interface TestDef {
  id: string // stable slug, e.g. "glucose-fasting"
  name: string // display name, e.g. "Glucose, fasting"
  description: string | null // one plain line, e.g. "Iron storage protein"
  category: string // e.g. "Lipids", "Iron", "Kidney"
  specimen: 'serum' | 'plasma' | 'whole-blood' | 'urine' | 'semen' | 'stool' | 'other'
  kind: 'quantitative' | 'qualitative'
  defaultUnit: string | null // UCUM-compatible, e.g. "mg/dL"
  loinc: string | null
  loincVerified: boolean // true only when the code was checked against loinc.org
  /** A lab's own test (N-020): a printed name no catalogue test fits, charted under that name until merged. */
  own?: boolean
  aliases: { text: string; lang: Lang }[]
  icon: string // icon key used by the renderer, e.g. "droplet"
}

/** The lab's printed reference range, kept as printed plus parsed bounds. */
export interface RefRange {
  text: string // exactly as printed, e.g. "3.5 - 5.0" or "< 200"
  low: number | null // null = open below
  high: number | null // null = open above
}

/** A measured value. comparator set means a bounded value such as <0.01. */
export interface Measure {
  value: number
  comparator: Comparator | null
  unit: string
  /** Decimal places as the lab printed them ("2.10" -> 2), so displays never drop a printed zero. */
  decimals?: number | null
}

export type RangeStatus = 'low' | 'normal' | 'high' | 'unknown'

export type ReportStatus = 'pending_review' | 'confirmed' | 'superseded'

export interface ReportSummary {
  id: string
  profileId: string
  labName: string
  /** N-020: the lab name exactly as printed, when the report is filed under another spelling or an edited name. */
  printedLabName?: string | null
  /** N-020: a known lab this report's lab name looks like; Ali answers once whether they are the same lab. */
  labQuestion?: { sameAs: string } | null
  labLocation: string | null
  collectedAt: string // ISO datetime of the blood draw
  reportDate: string | null
  fasting: boolean | null
  pages: number
  status: ReportStatus
  confirmedAt: string | null
  sourceKind: 'pdf' | 'scan' | 'photo' | 'manual' | 'csv'
  pendingNote: string | null // e.g. "3 fields uncertain", "possible duplicate"
  /** N-018: added automatically at import (a scan or photo read by the AI with nothing to answer). */
  addedAutomatically?: boolean
  /** N-033: the kinds of sample its matched tests were measured in, blood first (e.g. ['blood', 'urine']). */
  samples?: SampleKind[]
}

export interface RateBasis {
  n: number // number of comparable results
  months: number // whole months covered by them
}

export type RateResult =
  | ({ status: 'ok'; perYear: number } & RateBasis)
  | ({ status: 'too_thin' } & RateBasis)

export interface HistoryPoint {
  resultId: string
  collectedAt: string
  measure: Measure
  ref: RefRange | null
  status: RangeStatus
  labName: string
}

/** One row of the Latest table, fully computed by the main process. */
/**
 * A result printed as a range of counts ("0 - 2" /HPF, core/interval.ts): both printed ends, the unit, and whether
 * it crosses an edge of the lab range ("partly above"). The printed text stays in `qualitative`.
 */
export interface ResultInterval {
  low: number
  high: number
  unit: string | null
  partly: 'above' | 'below' | null
}

export interface ResultRow {
  rowId: string // resultId, or "calc:<testId>" for calculated rows
  test: Pick<TestDef, 'id' | 'name' | 'description' | 'icon' | 'kind'>
  reportedName: string // the lab's own label
  measure: Measure | null // null for qualitative
  qualitative: string | null // e.g. "Negative", kept exactly as printed ("0 - 2" for a range of counts)
  /** A range of counts ("0 - 2" /HPF): its two ends; status then compares both ends with the lab range. */
  interval?: ResultInterval | null
  ref: RefRange | null
  status: RangeStatus
  labFlag: string | null // flag text exactly as printed, e.g. "H"
  calculated: { formula: string; source: string } | null
  previous: { measure: Measure; collectedAt: string } | null
  change: { abs: number; pct: number | null } | null
  rate: RateResult
  history: HistoryPoint[] // comparable confirmed results, oldest first
  sameLabAndMethod: boolean
  /** Stage 4: is the change from the previous result bigger than usual day-to-day variation? null = no published data. */
  verdict?: ChangeVerdictInfo | null
  /** Stage 4: change from the person's own baseline (earliest comparable exact result). */
  fromBaseline?: BaselineChange | null
  /** Stage 4: possible outlier or data-entry error against the person's own history. */
  unusual?: UnusualInfo | null
}

export interface AiSummary {
  id: string
  text: string
  model: string
  createdAt: string
  outdated: boolean
  evidence: { label: string; resultIds: string[] }[]
}

/** Stage 6 part 6: a retest reminder's rule. "every" counts from the latest confirmed result; "on" is one date. */
export type ReminderRule = { kind: 'every'; months: number } | { kind: 'on'; day: string }
/** overdue = past due; soon = due within 30 days; done = a dated reminder met by a newer confirmed result. */
export type ReminderState = 'overdue' | 'soon' | 'later' | 'done'

export interface Reminder {
  id: string
  testId: string
  testName: string
  icon: string
  rule: ReminderRule
  /** yyyy-mm-dd */
  dueOn: string
  state: ReminderState
  /** "Overdue by 23 days", "Due 5 Jan 2027", "Done: retested 2 Jan 2027" (core/reminders.ts). */
  dueWords: string
  /** Day of the newest confirmed result for this test, or null. */
  lastResultOn: string | null
  /** The day of the result that met a dated reminder. */
  doneOn: string | null
  note: string | null
}

export interface RemindersView {
  profileId: string
  /** HealthLine's today (yyyy-mm-dd), so the screen's "Next due" preview matches main. */
  today: string
  /** Overdue and due soon first (by due date), then later, then done. */
  reminders: Reminder[]
  /** Newest confirmed result day per test id, for the preview of a reminder not set yet. */
  lastResults: Record<string, string>
}

export interface LatestView {
  profile: Profile
  /** The newest confirmed lab report; a hand-entered report only when no lab report exists. */
  report: ReportSummary
  previousReport: ReportSummary | null
  counts: { labResults: number; calculated: number; outsideRange: number }
  rows: ResultRow[]
  pending: ReportSummary[]
  aiSummary: AiSummary | null
  /** Stage 6 part 6: every retest reminder of the profile (the strip, the row tags and the side column read it). */
  reminders: RemindersView
  /** Hand-entered results collected on or after the shown report's day (Stage 2), newest first. */
  addedByHand: HandResult[]
}

/** 'empty' = no confirmed report yet; `pending` still lists imports waiting for review so they stay reachable. */
export type LatestResponse = { kind: 'empty'; profile: Profile | null; pending: ReportSummary[] } | { kind: 'report'; view: LatestView }

export interface AppInfo {
  name: string
  version: string
  dataDir: string
  /** The app's GitHub page (About links to it). */
  homepage: string
}

// ---------------------------------------------------------------------------
// Release pieces: updates (electron-updater + GitHub Releases), What's new, the first-run tour.
// ---------------------------------------------------------------------------

/**
 * Where updating stands. 'unsupported': the portable exe (it never updates itself) or a copy not installed by the
 * installer (development). 'ready': downloaded; `notes` are the release's items, empty when the release has none.
 */
export type UpdateState =
  | { state: 'unsupported'; reason: 'portable' | 'dev' }
  | { state: 'idle' }
  | { state: 'checking' }
  | { state: 'up-to-date'; checkedAt: string }
  | { state: 'downloading'; version: string; percent: number }
  | { state: 'ready'; version: string; notes: string[] }
  | { state: 'error'; message: string }

export interface ChangelogEntry {
  version: string
  items: string[]
}

/** What the app shows when it opens; decided once per start, and the version is recorded as seen when it is asked. */
export interface IntroDecision {
  show: 'tour' | 'whats-new' | 'none'
  /** For 'whats-new': the entries since the version last seen, newest first. */
  whatsNew: ChangelogEntry[]
  /** 1.3.0: no profile yet, so the welcome step asks for the person's name, date of birth and sex (before the tour). */
  welcome?: boolean
}

// ---------------------------------------------------------------------------
// Stage 1: import, review, units, history, AI. (Contract written before the build; change on purpose.)
// ---------------------------------------------------------------------------

/** A region of a source page. Fractions of the page (0-1), origin top-left, page counted from 1. */
export interface SourceBox {
  page: number
  x: number
  y: number
  w: number
  h: number
}

/** A file handed to import: platform-neutral (file picker, drag-and-drop, later web or phone). */
export interface ImportFile {
  name: string
  /** Empty for a file picked, or dropped from a folder: main reads it by pickedId when its turn comes. */
  bytes: ArrayBuffer
  pickedId?: string
}

/** What the open-file picker gives: the files taken, and a plain sentence about any left out (null = none). */
export interface PickedList {
  files: ImportFile[]
  leftOut: string | null
}

export type ImportOutcome =
  | { kind: 'imported'; fileName: string; reportId: string; rows: number; needsReview: number; failedPages?: number[]; added?: number }
  /** Identical file, or the same report again (same accession, date and rows), already in this profile.
   *  message (Stage 2): plain sentence naming the existing report. */
  | { kind: 'duplicate_file'; fileName: string; existingReportId: string | null; message?: string }
  | { kind: 'unsupported'; fileName: string; message: string } // e.g. scans and photos before Stage 2
  | { kind: 'failed'; fileName: string; message: string; retryable: boolean }

/** What Retry did with one file, by the file's place in its batch (FileProgress.index). */
export interface RetryOutcome {
  index: number
  outcome: ImportOutcome
}

export type ReviewField = 'test' | 'value' | 'unit' | 'ref' | 'labFlag'

export type IssueKind =
  | 'missing_decimal' // e.g. 08 where 0.8 is plausible
  | 'dropped_comparator' // a < or > the lab likely printed but the reading lost
  | 'adjacent_row' // value may belong to the row above or below
  | 'implausible' // outside what is physically plausible for this test and unit
  | 'unknown_test' // label not matched to the catalogue
  | 'unknown_unit' // unit spelling not recognised
  | 'unparsed' // value text could not be read as a number or a known qualitative word
  | 'previous_column' // value printed in a Previous column; never imported as a current result
  // Stage 2
  | 'readers_disagree' // OCR and the AI vision reading give different text for this field (meaning)
  | 'read_by_one' // only one of OCR / AI vision found this row (meaning)
  | 'low_confidence' // OCR is unsure of these characters (check)
  | 'other_unit' // the range is in another unit than the result (per field vs per millilitre): never compared (check)
  | 'levels' // the range was printed as labelled levels (Desirable / Borderline / High); which one is the working range (check)

export interface ReviewIssue {
  field: ReviewField
  kind: IssueKind
  /** 'meaning' errors (wrong number, lost sign, wrong row) sort before 'check' items. */
  severity: 'meaning' | 'check'
  message: string // one plain sentence
}

export interface TestCandidate {
  testId: string
  name: string
}

/** One extracted row on the Review screen. Printed text is shown as printed; effective values include corrections. */
export interface ReviewRow {
  resultId: string
  position: number
  section: string | null
  reportedName: string // label exactly as printed
  reportedText: string // value exactly as printed, e.g. "5,6" or "<0.01"
  printedUnit: string | null
  printedRef: string | null
  printedFlag: string | null
  /** The lab's method and the sample, as printed or corrected; null when the report does not print them (audit A26). */
  method?: string | null
  specimen?: string | null
  testId: string | null
  testName: string | null
  candidates: TestCandidate[] // closest catalogue matches when testId is uncertain or null
  /** N-020: the test the AI suggested (pre-selected); accepting the row confirms it and the lab remembers it. */
  aiSuggested?: string | null
  /** N-020: the row's test is the lab's own test (a name no catalogue test fits). */
  ownTest?: boolean
  measure: Measure | null // effective, after corrections
  qualitative: string | null
  ref: RefRange | null
  status: RangeStatus
  /** A range of counts ("0 - 2" /HPF): its two ends against the lab range. */
  interval?: ResultInterval | null
  box: SourceBox | null // the whole printed row
  fieldBoxes: Partial<Record<ReviewField, SourceBox>>
  issues: ReviewIssue[] // empty = clear row
  corrected: ReviewField[] // fields changed by a correction
  accepted: boolean
  /** Already in the record (N-018): added automatically at import, or added from Review. Corrections still apply. */
  added: boolean
  // Stage 2
  /** Which readers found this row: ['text'] for text PDFs; ['ocr'], ['vision'] or ['ocr','vision'] for scans and photos. */
  readBy: ReaderName[]
  /** Scanned row read by OCR alone because the AI check did not run. Clear "read once" rows may still be accepted in bulk. */
  readOnce: boolean
  /** The other reader's text for each field where the two readings differ; null when they agree or only one reader ran. */
  otherReading: OtherReading | null
  /** Lowest OCR confidence over the row's value, unit and range (0-1); null for printed PDF text. */
  confidence: number | null
}

/** 'ocr2': the second local OCR engine of a dual reading (HEALTHLINE_OCR_DUAL=1). */
export type ReaderName = 'text' | 'ocr' | 'ocr2' | 'vision'

/** What the second reader saw, field by field, where it differs from the shown reading. */
export interface OtherReading {
  reader: 'ocr' | 'ocr2' | 'vision'
  fields: Partial<Record<ReviewField, string | null>>
}

/** How Review shows one page of the source: the PDF page itself, or the straightened page image the readers used. */
export interface ReviewPage {
  page: number // from 1
  view: 'pdf' | 'image'
  imageId: string | null // for view 'image': files.pageImage(imageId)
  reader: 'text' | 'ocr'
  /** Plain sentence when this page could not be read (the rest of the report is kept); Retry reads only failed pages. */
  failed: string | null
}

export type AiCheckState = 'not_needed' | 'done' | 'not_run' | 'failed' | 'running'

/** A new row that may repeat a confirmed result: profile, test, date and value match. Never merged automatically. */
export interface DuplicateQuestion {
  resultId: string // the new row
  existing: { resultId: string; reportId: string; labName: string; collectedAt: string; text: string; unit: string | null }
  /** Plain sentence with what matched and what differs (collection time, specimen, accession). */
  reason: string
  answer: 'keep_both' | 'skip_new' | null
}

/** One line of an amended report's "what changed" against the report it replaces. */
export interface AmendChange {
  testName: string
  kind: 'changed' | 'added' | 'removed'
  before: string | null // value and unit as printed in the earlier report
  after: string | null // as printed in the amended report
}

export interface DateQuestion {
  field: 'collectedAt' | 'reportDate'
  printed: string // exactly as printed, e.g. "04/05/2025"
  options: { iso: string; label: string; printed?: string }[] // e.g. 2025-05-04 "4 May 2025", 2025-04-05 "5 April 2025"
  // printed on an option: two readings of the page disagreed; the reading that gives this date (none = day/month question)
  answer: string | null
}

export interface ReviewView {
  report: ReportSummary & { accession: string | null; fileName: string | null }
  sourceFileId: string | null
  /** Patient details as printed on the report, for the mismatch check. */
  printedPatient: { name: string | null; dateOfBirth: string | null; sex: Sex | null }
  /** Plain sentence when the printed patient may not be this profile's person; confirming then needs an explicit yes. */
  patientWarning: string | null
  /** Pages of this file that print someone else (part of patientWarning), for the question before confirming. */
  otherPatients?: { page: number; name: string | null; dateOfBirth: string | null }[]
  /** The check for printed lines HealthLine did not read failed: the rows must be compared with the page by eye. */
  linesUnchecked?: boolean
  /** An import or a Retry is still reading pages of this report: it can't be confirmed until that ends. */
  stillReading?: boolean
  /** The import whose Retry can read this report's missing pages, or null. */
  retryBatchId?: string | null
  dateQuestions: DateQuestion[]
  rows: ReviewRow[] // meaning issues first, then check issues, then clear rows in printed order
  /** Plain sentences for whatever still blocks confirming (unanswered dates, unaccepted rows). Empty = can confirm. */
  blockers: string[]
  // Stage 2
  pages: ReviewPage[]
  /** The AI vision cross-check of scanned pages: not_needed for text PDFs; not_run/failed offer "Check with AI". */
  aiCheck: { state: AiCheckState; message: string | null }
  duplicates: DuplicateQuestion[]
  /** Set when this report is an amendment of an earlier one; confirming it supersedes that report. */
  supersedes: { reportId: string; labName: string; collectedAt: string; changes: AmendChange[] } | null
  /** Same report number as another report, but the lab or date does not settle whether they are versions of one report (audit A2). */
  amendQuestion: { reportId: string; labName: string; collectedAt: string; accession: string | null; thisIsAmended: boolean } | null
  /** Printed lines holding a number that HealthLine did not read into a row (N-014). Unanswered ones block confirming. */
  unreadLines: UnreadLine[]
  /** N-018: rows HealthLine added automatically when the report was imported (null when it did not). */
  autoAdded: number | null
  /** N-018: the AI read the scanned or photographed pages (rows come from the AI reading, OCR stays silent). */
  aiFirst: boolean
  /** N-020: every test a row can be set to, catalogue tests first (by category), then own tests. */
  tests: (TestCandidate & { category: string })[]
}

/** A printed line holding a number that no row covers: Ali adds it as a result or says it is not one. */
export interface UnreadLine {
  id: string
  page: number
  box: SourceBox
  /** The line's text exactly as read. */
  text: string
  answer: null | 'dismissed' | 'added'
  /** The pending row made from this line when it was added. */
  resultId: string | null
}

// ---------------------------------------------------------------------------
// Stage 2: batches and manual entry
// ---------------------------------------------------------------------------

export type FileState = 'waiting' | 'reading' | 'checking' | 'done' | 'failed' | 'duplicate' | 'unsupported' | 'interrupted'

export interface FileProgress {
  index: number
  fileName: string
  state: FileState
  pagesDone: number
  pageCount: number | null
  failedPages: number[]
  reportId: string | null
  /** Plain sentence for failed, duplicate, unsupported and interrupted files. */
  message: string | null
  /** Retry would redo this file (decided by the main process: failed and retryable, interrupted, or pages to re-read). */
  canRetry?: boolean
}

/** A batch of files imported together. Finished work is kept whatever happens to the rest; Retry redoes only failed items. */
export interface BatchProgress {
  batchId: string
  profileId: string
  startedAt: string
  files: FileProgress[]
  done: boolean
}

/** A result typed in by hand, with no document. valueText as typed ("5.6", "<0.01", "Negative"). */
export interface ManualResultInput {
  profileId: string
  testId: string
  collectedAt: string // yyyy-mm-dd or yyyy-mm-ddThh:mm
  valueText: string
  unit: string | null
  refText: string | null
  labName: string | null
  note: string | null
}

export type ManualResultOutcome =
  | { kind: 'saved'; reportId: string; resultId: string }
  /** Plausibility or duplicate concerns: nothing saved; saving again with confirmed=true stores it. */
  | { kind: 'check'; messages: string[]; duplicate: DuplicateQuestion['existing'] | null }
  | { kind: 'invalid'; message: string }

/** One line of a paper report copied by hand. An empty valueText means the line is left out. */
export interface ManualReportLine {
  testId: string
  valueText: string // exactly as typed
  unit: string | null
  refText: string | null
  /** The user said this value is right despite the check ("It's right"). */
  markedRight: boolean
  /**
   * The exact concerns shown when the user said "It's right". A line is let through only when every concern found
   * now is among them: a changed unit, range or date that raises a new concern asks again.
   */
  approvedMessages?: string[] | null
}

/** A paper report copied by hand: date, lab and fasting once, then one line per test. */
export interface ManualReportInput {
  profileId: string
  collectedAt: string // yyyy-mm-dd or yyyy-mm-ddThh:mm
  labName: string | null
  fasting: boolean | null // null = not printed
  lines: ManualReportLine[]
}

/** The check of one line, in the order sent. 'check' = plausibility, unit or duplicate concern (needs markedRight). */
export interface ManualLineCheck {
  index: number
  state: 'empty' | 'ok' | 'check' | 'invalid'
  messages: string[] // plain sentences; for 'invalid' the one problem
  duplicate: DuplicateQuestion['existing'] | null
}

export type ManualReportOutcome =
  | { kind: 'saved'; reportId: string; resultIds: string[] }
  /** Nothing saved. ready = every typed line is clear or marked right, and at least one line is typed. */
  | { kind: 'checked'; lines: ManualLineCheck[]; ready: boolean }
  /** A problem with the whole report (profile, date, lab, too many lines). Nothing saved. */
  | { kind: 'invalid'; message: string }

/** A hand-entered result newer than the report shown on Latest. Shown in its own small list, never as the latest report. */
export interface HandResult {
  resultId: string
  reportId: string
  testId: string | null
  testName: string
  icon: string
  collectedAt: string
  text: string // the working value (a correction included) in `unit`, or its words
  unit: string | null // the test's display unit, as on every screen
  status: RangeStatus
}

export interface CorrectionInput {
  resultId: string
  /** method and specimen: the text, or "" when the report prints none. */
  field: ReviewField | 'method' | 'specimen'
  /** value: number text as the user typed it ("0.08", "<0.01"); unit: unit text; ref: range text ("3.5 - 5.0", "< 200");
   *  test: a catalogue test id; labFlag: flag text or "" for none. */
  value: string
  reason?: string | null
}

/** A conversion rule from the versioned table (src/core/units.ts). */
export interface ConversionInfo {
  from: string
  to: string
  ruleId: string
  ruleVersion: number
  factor: number
  source: string // citation, e.g. a published reference with URL
}

/** One point on a test history chart: everything needed to inspect it and open its source page. */
export interface HistoryPointDetail {
  resultId: string
  reportId: string
  collectedAt: string
  labName: string
  /** In the display unit. null when no verified conversion exists (see excluded). */
  measure: Measure | null
  /** The value in the display unit before rounding, for arithmetic only. Null when bounded or without a unit. */
  exact?: number | null
  /** A range of counts ("0 - 2" /HPF): shown as printed, never drawn as a point. */
  interval?: ResultInterval | null
  /** The words of a result that is not one number, corrections included ("Negative", "0 - 2"). */
  qualitative?: string | null
  ref: RefRange | null // the range that applied on that date, in the display unit
  status: RangeStatus
  original: { text: string; unit: string | null; refText: string | null } // exactly as printed
  conversion: ConversionInfo | null // null when shown in its own unit
  corrected: boolean
  note: string | null
  sourceFileId: string | null
  box: SourceBox | null
  /** Stage 4: for filters and comparability. */
  specimen?: string | null
  method?: string | null
  fasting?: boolean | null
  /** Points with the same segment are joined by the line; a known method change starts a new segment. */
  segment?: number
  unusual?: UnusualInfo | null
  /** Change from the previous point and its verdict (null on the first point or when not comparable). */
  change?: { abs: number; pct: number | null } | null
  verdict?: ChangeVerdictInfo | null
  /** For a calculated series: the lab results it was worked out from. */
  inputIds?: string[]
}

export interface TestHistoryView {
  profile: Profile
  test: Pick<TestDef, 'id' | 'name' | 'description' | 'icon' | 'kind' | 'defaultUnit' | 'own'>
  /** N-020: for an own test, the known tests it can be merged into (catalogue tests, by category). */
  mergeChoices?: (TestCandidate & { category: string })[]
  displayUnit: string | null
  unitChoices: string[] // units this test's results can be shown in, by verified rules
  points: HistoryPointDetail[] // comparable confirmed results in the display unit, oldest first
  /** Confirmed results left off the chart, each with the plain reason (no verified rule, missing information). */
  excluded: { resultId: string; collectedAt: string; text: string; unit: string | null; reason: string }[]
  rate: RateResult
  /** Stage 4: set when this is HealthLine's calculated series (id "calc:<testId>"), N-021. */
  calculated?: { formula: string; source: string } | null
  /** Stage 4: the personal target range a doctor gave, in the display unit when it converts. */
  target?: PersonalTarget | null
  /** Stage 4: plain notes on comparability, e.g. "2 results use another method and are not joined to the line." */
  comparability?: string[]
}

export type AiProvider = 'anthropic' | 'local' | 'none'

export interface AiSettings {
  provider: AiProvider
  model: string // e.g. "claude-opus-5-6"
  hasKey: boolean // never the key itself
}

export type AiStatus =
  | { state: 'ready'; provider: AiProvider; model: string }
  | { state: 'off'; reason: 'no_key' | 'disabled' | 'local_not_set_up'; message: string }
  | { state: 'unavailable'; message: string } // offline, provider error, rate limit; the rest of the app works

export type AiSummaryResult = { kind: 'ok'; summary: AiSummary } | { kind: 'failed'; status: AiStatus }

// ---------------------------------------------------------------------------
// Stage 4: history, comparison, calculations.
// ---------------------------------------------------------------------------

/** Change against usual day-to-day variation, from published typical values (Ali, N-021). */
export interface ChangeVerdictInfo {
  beyond: boolean
  /** One plain sentence, e.g. "Bigger than usual day-to-day variation for ferritin." */
  text: string
  /** Where the limit comes from, e.g. "Typical values: changes beyond +49% or −33% (EFLM within-person variation 12.9%)". */
  basis: string
}

export interface BaselineChange {
  abs: number
  pct: number | null
  collectedAt: string // the baseline result's date
  n: number // comparable results the comparison rests on (baseline to current, inclusive)
  months: number
}

export interface UnusualInfo {
  kind: 'decimal' | 'outlier'
  /** Plain words, e.g. "About 10 times your usual level: check the source page for a decimal-point slip." */
  text: string
}

export interface PersonalTarget {
  low: number | null
  high: number | null
  unit: string
  note: string | null // e.g. "Dr Haddad, 2026"
  setAt: string
}

/** All results: the cumulative sheet (Ali, N-022: direction A). */
export interface AllResultsColumn {
  reportId: string
  collectedAt: string
  labName: string
  sourceKind: ReportSummary['sourceKind']
}

export interface AllResultsCell {
  resultId: string
  measure: Measure | null // in the row's unit; in its own unit when it cannot be converted (ownUnit true)
  qualitative: string | null
  interval?: ResultInterval | null // a range of counts ("0 - 2" /HPF)
  status: RangeStatus
  ownUnit: boolean
  unusual: UnusualInfo | null
  /** A second result of the same test on the same report (shown as "+1"). */
  more: number
}

export interface AllResultsRow {
  /** Test id, or "calc:<testId>" for HealthLine's calculated series. Opens history with this id. */
  key: string
  test: Pick<TestDef, 'id' | 'name' | 'description' | 'icon' | 'kind'>
  calculated: { formula: string; source: string } | null
  unit: string | null
  cells: (AllResultsCell | null)[] // aligned with columns; null = not measured on that report
}

export interface AllResultsView {
  profile: Profile
  columns: AllResultsColumn[] // newest first
  groups: { category: string; rows: AllResultsRow[] }[]
}

/** Compare two reports (Ali, N-022: direction C, side by side). */
export interface CompareSide {
  resultId: string
  measure: Measure | null // in the row's unit
  qualitative: string | null
  interval?: ResultInterval | null // a range of counts ("0 - 2" /HPF)
  ref: RefRange | null
  status: RangeStatus
  /** Set when the value was converted, e.g. "converted from 101 mg/dL". */
  convertedFrom: string | null
}

export interface CompareRow {
  key: string // test id or "calc:<testId>"
  test: Pick<TestDef, 'id' | 'name' | 'description' | 'icon' | 'kind'>
  category: string
  calculated: { formula: string; source: string } | null
  unit: string | null
  a: CompareSide | null // null = not measured on report A
  b: CompareSide | null
  /** Change from A to B (B minus A); null when not both exact numbers in one unit. */
  change: { abs: number; pct: number | null } | null
  verdict: ChangeVerdictInfo | null
  /** Why two values are not compared, e.g. "Different methods" or "No verified rule from mmol/L to %". */
  notComparable: string | null
}

export interface CompareView {
  profile: Profile
  reports: ReportSummary[] // every confirmed report of the profile, newest first (for the pickers)
  a: ReportSummary // the earlier report by default
  b: ReportSummary
  rows: CompareRow[]
  counts: { both: number; onlyA: number; onlyB: number; nowOutside: number }
}

// ---------------------------------------------------------------------------
// Stage 5: Review my history, Ask my records, Questions for my doctor.
// ---------------------------------------------------------------------------

export type FindingKindName = 'repeated_out_of_range' | 'sustained_change' | 'baseline_shift' | 'single_unusual'

/** One pattern HealthLine found in a test's confirmed results. Counts and periods are the app's, never the model's. */
export interface HistoryFinding {
  key: string
  kind: FindingKindName
  testId: string
  testName: string
  direction: 'high' | 'low' | 'rising' | 'falling'
  /** Short label for the kind, e.g. "Repeated out of range", "Sustained change", "One unusual result". */
  label: string
  /** HealthLine's own plain sentence (always present; shown when there is no AI wording). */
  text: string
  /** The AI's wording of the same finding, when a current or outdated AI review exists. */
  aiText: string | null
  resultIds: string[]
  n: number
  months: number
  unit: string
  /** The evidence results as the history screen shows them (display unit), oldest first. */
  points: { resultId: string; collectedAt: string; measure: Measure; ref: RefRange | null; status: RangeStatus }[]
}

export interface AiOutputInfo {
  id: string
  model: string
  createdAt: string
  outdated: boolean
}

export interface HistoryReview {
  findings: HistoryFinding[]
  /** What the findings rest on. */
  basedOn: { results: number; reports: number; firstOn: string | null; lastOn: string | null }
  /** The AI review whose wording is shown, if any. */
  ai: AiOutputInfo | null
}

export type HistoryReviewResult = { kind: 'ok'; review: HistoryReview } | { kind: 'failed'; status: AiStatus }

export interface DoctorQuestion {
  id: string
  text: string
  /** 'ai' while the text is exactly the AI's draft; 'person' once written or edited by the person. */
  source: 'ai' | 'person'
  /** The finding it came from, when drafted from one. */
  findingKey: string | null
  position: number
  updatedAt: string
}

export type QuestionsResult = { kind: 'ok'; questions: DoctorQuestion[] } | { kind: 'failed'; status: AiStatus; questions: DoctorQuestion[] }

/** One answered question from Ask my records. */
export interface AskAnswer {
  id: string
  question: string
  /** Each sentence with the results and timeline entries behind it (both empty only for a "can't answer from your
   *  records" sentence). entryKeys are TimelineEntry keys; answers saved before 0.11.0 have none. */
  sentences: { text: string; resultIds: string[]; entryKeys: string[] }[]
  /** The cited timeline entries, as the Timeline shows them, for the sentence chips (built by HealthLine). */
  entries: AskEntry[]
  /** Results to show under the answer as exact values, built by HealthLine from the cited ids. */
  table: { resultId: string; testName: string; collectedAt: string; labName: string; measure: Measure | null; text: string; /** Unit of a range of counts ("2 - 4" /HPF), which has no measure. */ unit?: string | null; ref: RefRange | null; status: RangeStatus }[]
  answerable: boolean
  model: string
  createdAt: string
  outdated: boolean
  /** How many confirmed results the model was given. */
  basedOnResults: number
  /** How many timeline entries the model was given (0 for answers saved before 0.11.0). */
  basedOnEntries: number
  /** Older results and entries that did not fit in the request, when the records are very long. */
  olderLeftOut?: number
}

/** A timeline entry cited by an Ask my records answer. */
export interface AskEntry {
  key: string
  kind: TimelineEntryKind
  date: string
  title: string
  detail: string | null
}

export type AskResult = { kind: 'ok'; answer: AskAnswer } | { kind: 'failed'; status: AiStatus }

// ---------- Stage 6: Timeline (direction B "Lanes", Ali 2026-12-12) ----------
// Dates on the timeline are whole days, yyyy-mm-dd, in the person's own calendar.

export type TimelineEventKind = 'symptom' | 'illness' | 'note'
export type MedicineKind = 'medicine' | 'supplement'
/** Typed measurements (N-024: they get their own charts). One fixed unit each, so nothing is ever converted. */
export type MeasurementKind = 'weight' | 'blood_pressure' | 'pulse' | 'temperature'
export type TimelineEntryKind = 'lab_report' | MedicineKind | 'measurement' | TimelineEventKind | 'document'

/** One stretch at one dose. endsOn is the last day taken at this dose; null = still taking. */
export interface MedicineSpan {
  id: string
  dose: string // as typed, e.g. "20 mg"
  frequency: string | null // as typed, e.g. "daily"
  startsOn: string
  endsOn: string | null
}

export interface Medicine {
  id: string
  kind: MedicineKind
  name: string
  note: string | null
  /** Oldest first. Spans never overlap; only the last may be open. A dose change closes one span and opens the next. */
  spans: MedicineSpan[]
  /** True while the last span is open. */
  current: boolean
}

export interface Measurement {
  id: string
  kind: MeasurementKind
  value: number // weight kg, systolic mmHg, pulse beats/min, temperature °C
  value2: number | null // diastolic mmHg for blood pressure, else null
  unit: string // the kind's fixed unit (src/core/measurements.ts)
  measuredOn: string
  note: string | null
}

/** Symptoms, illnesses and doctor's notes. A note has no end date. */
export interface TimelineEvent {
  id: string
  kind: TimelineEventKind
  title: string // symptom or illness name; for a note, who wrote it ("Dr Saliba")
  startsOn: string
  endsOn: string | null
  details: string | null
}

/** One dated row of the list under the lanes. Built by HealthLine from the stored items. */
export interface TimelineEntry {
  key: string // unique within the view
  kind: TimelineEntryKind
  date: string
  title: string
  detail: string | null
  /** Lab reports only: out-of-range words for alarm red, e.g. "2 high" or "1 high, 1 low". Null when none. */
  alarm: string | null
  ref:
    | { type: 'report'; reportId: string }
    | { type: 'medicine'; medicineId: string; spanId: string; change: 'start' | 'dose' | 'stop' }
    | { type: 'measurement'; measurementId: string; measurementKind: MeasurementKind }
    | { type: 'event'; eventId: string }
    | { type: 'document'; documentId: string }
  /** Documents linked to this entry (Stage 6 part 2). Empty for a document row itself. */
  docs: { id: string; title: string }[]
}

export interface TimelineReport {
  reportId: string
  date: string
  labName: string
  /** N-033: the kinds of sample its tests were measured in. */
  samples?: SampleKind[]
  results: number
  high: number
  low: number
  /** Results printed as a range of counts ("2 - 4") that cross an edge of the lab range. */
  partlyHigh?: number
  partlyLow?: number
}

export interface TimelineView {
  profileId: string
  today: string
  /** The axis: first day of the earliest item's month to the last day of the latest month (today or a later end). Null when empty. */
  range: { from: string; to: string } | null
  /** Newest first. */
  entries: TimelineEntry[]
  /** By first start date, oldest first. */
  medicines: Medicine[]
  /** Confirmed lab reports, oldest first. */
  reports: TimelineReport[]
  /** Oldest first. */
  measurements: Measurement[]
  /** Symptoms, illnesses and notes, oldest first. */
  events: TimelineEvent[]
  /** Documents (Stage 6 part 2), oldest first. */
  documents: { id: string; kind: DocumentKind; title: string; datedOn: string }[]
}

export interface MedicineInput {
  kind: MedicineKind
  name: string
  dose: string
  frequency: string | null
  startsOn: string
  endsOn: string | null // null = still taking
  note: string | null
}

export interface MeasurementInput {
  kind: MeasurementKind
  value: string // as typed; HealthLine parses it (decimal comma allowed)
  value2: string | null // diastolic for blood pressure
  measuredOn: string
  note: string | null
}

export interface TimelineEventInput {
  kind: TimelineEventKind
  title: string
  startsOn: string
  endsOn: string | null
  details: string | null
}

// ---------- Stage 6 part 2: Documents library ----------
// Prescriptions, imaging reports, visit notes and other papers. Kept byte-for-byte; their text is read for search
// only and never becomes results (BUILD.md section 2).

export type DocumentKind = 'blood_test' | 'prescription' | 'imaging' | 'visit_note' | 'other'

/** A date found on a file before it is added: only a suggestion the person checks. */
export interface DocumentDateSuggestion {
  /** YYYY-MM-DD */
  day: string
  /** As printed on the document. */
  printed: string
  page: number
}

/** Reading the text for search: 'reading' while it runs, 'read' with text, 'no_text' (nothing legible), 'failed'. */
export type DocumentTextState = 'reading' | 'read' | 'no_text' | 'failed'

/** What a document can be linked to: any item on the timeline. */
export type DocumentLinkRef =
  | { type: 'report'; id: string }
  | { type: 'medicine'; id: string }
  | { type: 'measurement'; id: string }
  | { type: 'event'; id: string }

export type DocumentLink = DocumentLinkRef & {
  /** Kind of the timeline entry it points at, for its icon and words. */
  entryKind: TimelineEntryKind
  /** Plain label made by HealthLine, e.g. "Atorvastatin (medicine)". */
  label: string
  /** The entry's day (a medicine's first start). */
  date: string
}

export interface HealthDocument {
  id: string
  kind: DocumentKind
  title: string
  /** The document's own date (yyyy-mm-dd), typed or confirmed by the person. */
  datedOn: string
  /** Who it is from (doctor, clinic), as typed. */
  author: string | null
  note: string | null
  fileName: string
  mime: string
  sizeBytes: number
  pageCount: number | null
  textState: DocumentTextState
  /** Pages whose text could not be read (scans), from 1. */
  failedPages: number[]
  addedAt: string
  links: DocumentLink[]
}

export interface DocumentsView {
  profileId: string
  /** Newest first (by datedOn, then added). */
  documents: HealthDocument[]
}

export interface DocumentInput {
  kind: DocumentKind
  title: string
  datedOn: string
  author: string | null
  note: string | null
}

export interface DocumentAddInput extends DocumentInput {
  file: ImportFile
}

export type DocumentAddOutcome =
  | { kind: 'added'; fileName: string; documentId: string }
  /** The same file is already in this profile's documents. */
  | { kind: 'duplicate'; fileName: string; documentId: string; message: string }
  | { kind: 'failed'; fileName: string; message: string }

/** A document matching a search. inText: the words were found in its text (not its details), with where. */
export interface DocumentSearchHit {
  documentId: string
  inText: { page: number; excerpt: { before: string; match: string; after: string } } | null
}

// ---------- Stage 6 part 3: search across everything ----------
// One search over confirmed results, lab reports, timeline entries (medicines, measurements, symptoms, illnesses,
// doctor's notes) and documents. Built by the main process; every hit says where it opens.

export type SearchOpen =
  | { to: 'history'; testId: string }
  | { to: 'report'; reportId: string }
  | { to: 'timeline'; entryKey: string }
  | { to: 'measurement'; kind: MeasurementKind }
  | { to: 'document'; documentId: string }

export type SearchHitKind = 'test' | 'report' | MedicineKind | 'measurement' | 'measurements' | TimelineEventKind | DocumentKind

/** One confirmed result under a test hit, exactly as on the report (its own unit, corrections included). */
export interface SearchResultLine {
  resultId: string
  reportId: string
  date: string // yyyy-mm-dd, collection day
  labName: string
  measure: Measure | null
  /** Text result ("Negative") or, for a non-number, the reported text. */
  text: string | null
  /** A range of counts ("0 - 2" /HPF): its unit, and whether it is partly outside the lab range. */
  interval?: ResultInterval | null
  status: RangeStatus
}

export interface SearchHit {
  key: string // unique within the search
  kind: SearchHitKind
  title: string
  /** yyyy-mm-dd: the item's day (a test: its newest matching result; a medicine: its first start). Null when none. */
  date: string | null
  /** One plain line made by HealthLine (dose, lab, count...). */
  detail: string | null
  /** Where a typed word was found in longer text (a note, a document's text), when not in the title or detail. */
  excerpt: { before: string; match: string; after: string; page: number | null } | null
  /** Tests only: matching results, newest first, at most 3; `count` says how many matched in all. */
  results: SearchResultLine[]
  count: number
  open: SearchOpen
}

export type SearchGroupKey = 'results' | 'timeline' | 'documents'

export interface SearchGroup {
  key: SearchGroupKey
  /** At most SEARCH_GROUP_LIMIT; `total` is the true number. */
  hits: SearchHit[]
  total: number
}

export interface SearchView {
  profileId: string
  query: string
  /** The words searched for (folded), for marking them in the text. */
  words: string[]
  /** Always the three groups in this order, possibly empty. */
  groups: SearchGroup[]
  /** Documents whose text is still being read, so they may match later. */
  documentsReading: number
}

// ---------------------------------------------------------------------------
// Stage 6 part 5: doctor-visit report (Ali N-028, direction A "Checklist beside page").
// Every value is HealthLine's own (confirmed results in display units); the person only ticks what goes in.
// ---------------------------------------------------------------------------

/** One confirmed result as the report prints it. */
export interface VisitValue {
  resultId: string
  reportId: string
  /** Collection date-time as stored (orders two reports on one day); `day` is its yyyy-mm-dd part. */
  collectedAt: string
  day: string
  /** In the series' display unit, or in its own unit when no verified rule converts it (ownUnit). */
  measure: Measure | null
  qualitative: string | null
  /** A range of counts ("0 - 2" /HPF). */
  interval?: ResultInterval | null
  /** The range that applied, in the same unit as measure. */
  ref: RefRange | null
  /** From the result as reported, in its own unit and unrounded, so a converted, rounded value can't change it. */
  status: RangeStatus
  ownUnit: boolean
  /** The lab's own flag exactly as printed ("H", "*"), when it printed one. */
  labFlag: string | null
  /** The lab's flag marks the result critical: always printed. */
  critical?: boolean
  /** The range exactly as printed, with the reported unit, when no range can be shown in the value's unit. */
  printedRange: string | null
}

/** One test (or HealthLine's calculated series of it), every confirmed value oldest first. */
export interface VisitSeries {
  /** Test id, "calc:<testId>" for a calculated series, "unmatched:<name>" for a result with no test. */
  key: string
  name: string
  calculated: boolean
  values: VisitValue[]
}

/** A finding from Review my history, in the words the report uses. */
export interface VisitFinding {
  key: string
  /** The series it is about (VisitSeries.key). */
  testKey: string
  text: string
  /** true when the text is the current AI wording of HealthLine's finding (outdated wording is never used). */
  ai: boolean
  /** "3 results · 12 months" */
  evidence: string
  /** Day of the finding's newest result: the finding belongs to a date range that holds this day. */
  lastDay: string
}

/** A medicine or supplement starting, changing dose or stopping (from the Timeline). */
export interface VisitMedicineChange {
  key: string
  day: string
  name: string
  /** "Dose changed: 1000 IU daily → 2000 IU daily" */
  text: string
}

export interface VisitData {
  profile: Profile
  today: string
  /** The earliest day of any result or medicine change ("All"). */
  firstDay: string | null
  /** The newest doctor's note or visit note before today ("Since last visit"). */
  lastVisit: { day: string; title: string } | null
  findings: VisitFinding[]
  series: VisitSeries[]
  medicineChanges: VisitMedicineChange[]
  /** ai: still exactly the AI's draft (marked as AI-generated in the report). */
  questions: { id: string; text: string; ai: boolean }[]
}

/** What the person ticked. Ids that are unknown or outside the range are ignored. Days are yyyy-mm-dd, inclusive. */
export interface VisitSelection {
  from: string
  to: string
  findings: string[]
  tests: string[]
  medicines: string[]
  questions: string[]
}

export type VisitSaveResult = { kind: 'saved'; fileName: string; path: string } | { kind: 'cancelled' }

// ---------- Stage 7 part 1: backup and restore ----------

/** What a backup file holds, read from its checked contents. */
export interface BackupSummary {
  /** When the backup was made (ISO, UTC). */
  createdAt: string
  appVersion: string
  schemaVersion: number
  profiles: { name: string; results: number; documents: number }[]
  /** Confirmed results across every profile. */
  results: number
  documents: number
  /** Stored files (original reports, documents, page pictures). */
  files: number
  /** Names of stored files its database points at that are not in it (they were already missing when it was made). */
  missingFiles: string[]
  sizeBytes: number
}

/** missingFiles: names of stored files the data points at that were not in the files folder, so not in the backup. */
export type BackupSaveResult = { kind: 'saved'; fileName: string; path: string; summary: BackupSummary; missingFiles: string[] } | { kind: 'cancelled' }

/** A chosen backup, fully checked and unpacked beside the data, waiting for "Replace and restore". */
export type RestorePickResult =
  | { kind: 'ready'; token: string; fileName: string; summary: BackupSummary; safetyFolder: string }
  | { kind: 'cancelled' }

/** restored false: the swap failed and the data was put back as it was; HealthLine restarts either way. */
export interface RestoreResult {
  kind: 'restarting'
  restored: boolean
  message: string | null
}

export type BackupFrequency = 'off' | 'daily' | 'weekly'

export interface BackupSchedule {
  frequency: BackupFrequency
  /** The chosen folder; null until one is chosen (defaultFolder is used then). */
  folder: string | null
  defaultFolder: string
  /** The last automatic attempt; message is plain words when it failed, or when it saved without some missing files. */
  last: { at: string; ok: boolean; fileName: string | null; message: string | null } | null
  /** The last automatic backup that was saved and checked. */
  lastSavedAt: string | null
  running: boolean
}
