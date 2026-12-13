// A27: "Delete report" for a report already in the records (one added by mistake, automatically or not).
// The database changes happen in one transaction; the page pictures and the stored original are removed only after
// it commits, so a failure leaves everything as it was. Afterwards the same file can be imported again.
import type { Store } from '../db/store'
import { removeOriginal } from '../files'

export function deleteReport(store: Store, reportId: string): void {
  const images = store
    .listReportPages(reportId)
    .map((p) => p.imagePath)
    .filter((p): p is string => !!p)
  const { storedPath } = store.deleteConfirmedReport(reportId)
  store.pruneOwnTests()
  for (const p of images) removeOriginal(store, p) // same files folder as originals
  if (storedPath) removeOriginal(store, storedPath)
}
