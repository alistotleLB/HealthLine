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

/** One biomarker identity in the catalogue. */
export interface TestDef {
  id: string // stable slug, e.g. "glucose-fasting"
  name: string // display name, e.g. "Glucose, fasting"
  description: string | null // one plain line, e.g. "Iron storage protein"
  category: string // e.g. "Lipids", "Iron", "Kidney"
  specimen: 'serum' | 'plasma' | 'whole-blood' | 'urine' | 'other'
  kind: 'quantitative' | 'qualitative'
  defaultUnit: string | null // UCUM-compatible, e.g. "mg/dL"
  loinc: string | null
  loincVerified: boolean // true only when the code was checked against loinc.org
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
  labLocation: string | null
  collectedAt: string // ISO datetime of the blood draw
  reportDate: string | null
  fasting: boolean | null
  pages: number
  status: ReportStatus
  confirmedAt: string | null
  sourceKind: 'pdf' | 'scan' | 'photo' | 'manual' | 'csv'
  pendingNote: string | null // e.g. "3 fields uncertain", "possible duplicate"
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
export interface ResultRow {
  rowId: string // resultId, or "calc:<testId>" for calculated rows
  test: Pick<TestDef, 'id' | 'name' | 'description' | 'icon' | 'kind'>
  reportedName: string // the lab's own label
  measure: Measure | null // null for qualitative
  qualitative: string | null // e.g. "Negative", kept exactly as printed
  ref: RefRange | null
  status: RangeStatus
  labFlag: string | null // flag text exactly as printed, e.g. "H"
  calculated: { formula: string; source: string } | null
  previous: { measure: Measure; collectedAt: string } | null
  change: { abs: number; pct: number | null } | null
  rate: RateResult
  history: HistoryPoint[] // comparable confirmed results, oldest first
  sameLabAndMethod: boolean
}

export interface AiSummary {
  id: string
  text: string
  model: string
  createdAt: string
  outdated: boolean
  evidence: { label: string; resultIds: string[] }[]
}

export interface RetestDue {
  testId: string
  testName: string
  dueDate: string
}

export interface LatestView {
  profile: Profile
  report: ReportSummary
  previousReport: ReportSummary | null
  counts: { labResults: number; calculated: number; outsideRange: number }
  rows: ResultRow[]
  pending: ReportSummary[]
  aiSummary: AiSummary | null
  nextRetest: RetestDue | null
}

/** 'empty' = no confirmed report yet; `pending` still lists imports waiting for review so they stay reachable. */
export type LatestResponse = { kind: 'empty'; profile: Profile | null; pending: ReportSummary[] } | { kind: 'report'; view: LatestView }

export interface AppInfo {
  name: string
  version: string
  dataDir: string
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
  bytes: ArrayBuffer
}

export type ImportOutcome =
  | { kind: 'imported'; fileName: string; reportId: string; rows: number; needsReview: number }
  | { kind: 'duplicate_file'; fileName: string; existingReportId: string | null } // identical file already in this profile
  | { kind: 'unsupported'; fileName: string; message: string } // e.g. scans and photos before Stage 2
  | { kind: 'failed'; fileName: string; message: string; retryable: boolean }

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
  testId: string | null
  testName: string | null
  candidates: TestCandidate[] // closest catalogue matches when testId is uncertain or null
  measure: Measure | null // effective, after corrections
  qualitative: string | null
  ref: RefRange | null
  status: RangeStatus
  box: SourceBox | null // the whole printed row
  fieldBoxes: Partial<Record<ReviewField, SourceBox>>
  issues: ReviewIssue[] // empty = clear row
  corrected: ReviewField[] // fields changed by a correction
  accepted: boolean
}

export interface DateQuestion {
  field: 'collectedAt' | 'reportDate'
  printed: string // exactly as printed, e.g. "04/05/2025"
  options: { iso: string; label: string }[] // e.g. 2025-05-04 "4 May 2025", 2025-04-05 "5 April 2025"
  answer: string | null
}

export interface ReviewView {
  report: ReportSummary & { accession: string | null; fileName: string | null }
  sourceFileId: string | null
  /** Patient details as printed on the report, for the mismatch check. */
  printedPatient: { name: string | null; dateOfBirth: string | null; sex: Sex | null }
  /** Plain sentence when the printed patient may not be this profile's person; confirming then needs an explicit yes. */
  patientWarning: string | null
  dateQuestions: DateQuestion[]
  rows: ReviewRow[] // meaning issues first, then check issues, then clear rows in printed order
  /** Plain sentences for whatever still blocks confirming (unanswered dates, unaccepted rows). Empty = can confirm. */
  blockers: string[]
}

export interface CorrectionInput {
  resultId: string
  field: ReviewField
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
  ref: RefRange | null // the range that applied on that date, in the display unit
  status: RangeStatus
  original: { text: string; unit: string | null; refText: string | null } // exactly as printed
  conversion: ConversionInfo | null // null when shown in its own unit
  corrected: boolean
  note: string | null
  sourceFileId: string | null
  box: SourceBox | null
}

export interface TestHistoryView {
  profile: Profile
  test: Pick<TestDef, 'id' | 'name' | 'description' | 'icon' | 'kind' | 'defaultUnit'>
  displayUnit: string | null
  unitChoices: string[] // units this test's results can be shown in, by verified rules
  points: HistoryPointDetail[] // comparable confirmed results in the display unit, oldest first
  /** Confirmed results left off the chart, each with the plain reason (no verified rule, missing information). */
  excluded: { resultId: string; collectedAt: string; text: string; unit: string | null; reason: string }[]
  rate: RateResult
}

export type AiProvider = 'anthropic' | 'local' | 'none'

export interface AiSettings {
  provider: AiProvider
  model: string // e.g. "claude-opus-5-5"
  hasKey: boolean // never the key itself
}

export type AiStatus =
  | { state: 'ready'; provider: AiProvider; model: string }
  | { state: 'off'; reason: 'no_key' | 'disabled' | 'local_not_set_up'; message: string }
  | { state: 'unavailable'; message: string } // offline, provider error, rate limit; the rest of the app works

export type AiSummaryResult = { kind: 'ok'; summary: AiSummary } | { kind: 'failed'; status: AiStatus }
