// Import: one batch per call, one outcome per file, in order. Every file is handled on its own, so one failure never
// undoes the others. Per file: sniff the type -> store the original (at batch start, so Retry and interrupted batches
// can read it again) -> readDocument (text, OCR) -> for scans and photos, the AI rows reading when AI is on
// (services/airead.ts), else readReport over the OCR reading -> save report and pages -> AI-first reports: clear rows
// added automatically (services/autoadd.ts); OCR-only reports: the AI cross-check.
// Nothing here changes printed text: results keep reported_name/reported_text exactly as the reader found them.
import { existsSync, readFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { closeLab } from '../../core/labs'
import { normalizeLabel } from '../../core/match'
import { decimalEvidence, parseNumber, parseRange, readPrintedTime, unclearPrintedNumber } from '../../core/parse'
import { samePerson } from '../../core/patient'
import { reportSamplesOf, type ReportSamples } from '../../core/sample'
import { normaliseUnit } from '../../core/units'
import { localToday } from '../../core/days'
import type { BatchProgress, DateQuestion, ImportFile, ImportOutcome, Lang, RetryOutcome, ReviewIssue, TestDef } from '../../shared/types'
import { type BatchFileRow, type LabLayout, type ReportExtract, type SourceKind, type StoredReport, type Store } from '../db/store'
import type { PageReading } from '../extract/page'
import { ExtractError, type ExtractedReport, type ExtractedRow, type PrintedDate } from '../extract/types'
import { removeOriginal, sha256, sniffMime, writeOriginal } from '../files'
import { alreadyInMessage, applyAmendLink, identicalReport, planAmendment } from './amend'
import type { AiModelProvider } from '../ai/types'
import { askable, suggestTests, type MatchQuestion } from '../ai/test-match'
import { aiFirstReport, detailsOf, identityOf, type AiFirstMiss } from './airead'
import { autoAdd } from './autoadd'
import { batchProgress, isRunning, markRunning, needsRetry } from './batch'
import { findDuplicates } from './duplicates'
import { joinItems, toLines } from '../extract/layout'
import { otherPeople, otherProfiles, pageQuestions, pagesOfOtherDays, recheckPageDates, refreshNote, rematchSamples, storedPageDates } from './review'
import { refreshUnread, setLinesUnchecked } from './unread'

const NOT_A_REPORT = 'HealthLine reads lab reports saved as PDF, JPG, PNG or HEIC files, and this file is none of these.'
const MAX_BYTES = 100 * 1024 * 1024
/**
 * The most pages one file may have (audit A17): every scanned page is a paid AI reading. A guess (2026-12-13) to be
 * confirmed by Ali; lab reports seen so far have 1 to 4 pages.
 */
export const MAX_PAGES = 20
export const tooManyPagesMessage = (n: number): string =>
  `This file has ${n} pages. HealthLine reads files of up to ${MAX_PAGES} pages; split it into smaller files and import each one.`
const ACCEPTED = new Set(['application/pdf', 'image/jpeg', 'image/png', 'image/heic'])

type DocMime = 'application/pdf' | 'image/jpeg' | 'image/png' | 'image/heic'
type ReadOpts = { catalogue: TestDef[]; labAliases?: { text: string; testId: string; labName: string }[] }

/** The text-PDF reader's signature (src/main/extract/index.ts extractPdf). Tests use it as a stand-in for text PDFs. */
export type ExtractFn = (bytes: Uint8Array, opts: ReadOpts) => Promise<ExtractedReport>

/** src/main/extract/scan.ts readDocument (images-ocr builder). */
// The reader's own result type (type-only, so OCR modules still load on first use).
import type { ReadDocumentResult } from '../extract/scan'
export type { ReadDocumentResult }
export type ReadDocumentFn = (
  bytes: Uint8Array,
  mime: DocMime,
  opts?: { pages?: number[]; onPage?: (done: number, total: number) => void; signal?: AbortSignal }
) => Promise<ReadDocumentResult>

/** Everything the import calls out to; tests replace any of them. Missing ones load the real modules on first use. */
export interface ImportDeps {
  /** Text PDFs only: whole-file reader stand-in (no page readings stored). */
  extract?: ExtractFn
  readDocument?: ReadDocumentFn
  readReport?: (pages: PageReading[], opts: ReadOpts) => ExtractedReport
  crossCheck?: (ocr: ExtractedReport, vision: ExtractedReport | null, pages?: number[], second?: 'vision' | 'ocr2') => ExtractedReport
  savePages?: (store: Store, reportId: string, result: ReadDocumentResult) => void
  pageReadings?: (store: Store, reportId: string) => PageReading[]
  /** The AI vision cross-check (services/aicheck.ts runAiCheck with the AI service bound). Skipped when absent. */
  aiCheck?: (store: Store, reportId: string) => Promise<void>
  /**
   * AI-first reading of scans and photos (N-018): the model chosen in Settings. Absent: the OCR reading is used
   * (and cross-checked by aiCheck). standIn: the offline stand-in model (tests).
   */
  aiRows?: { provider: () => AiModelProvider; standIn?: boolean }
  /** Live progress of the batch (ipc sends it to the window as IPC.importProgress). */
  emit?: (batch: BatchProgress) => void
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
  return { a: Number(m[1]), b: Number(m[2]), y, time: readPrintedTime(rest.replace(/^[^\d\s]+/, ' ')) }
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

/**
 * Settles a printed date: as read, by the layout's remembered format, or as a question for Ali. A date after today
 * (a misread year) is never kept: it becomes a question Ali answers by typing the date (A9).
 */
export function resolveDate(pd: PrintedDate | null, field: DateQuestion['field'], layout: LabLayout | null, today: string = localToday()): DateResolution {
  const r = resolvePrintedDate(pd, field, layout)
  if (!pd) return r
  if (r.iso && r.iso.slice(0, 10) > today) return { iso: null, question: { field, printed: pd.printed, options: [], answer: null } }
  if (r.question) return { iso: null, question: { ...r.question, options: r.question.options.filter((o) => o.iso.slice(0, 10) <= today) } }
  return r
}

function resolvePrintedDate(pd: PrintedDate | null, field: DateQuestion['field'], layout: LabLayout | null): DateResolution {
  if (!pd) return { iso: null, question: null }
  if (pd.iso && !pd.disputed) return { iso: pd.iso, question: null }
  const candidates = [...new Set(pd.candidates.map((c) => c.slice(0, 10)))].filter(isCalendarDate)
  if (candidates.length >= 2 && layout?.dateFormat && !pd.disputed) {
    const day = dateWithFormat(pd.printed, layout.dateFormat)
    if (day && candidates.includes(day)) return { iso: withPrintedTime(pd.printed, day), question: null }
  }
  if (candidates.length === 1) return { iso: withPrintedTime(pd.printed, candidates[0]), question: null }
  // Two readings disagreed: each option names the reading that gives it.
  const readingOf = (iso: string) => pd.disputed?.find((r) => r.candidates.some((c) => c.slice(0, 10) === iso))?.printed
  return {
    iso: null,
    question: { field, printed: pd.printed, options: candidates.map((iso) => ({ iso, label: dateLabel(iso), ...(pd.disputed ? { printed: readingOf(iso) ?? pd.printed } : {}) })), answer: null }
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

/** The unit a result is stored with: HealthLine's own spelling when it knows the unit, else the printed text trimmed. */
export function storedUnit(unit: string | null): string | null {
  return unit ? (normaliseUnit(unit) ?? unit.trim()) : null
}

/** The import checks every saved row gets, added to the reader's own issues. */
export function rowIssues(row: ExtractedRow): ReviewIssue[] {
  const recognisedUnit = row.unit ? normaliseUnit(row.unit) !== null : false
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

type Ctx = { store: Store; profileId: string; batchId: string; deps: ImportDeps }

function emit(ctx: Ctx): void {
  if (!ctx.deps.emit) return
  try {
    const p = batchProgress(ctx.store, ctx.batchId)
    if (p) ctx.deps.emit(p)
  } catch {
    // A closed window must never stop an import.
  }
}

function set(ctx: Ctx, idx: number, patch: Parameters<Store['updateBatchFile']>[2]): void {
  ctx.store.updateBatchFile(ctx.batchId, idx, patch)
  emit(ctx)
}

function rowOf(ctx: Ctx, idx: number): BatchFileRow {
  const f = ctx.store.getBatch(ctx.batchId)?.files.find((x) => x.idx === idx)
  if (!f) throw new Error('That import is not in HealthLine.')
  return f
}

/** "Page 2 could not be read." / "Pages 2 and 3 could not be read." */
export function pagesText(pages: number[]): string {
  const p = [...pages].sort((a, b) => a - b)
  if (p.length === 1) return `Page ${p[0]} could not be read.`
  return `Pages ${p.slice(0, -1).join(', ')} and ${p[p.length - 1]} could not be read.`
}

/** Removes the kept original when nothing else uses it (unsupported, duplicate and hopeless files). */
function dropOriginal(ctx: Ctx, idx: number, storedPath: string | null): void {
  if (!storedPath) return
  if (!ctx.store.storedPathInUse(storedPath, { batchId: ctx.batchId, idx })) removeOriginal(ctx.store, storedPath)
  ctx.store.updateBatchFile(ctx.batchId, idx, { storedPath: null })
}

function readStored(store: Store, storedPath: string | null): Uint8Array | null {
  if (!storedPath) return null
  const p = join(store.filesDir, basename(storedPath))
  return existsSync(p) ? new Uint8Array(readFileSync(p)) : null
}

function failed(ctx: Ctx, idx: number, fileName: string, message: string, retryable: boolean): ImportOutcome {
  if (!retryable) dropOriginal(ctx, idx, rowOf(ctx, idx).storedPath)
  set(ctx, idx, { state: 'failed', message, retryable })
  return { kind: 'failed', fileName, message, retryable }
}

function duplicate(ctx: Ctx, idx: number, fileName: string, existingReportId: string | null): ImportOutcome {
  const message = alreadyInMessage(ctx.store, existingReportId)
  set(ctx, idx, { state: 'duplicate', existingReportId, message, retryable: false })
  return { kind: 'duplicate_file', fileName, existingReportId, message }
}

function unsupported(ctx: Ctx, idx: number, fileName: string, message: string): ImportOutcome {
  dropOriginal(ctx, idx, rowOf(ctx, idx).storedPath)
  set(ctx, idx, { state: 'unsupported', message, retryable: false })
  return { kind: 'unsupported', fileName, message }
}

/** Runs one file's work; anything unexpected becomes a retryable failure of that file alone (its original is kept). */
async function guarded(ctx: Ctx, idx: number, fileName: string, work: () => Promise<ImportOutcome>): Promise<ImportOutcome> {
  try {
    return await work()
  } catch {
    try {
      return failed(ctx, idx, fileName, 'Something went wrong while importing this file. Try again.', true)
    } catch {
      return { kind: 'failed', fileName, message: 'Something went wrong while importing this file. Try again.', retryable: true }
    }
  }
}

/** Registers a file in the batch and stores its original. Returns an outcome when there is nothing to read. */
function prepareFile(store: Store, batchId: string, idx: number, f: unknown): { fileName: string; bytes: Uint8Array | null; outcome: ImportOutcome | null } {
  const fileName = cleanName((f as ImportFile | null)?.name)
  const bytes = toBytes((f as ImportFile | null)?.bytes)
  const base = { batchId, idx, fileName, storedPath: null, mime: null, sha256: null, sizeBytes: bytes?.byteLength ?? null }
  const stop = (outcome: ImportOutcome): { fileName: string; bytes: null; outcome: ImportOutcome } => {
    const state = outcome.kind === 'unsupported' ? 'unsupported' : 'failed'
    store.addBatchFile({ ...base, state, message: ('message' in outcome ? outcome.message : null) ?? null, retryable: false })
    return { fileName, bytes: null, outcome }
  }
  if (!bytes || bytes.byteLength === 0) return stop({ kind: 'failed', fileName, message: 'This file is empty or could not be read.', retryable: false })
  if (bytes.byteLength > MAX_BYTES) return stop({ kind: 'failed', fileName, message: 'This file is larger than 100 MB, which is too big for a lab report.', retryable: false })
  const mime = sniffMime(bytes)
  if (mime === null || !ACCEPTED.has(mime)) return stop({ kind: 'unsupported', fileName, message: NOT_A_REPORT })
  let storedPath: string
  try {
    storedPath = writeOriginal(store, bytes, mime, fileName)
  } catch {
    return stop({ kind: 'failed', fileName, message: 'HealthLine could not save a copy of this file. Check that the disk has free space.', retryable: false })
  }
  store.addBatchFile({ ...base, storedPath, mime, sha256: sha256(bytes), state: 'waiting', message: null, retryable: false })
  return { fileName, bytes, outcome: null }
}

/** An import has ended: whatever goes wrong while noting that (a full disk), the app is no longer busy (audit A39). */
function endBatch(ctx: Ctx): void {
  markRunning(ctx.batchId, false)
  try {
    ctx.store.finishBatch(ctx.batchId)
  } catch {
    // The files' own states are saved; an unfinished batch is closed at the next start (recoverBatches).
  }
  emit(ctx)
}

/** Imports files into a profile as one batch of pending reports. One outcome per file, in order; a failure never undoes the others. */
export async function importFiles(store: Store, profileId: string, files: ImportFile[], deps: ImportDeps = {}): Promise<ImportOutcome[]> {
  if (typeof profileId !== 'string' || !store.getProfile(profileId)) throw new Error('That profile does not exist.')
  if (!Array.isArray(files)) throw new Error('Files must be a list.')
  const batch = store.createBatch(profileId)
  const ctx: Ctx = { store, profileId, batchId: batch.id, deps }
  markRunning(batch.id, true)
  try {
    // Each file is read, stored and let go in turn, then read back from its stored copy when its turn comes, so a
    // batch holds one file in memory at a time (A28).
    const prepared = files.map((f, idx) => {
      const { bytes: _read, ...p } = prepareFile(store, batch.id, idx, f)
      return p
    })
    emit(ctx)
    const out: ImportOutcome[] = []
    for (let idx = 0; idx < prepared.length; idx++) {
      const p = prepared[idx]
      out.push(p.outcome ?? (await guarded(ctx, idx, p.fileName, async () => {
        const bytes = readStored(store, rowOf(ctx, idx).storedPath)
        return bytes ? readAndSave(ctx, idx, bytes) : failed(ctx, idx, p.fileName, 'The copy HealthLine kept of this file is missing. Import the file again.', false)
      })))
    }
    return out
  } finally {
    endBatch(ctx)
  }
}

/**
 * Retries the failed and interrupted files of a batch, and the failed pages of partly read reports. Each outcome names
 * its file by its place in the batch: which files are redone is only settled when Retry starts (audit A80).
 */
export async function retryBatch(store: Store, batchId: string, deps: ImportDeps = {}): Promise<RetryOutcome[]> {
  const b = store.getBatch(batchId)
  if (!b) throw new Error('That import is not in HealthLine.')
  if (isRunning(batchId)) throw new Error('This import is still running.')
  const ctx: Ctx = { store, profileId: b.profileId, batchId, deps }
  const todo = b.files.filter((f) => needsRetry(f, store))
  markRunning(batchId, true)
  try {
    for (const f of todo) store.updateBatchFile(batchId, f.idx, { state: 'waiting', message: null })
    emit(ctx)
    const out: RetryOutcome[] = []
    for (const f of todo) out.push({ index: f.idx, outcome: await guarded(ctx, f.idx, f.fileName, () => retryOne(ctx, f)) })
    return out
  } finally {
    endBatch(ctx)
  }
}

async function retryOne(ctx: Ctx, f: BatchFileRow): Promise<ImportOutcome> {
  const report = f.reportId ? ctx.store.getReport(f.reportId) : null
  // Interrupted before the check for printed lines no row covers had finished: it runs now, on a report already added
  // and before more pages are read too, so nothing is missed.
  if (report && report.status !== 'superseded' && report.extract?.linesUnchecked) refreshUnread(ctx.store, report.id, null)
  if (report && (report.status === 'superseded' || (report.status === 'confirmed' && f.failedPages.length === 0))) {
    // Confirmed or replaced meanwhile: nothing left to redo.
    set(ctx, f.idx, { state: 'done', failedPages: [], message: null, retryable: false })
    return importedOutcome(ctx, f.fileName, report.id, [])
  }
  if (report && f.failedPages.length === 0) {
    // Interrupted after an AI-first report was saved: only the automatic adding may be missing.
    if (report.extract?.aiFirst) {
      autoAdd(ctx.store, report.id, [])
      return finishImported(ctx, f.idx, f.fileName, report.id, [], false)
    }
    // Interrupted after the report was saved: only the AI check may be missing.
    return finishImported(ctx, f.idx, f.fileName, report.id, [], ctx.store.getReport(report.id)?.sourceKind !== 'pdf')
  }
  const bytes = readStored(ctx.store, f.storedPath)
  if (!bytes) return failed(ctx, f.idx, f.fileName, 'The copy HealthLine kept of this file is missing. Import the file again.', false)
  if (report) return retryPages(ctx, f, report.id, bytes)
  return readAndSave(ctx, f.idx, bytes)
}

/** Failed pages a Retry could still read (a permanently unreadable page is not offered again). */
function retryablePages(doc: ReadDocumentResult): number[] {
  return doc.failedPages.filter((p) => p.retryable !== false).map((p) => p.page)
}

async function loadReadDocument(deps: ImportDeps): Promise<ReadDocumentFn> {
  return deps.readDocument ?? (await import('../extract/scan')).readDocument
}

/**
 * The table reader over page readings (extract/report.ts): OCR'd reports are cross-checked with the second OCR
 * engine's reading when there is one (dual reading), else marked as read once until the AI check runs.
 */
async function buildReport(deps: ImportDeps, pages: PageReading[], opts: ReadOpts, second?: PageReading[]): Promise<ExtractedReport> {
  const { reportOfReadings } = await import('../extract/report')
  return reportOfReadings(pages, opts, second ?? null, { readReport: deps.readReport, crossCheck: deps.crossCheck })
}

/** The plain sentence for a scan or photo where no results table was found, naming what the file is. */
function noTableMessage(kind: ExtractedReport['kind']): string {
  return kind === 'photo' ? 'No results table was found in this photo.' : kind === 'text-pdf' ? 'No results table was found in this PDF.' : 'No results table was found in this scan.'
}

/**
 * A scan or photo where the table reader found no results table: a report with no rows, its details read from
 * the page, so every printed line holding a number is offered as an unread line to add or dismiss (N-014).
 * Null when no such line exists (nothing to offer): the import then fails with a plain sentence.
 */
async function noTableReport(doc: ReadDocumentResult): Promise<ExtractedReport | null> {
  if (!doc.pages.some((p) => p.source === 'ocr')) return null
  const { readReportDetails } = await import('../extract')
  const { unreadLines } = await import('../extract/unread')
  const ext: ExtractedReport = { ...readReportDetails(doc.pages), kind: doc.kind, pageCount: doc.pageCount, noTable: true }
  return unreadLines(doc.pages, { rows: [], labName: ext.labName, labLocation: ext.labLocation, accession: ext.accession, patient: ext.patient }).length ? ext : null
}

/** One file from its bytes: duplicate check, read, save report and pages, AI check. */
async function readAndSave(ctx: Ctx, idx: number, bytes: Uint8Array): Promise<ImportOutcome> {
  const { store, profileId } = ctx
  const row = rowOf(ctx, idx)
  const fileName = row.fileName
  const mime = row.mime as DocMime
  const hash = row.sha256 ?? sha256(bytes)
  set(ctx, idx, { state: 'reading', pagesDone: 0, pageCount: null, failedPages: [], reportId: null, message: null, retryable: false })

  const existing = store.findSourceFile(profileId, hash)
  if (existing) {
    const existingReportId = store.findReportBySourceFile(existing.id)
    dropOriginal(ctx, idx, row.storedPath)
    return duplicate(ctx, idx, fileName, existingReportId)
  }

  const opts: ReadOpts = { catalogue: store.listTests(), labAliases: store.listLabAliases() }
  let ext: ExtractedReport
  let doc: ReadDocumentResult | null = null
  // A paid AI-first reading that could not be used (set by readWithAi's callback).
  const ai1: { miss: AiFirstMiss | null } = { miss: null }
  try {
    if (ctx.deps.extract && mime === 'application/pdf') {
      // Readers get a copy: pdf.js may take over (detach) the buffer it is given.
      ext = await ctx.deps.extract(bytes.slice(), opts)
    } else {
      const readDocument = await loadReadDocument(ctx.deps)
      // Too many pages: stopped before the first page is read (A17).
      const cap = new AbortController()
      let pagesFound = 0
      try {
        doc = await readDocument(bytes.slice(), mime, {
          signal: cap.signal,
          onPage: (done, total) => {
            if (total > MAX_PAGES) {
              pagesFound = total
              cap.abort()
            } else set(ctx, idx, { pagesDone: done, pageCount: total })
          }
        })
      } catch (err) {
        if (pagesFound) return failed(ctx, idx, fileName, tooManyPagesMessage(pagesFound), false)
        throw err
      }
      if (doc.pageCount > MAX_PAGES) return failed(ctx, idx, fileName, tooManyPagesMessage(doc.pageCount), false)
      set(ctx, idx, { pagesDone: doc.pageCount, pageCount: doc.pageCount })
      if (doc.pages.length === 0) {
        const again = retryablePages(doc)
        if (again.length > 0) return failed(ctx, idx, fileName, `${pagesText(again)} Retry reads ${again.length === 1 ? 'it' : 'them'} again.`, true)
        // Reading it again cannot help (a damaged or unsupported picture): say why, and do not keep the original.
        const permanent = doc.failedPages.find((p) => p.retryable === false)
        return failed(ctx, idx, fileName, permanent?.message ?? 'No results were found in this file.', false)
      }
      const ai = await readWithAi(ctx, idx, doc, opts, (m) => (ai1.miss = m))
      try {
        ext = ai ?? { ...(await buildOwn(ctx.deps, doc.pages, opts, (x) => lookAt(store, null, x, new Set()), doc.second)).ext, kind: doc.kind, pageCount: doc.pageCount }
      } catch (err) {
        // No results table on a scan or photo: import it with its number-holding lines to add or dismiss.
        if (!(err instanceof ExtractError) || err.kind !== 'failed') throw err
        const bare = await noTableReport(doc)
        if (!bare) throw new ExtractError(noTableMessage(doc.kind), 'failed')
        ext = bare
      }
    }
  } catch (err) {
    if (err instanceof ExtractError) {
      if (err.kind === 'unsupported') return unsupported(ctx, idx, fileName, err.message)
      return failed(ctx, idx, fileName, err.message, false)
    }
    return failed(ctx, idx, fileName, 'HealthLine could not read this file. Try again, or check that the file opens.', true)
  }

  const failedPages = doc ? retryablePages(doc) : []
  if (!ext.noTable && !ext.rows.some((r) => r.current)) {
    if (failedPages.length > 0) return failed(ctx, idx, fileName, `${pagesText(failedPages)} The other pages had no results. Retry reads the missing pages again.`, true)
    return failed(ctx, idx, fileName, 'No results were found in this file.', false)
  }
  ext = await withTestSuggestions(ctx, idx, ext, opts, doc ? reportSamplesOf(textOf(doc.pages)) : null)
  // A different file of a report already here (e.g. a scan or photo of an imported PDF): same accession, date and rows.
  const same = identicalReport(store, profileId, ext)
  if (same) {
    dropOriginal(ctx, idx, row.storedPath)
    return duplicate(ctx, idx, fileName, same.id)
  }

  const savePages = doc ? (ctx.deps.savePages ?? (await import('./pages')).savePages) : null
  const storedPath = row.storedPath!
  const reportId = store.transaction(() => {
    const o = saveReport(store, profileId, fileName, bytes.byteLength, hash, storedPath, ext, mime)
    if (o.kind !== 'imported') throw new Error('not saved')
    if (doc && savePages) savePages(store, o.reportId, doc)
    // Until the check below has finished, nothing may be added automatically (also when the app stops in between).
    if (doc) setLinesUnchecked(store, o.reportId, true)
    // Saved with the report, so an import stopped right here continues it instead of taking the file for a copy.
    store.updateBatchFile(ctx.batchId, idx, { reportId: o.reportId, failedPages })
    return o.reportId
  })
  if (doc) refreshUnread(store, reportId, ext) // N-014: printed lines with a number that no row covers (AI rows too, A6)
  if (ext.aiFirst) {
    // The AI reading is the reading: no cross-check to wait for. Unread lines hold the report whole (autoadd.ts).
    store.setAiCheck(reportId, 'done', null)
    autoAdd(store, reportId, failedPages)
    return finishImported(ctx, idx, fileName, reportId, failedPages, false)
  }
  if (ai1.miss) {
    // The AI reading was paid for and failed: no second AI pass now; Review offers "Check with AI" (A17).
    store.setAiCheck(reportId, ai1.miss.state, ai1.miss.message)
    return finishImported(ctx, idx, fileName, reportId, failedPages, false)
  }
  return finishImported(ctx, idx, fileName, reportId, failedPages, doc?.pages.some((p) => p.source === 'ocr') ?? false)
}

/**
 * The AI rows reading of a document's scanned or photographed pages (N-018), or null to keep the OCR reading
 * (AI off or unavailable, no such pages, or an answer that could not be used). `retry`: every page of the report these
 * pages belong to, and what it already says.
 */
async function readWithAi(ctx: Ctx, idx: number, doc: ReadDocumentResult, opts: ReadOpts, onMiss?: (m: AiFirstMiss) => void, retry?: { whole: PageReading[]; report: StoredReport }): Promise<ExtractedReport | null> {
  const aiRows = ctx.deps.aiRows
  if (!aiRows || !doc.pages.some((p) => p.source === 'ocr')) return null
  let provider: AiModelProvider
  try {
    provider = aiRows.provider()
  } catch {
    return null
  }
  const all = retry?.whole ?? doc.pages
  const { ext: everything, foreign } = lookAt(ctx.store, retry?.report ?? null, detailsOf(all, opts), new Set(doc.pages.map((p) => p.page)))
  const own = all.filter((p) => !foreign.has(p.page))
  const details = foreign.size && own.length ? ownFacts(everything, detailsOf(own, opts), foreign) : everything
  set(ctx, idx, { state: 'checking' })
  try {
    const identity = identityOf(ctx.store.getProfile(ctx.profileId), everything)
    const before = retry ? ctx.store.listReportResults(retry.report.id).filter((r) => r.page === null || !foreign.has(r.page)) : []
    const settled = { decimalComma: retry?.report.extract?.decimalComma ?? null, printedBefore: before.flatMap((r) => [r.reportedText, r.refText]) }
    const ext = await aiFirstReport(doc, details, opts, { provider, standIn: aiRows.standIn, identity, ...settled, foreign, onMiss }, own.length ? own : all)
    return ext ? { ...ext, aiFirst: true } : null
  } catch {
    return null // never fails the file: the OCR reading stands
  } finally {
    set(ctx, idx, { state: 'reading' })
  }
}

/**
 * N-020: rows HealthLine could not match for certain get the AI's suggestion (pre-selected on Review, Ali confirms),
 * or are kept as the lab's own test when the AI says no known test fits. AI off or failing: rows are unchanged.
 */
async function withTestSuggestions(ctx: Ctx, idx: number, ext: ExtractedReport, opts: ReadOpts, samples: ReportSamples | null): Promise<ExtractedReport> {
  const aiRows = ctx.deps.aiRows
  if (!aiRows) return ext
  const asked = ext.rows.map((r, i) => ({ r, i })).filter(({ r }) => r.current && r.testId === null && r.reportedName.trim() && askable(questionOf(r)))
  if (asked.length === 0) return ext
  let provider: AiModelProvider
  try {
    provider = aiRows.provider()
  } catch {
    return ext
  }
  set(ctx, idx, { state: 'checking' })
  try {
    const answers = await suggestTests(asked.map(({ r }) => ({ ...questionOf(r), specimen: r.specimen, report: samples })), opts.catalogue, provider, aiRows.standIn)
    if (!answers) return ext
    const rows = [...ext.rows]
    asked.forEach(({ r, i }, n) => {
      const a = answers[n]
      if (a === 'none') rows[i] = { ...r, ownTest: true }
      else if (a) {
        const name = opts.catalogue.find((t) => t.id === a)?.name ?? a
        rows[i] = { ...r, aiSuggested: a, candidates: [{ testId: a, name }, ...r.candidates.filter((c) => c.testId !== a)] }
      }
    })
    return { ...ext, rows }
  } finally {
    set(ctx, idx, { state: 'reading' })
  }
}

function questionOf(r: ExtractedRow): MatchQuestion {
  return { label: r.reportedName, unit: r.unit, section: r.section, candidates: r.candidates.map((c) => c.testId) }
}

// ---------------------------------------------------------------------------
// Pages of another person or another day in the same file (audit A9): their rows are kept and asked about, but nothing
// printed on them (fasting, decimals, samples, patient, number, dates) says anything about this report.
// ---------------------------------------------------------------------------

/**
 * A reading with the pages in it that are not this report's. On a report already in the records, a date read now that is
 * not the report's belongs to the pages read now that print none of their own beside a label.
 */
function lookAt(store: Store, report: StoredReport | null, read: ExtractedReport, fresh: Set<number>): { ext: ExtractedReport; foreign: Set<number> } {
  const days = daysOf(read.collected)
  const other = report?.status === 'confirmed' && days.length > 0 && !days.includes(report.collectedAt.slice(0, 10))
  const dated = read.pageCollected ?? []
  const late = other ? [...fresh].filter((page) => !dated.some((p) => p.page === page)).map((page) => ({ page, collected: read.collected! })) : []
  const ext = late.length ? { ...read, pageCollected: [...dated, ...late] } : read
  return { ext, foreign: foreignPages(store, report, ext) }
}

/** The pages printed for someone else, or for another collection day. `report`: the saved report, null on its first import. */
function foreignPages(store: Store, report: StoredReport | null, ext: ExtractedReport): Set<number> {
  const people = storedPagePatients(ext)
  const out = new Set<number>()
  if (report?.extract) {
    const extract = { ...report.extract, pagePatients: people, pageDates: storedPageDates(ext) }
    for (const page of pagesOfOtherDays(store, { ...report, extract }).keys()) out.add(page)
    const profile = report.status === 'confirmed' ? store.getProfile(report.profileId) : null
    if (profile) for (const p of otherPeople(profile, extract, otherProfiles(store, profile.id))) out.add(p.page)
  } else {
    const own = daysOf(ext.collected)
    for (const p of storedPageDates(ext)) if (own.length > 0 && p.days.length > 0 && !p.days.some((d) => own.includes(d))) out.add(p.page)
  }
  // Whose the report is: the patient known from its first reading, else the first one printed.
  const known = report?.extract?.printedPatient
  const main = known && (known.name || known.dateOfBirth)
    ? { name: known.name, days: (known.dobIso ? [known.dobIso] : known.dobCandidates).map((d) => d.slice(0, 10)) }
    : { name: ext.patient.name, days: daysOf(ext.patient.dateOfBirth) }
  for (const p of people) if (samePerson(p, main) === false) out.add(p.page)
  return out
}

/** A reading of every page with only what the report's own pages say about it (`own`: the reading of just those). */
function ownFacts(all: ExtractedReport, own: ExtractedReport, foreign: Set<number>): ExtractedReport {
  const used = new Set<ExtractedRow>()
  const rows = all.rows.map((r) => {
    if (r.box && foreign.has(r.box.page)) return r
    const m = own.rows.find((x) => !used.has(x) && x.current === r.current && x.box?.page === r.box?.page && x.reportedName === r.reportedName && x.reportedText === r.reportedText)
    if (!m) return r
    used.add(m)
    return { ...m, position: r.position }
  })
  return { ...own, kind: all.kind, pageCount: all.pageCount, layoutKey: own.layoutKey ?? all.layoutKey, comments: all.comments, pagePatients: all.pagePatients, pageCollected: all.pageCollected, noTable: all.noTable, rows }
}

/** buildReport, leaving out what the pages `look` finds are not the report's say about it. */
async function buildOwn(deps: ImportDeps, pages: PageReading[], opts: ReadOpts, look: (ext: ExtractedReport) => ReturnType<typeof lookAt>, second?: PageReading[]): Promise<{ ext: ExtractedReport; foreign: Set<number> }> {
  const { ext, foreign } = look(await buildReport(deps, pages, opts, second))
  const own = pages.filter((p) => !foreign.has(p.page))
  if (foreign.size === 0 || own.length === 0) return { ext, foreign }
  try {
    return { ext: ownFacts(ext, await buildReport(deps, own, opts, second?.filter((p) => !foreign.has(p.page))), foreign), foreign }
  } catch (err) {
    if (!(err instanceof ExtractError)) throw err
    // Only the other pages hold a table: the report's own ones still say what is printed above it.
    const { readReportDetails } = await import('../extract')
    return { ext: ownFacts(ext, readReportDetails(own), foreign), foreign }
  }
}

const textOf = (pages: PageReading[]): string => pages.flatMap((p) => toLines(p).map((l) => joinItems(l.items))).join('\n')

/** Keeps what each page prints (whose it is, its date), for the questions asked about its rows. True when that is new. */
function savePageFacts(store: Store, reportId: string, ext: ExtractedReport): boolean {
  const known = store.getReport(reportId)?.extract
  if (!known) return false
  const facts = { pagePatients: ext.pagePatients ? storedPagePatients(ext) : known.pagePatients, pageDates: ext.pageCollected ? storedPageDates(ext) : known.pageDates }
  if (JSON.stringify([facts.pagePatients, facts.pageDates]) === JSON.stringify([known.pagePatients, known.pageDates])) return false
  store.updateReportHeader(reportId, { extract: { ...known, ...(facts.pagePatients ? { pagePatients: facts.pagePatients } : {}), ...(facts.pageDates ? { pageDates: facts.pageDates } : {}) } })
  return true
}

/** Re-reads only the failed pages of a saved report and adds their rows to the same pending report. */
async function retryPages(ctx: Ctx, f: BatchFileRow, reportId: string, bytes: Uint8Array): Promise<ImportOutcome> {
  const { store } = ctx
  const want = [...f.failedPages]
  set(ctx, f.idx, { state: 'reading', pagesDone: 0, pageCount: want.length, message: null })
  const readDocument = await loadReadDocument(ctx.deps)
  const doc = await readDocument(bytes.slice(), (f.mime ?? 'application/pdf') as DocMime, {
    pages: want,
    onPage: (done, total) => set(ctx, f.idx, { pagesDone: done, pageCount: total })
  })
  const still = retryablePages(doc)
  if (doc.pages.length === 0) return finishImported(ctx, f.idx, f.fileName, reportId, doc.failedPages.length ? still : want, false)

  const opts: ReadOpts = { catalogue: store.listTests(), labAliases: store.listLabAliases() }
  const fresh = new Set(doc.pages.map((p) => p.page))
  const pageReadings = ctx.deps.pageReadings ?? (await import('./pages')).pageReadings
  // The whole report is read again so headers and columns found on other pages still apply; only the new pages' rows are added.
  const all = [...pageReadings(store, reportId).filter((p) => !fresh.has(p.page)), ...doc.pages].sort((a, b) => a.page - b.page)
  const savePages = ctx.deps.savePages ?? (await import('./pages')).savePages
  // The report as it is now, after the pages were read: it can have been replaced or discarded meanwhile (audit A9).
  const report = store.getReport(reportId)
  if (!report) throw new Error('That report is no longer in HealthLine.')
  if (report.status === 'superseded') return finishImported(ctx, f.idx, f.fileName, reportId, [], false)
  // What the pages read now say about the report itself: only when one of them is its own.
  const learn = (ext: ExtractedReport, foreign: Set<number>, merge: () => void, sections?: Map<string, string | null>): void => {
    const ownText = textOf(all.filter((p) => !foreign.has(p.page)))
    const news = [...fresh].some((n) => !foreign.has(n))
    const changed = savePageFacts(store, reportId, ext)
    if (news) {
      rematchSamples(store, reportId, ownText, sections)
      rereadDecimals(store, reportId, ext, foreign)
    }
    merge()
    if (news) {
      store.fillFasting(reportId, ext.fasting)
      mergeHeader(store, ctx.profileId, reportId, ext, changed)
    }
    recheckPageDates(store, reportId) // the date may be settled now
    refreshNote(store, store.getReport(reportId)!)
  }
  if (report.extract?.aiFirst) {
    // A report read by the AI: its missing pages are read the same way; their rows go after the rows already here.
    const read = await readWithAi(ctx, f.idx, doc, opts, undefined, { whole: all, report })
    if (read) {
      const { ext: aiExt, foreign } = lookAt(store, report, read, fresh)
      store.transaction(() => {
        const tail = store.listReportResults(reportId).reduce((m, r) => Math.max(m, r.position + 1), 0)
        const late = aiExt.rows.filter((r) => r.current).map((r, i) => ({ ...r, position: tail + i }))
        learn(aiExt, foreign, () => {
          addRows(store, reportId, withPageChecks(store, reportId, late), report.fasting ?? aiExt.fasting)
          savePages(store, reportId, { ...doc, pageCount: report.pages })
          setLinesUnchecked(store, reportId, true, fresh)
          // With the rows, so a stop right after never reads these pages (and adds their rows) a second time.
          store.updateBatchFile(ctx.batchId, f.idx, { failedPages: still })
        })
      })
      refreshUnread(store, reportId, aiExt, fresh) // A6: printed lines no AI row covers, on the pages read now too
      autoAdd(store, reportId, still)
      return finishImported(ctx, f.idx, f.fileName, reportId, still, false)
    }
  }
  let ext: ExtractedReport
  let foreign: Set<number>
  try {
    ;({ ext, foreign } = await buildOwn(ctx.deps, all, opts, (x) => lookAt(store, report, x, fresh)))
  } catch (err) {
    // Still no results table (as readAndSave): keep the pages read now, and offer their lines holding a number to
    // add or dismiss, so Retry does not fail the same way again.
    if (!(err instanceof ExtractError) || err.kind !== 'failed') throw err
    const { readReportDetails } = await import('../extract')
    const { ext: bare, foreign: others } = lookAt(store, report, readReportDetails(all), fresh)
    const own = all.filter((p) => !others.has(p.page))
    const facts = others.size && own.length ? ownFacts(bare, readReportDetails(own), others) : bare
    store.transaction(() => {
      learn(facts, others, () => {
        savePages(store, reportId, { ...doc, pageCount: report.pages })
        setLinesUnchecked(store, reportId, true, fresh)
        store.updateBatchFile(ctx.batchId, f.idx, { failedPages: still })
      })
    })
    refreshUnread(store, reportId, null, fresh)
    return finishImported(ctx, f.idx, f.fileName, reportId, still, doc.pages.some((p) => p.source === 'ocr'))
  }
  const current = ext.rows.filter((r) => r.current)
  store.transaction(() => {
    // Saved rows take the positions of the whole-report reading, so new rows sit in page order and the AI check
    // (which matches rows by position) lines up. Rows the reading no longer has (e.g. added by the AI) go last.
    const used = new Set<ExtractedRow>()
    let tail = current.reduce((m, r) => Math.max(m, r.position + 1), 0)
    const sections = new Map<string, string | null>()
    for (const r of store.listReportResults(reportId)) {
      const m = current.find(
        (x) => !used.has(x) && x.box !== null && !fresh.has(x.box.page) && x.box.page === r.page && x.reportedName === r.reportedName && x.reportedText === r.reportedText
      )
      if (m) {
        used.add(m)
        sections.set(r.id, m.section)
      }
      const position = m ? m.position : tail++
      if (position !== r.position) store.setResultPosition(r.id, position)
    }
    const late = current.filter((r) => r.box !== null && fresh.has(r.box.page))
    learn(
      ext,
      foreign,
      () => {
        addRows(store, reportId, withPageChecks(store, reportId, late), report.fasting ?? ext.fasting)
        savePages(store, reportId, { ...doc, pageCount: report.pages })
        setLinesUnchecked(store, reportId, true, fresh)
        store.updateBatchFile(ctx.batchId, f.idx, { failedPages: still })
      },
      sections
    )
  })
  refreshUnread(store, reportId, ext, fresh) // N-014
  return finishImported(ctx, f.idx, f.fileName, reportId, still, doc.pages.some((p) => p.source === 'ocr'))
}

const daysOf = (d: PrintedDate | null | undefined): string[] => (d ? (d.iso ? [d.iso] : d.candidates) : []).map((x) => x.slice(0, 10))

/**
 * Asks about each row of a page that is another day's or (on a report already in the records) another person's: the
 * shared questions of services/review.ts pageQuestions, from the page facts stored with the report.
 */
function withPageChecks(store: Store, reportId: string, rows: ExtractedRow[]): ExtractedRow[] {
  const report = store.getReport(reportId)
  if (!report) return rows
  const questions = pageQuestions(store, report)
  return rows.map((r) => {
    const issues = questions(r.box?.page)
    return issues.length ? { ...r, issues: [...r.issues, ...issues] } : r
  })
}

/**
 * A recovered page can show how the report writes decimals. Rows saved before it whose number then means something else
 * ("1,250" was read as 1250) are read again and asked about, also when they were already accepted or added. Numbers and
 * ranges Ali typed himself are left alone (audit A5). A page that writes them the other way than the report was read
 * leaves it without one style: numbers that can be read both ways keep their value and wait for Ali.
 */
function rereadDecimals(store: Store, reportId: string, ext: ExtractedReport, foreign: Set<number>): void {
  const extract = store.getReport(reportId)?.extract
  const was = extract?.decimalComma ?? null
  const saved = store.listReportResults(reportId).filter((r) => r.page === null || !foreign.has(r.page))
  const seen = decimalEvidence([...ext.rows.filter((r) => !r.box || !foreign.has(r.box.page)), ...saved].flatMap((r) => [r.reportedText, r.refText]))
  const both = was !== null && (was ? seen.point : seen.comma)
  const decimalComma = both ? null : (was ?? ext.decimalComma ?? null)
  if (!extract || decimalComma === was) return
  store.updateReportHeader(reportId, { extract: { ...extract, decimalComma } })
  const corrected = store.correctedFields(reportId)
  if (both) {
    for (const r of saved) {
      const typed = corrected.get(r.id) ?? new Set<string>()
      const value = r.value !== null && !typed.has('value') && unclearPrintedNumber(r.reportedText, null)
      if (!value && (typed.has('refText') || !unclearPrintedNumber(r.refText, null))) continue
      const readings = [false, true].map((c) => parseNumber(r.reportedText, { decimalComma: c })?.value)
      const message = value
        ? `Another page writes decimals the other way, so "${r.reportedText}" can be ${Math.max(...readings.map(Number))} or ${Math.min(...readings.map(Number))}. Check it against the page.`
        : `Another page writes decimals the other way, so the range "${r.refText}" can be read as thousands or as decimals. Check it against the page.`
      store.rereadNumbers(
        r.id,
        { value: r.value, comparator: r.comparator, valueDecimals: r.valueDecimals, refLow: r.refLow, refHigh: r.refHigh },
        { field: value ? 'value' : 'ref', kind: 'missing_decimal', severity: 'meaning', message }
      )
    }
    return
  }
  if (decimalComma === null) return
  for (const r of saved) {
    const typed = corrected.get(r.id) ?? new Set<string>()
    const before = parseNumber(r.reportedText, { decimalComma: was })
    const after = parseNumber(r.reportedText, { decimalComma })
    const value = r.value !== null && !typed.has('value') && before?.value === r.value && after !== null && after.value !== r.value ? after : null
    const [low, high] = [parseRange(r.refText ?? '', { decimalComma: was }), parseRange(r.refText ?? '', { decimalComma })]
    const ref = !typed.has('refText') && low && high && low.low === r.refLow && low.high === r.refHigh && (high.low !== r.refLow || high.high !== r.refHigh) ? high : null
    if (!value && !ref) continue
    const message = value
      ? `Another page shows this report writes decimals with a ${decimalComma ? 'comma' : 'point'}, so "${r.reportedText}" is now read as ${value.value}, not ${r.value}. Check it against the page.`
      : `Another page shows this report writes decimals with a ${decimalComma ? 'comma' : 'point'}, so the range "${r.refText}" is now read differently. Check it against the page.`
    store.rereadNumbers(
      r.id,
      { value: value ? value.value : r.value, comparator: r.comparator, valueDecimals: value ? value.decimals : r.valueDecimals, refLow: ref ? ref.low : r.refLow, refHigh: ref ? ref.high : r.refHigh },
      { field: value ? 'value' : 'ref', kind: 'missing_decimal', severity: 'meaning', message }
    )
  }
}

/**
 * A header page recovered by Retry: report facts the first reading lacked (patient, lab, accession, dates) are
 * filled in, so the patient check, the amendment link and the date questions use them. Known facts are kept.
 * On a report already in the records its date and patient are settled; what a page can still show is that it is another
 * version of a report here (audit A10). `ext` holds only what the report's own pages say (ownFacts); `changed`: something
 * else about the report became known with it.
 */
function mergeHeader(store: Store, profileId: string, reportId: string, ext: ExtractedReport, changed: boolean): void {
  const report = store.getReport(reportId)
  if (!report || report.status === 'superseded') return
  const added = report.status === 'confirmed'
  const patch: Parameters<Store['updateReportHeader']>[1] = {}
  const known = report.extract
  if (known) {
    const p = known.printedPatient
    const dob = ext.patient.dateOfBirth
    const printedPatient = {
      name: p.name ?? ext.patient.name,
      dateOfBirth: p.dateOfBirth ?? dob?.printed ?? null,
      dobIso: p.dateOfBirth ? p.dobIso : (dob?.iso ?? null),
      dobCandidates: p.dateOfBirth ? p.dobCandidates : (dob?.candidates ?? []),
      sex: p.sex ?? ext.patient.sex
    }
    if (JSON.stringify(printedPatient) !== JSON.stringify(p) || (known.amended !== true && ext.amended)) {
      patch.extract = { ...known, printedPatient, amended: known.amended || ext.amended }
    }
  }
  const labUnknown = !report.labName || report.labName === 'Unknown lab'
  if (labUnknown && ext.labName?.trim()) patch.labName = ext.labName.trim()
  if (!report.labLocation && ext.labLocation) patch.labLocation = ext.labLocation
  if (!report.accession && ext.accession) patch.accession = ext.accession
  if (!report.layoutKey && ext.layoutKey) patch.layoutKey = ext.layoutKey
  const layout = (report.layoutKey ?? ext.layoutKey) ? store.getLabLayout((report.layoutKey ?? ext.layoutKey)!) : null
  // Open date questions read again: settled when the recovered page prints the date clearly.
  const questions = store.listDateQuestions(reportId)
  for (const field of ['collectedAt', 'reportDate'] as const) {
    const q = questions.find((x) => x.field === field)
    const pd = field === 'collectedAt' ? ext.collected : ext.reported
    if (!pd) continue
    if (field === 'reportDate' && !q && report.reportDate) continue
    if (q?.answer) continue
    if (field === 'collectedAt' && (!q || added)) continue // already read from the first reading, or settled
    const r = resolveDate(pd, field, layout)
    if (r.iso) {
      if (q) store.deleteDateQuestion(reportId, field)
      if (field === 'collectedAt') patch.collectedAt = r.iso
      else patch.reportDate = r.iso
    } else if (!added && r.question && (!q || q.options.length === 0)) {
      store.saveDateQuestion(reportId, r.question)
      if (field === 'collectedAt' && r.question.options[0]) patch.collectedAt = r.question.options[0].iso
    }
  }
  if (Object.keys(patch).length === 0 && !changed) return
  // What is known now may show that this is an amendment, or the original of one (audit A10): the number, the
  // "amended" mark, the lab or the date can each come from the recovered page. Planned as the import would have.
  const accession = report.accession ?? patch.accession ?? null
  const plan =
    accession && !report.supersedesReportId && !store.amendmentFamily(reportId).some((id) => id !== reportId)
      ? planAmendment(store, profileId, { ...ext, accession, labName: patch.labName ?? report.labName, collected: settledDay(store, reportId, patch.collectedAt ?? report.collectedAt) ?? ext.collected, amended: patch.extract?.amended ?? known?.amended ?? ext.amended }, reportId)
      : null
  if (plan && known) {
    const asked = known.amendQuestion
    const ask = plan.askAboutId && asked?.reportId !== plan.askAboutId ? { reportId: plan.askAboutId } : plan.askAboutId ? asked : null
    if (ask || asked) patch.extract = { ...(patch.extract ?? known), amendQuestion: ask }
  }
  store.updateReportHeader(reportId, patch)
  if (plan) {
    if (plan.supersedesReportId) store.setSupersedes(reportId, plan.supersedesReportId)
    applyAmendLink(store, plan, reportId)
    if (added) store.settleAmendment(reportId)
    else if (plan.storeSuperseded) store.supersede(reportId)
  }
}

/** The report's collection day once nothing about it is open any more, as a printed date; else null. */
function settledDay(store: Store, reportId: string, collectedAt: string): PrintedDate | null {
  if (store.listDateQuestions(reportId).some((q) => q.field === 'collectedAt' && !q.answer)) return null
  return { printed: collectedAt, iso: collectedAt, candidates: [] }
}

async function finishImported(ctx: Ctx, idx: number, fileName: string, reportId: string, failedPages: number[], ocr: boolean): Promise<ImportOutcome> {
  if (ocr && ctx.deps.aiCheck) {
    set(ctx, idx, { state: 'checking', reportId, failedPages })
    try {
      await ctx.deps.aiCheck(ctx.store, reportId)
    } catch {
      // The AI check records its own state; Review offers "Check with AI" when it did not run.
    }
  }
  const message = failedPages.length ? `${pagesText(failedPages)} Retry reads ${failedPages.length === 1 ? 'it' : 'them'} again.` : null
  set(ctx, idx, { state: 'done', reportId, failedPages, message, retryable: failedPages.length > 0 })
  return importedOutcome(ctx, fileName, reportId, failedPages)
}

function importedOutcome(ctx: Ctx, fileName: string, reportId: string, failedPages: number[]): ImportOutcome {
  const results = ctx.store.listReportResults(reportId)
  const added = ctx.store.getReport(reportId)?.status === 'confirmed' ? results.filter((r) => r.status === 'confirmed').length : 0
  // Rows still waiting for Ali: with an issue, among those not added (rows accepted automatically need no click).
  const needsReview = results.filter((r) => r.status !== 'confirmed' && !r.accepted && (r.review?.issues.length ?? 0) > 0).length
  return { kind: 'imported', fileName, reportId, rows: results.length, needsReview, ...(added ? { added } : {}), ...(failedPages.length ? { failedPages } : {}) }
}

/** The patient each page prints, as stored: the birth date as printed and the days it can mean. */
function storedPagePatients(ext: ExtractedReport): NonNullable<ReportExtract['pagePatients']> {
  return (ext.pagePatients ?? []).map((p) => ({
    page: p.page,
    name: p.name,
    dateOfBirth: p.dateOfBirth?.printed ?? null,
    days: [...new Set((p.dateOfBirth?.iso ? [p.dateOfBirth.iso] : (p.dateOfBirth?.candidates ?? [])).map((d) => d.slice(0, 10)))]
  }))
}

const SOURCE_KIND: Record<ExtractedReport['kind'], SourceKind> = { 'text-pdf': 'pdf', 'scan-pdf': 'scan', 'mixed-pdf': 'scan', photo: 'photo' }

function saveReport(
  store: Store,
  profileId: string,
  fileName: string,
  size: number,
  hash: string,
  storedPath: string,
  ext: ExtractedReport,
  mime: string
): ImportOutcome {
  const sourceFileId = store.addSourceFile({ profileId, sha256: hash, storedPath, mime, originalName: fileName, sizeBytes: size })
  const layout = ext.layoutKey ? store.getLabLayout(ext.layoutKey) : null

  const collected = resolveDate(ext.collected, 'collectedAt', layout)
  const reported = resolveDate(ext.reported, 'reportDate', layout)
  const questions: DateQuestion[] = []
  const collectedAt = collected.iso
  if (collected.question) questions.push(collected.question)
  if (reported.question) questions.push(reported.question)
  if (!collectedAt && !collected.question) {
    // No collection date printed: ask, offering the report date first (A19); never use it silently.
    const day = reported.iso?.slice(0, 10)
    questions.unshift({ field: 'collectedAt', printed: ext.collected?.printed ?? '', options: day ? [{ iso: day, label: dateLabel(day) }] : [], answer: null })
  }
  // Placeholder until the question is answered; confirming is blocked until then.
  const provisional = collectedAt ?? questions.find((q) => q.field === 'collectedAt')?.options[0]?.iso ?? localToday()

  const extractInfo: ReportExtract = {
    language: ext.language,
    printedPatient: {
      name: ext.patient.name,
      dateOfBirth: ext.patient.dateOfBirth?.printed ?? null,
      dobIso: ext.patient.dateOfBirth?.iso ?? null,
      dobCandidates: ext.patient.dateOfBirth?.candidates ?? [],
      sex: ext.patient.sex
    },
    pagePatients: storedPagePatients(ext),
    pageDates: storedPageDates(ext),
    comments: ext.comments,
    amended: ext.amended,
    decimalComma: ext.decimalComma ?? null,
    ...(ext.noTable ? { noTable: true } : {}),
    ...(ext.aiFirst ? { aiFirst: true } : {}),
    previousRows: ext.rows
      .filter((r) => !r.current)
      .map((r) => ({ reportedName: r.reportedName, reportedText: r.reportedText, unit: r.unit, testId: r.testId }))
  }

  // An amended report replaces the earlier one when confirmed; an original whose amendment is already here is stored replaced.
  // The date as settled just above (the lab's remembered format can tell 4 November from 11 April).
  const amend = planAmendment(store, profileId, { ...ext, collected: collectedAt ? { iso: collectedAt, candidates: [] } : ext.collected })
  if (amend.askAboutId) extractInfo.amendQuestion = { reportId: amend.askAboutId }

  // N-020: the lab is filed under the name Ali gave it (or a known lab with the same spelling); a close spelling of a
  // known lab is asked about once.
  const printedLab = ext.labName?.replace(/\s+/g, ' ').trim() || null
  const labName = printedLab ? store.labFor(printedLab) : 'Unknown lab'
  const known = store.listLabNames()
  const sameAs = printedLab && !known.includes(labName) ? closeLab(labName, known, (a, b) => store.labsDistinct(a, b)) : null
  if (printedLab && printedLab !== labName) extractInfo.printedLabName = printedLab
  if (sameAs) extractInfo.labQuestion = { sameAs }

  const reportId = store.createReport({
    profileId,
    sourceFileId,
    labName,
    labLocation: ext.labLocation,
    collectedAt: provisional,
    reportDate: reported.iso,
    fasting: ext.fasting,
    pages: Math.max(1, ext.pageCount || 1),
    status: amend.storeSuperseded ? 'superseded' : 'pending_review',
    supersedesReportId: amend.supersedesReportId,
    accession: ext.accession,
    sourceKind: SOURCE_KIND[ext.kind] ?? 'pdf',
    layoutKey: ext.layoutKey,
    extract: extractInfo
  })
  applyAmendLink(store, amend, reportId)
  for (const q of questions) store.saveDateQuestion(reportId, q)

  const { rows, needsReview } = addRows(store, reportId, withPageChecks(store, reportId, ext.rows), ext.fasting)

  if (!amend.storeSuperseded) store.setPendingNote(reportId, pendingNote(store, profileId, reportId, questions.length, needsReview, amend.supersedesReportId !== null))
  return { kind: 'imported', fileName, reportId, rows, needsReview }
}

/** Adds a reading's current rows to a report as pending results, at the positions the reader gave them. */
function addRows(store: Store, reportId: string, rows: ExtractedRow[], fasting: boolean | null): { rows: number; needsReview: number } {
  let needsReview = 0
  let count = 0
  for (const row of rows) {
    if (!row.current) continue // a Previous-column value never becomes a result
    const unit = storedUnit(row.unit)
    // N-020: a name no catalogue test fits is the lab's own test, added like any other; an AI suggestion is
    // pre-selected and waits for Ali's one click.
    let testId = row.testId
    // A name with no letter or digit to go by ("?") stays without a test and is asked about on Review (audit A12).
    if (!testId && normalizeLabel(row.reportedName) && (row.ownTest || (row.candidates ?? []).length === 0))
      testId = store.ensureOwnTest(row.reportedName, row.unit, row.value === null && row.qualitative !== null ? 'qualitative' : 'quantitative')
    if (!testId && row.aiSuggested) testId = row.aiSuggested
    const issues = rowIssues({ ...row, testId, issues: row.aiSuggested && !row.testId ? [...row.issues.filter((i) => i.kind !== 'unknown_test'), suggestedIssue(row)] : row.issues })
    if (issues.length > 0) needsReview++
    count++
    const resultId = store.addResult({
      reportId,
      testId,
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
      specimen: row.specimen ?? null,
      method: row.method ?? null,
      fasting,
      status: 'pending',
      page: row.box?.page ?? null,
      bbox: row.box ? { x: row.box.x, y: row.box.y, w: row.box.w, h: row.box.h } : null,
      valueDecimals: row.decimals,
      review: {
        section: row.section,
        labelAlt: row.labelAlt,
        printedUnit: row.unit,
        printedRef: row.refPrinted ?? row.refText,
        printedFlag: row.labFlag,
        issues,
        fieldBoxes: row.fieldBoxes ?? {},
        candidates: row.candidates ?? [],
        ...(row.aiSuggested && !row.testId ? { aiSuggested: row.aiSuggested } : {}),
        box: row.box
      }
    })
    // Rows read from a picture are marked read once from the moment they are saved, until the AI check settles them.
    if (row.readBy && row.readBy.length > 0 && !row.readBy.includes('text')) {
      store.setResultReading(resultId, {
        readBy: row.readBy,
        readOnce: row.readBy.length === 1 && row.readBy[0] === 'ocr',
        otherReading: row.otherReading ?? null,
        confidence: row.confidence ?? null
      })
    }
  }
  return { rows: count, needsReview }
}

/** The check on a row whose test the AI suggested: Ali accepts it, or chooses another test. */
export function suggestedIssue(row: Pick<ExtractedRow, 'candidates'>): ReviewIssue {
  const name = row.candidates[0]?.name ?? 'a known test'
  return { field: 'test', kind: 'unknown_test', severity: 'check', message: `Probably ${name} (suggested by AI). Accept it, or choose another test.` }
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

/** Same test, same collection day and same value as a confirmed result (services/duplicates.ts). Never merged; only noted for review. */
function possibleDuplicate(store: Store, profileId: string, reportId: string): boolean {
  return findDuplicates(store, profileId, reportId).length > 0
}
