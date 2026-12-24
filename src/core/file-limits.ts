// How many files, and how large, HealthLine takes in one go, and the plain words for what was left out (audit A40,
// A42). Checked from names and sizes, before any file is loaded. Shared by the file picker (main) and drops (renderer).

export const MAX_FILES = 50
export const MAX_FILE_BYTES = 100 * 1024 * 1024

export interface LeftOut {
  /** Names of files larger than the limit. */
  tooLarge: string[]
  /** How many files were past the first MAX_FILES. */
  over: number
  /** Names of dropped items that are not readable files (folders, files that have gone). */
  unreadable: string[]
}

/** The files to take: the first MAX_FILES that are not too large, in their order. */
export function chooseFiles<T extends { name: string; size: number }>(files: readonly T[]): { take: T[]; leftOut: LeftOut } {
  const fits = files.filter((f) => f.size <= MAX_FILE_BYTES)
  const tooLarge = files.filter((f) => f.size > MAX_FILE_BYTES).map((f) => f.name)
  return { take: fits.slice(0, MAX_FILES), leftOut: { tooLarge, over: Math.max(0, fits.length - MAX_FILES), unreadable: [] } }
}

export const LEFT_OUT_TITLE = 'Some files were left out'

function names(list: string[]): string {
  const shown = list.slice(0, 3).map((n) => `“${n}”`)
  const more = list.length - shown.length
  if (more > 0) return `${shown.join(', ')} and ${more} more`
  return shown.length < 2 ? shown.join('') : `${shown.slice(0, -1).join(', ')} and ${shown[shown.length - 1]}`
}

/** What was left out and what to do about it; null when every file was taken. */
export function leftOutText(l: LeftOut): string | null {
  const parts: string[] = []
  if (l.over) parts.push(`HealthLine takes up to ${MAX_FILES} files at a time. The first ${MAX_FILES} were taken and ${l.over} ${l.over === 1 ? 'was' : 'were'} left out. Add ${l.over === 1 ? 'it' : 'those'} next.`)
  if (l.tooLarge.length) parts.push(`${names(l.tooLarge)} ${l.tooLarge.length === 1 ? 'is' : 'are'} larger than 100 MB. Split ${l.tooLarge.length === 1 ? 'it' : 'them'} into smaller files and add those.`)
  if (l.unreadable.length) parts.push(`${names(l.unreadable)} couldn’t be read. If ${l.unreadable.length === 1 ? 'it is a folder, open it' : 'they are folders, open them'} and add the files inside.`)
  return parts.length ? parts.join(' ') : null
}
