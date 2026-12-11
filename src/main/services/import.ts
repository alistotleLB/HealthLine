// Import: one outcome per file, in order. Every file is handled on its own, so one failure never undoes the others.
// Nothing here changes printed text: results keep reported_name/reported_text exactly as the reader found them.
import { normaliseUnit } from '../../core/units'
import type { DateQuestion, ImportFile, ImportOutcome, Lang, ReviewIssue, TestDef } from '../../shared/types'
import { type LabLayout, type ReportExtract, type Store } from '../db/store'
import { ExtractError, type ExtractedReport, type ExtractedRow, type PrintedDate } from '../extract/types'
import { removeOriginal, sha256, sniffMime, writeOriginal } from '../files'

export const STAGE2_MESSAGE = 'Scans and photos can be imported from Stage 2. For now HealthLine reads PDF reports that contain text.'
const NOT_A_REPORT = 'HealthLine reads PDF lab reports. This file is not a PDF.'
const MAX_BYTES = 100 * 1024 * 1024

/** The reader's signature (src/main/extract/index.ts extractPdf). */
export type ExtractFn = (
  bytes: Uint8Array,
  opts: { catalogue: TestDef[]; labAliases?: { text: string; testId: string; labName: string }[] }
) => Promise<ExtractedReport>

export interface ImportDeps {
  extract?: ExtractFn
}

// ---------------------------------------------------------------------------
// Printed dates
// ---------------------------------------------------------------------------

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

/** "2025-05-04" -> "4 May 2025". */
export function dateLabel(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number)
  return `${d} ${MONTHS[m - 1]} ${y}`
}

interface NumericDate {
  a: number
  b: number
  y: number
  time: string | null
}

/** Reads "04/05/2025", "4.5.25", "04-05-2025 à 07h55". a/b are the first two numbers as printed. */
export function readNumericDate(printed: string): NumericDate | null {
  const m = /(\d{1,2})\s*[/.\-]\s*(\d{1,2})\s*[/.\-]\s*(\d{4}|\d{2})(?!\d)/.exec(printed ?? '')
  if (!m) return null
  const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3])
  const rest = printed.slice(m.index + m[0].length)
  const t = /(\d{1,2})\s*[:hH]\s*(\d{2})/.exec(rest)
  const time = t && Number(t[1]) < 24 && Number(t[2]) < 60 ? `${t[1].padStart(2, '0')}:${t[2]}` : null
  return { a: Number(m[1]), b: Number(m[2]), y, time }
}

const pad = (n: number): string => String(n).padStart(2, '0')

/** The date read with a layout's known format, as yyyy-mm-dd (no time). */
export function dateWithFormat(printed: string, format: 'dmy' | 'mdy'): string | null {
  const n = readNumericDate(printed)
  if (!n) return null
  const [d, m] = format === 'dmy' ? [n.a, n.b] : [n.b, n.a]
  const iso = `${n.y}-${pad(m)}-${pad(d)}`
  return isCalendarDate(iso) ? iso : null
}

/** Which format an answer implies for this printed date (null when it cannot tell). */
export function formatOfAnswer(printed: string, iso: string): 'dmy' | 'mdy' | null {
  const day = iso.slice(0, 10)
  const dmy = dateWithFormat(printed, 'dmy')
  const mdy = dateWithFormat(printed, 'mdy')
  if (dmy === mdy) return null
  if (day === dmy) return 'dmy'
  if (day === mdy) return 'mdy'
  return null
}

function isCalendarDate(iso: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso)
  if (!m) return false
  const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])))
  return dt.getUTCFullYear() === Number(m[1]) && dt.getUTCMonth() === Number(m[2]) - 1 && dt.getUTCDate() === Number(m[3])
}

/** Adds the printed time (if any) to an answered date, in the reader's "yyyy-mm-ddThh:mm" form. */
export function withPrintedTime(printed: string, isoDate: string): string {
  const time = readNumericDate(printed)?.time
  return time ? `${isoDate.slice(0, 10)}T${time}` : isoDate.slice(0, 10)
}

