// AI-first reading of scans and photos (N-018). The AI vision model reads every scanned or photographed page's
// results table as rows (ai/vision-rows.ts); local OCR, already run by readDocument, stays silent: it supplies the
// report details (lab, patient, dates), the lines blanked before a page is sent, and a loose check of each row's
// value and unit (ai/ocr-check.ts). Printed-text pages of a mixed PDF keep the exact PDF text reader.
// Returns null whenever the AI reading cannot be used (no key, offline, a bad answer, no rows): the import then
// falls back to the OCR reading as before. Never a partial reading of a document.
import { DATE_PATTERN, decimalEvidence, parseDate, styleOfEvidence } from '../../core/parse'
import { localToday } from '../../core/days'
import { normaliseUnit } from '../../core/units'
import { ocrCheck } from '../ai/ocr-check'
import type { AiModelProvider } from '../ai/types'
import { VisionError, type PatientIdentity } from '../ai/vision'
import { rowsToExtracted, visionReadRows, type VisionDetails, type VisionRow } from '../ai/vision-rows'
import { checkReadRows, dedupeIssues, fastingNoteOf, matchBySample, readReport, readReportDetails, unclearNumberIssues } from '../extract'
import { reportSamplesOf } from '../../core/sample'
import { readRowDetails } from '../extract/row-details'
import type { PageReading } from '../extract/page'
import type { ReadDocumentResult } from '../extract/scan'
import { ExtractError, type ExtractedReport, type ExtractedRow, type PrintedDate } from '../extract/types'
import type { ReviewIssue, TestDef } from '../../shared/types'

type ReadOpts = { catalogue: TestDef[]; labAliases?: { text: string; testId: string; labName: string }[] }

export interface AiReadOptions {
  provider: AiModelProvider
  /** Everything known about who the report is for, so lines printing it are blanked before a page is sent. */
  identity: PatientIdentity
  standIn?: boolean
  /** How this report writes decimals, when an earlier reading of it settled that (Retry). */
  decimalComma?: boolean | null
  /** Numbers and ranges printed in the rows that reading saved: they count beside the pages read now. */
  printedBefore?: (string | null)[]
  /** Pages of another person or another day in the file: their rows are read, but they say nothing about this report. */
  foreign?: Set<number>
  signal?: AbortSignal
  /**
   * Called when the model was asked at least once (so the reading was paid for) and the reading still cannot be
   * used: import then records the AI check as failed instead of paying for a second AI pass (audit A17).
   */
  onMiss?: (miss: AiFirstMiss) => void
}

/** Why a paid AI-first reading could not be used, as the AI check state Review shows. */
export interface AiFirstMiss {
  state: 'failed' | 'not_run'
  message: string
}

export const AI_FIRST_MESSAGES = {
  failed: 'The AI reading could not finish, so the rows were read once. You can check them with AI.',
  noRows: 'The AI reading found no results on these pages, so the rows were read once. You can check them with AI.'
} as const

/** The OCR check's doubt as a plain review issue (OCR is never named to Ali). */
export const OCR_CHECK_MESSAGES = {
  value: 'A second look at the page did not find this exact value on this line; check it against the page.',
  unit: 'A second look at the page did not find this unit on this line; check it against the page.'
} as const

/** The report details the OCR reading gives (with its table bound when it finds one), without its rows. */
export function detailsOf(pages: PageReading[], opts: ReadOpts): ExtractedReport {
  try {
    return readReport(pages, opts)
  } catch (err) {
    if (!(err instanceof ExtractError)) throw err
    return readReportDetails(pages)
  }
}

/** The identity to blank: the profile, and whatever the OCR reading found printed as the patient. */
export function identityOf(profile: { name: string; dateOfBirth: string } | null, details: ExtractedReport): PatientIdentity {
  const others = details.pagePatients ?? [] // a file can hold someone else's page too
  const dobs = [details.patient.dateOfBirth, ...others.map((p) => p.dateOfBirth)]
  return {
    names: [profile?.name, details.patient.name, ...others.map((p) => p.name)].filter((n): n is string => !!n),
    birthDates: [profile?.dateOfBirth, ...dobs.flatMap((d) => [d?.iso, ...(d?.candidates ?? [])])].filter((n): n is string => !!n)
  }
}

