// What the PDF reader hands to the import service. Pinned before the Stage 1 build; change on purpose.
import type { Comparator, IssueKind, Lang, OtherReading, ReaderName, ReviewField, ReviewIssue, Sex, SourceBox } from '../../shared/types'

/** A printed date. iso is null when ambiguous (both day/month readings valid) or unreadable. */
export interface PrintedDate {
  printed: string
  iso: string | null // yyyy-mm-dd, or yyyy-mm-ddThh:mm when a time is printed
  candidates: string[] // both readings when ambiguous, e.g. ["2025-05-04", "2025-04-05"]
  /** Two readers read different dates (services/airead.ts mergeDate): each reading; always asked, never settled by layout memory. */
  disputed?: { printed: string; candidates: string[] }[]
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
  refText: string | null // as printed (for a range printed as levels: the chosen level's range, else the whole list)
  /** A range printed as levels: every level exactly as printed, one per line ("Desirable: < 200\nBorderline: 200 - 239"). */
  refPrinted?: string | null
  refLow: number | null
  refHigh: number | null
  labFlag: string | null // as printed
  /** The lab's method and the sample, exactly as printed (extract/row-details.ts); absent or null when not printed. */
  method?: string | null
  specimen?: string | null
  /** false = taken from a Previous column. The import keeps these as previous-value context only, never as results. */
  current: boolean
  testId: string | null // catalogue match, null when uncertain
  candidates: { testId: string; name: string }[]
  /** The AI's pick among the candidates (N-020): pre-selected on Review, confirmed by Ali with one click. */
  aiSuggested?: string | null
  /** The AI said no catalogue test fits: kept as the lab's own test. */
  ownTest?: boolean
  box: SourceBox | null
  fieldBoxes: Partial<Record<ReviewField, SourceBox>>
  issues: ReviewIssue[]
  // Stage 2 (absent = printed PDF text, read once with certainty)
  /** Which readers found the row. */
  readBy?: ReaderName[]
  /** Lowest OCR/vision confidence over the row's value, unit and range (0-1). */
  confidence?: number | null
  /** The other reader's differing fields (set by the cross-check). */
  otherReading?: OtherReading | null
}

/** The patient one page prints: at least a name or a birth date. */
export interface PagePatient {
  page: number
  name: string | null
  dateOfBirth: PrintedDate | null
}

export interface ExtractedReport {
  /** text-pdf: every page has text; scan-pdf: every page is an image; mixed-pdf: both; photo: JPG/PNG/HEIC. */
  kind: 'text-pdf' | 'scan-pdf' | 'mixed-pdf' | 'photo'
  language: Lang | 'mixed'
  pageCount: number
  /** Stable key for the lab's layout, used to remember date format, column positions and aliases. */
  layoutKey: string | null
  labName: string | null
  labLocation: string | null
  accession: string | null
  amended: boolean
  patient: { name: string | null; dateOfBirth: PrintedDate | null; sex: Sex | null }
  /** Every page that prints a patient beside a label, in page order: a file can hold two people's reports. */
  pagePatients?: PagePatient[]
  collected: PrintedDate | null
  /** The collection date each page prints beside a label: a later page can belong to another day's report (audit A9). */
  pageCollected?: { page: number; collected: PrintedDate }[]
  reported: PrintedDate | null
  fasting: boolean | null
  /** The report's decimal style: true = decimal comma, false = decimal point, null = could not tell. */
  decimalComma?: boolean | null
  comments: string[] // lab comments, urgent ones included, exactly as printed
  rows: ExtractedRow[]
  /** A scan or photo with no results table found: imported with no rows, every number-holding line offered as an unread line. */
  noTable?: boolean
  /** Scanned or photographed pages read by the AI rows reading (N-018, services/airead.ts). */
  aiFirst?: boolean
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
