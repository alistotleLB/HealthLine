// Work that is still writing to the database in the background: an import (or its Retry) and documents being read.
// A restore (or an automatic backup) must not start meanwhile: anything saved after the "Before restore" copy and
// before the swap would be in neither the copy nor the restored data.
import type { Store } from '../db/store'
import { anyImportRunning } from './batch'
import { documentsBeingRead } from './documents'

/** A plain sentence saying what to wait for before a restore, or null when nothing is running. */
export function restoreBlocker(): string | null {
  if (anyImportRunning()) return 'Wait for the import to finish, then restore.'
  if (documentsBeingRead()) return 'Wait for HealthLine to finish reading your documents, then restore.'
  return null
}

/**
 * How many rows this app has written to the database since it opened (SQLite's total_changes). A restore compares it
 * before and after saving its safety copy: an import that started and finished meanwhile is not running any more,
 * so restoreBlocker cannot see it, but its rows changed this count (Codex review of 1.1.0).
 */
export function databaseWrites(store: Store): number {
  return Number((store.db.prepare('SELECT total_changes() AS n').get() as { n: number }).n)
}

/** True while an import or document reading is running (an automatic backup waits for the next hourly check). */
export function backgroundWorkRunning(): boolean {
  return restoreBlocker() !== null
}