export interface DateResolution {
  iso: string | null
  question: DateQuestion | null
}

/** Settles a printed date: as read, by the layout's remembered format, or as a question for Ali. */
export function resolveDate(pd: PrintedDate | null, field: DateQuestion['field'], layout: LabLayout | null): DateResolution {
  if (!pd) return { iso: null, question: null }
  if (pd.iso) return { iso: pd.iso, question: null }
  const candidates = [...new Set(pd.candidates.map((c) => c.slice(0, 10)))].filter(isCalendarDate)
  if (candidates.length >= 2 && layout?.dateFormat) {
    const day = dateWithFormat(pd.printed, layout.dateFormat)
    if (day && candidates.includes(day)) return { iso: withPrintedTime(pd.printed, day), question: null }
  }
  if (candidates.length === 1) return { iso: withPrintedTime(pd.printed, candidates[0]), question: null }
  return {
    iso: null,
    question: { field, printed: pd.printed, options: candidates.map((iso) => ({ iso, label: dateLabel(iso) })), answer: null }
  }
}

// ---------------------------------------------------------------------------
// Import
// ---------------------------------------------------------------------------

function toBytes(input: unknown): Uint8Array | null {
  if (input instanceof ArrayBuffer) return new Uint8Array(input)
  if (ArrayBuffer.isView(input)) return new Uint8Array(input.buffer, input.byteOffset, input.byteLength)
  // Structured clone across processes can hand over an ArrayBuffer from another realm.
  if (input && Object.prototype.toString.call(input) === '[object ArrayBuffer]') return new Uint8Array(input as ArrayBuffer)
  return null
}

function cleanName(name: unknown): string {
  const s = typeof name === 'string' ? name.replace(/[\\/]/g, '_').trim() : ''
  return s ? s.slice(0, 255) : 'Unnamed file'
}

const issueSort = (a: ReviewIssue, b: ReviewIssue): number => (a.severity === b.severity ? 0 : a.severity === 'meaning' ? -1 : 1)

function rowIssues(row: ExtractedRow, recognisedUnit: boolean): ReviewIssue[] {
  const issues = [...(row.issues ?? [])]
  if (row.unit && !recognisedUnit && !issues.some((i) => i.kind === 'unknown_unit'))
    issues.push({ field: 'unit', kind: 'unknown_unit', severity: 'check', message: `The unit "${row.unit}" is not one HealthLine knows.` })
  if (row.testId === null && !issues.some((i) => i.kind === 'unknown_test'))
    issues.push({ field: 'test', kind: 'unknown_test', severity: 'check', message: 'HealthLine could not tell which test this is. Choose one.' })
  if (row.value === null && row.qualitative === null && !issues.some((i) => i.kind === 'unparsed'))
    issues.push({ field: 'value', kind: 'unparsed', severity: 'meaning', message: 'The value could not be read as a number.' })
  return issues.sort(issueSort)
}

export function langOf(language: ExtractedReport['language']): Lang {
  return language === 'mixed' ? 'en' : language
}

/** Imports files into a profile as pending reports. */
export async function importFiles(store: Store, profileId: string, files: ImportFile[], deps: ImportDeps = {}): Promise<ImportOutcome[]> {
  if (typeof profileId !== 'string' || !store.getProfile(profileId)) throw new Error('That profile does not exist.')
  if (!Array.isArray(files)) throw new Error('Files must be a list.')
  // The reader (pdf.js) loads on first use, which keeps app start fast.
  const extract: ExtractFn = deps.extract ?? (async (bytes, opts) => (await import('../extract')).extractPdf(bytes, opts))
  const out: ImportOutcome[] = []
  for (const f of files) {
    const fileName = cleanName((f as ImportFile | null)?.name)
    try {
      out.push(await importOne(store, profileId, fileName, (f as ImportFile | null)?.bytes, extract))
    } catch {
      out.push({ kind: 'failed', fileName, message: 'Something went wrong while importing this file. Try again.', retryable: true })
    }
  }
  return out
}

