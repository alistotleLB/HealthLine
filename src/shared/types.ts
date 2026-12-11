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

export type LatestResponse = { kind: 'empty'; profile: Profile | null } | { kind: 'report'; view: LatestView }

export interface AppInfo {
  name: string
  version: string
  dataDir: string
}
