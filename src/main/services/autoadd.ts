// Automatic adding (N-018): after an AI-first import of a scan or photo, rows with nothing to check are added to
// the record at once; rows with any flag wait on Review. Only when the report itself needs no answer: a report
// that may be someone else's (or names no patient at all), has a date to choose, amends another, may repeat results
// already here, misses pages, or has printed lines with a number that no row covers (N-014) waits whole on Review as
// before, with its clear rows already accepted. Every added result stays linked
// to its page and can be corrected or removed on Review.
import type { Store, StoredResult } from '../db/store'
import { amendQuestionOf } from './amend'
import { findDuplicates } from './duplicates'
import { patientWarning } from './review'

export interface AutoAddOutcome {
  /** Rows added to the record now. */
  added: number
  /** Rows left for Ali to check on Review. */
  waiting: number
  /** Why nothing was added automatically (report-level), or null when rows were added. */
  heldBecause: string | null
}

/** A row with nothing to check: recognised test, a value, no issue of any kind (unit, plausibility, OCR check, "?"). */
export function isClearRow(r: StoredResult): boolean {
  if (r.status !== 'pending') return false
  if (!r.testId) return false
  if (r.value === null && r.qualitative === null) return false
  return (r.review?.issues.length ?? 0) === 0
}

/** Report-level reasons Ali must answer before anything is added, in plain words; null when there is none. */
export function holdReason(store: Store, reportId: string, failedPages: number[]): string | null {
  const report = store.getReport(reportId)
  if (!report || report.status !== 'pending_review') return 'not waiting for review'
  const profile = store.getProfile(report.profileId)
  if (!profile) return 'no profile'
  if (failedPages.length > 0) return 'pages missing'
  if (report.supersedesReportId || report.extract?.amended) return 'amended report'
  if (amendQuestionOf(store, report)) return 'amended report'
  if (store.listDateQuestions(reportId).some((q) => !q.answer)) return 'date to check'
  if (patientWarning(profile, report.extract)) return 'patient to check'
  // Nothing read to say whose report it is (audit A7): Ali checks it is his before anything is added.
  const printed = report.extract?.printedPatient
  if (!printed?.name?.trim() && !printed?.dateOfBirth?.trim() && !printed?.dobIso) return 'patient to check'
  // Printed lines the AI reading did not cover (audit A6): a missed row is never silently left out. A check that
  // could not finish (a full disk) counts the same.
  if (report.extract?.linesUnchecked) return 'lines to check'
  if (store.listUnreadLines(reportId).some((l) => l.answer === null)) return 'lines to check'
  if (findDuplicates(store, report.profileId, reportId).length > 0) return 'possible duplicate'
  return null
}

/** Adds the clear rows of an AI-first report, or accepts them when the report itself must wait. */
export function autoAdd(store: Store, reportId: string, failedPages: number[] = []): AutoAddOutcome {
  const results = store.listReportResults(reportId)
  const clear = results.filter(isClearRow)
  const waiting = results.length - clear.length
  const held = holdReason(store, reportId, failedPages)
  if (held || clear.length === 0) {
    // The report waits whole; its clear rows need no click of their own.
    if (clear.length && store.getReport(reportId)?.status === 'pending_review') store.setAccepted(reportId, clear.map((r) => r.id))
    return { added: 0, waiting: results.length, heldBecause: held ?? 'every row needs checking' }
  }
  store.transaction(() => {
    store.confirmReportRows(
      reportId,
      clear.map((r) => r.id)
    )
    const report = store.getReport(reportId)!
    if (report.extract) store.updateReportHeader(reportId, { extract: { ...report.extract, autoAdded: clear.length } })
    store.setPendingNote(reportId, waiting > 0 ? `${waiting} ${waiting === 1 ? 'row' : 'rows'} to check` : null)
  })
  return { added: clear.length, waiting, heldBecause: null }
}