async function importOne(store: Store, profileId: string, fileName: string, raw: unknown, extract: ExtractFn): Promise<ImportOutcome> {
  const bytes = toBytes(raw)
  if (!bytes || bytes.byteLength === 0) return { kind: 'failed', fileName, message: 'This file is empty or could not be read.', retryable: false }
  if (bytes.byteLength > MAX_BYTES) return { kind: 'failed', fileName, message: 'This file is larger than 100 MB, which is too big for a lab report.', retryable: false }

  const hash = sha256(bytes)
  const existing = store.findSourceFile(profileId, hash)
  if (existing) return { kind: 'duplicate_file', fileName, existingReportId: store.findReportBySourceFile(existing.id) }

  const mime = sniffMime(bytes)
  if (mime === null) return { kind: 'unsupported', fileName, message: NOT_A_REPORT }
  if (mime !== 'application/pdf') return { kind: 'unsupported', fileName, message: STAGE2_MESSAGE }

  let ext: ExtractedReport
  try {
    // The reader gets a copy: pdf.js may take over (detach) the buffer it is given.
    ext = await extract(bytes.slice(), { catalogue: store.listTests(), labAliases: store.listLabAliases() })
  } catch (err) {
    if (err instanceof ExtractError) {
      if (err.kind === 'unsupported') return { kind: 'unsupported', fileName, message: `${err.message} ${STAGE2_MESSAGE}`.trim() }
      return { kind: 'failed', fileName, message: err.message, retryable: false }
    }
    return { kind: 'failed', fileName, message: 'HealthLine could not read this PDF. Try again, or check that the file opens.', retryable: true }
  }

  const current = ext.rows.filter((r) => r.current)
  if (current.length === 0) return { kind: 'failed', fileName, message: 'No results were found in this file.', retryable: false }

  const storedPath = writeOriginal(store, bytes, mime, fileName)
  try {
    return store.transaction(() => saveReport(store, profileId, fileName, bytes.byteLength, hash, storedPath, ext))
  } catch (err) {
    removeOriginal(store, storedPath)
    throw err
  }
}

