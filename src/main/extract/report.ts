// The report of a document's page readings, as the import builds it: the table reader (readReport) over every
// page, then, for OCR pages, the cross-check. With a dual reading (scan.ts, HEALTHLINE_OCR_DUAL=1) the other
// OCR engine's reading of the same pages is read the same way and compared row by row (reader 'ocr2');
// otherwise OCR rows are marked read once until the AI check runs. Pure: no I/O.
import { crossCheck as defaultCrossCheck } from './compare'
import { readReport as defaultReadReport } from './index'
import type { PageReading } from './page'
import { ExtractError, type ExtractedReport } from './types'

type ReadOpts = Parameters<typeof defaultReadReport>[1]

export interface ReportFns {
  readReport?: (pages: PageReading[], opts: ReadOpts) => ExtractedReport
  crossCheck?: (ocr: ExtractedReport, other: ExtractedReport | null, pages?: number[], second?: 'vision' | 'ocr2') => ExtractedReport
}

/** Throws ExtractError when the shown reading has no results table (as readReport does). */
export function reportOfReadings(pages: PageReading[], opts: ReadOpts, second?: PageReading[] | null, fns: ReportFns = {}): ExtractedReport {
  const readReport = fns.readReport ?? defaultReadReport
  const crossCheck = fns.crossCheck ?? defaultCrossCheck
  const ext = readReport(pages, opts)
  const ocrPages = pages.filter((p) => p.source === 'ocr').map((p) => p.page)
  if (!ocrPages.length) return ext
  // The second reading counts only when it covers every OCR page; text pages are shared.
  let other: ExtractedReport | null = null
  if (second?.length && ocrPages.every((n) => second.some((s) => s.page === n))) {
    try {
      other = readReport(
        pages.map((p) => (p.source === 'ocr' ? second.find((s) => s.page === p.page)! : p)),
        opts
      )
    } catch (err) {
      if (!(err instanceof ExtractError)) throw err
      other = null // the second engine found no table: the shown reading stands alone (read once)
    }
  }
  return other ? crossCheck(ext, other, ocrPages, 'ocr2') : crossCheck(ext, null, ocrPages)
}