/**
 * Reads a document's OCR pages with the AI rows reading. `details` is the OCR reading's report (detailsOf).
 * Null: the AI reading could not be used, so the caller keeps the OCR path.
 * `whole` is every page of the report when `doc` holds only some of them (Retry): the title, the fasting note and the
 * other facts printed on the first page apply to the later ones too. Pages in `ai.foreign` are not in `whole`.
 */
export async function aiFirstReport(doc: ReadDocumentResult, ocrDetails: ExtractedReport, opts: ReadOpts, ai: AiReadOptions, whole: PageReading[] = doc.pages): Promise<ExtractedReport | null> {
  const ocrPages = doc.pages.filter((p) => p.source === 'ocr')
  if (ocrPages.length === 0) return null
  let details = ocrDetails
  if (!ai.standIn) {
    const st = await ai.provider.status().catch(() => null)
    if (!st || st.state !== 'ready') return null
  }
  // Whether the model was asked (paid for): a reading that then cannot be used is reported once through onMiss.
  let asked = false
  const provider: AiModelProvider = {
    kind: ai.provider.kind,
    model: ai.provider.model,
    status: () => ai.provider.status(),
    generate: (req) => {
      asked = true
      return ai.provider.generate(req)
    }
  }
  const miss = (m: AiFirstMiss): null => {
    if (asked) ai.onMiss?.(m)
    return null
  }
  const read: { page: PageReading; rows: VisionRow[]; details: VisionDetails }[] = []
  for (const p of ocrPages) {
    const png = doc.images.get(p.page)
    if (!png) return miss({ state: 'failed', message: AI_FIRST_MESSAGES.failed })
    try {
      const r = await visionReadRows(png, p, { provider, standIn: ai.standIn, identity: ai.identity, signal: ai.signal })
      read.push({ page: p, rows: r.rows, details: r.details })
    } catch (err) {
      const st = err instanceof VisionError ? err.status : null
      miss(st && st.state !== 'ready' ? { state: st.state === 'off' ? 'not_run' : 'failed', message: st.message } : { state: 'failed', message: AI_FIRST_MESSAGES.failed })
      if (err instanceof VisionError) return null
      throw err
    }
  }
  if (!read.some((r) => r.rows.some((x) => x.column === 'current'))) return miss({ state: 'failed', message: AI_FIRST_MESSAGES.noRows })

  // The report details the model read (first page that prints each), settled against the OCR reading's.
  const own = read.filter((r) => !ai.foreign?.has(r.page.page))
  const first = (k: keyof VisionDetails) => own.map((r) => r.details[k]).find((v) => !!v) ?? null
  const dateCtx: MergeContext = {
    // Page 1 printed as text (a mixed PDF): its details are exact and kept; the model only fills gaps.
    exact: whole.find((p) => p.page === 1)?.source === 'text',
    previousDates: read.flatMap((r) => r.rows.map((x) => x.previousDate).filter((d): d is string => !!d)),
    birthDates: ai.identity.birthDates,
    ambiguousOnPage: ambiguousDatesOn(whole),
    today: localToday()
  }
  const merged = mergeDetails(details, { labName: first('labName'), collected: first('collected'), reported: first('reported') }, dateCtx)
  details = { ...details, ...merged }
  // A collection date only the model could read on a page still says whose day that page is (audit A9).
  const dated = details.pageCollected ?? []
  const late = read.flatMap(({ page, details: d }) => {
    const collected = dated.some((x) => x.page === page.page) ? null : aiPrintedDate(d.collected, dateCtx)
    return collected ? [{ page: page.page, collected }] : []
  })
  if (late.length) details = { ...details, pageCollected: [...dated, ...late].sort((a, b) => a.page - b.page) }

  const allText = whole.map((p) => p.items.map((i) => i.str).join(' ')).join('\n')
  const fasting = details.fasting ?? fastingNoteOf(allText)
  const samples = reportSamplesOf(allText)
  const rows: ExtractedRow[] = []
  // One decimal style for the whole report, never page by page (audit A5): what an earlier reading of it settled and
  // every AI row and printed-text row together. Both styles printed: it has none, and unclear numbers are asked about. No
  // sign: the OCR reading's.
  const textPages = new Set(doc.pages.filter((p) => p.source === 'text').map((p) => p.page))
  const textRows = details.rows.filter((r) => r.box && textPages.has(r.box.page))
  const ownText = textRows.filter((r) => !ai.foreign?.has(r.box!.page)).flatMap((r) => [r.reportedText, r.refText])
  const seen = decimalEvidence([...(ai.printedBefore ?? []), ...ownText, ...own.flatMap((r) => r.rows.flatMap((x) => [x.value, x.reference]))])
  const shown = { comma: seen.comma || ai.decimalComma === true, point: seen.point || ai.decimalComma === false }
  const decimalComma = shown.comma || shown.point ? styleOfEvidence(shown) : (details.decimalComma ?? null)
  // Printed-text pages (a mixed PDF): the PDF text reader's own rows, exact. They were read with the style the OCR reading
  // found: when that turns out otherwise, their numbers that can be read two ways are asked about too.
  const sameStyle = decimalComma === (details.decimalComma ?? null)
  rows.push(...(sameStyle ? textRows : textRows.map((r) => ({ ...r, issues: dedupeIssues([...r.issues, ...unclearNumberIssues(r, null)]).sort(bySeverity) }))))
  for (const { page, rows: vrows } of read) {
    const extracted = checkReadRows(rowsToExtracted(vrows, page.page, decimalComma), opts, { labName: details.labName, fasting, decimalComma, report: samples })
    extracted.forEach((row, i) => {
      if (!row.current) {
        rows.push(row)
        return
      }
      rows.push({ ...row, issues: [...row.issues, ...ocrIssues(vrows[i], page, decimalComma)].sort(bySeverity) })
    })
  }
  rows.sort((a, b) => (a.box?.page ?? 0) - (b.box?.page ?? 0))
  readRowDetails(ai.foreign?.size ? [...whole, ...doc.pages.filter((p) => ai.foreign!.has(p.page))] : whole, rows, opts.catalogue)
  matchBySample(rows, opts, { labName: details.labName, fasting, report: samples })
  rows.forEach((r, i) => (r.position = i))
  return {
    ...details,
    kind: doc.kind,
    pageCount: doc.pageCount,
    layoutKey: details.layoutKey ?? `${(details.labName ?? 'unknown lab').toLowerCase()}|ai`,
    fasting,
    decimalComma,
    rows,
    noTable: undefined
  }
}