function saveReport(
  store: Store,
  profileId: string,
  fileName: string,
  size: number,
  hash: string,
  storedPath: string,
  ext: ExtractedReport
): ImportOutcome {
  const sourceFileId = store.addSourceFile({ profileId, sha256: hash, storedPath, mime: 'application/pdf', originalName: fileName, sizeBytes: size })
  const layout = ext.layoutKey ? store.getLabLayout(ext.layoutKey) : null

  const collected = resolveDate(ext.collected, 'collectedAt', layout)
  const reported = resolveDate(ext.reported, 'reportDate', layout)
  const questions: DateQuestion[] = []
  let collectedAt = collected.iso
  if (collected.question) questions.push(collected.question)
  if (reported.question) questions.push(reported.question)
  if (!collectedAt && !collected.question) {
    if (reported.iso) collectedAt = reported.iso
    else questions.unshift({ field: 'collectedAt', printed: ext.collected?.printed ?? '', options: [], answer: null })
  }
  // Placeholder until the question is answered; confirming is blocked until then.
  const provisional = collectedAt ?? collected.question?.options[0]?.iso ?? new Date().toISOString().slice(0, 10)

  const extractInfo: ReportExtract = {
    language: ext.language,
    printedPatient: {
      name: ext.patient.name,
      dateOfBirth: ext.patient.dateOfBirth?.printed ?? null,
      dobIso: ext.patient.dateOfBirth?.iso ?? null,
      dobCandidates: ext.patient.dateOfBirth?.candidates ?? [],
      sex: ext.patient.sex
    },
    comments: ext.comments,
    amended: ext.amended,
    decimalComma: ext.decimalComma ?? null,
    previousRows: ext.rows
      .filter((r) => !r.current)
      .map((r) => ({ reportedName: r.reportedName, reportedText: r.reportedText, unit: r.unit, testId: r.testId }))
  }

  const supersedes = ext.amended && ext.accession ? store.findReportByAccession(profileId, ext.accession, '') : null

  const reportId = store.createReport({
    profileId,
    sourceFileId,
    labName: ext.labName?.trim() || 'Unknown lab',
    labLocation: ext.labLocation,
    collectedAt: provisional,
    reportDate: reported.iso,
    fasting: ext.fasting,
    pages: Math.max(1, ext.pageCount || 1),
    status: 'pending_review',
    supersedesReportId: supersedes?.id ?? null,
    accession: ext.accession,
    sourceKind: 'pdf',
    layoutKey: ext.layoutKey,
    extract: extractInfo
  })
  for (const q of questions) store.saveDateQuestion(reportId, q)

  let needsReview = 0
  let rows = 0
  for (const row of ext.rows) {
    if (!row.current) continue // a Previous-column value never becomes a result
    const normalised = row.unit ? normaliseUnit(row.unit) : null
    const unit = row.unit ? (normalised ?? row.unit.trim()) : null
    const issues = rowIssues(row, normalised !== null)
    if (issues.length > 0) needsReview++
    rows++
    store.addResult({
      reportId,
      testId: row.testId,
      position: row.position,
      reportedName: row.reportedName,
      reportedText: row.reportedText,
      value: row.value,
      comparator: row.comparator,
      unit,
      refText: row.refText,
      refLow: row.refLow,
      refHigh: row.refHigh,
      labFlag: row.labFlag,
      qualitative: row.qualitative,
      fasting: ext.fasting,
      status: 'pending',
      page: row.box?.page ?? null,
      bbox: row.box ? { x: row.box.x, y: row.box.y, w: row.box.w, h: row.box.h } : null,
      valueDecimals: row.decimals,
      review: {
        section: row.section,
        labelAlt: row.labelAlt,
        printedUnit: row.unit,
        printedRef: row.refText,
        printedFlag: row.labFlag,
        issues,
        fieldBoxes: row.fieldBoxes ?? {},
        candidates: row.candidates ?? [],
        box: row.box
      }
    })
  }

  store.setPendingNote(reportId, pendingNote(store, profileId, reportId, questions.length, needsReview, supersedes !== null))
  return { kind: 'imported', fileName, reportId, rows, needsReview }
}

/** Short status for the pending list, e.g. "Date to check, 3 rows to check, possible duplicate". */
export function pendingNote(store: Store, profileId: string, reportId: string, openQuestions: number, needsReview: number, amends: boolean): string | null {
  const parts: string[] = []
  if (amends) parts.push('amended report')
  if (openQuestions > 0) parts.push('date to check')
  if (needsReview > 0) parts.push(`${needsReview} ${needsReview === 1 ? 'row' : 'rows'} to check`)
  if (possibleDuplicate(store, profileId, reportId)) parts.push('possible duplicate')
  if (parts.length === 0) return null
  const s = parts.join(', ')
  return s[0].toUpperCase() + s.slice(1)
}

/** Same test, same collection day and same value as a confirmed result. Never merged; only noted for review. */
function possibleDuplicate(store: Store, profileId: string, reportId: string): boolean {
  const report = store.getReport(reportId)
  if (!report) return false
  const day = report.collectedAt.slice(0, 10)
  const confirmed = store.confirmedResults(profileId).filter((r) => r.collectedAt.slice(0, 10) === day)
  if (confirmed.length === 0) return false
  return store
    .listReportResults(reportId)
    .some((r) => r.testId !== null && r.value !== null && confirmed.some((c) => c.testId === r.testId && c.value === r.value && c.comparator === r.comparator))
}
