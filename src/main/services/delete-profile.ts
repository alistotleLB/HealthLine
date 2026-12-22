// 1.4.0 "Delete profile" (Ali, 2026-12-16): removes a person and everything recorded for them. The database changes
// happen in one transaction (Store.deleteProfile: every profile table cascades); the stored files (originals, page
// pictures, documents) are removed only after it commits, one by one, so a locked file can't stop the rest.
import type { Store } from '../db/store'
import { removeOriginal } from '../files'
import { anyImportRunning } from './batch'
import { documentsBeingRead } from './documents'

export function deleteProfileAndFiles(store: Store, profileId: string): void {
  // Background work writes rows for a profile; deleting it underneath would fail half-way through that work.
  if (anyImportRunning()) throw new Error('Wait for the import to finish, then delete the profile.')
  if (documentsBeingRead()) throw new Error('Wait for HealthLine to finish reading your documents, then delete the profile.')
  const files = store.deleteProfile(profileId)
  store.pruneOwnTests()
  for (const p of files) {
    try {
      removeOriginal(store, p)
    } catch (err) {
      console.error(`Could not remove the stored file ${p}:`, err) // a locked file stays; nothing refers to it any more
    }
  }
}
