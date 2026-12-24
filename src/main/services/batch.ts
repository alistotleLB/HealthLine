// Import batches: the files imported together, their per-file progress, and what is left after a failure or a
// crash. Rows live in import_batches / import_batch_files (migration 6). The import itself is in import.ts.
import type { BatchProgress, FileProgress } from '../../shared/types'
import type { BatchFileRow, Store, StoredBatch } from '../db/store'
import { deleteWithFiles } from './documents'
import { refreshUnread } from './unread'

/** Batches being imported by this process right now. Anything unfinished and not here was interrupted. */
const running = new Set<string>()

export function markRunning(batchId: string, on: boolean): void {
  if (on) running.add(batchId)
  else running.delete(batchId)
}

export function isRunning(batchId: string): boolean {
  return running.has(batchId)
}

/** True while any import batch (or a Retry) is running in this process. */
export function anyImportRunning(): boolean {
  return running.size > 0
}

export const INTERRUPTED_MESSAGE = 'HealthLine closed before this file was finished. Retry reads it again.'

const UNFINISHED_STATES = new Set(['waiting', 'reading', 'checking'])

/** A file the user can still act on: failed, interrupted, or imported with pages that could not be read. */
export function needsRetry(f: BatchFileRow, store: Store): boolean {
  if (f.state === 'interrupted') return true
  if (f.state === 'failed') return f.retryable
  // Also after the report was confirmed: the pages it misses can still be read, their rows wait on it (audit A38).
  if (f.state === 'done' && f.failedPages.length > 0) return f.reportId !== null && ['pending_review', 'confirmed'].includes(store.getReport(f.reportId)?.status ?? '')
  return false
}

/** True while an import or a Retry is still reading pages into this report: it can't be confirmed yet (audit A9). */
export function stillReading(store: Store, reportId: string): boolean {
  return [...running].some((id) => store.getBatch(id)?.files.some((f) => f.reportId === reportId && UNFINISHED_STATES.has(f.state)) ?? false)
}

/** The import that can read this report's missing pages again (Retry on Review), or null. */
export function retryBatchOf(store: Store, reportId: string): string | null {
  const report = store.getReport(reportId)
  if (!report) return null
  for (const id of store.listBatchIds(report.profileId)) {
    if (running.has(id)) continue
    if (store.getBatch(id)?.files.some((f) => f.reportId === reportId && f.failedPages.length > 0 && needsRetry(f, store))) return id
  }
  return null
}

export function toProgress(b: StoredBatch, store?: Store): BatchProgress {
  return {
    batchId: b.id,
    profileId: b.profileId,
    startedAt: b.startedAt,
    done: b.files.every((f) => !UNFINISHED_STATES.has(f.state)),
    files: b.files.map(
      (f): FileProgress => ({
        index: f.idx,
        fileName: f.fileName,
        state: f.state,
        pagesDone: f.pagesDone,
        pageCount: f.pageCount,
        failedPages: f.failedPages,
        reportId: f.reportId,
        message: f.message,
        ...(store ? { canRetry: needsRetry(f, store) } : {})
      })
    )
  }
}

export function batchProgress(store: Store, batchId: string): BatchProgress | null {
  const b = store.getBatch(batchId)
  return b ? toProgress(b, store) : null
}

/**
 * Called once at app start: files left waiting, reading or checking by a batch that is not running
 * (the app closed or crashed) become 'interrupted'. A report saved half-way is kept only if it finished saving;
 * Retry starts the file again otherwise.
 */
export function recoverBatches(store: Store): number {
  let n = 0
  for (const id of store.listBatchIds()) {
    if (running.has(id)) continue
    const b = store.getBatch(id)
    if (!b) continue
    for (const f of b.files) {
      if (!UNFINISHED_STATES.has(f.state)) continue
      store.updateBatchFile(id, f.idx, { state: 'interrupted', message: INTERRUPTED_MESSAGE, retryable: true })
      n++
    }
    if (!b.finishedAt) store.finishBatch(id)
  }
  return n
}

/** Finished batches of a profile that still have failed, interrupted or partly read files. */
export function unfinishedBatches(store: Store, profileId: string): BatchProgress[] {
  const out: BatchProgress[] = []
  for (const id of store.listBatchIds(profileId)) {
    if (running.has(id)) continue
    const b = store.getBatch(id)
    if (store.getSetting(clearedKey(id)) !== null) continue
    // A report confirmed without its missing pages is not brought up at every start; Review still offers Retry.
    if (b && b.files.some((f) => needsRetry(f, store) && !(f.state === 'done' && f.reportId && store.getReport(f.reportId)?.status === 'confirmed'))) out.push(toProgress(b, store))
  }
  return out
}

/** Set once an import was cleared from the list but still knows which pages a report misses. */
const clearedKey = (batchId: string): string => `import-cleared.${batchId}`

/** A file whose saved report still misses pages Retry can read, however its last reading ended: finished, cut off or failed. */
const reportMissesPages = (f: BatchFileRow, store: Store): boolean =>
  f.failedPages.length > 0 && needsRetry(f, store) && f.reportId !== null && ['pending_review', 'confirmed'].includes(store.getReport(f.reportId)?.status ?? '')

/**
 * Clears a batch from the list. Kept originals that nothing else uses (failed and interrupted files) are removed. What a
 * saved report still misses is kept, so its Review goes on offering Retry (audit A38), also when a Retry of it was cut off;
 * only the list forgets it. A saved report whose printed lines were not checked yet is checked now, as Retry would have.
 */
export function dismissBatch(store: Store, batchId: string): void {
  if (running.has(batchId)) throw new Error('This import is still running.')
  const b = store.getBatch(batchId)
  if (!b) return
  for (const f of b.files) if (f.state === 'interrupted' && f.reportId && f.failedPages.length === 0 && store.getReport(f.reportId)?.extract?.linesUnchecked) refreshUnread(store, f.reportId, null)
  const keep = b.files.filter((f) => reportMissesPages(f, store))
  const gone = b.files.filter((f) => !keep.includes(f))
  deleteWithFiles(store, 'a file in this import', () => {
    const orphans = gone.filter((f) => f.storedPath && !store.storedPathInUse(f.storedPath, { batchId, idx: f.idx })).map((f) => f.storedPath!)
    if (keep.length > 0) {
      store.setSetting(clearedKey(batchId), '1')
      for (const f of gone) store.deleteBatchFile(batchId, f.idx)
    } else store.deleteBatch(batchId)
    return orphans
  })
}
