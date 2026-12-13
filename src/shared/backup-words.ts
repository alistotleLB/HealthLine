// Plain words for stored files a backup could not include (A29d). Shared so the automatic backup line (main) and
// the "Back up now" message (renderer) say the same thing.
export function missingFilesSentence(names: string[]): string {
  if (names.length === 0) return ''
  const shown = names.slice(0, 5).join(', ')
  const more = names.length > 5 ? ` and ${names.length - 5} more` : ''
  return names.length === 1
    ? `One stored file was missing from the HealthLine data folder, so it is not in this backup: ${shown}.`
    : `${names.length} stored files were missing from the HealthLine data folder, so they are not in this backup: ${shown}${more}.`
}