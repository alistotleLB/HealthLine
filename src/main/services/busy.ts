// Work that is still writing to the database in the background: an import (or its Retry) and documents being read.
// A restore (or an automatic backup) must not start meanwhile: anything saved after the "Before restore" copy and
// before the swap would be in neither the copy nor the restored data.
import { anyImportRunning } from './batch'
import { documentsBeingRead } from './documents'

/** A plain sentence saying what to wait for before a restore, or null when nothing is running. */
export function restoreBlocker(): string | null {
  if (anyImportRunning()) return 'Wait for the import to finish, then restore.'
  if (documentsBeingRead()) return 'Wait for HealthLine to finish reading your documents, then restore.'
  return null
}

/** True while an import or document reading is running (an automatic backup waits for the next hourly check). */
export function backgroundWorkRunning(): boolean {
  return restoreBlocker() !== null
}