/** The silent OCR check of one current row (loose rule): a doubt becomes a check on Review, never an auto-add. */
function ocrIssues(row: VisionRow, page: PageReading, decimalComma: boolean | null): ReviewIssue[] {
  const c = ocrCheck(row, page, { decimalComma })
  if (!c.loose) return []
  const out: ReviewIssue[] = []
  const ofUnit = (w: string): boolean => /^(?:loose: )?unit\b/.test(w)
  const unitDoubt = c.why.some(ofUnit)
  const valueDoubt = c.why.some((w) => !ofUnit(w))
  if (valueDoubt) out.push({ field: 'value', kind: 'low_confidence', severity: 'check', message: OCR_CHECK_MESSAGES.value })
  // A unit HealthLine does not know is already a check of its own.
  if (unitDoubt && (!row.unit || normaliseUnit(row.unit) !== null)) out.push({ field: 'unit', kind: 'low_confidence', severity: 'check', message: OCR_CHECK_MESSAGES.unit })
  return out
}

function bySeverity(a: ReviewIssue, b: ReviewIssue): number {
  return a.severity === b.severity ? 0 : a.severity === 'meaning' ? -1 : 1
}

// ---------------------------------------------------------------------------
// Report details: the OCR reading's and the model's, settled by HealthLine's own date parser. The model only copies
// printed text; it never decides a date. An ambiguous date stays ambiguous (asked, or settled by the lab's
// remembered format); two readers that disagree always ask.

export interface MergeContext {
  /** The OCR details came from printed PDF text (exact): the model only fills what is missing. */
  exact: boolean
  /** Dates printed over earlier-results columns: never this report's date. */
  previousDates: string[]
  /** The patient's birth dates (ISO): never this report's date. */
  birthDates: string[]
  /** Ambiguous dates OCR sees anywhere on the pages ("03/09/2025"): a clear-looking copy of one stays ambiguous. */
  ambiguousOnPage: PrintedDate[]
  /** yyyy-mm-dd; a report date after tomorrow is not believed. */
  today: string
}

