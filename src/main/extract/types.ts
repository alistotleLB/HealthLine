// What the PDF reader hands to the import service. Pinned before the Stage 1 build; change on purpose.
import type { Comparator, IssueKind, Lang, ReviewField, ReviewIssue, Sex, SourceBox } from '../../shared/types'

/** A printed date. iso is null when ambiguous (both day/month readings valid) or unreadable. */
export interface PrintedDate {
  printed: string
  iso: string | null // yyyy-mm-dd, or yyyy-mm-ddThh:mm when a time is printed
  candidates: string[] // both readings when ambiguous, e.g. ["2025-05-04", "2025-04-05"]
}

export interface ExtractedRow {
  position: number // printed order, from 0
  section: string | null
  reportedName: string // exactly as printed
  labelAlt: string | null // second-language label printed with it (e.g. Arabic under English)
  reportedText: string // value exactly as printed
  value: number | null // parsed, decimal point; null for qualitative or unreadable
  comparator: Comparator | null
  decimals: number | null // printed decimal places
  qualitative: string | null // e.g. "Negative", exactly as printed
  unit: string | null // as printed
  refText: string | null // as printed
  refLow: number | null
  refHigh: number | null
  labFlag: string | null // as printed
  /** false = taken from a Previous column. The import keeps these as previous-value context only, never as results. */
  current: boolean
  testId: string | null // catalogue match, null when uncertain
  candidates: { testId: string; name: string }[]
  box: SourceBox | null
  fieldBoxes: Partial<Record<ReviewField, SourceBox>>
  issues: ReviewIssue[]
}

export interface ExtractedReport {
  kind: 'text-pdf' // Stage 1 reads text PDFs only
  language: Lang | 'mixed'
  pageCount: number
  /** Stable key for the lab's layout, used to remember date format, column positions and aliases. */
  layoutKey: string | null
  labName: string | null
  labLocation: string | null
  accession: string | null
  amended: boolean
  patient: { name: string | null; dateOfBirth: PrintedDate | null; sex: Sex | null }
  collected: PrintedDate | null
  reported: PrintedDate | null
  fasting: boolean | null
  /** The report's decimal style: true = decimal comma, false = decimal point, null = could not tell. */
  decimalComma?: boolean | null
  comments: string[] // lab comments, urgent ones included, exactly as printed
  rows: ExtractedRow[]
}

/** Thrown for files Stage 1 cannot read (image-only pages, encrypted, corrupt). message is one plain sentence. */
export class ExtractError extends Error {
  constructor(
    message: string,
    readonly kind: 'unsupported' | 'failed'
  ) {
    super(message)
  }
}

export type { IssueKind }
