// A27: "Delete report" for a report already in the records (one added by mistake, automatically or not).
// The report, its page pictures and the stored original go together or not at all (deleteReportWithFiles). Afterwards the
// same file can be imported again.
import type { Store } from '../db/store'
import { deleteReportWithFiles } from './review'

export function deleteReport(store: Store, reportId: string): void {
  deleteReportWithFiles(store, reportId, () => store.deleteConfirmedReport(reportId).storedPath)
}