/** Every ambiguous day/month date printed on the pages, as OCR or the PDF text reads them. */
export function ambiguousDatesOn(pages: PageReading[]): PrintedDate[] {
  const out: PrintedDate[] = []
  const re = new RegExp(DATE_PATTERN.source, 'gi')
  for (const p of pages) {
    const text = p.items.map((i) => i.str).join(' ')
    for (const m of text.matchAll(re)) {
      const d = parseDate(m[0])
      if (d && !d.iso && d.candidates.length >= 2) out.push({ printed: d.printed, iso: null, candidates: d.candidates })
    }
  }
  return out
}

const dayOf = (iso: string) => iso.slice(0, 10)
const daysOf = (pd: PrintedDate): string[] => [...new Set((pd.iso ? [pd.iso] : pd.candidates).map(dayOf))]

/** The model's printed date, parsed by HealthLine (core/parse), or null when it is not a believable report date. */
export function aiPrintedDate(text: string | null, ctx: Pick<MergeContext, 'previousDates' | 'birthDates' | 'today' | 'ambiguousOnPage'>): PrintedDate | null {
  if (!text || text.length > 60) return null
  const d = parseDate(text)
  if (!d) return null
  const pd: PrintedDate = { printed: d.printed, iso: d.iso, candidates: d.candidates }
  const days = daysOf(pd)
  if (days.length === 0) return null
  const tomorrow = new Date(Date.parse(`${ctx.today}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10)
  if (days.some((x) => x > tomorrow || x < '1950-01-01')) return null
  const birth = new Set(ctx.birthDates.map(dayOf))
  if (days.some((x) => birth.has(x))) return null
  const previous = new Set(ctx.previousDates.flatMap((p) => { const q = parseDate(p); return q ? (q.iso ? [q.iso] : q.candidates).map(dayOf) : [] }))
  if (days.every((x) => previous.has(x))) return null
  // Never a clear date made out of an ambiguous one: if the page prints that day ambiguously, it stays a question.
  if (pd.iso) {
    const amb = ctx.ambiguousOnPage.find((q) => q.candidates.some((c) => dayOf(c) === dayOf(pd.iso!)))
    if (amb) return amb // as printed, so the lab's remembered date format can still settle it
  }
  return pd
}

/**
 * One date field: the OCR reading's, the model's, or a question. Agreement keeps the OCR reading (so an ambiguous
 * date stays ambiguous even when the model's copy looks clear); only one reader -> that reading; disagreement ->
 * both readings offered as a disputed question.
 */
export function mergeDate(ocr: PrintedDate | null, ai: PrintedDate | null, exact = false): PrintedDate | null {
  if (!ai) return ocr
  if (!ocr || daysOf(ocr).length === 0) return ai
  if (exact) return ocr
  const o = daysOf(ocr)
  const a = daysOf(ai)
  if (a.some((x) => o.includes(x))) return ocr
  const all = (pd: PrintedDate) => (pd.iso ? [pd.iso] : pd.candidates)
  return {
    printed: `${ocr.printed} / ${ai.printed}`,
    iso: null,
    candidates: [...new Set([...all(ocr), ...all(ai)])],
    disputed: [
      { printed: ocr.printed, candidates: all(ocr) },
      { printed: ai.printed, candidates: all(ai) }
    ]
  }
}

/** The lab's name: the model's copy of the heading when it gave a sensible one (OCR often garbles letter case). */
export function mergeLabName(ocr: string | null, ai: string | null, exact = false): string | null {
  const a = ai?.replace(/\s+/g, ' ').trim() ?? ''
  const usable = a.length >= 3 && a.length <= 120 && (a.match(/\p{L}/gu)?.length ?? 0) >= 3 && !a.includes('?')
  if (!usable) return ocr
  if (exact && ocr?.trim()) return ocr
  return a
}

export function mergeDetails(ocr: ExtractedReport, ai: VisionDetails, ctx: MergeContext): Pick<ExtractedReport, 'labName' | 'collected' | 'reported'> {
  return {
    labName: mergeLabName(ocr.labName, ai.labName, ctx.exact),
    collected: mergeDate(ocr.collected, aiPrintedDate(ai.collected, ctx), ctx.exact),
    reported: mergeDate(ocr.reported, aiPrintedDate(ai.reported, ctx), ctx.exact)
  }
}
