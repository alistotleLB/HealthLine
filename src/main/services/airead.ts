// AI-first reading of scans and photos (N-018). The AI vision model reads every scanned or photographed page's
// results table as rows (ai/vision-rows.ts); local OCR, already run by readDocument, stays silent: it supplies the
// report details (lab, patient, dates), the lines blanked before a page is sent, and a loose check of each row's
// value and unit (ai/ocr-check.ts). Printed-text pages of a mixed PDF keep the exact PDF text reader.
// Returns null whenever the AI reading cannot be used (no key, offline, a bad answer, no rows): the import then
// falls back to the OCR reading as before. Never a partial reading of a document.
import { normaliseUnit } from '../../core/units'
import { ocrCheck } from '../ai/ocr-check'
import type { AiModelProvider } from '../ai/types'
import { VisionError, type PatientIdentity } from '../ai/vision'
import { decimalCommaOf, rowsToExtracted, visionReadRows, type VisionRow } from '../ai/vision-rows'
import { checkReadRows, fastingNoteOf, readReport, readReportDetails } from '../extract'
import type { PageReading } from '../extract/page'
import type { ReadDocumentResult } from '../extract/scan'
import { ExtractError, type ExtractedReport, type ExtractedRow } from '../extract/types'
import type { ReviewIssue, TestDef } from '../../shared/types'

type ReadOpts = { catalogue: TestDef[]; labAliases?: { text: string; testId: string; labName: string }[] }

export interface AiReadOptions {
  provider: AiModelProvider
  /** Everything known about who the report is for, so lines printing it are blanked before a page is sent. */
  identity: PatientIdentity
  standIn?: boolean
  signal?: AbortSignal
}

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
  const dob = details.patient.dateOfBirth
  return {
    names: [profile?.name, details.patient.name].filter((n): n is string => !!n),
    birthDates: [profile?.dateOfBirth, dob?.iso, ...(dob?.candidates ?? [])].filter((n): n is string => !!n)
  }
}

/**
 * Reads a document's OCR pages with the AI rows reading. `details` is the OCR reading's report (detailsOf).
 * Null: the AI reading could not be used, so the caller keeps the OCR path.
 */
export async function aiFirstReport(doc: ReadDocumentResult, details: ExtractedReport, opts: ReadOpts, ai: AiReadOptions): Promise<ExtractedReport | null> {
  const ocrPages = doc.pages.filter((p) => p.source === 'ocr')
  if (ocrPages.length === 0) return null
  if (!ai.standIn) {
    const st = await ai.provider.status().catch(() => null)
    if (!st || st.state !== 'ready') return null
  }
  const read: { page: PageReading; rows: VisionRow[] }[] = []
  for (const p of ocrPages) {
    const png = doc.images.get(p.page)
    if (!png) return null
    try {
      const r = await visionReadRows(png, p, { provider: ai.provider, standIn: ai.standIn, identity: ai.identity, signal: ai.signal })
      read.push({ page: p, rows: r.rows })
    } catch (err) {
      if (err instanceof VisionError) return null
      throw err
    }
  }
  if (!read.some((r) => r.rows.some((x) => x.column === 'current'))) return null

  const allText = doc.pages.map((p) => p.items.map((i) => i.str).join(' ')).join('\n')
  const fasting = details.fasting ?? fastingNoteOf(allText)
  const rows: ExtractedRow[] = []
  // Printed-text pages (a mixed PDF): the PDF text reader's own rows, exact.
  const textPages = new Set(doc.pages.filter((p) => p.source === 'text').map((p) => p.page))
  rows.push(...details.rows.filter((r) => r.box && textPages.has(r.box.page)))
  let decimalComma = details.decimalComma ?? null
  for (const { page, rows: vrows } of read) {
    const comma = decimalCommaOf(vrows)
    decimalComma ??= comma
    const extracted = checkReadRows(rowsToExtracted(vrows, page.page), opts, { labName: details.labName, fasting, decimalComma: comma })
    extracted.forEach((row, i) => {
      if (!row.current) {
        rows.push(row)
        return
      }
      rows.push({ ...row, issues: [...row.issues, ...ocrIssues(vrows[i], page, comma)].sort(bySeverity) })
    })
  }
  rows.sort((a, b) => (a.box?.page ?? 0) - (b.box?.page ?? 0))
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
  const unitDoubt = c.why.some((w) => w.startsWith('unit') || w === 'loose: unit not on OCR line')
  const valueDoubt = c.why.some((w) => !(w.startsWith('unit') || w === 'loose: unit not on OCR line'))
  if (valueDoubt) out.push({ field: 'value', kind: 'low_confidence', severity: 'check', message: OCR_CHECK_MESSAGES.value })
  // A unit HealthLine does not know is already a check of its own.
  if (unitDoubt && (!row.unit || normaliseUnit(row.unit) !== null)) out.push({ field: 'unit', kind: 'low_confidence', severity: 'check', message: OCR_CHECK_MESSAGES.unit })
  return out
}

function bySeverity(a: ReviewIssue, b: ReviewIssue): number {
  return a.severity === b.severity ? 0 : a.severity === 'meaning' ? -1 : 1
}
