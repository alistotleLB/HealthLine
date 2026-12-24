// Plain words for stored files a backup could not include (A29d). Shared so the automatic backup line (main) and
// the "Back up now" message (renderer) say the same thing.
export function missingFilesSentence(names: string[]): string {
  if (names.length === 0) return ''
  const { shown, more } = listed(names)
  return names.length === 1
    ? `One stored file was missing from the HealthLine data folder, so it is not in this backup: ${shown}.`
    : `${names.length} stored files were missing from the HealthLine data folder, so they are not in this backup: ${shown}${more}.`
}

function listed(names: string[]): { shown: string; more: string } {
  return { shown: names.slice(0, 5).join(', '), more: names.length > 5 ? ` and ${names.length - 5} more` : '' }
}

/** The same, before a restore: what an incomplete backup can't bring back (audit A21). */
export function restoreMissingSentence(names: string[]): string {
  if (names.length === 0) return ''
  const { shown, more } = listed(names)
  return names.length === 1
    ? `This backup is incomplete: one stored file was already missing when it was made, so restoring can't bring it back: ${shown}.`
    : `This backup is incomplete: ${names.length} stored files were already missing when it was made, so restoring can't bring them back: ${shown}${more}.`
}
