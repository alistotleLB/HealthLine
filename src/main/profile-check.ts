// Checks for the profile and record ids the renderer sends: the profile must exist, and a record sent with a
// profile id must belong to that profile. Used by ipc.ts before a handler reaches a service.
import type { Store } from './db/store'

/** The profile id, once it is text and names a profile that exists. */
export function requireProfile(store: Store, id: unknown): string {
  if (typeof id !== 'string' || id.length === 0 || id.length > 200) throw new Error('Profile id must be text.')
  if (!store.getProfile(id)) throw new Error('That profile does not exist.')
  return id
}

/** A report id sent to Review, which shows it as the active profile's: refused when it is someone else's, so a stale
 *  screen (Alt+Left after switching profile) can never show, change or delete another person's report. */
export function requireActiveReport(store: Store, reportId: unknown): string {
  if (typeof reportId !== 'string' || reportId.length === 0 || reportId.length > 200) throw new Error('Report id must be text.')
  const report = store.getReport(reportId)
  if (report && report.profileId !== store.getActiveProfile()?.id)
    throw new Error(`This report is ${store.getProfile(report.profileId)?.name ?? 'another person'}'s. Switch to that profile to open it.`)
  return reportId
}

export type OwnedItem = 'document' | 'medicine' | 'dose' | 'measurement' | 'event' | 'question'

const ITEM_WORDS: Record<OwnedItem, string> = { document: 'document', medicine: 'medicine', dose: 'medicine', measurement: 'measurement', event: 'entry', question: 'question' }

function ownerOf(store: Store, what: OwnedItem, id: string): string | null {
  switch (what) {
    case 'document':
      return store.getDocument(id)?.profileId ?? null
    case 'dose':
      return ownerOf(store, 'medicine', store.spanMedicineId(id) ?? '')
    case 'medicine':
      return store.getMedicine(id)?.profileId ?? null
    case 'measurement':
      return store.measurementProfile(id)
    case 'event':
      return store.timelineEventProfile(id)
    case 'question':
      return store.questionProfile(id)
  }
}

/** The same for a document, a timeline item or a doctor question sent on its own (audit V1). An item that is gone, or
 *  an id that isn't text, is left to the service, which says so in its own words. */
export function requireActiveItem(store: Store, what: OwnedItem, id: unknown): unknown {
  const owner = typeof id === 'string' ? ownerOf(store, what, id) : null
  if (owner !== null && owner !== store.getActiveProfile()?.id)
    throw new Error(`This ${ITEM_WORDS[what]} is ${store.getProfile(owner)?.name ?? 'another person'}'s. Switch to that profile to open it.`)
  return id
}

/** A report id sent with a profile id: refused when the report belongs to another profile. A report that no longer
 *  exists is left to the service, which already says so in its own words (or falls back, as Compare does). */
export function requireReportOf(store: Store, profileId: string, reportId: unknown): string {
  if (typeof reportId !== 'string' || reportId.length === 0 || reportId.length > 200) throw new Error('Report id must be text.')
  const report = store.getReport(reportId)
  if (report && report.profileId !== profileId) throw new Error('That report belongs to another profile.')
  return reportId
}
