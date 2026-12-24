// Whose report it is: comparing a printed name and birth date with a person. Pure, no I/O.
// Used for the profile check on Review (services/review.ts) and for files whose pages name different people.

const TITLES = new Set(['m', 'mr', 'mrs', 'ms', 'mme', 'mlle', 'miss', 'mx', 'dr', 'mister', 'madame', 'monsieur', 'السيد', 'السيدة'])

export function nameTokens(name: string): string[] {
  return name
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .split(/[^\p{L}]+/u)
    .filter((t) => t && !TITLES.has(t))
}

const sameWord = (a: string, b: string): boolean => a === b || (a.length === 1 && b.startsWith(a)) || (b.length === 1 && a.startsWith(b))

/** Every token of the profile name must appear in the printed name (an initial matches a word starting with it). */
export function namesMatch(profileName: string, printed: string): boolean {
  const want = nameTokens(profileName)
  const have = nameTokens(printed)
  if (want.length === 0 || have.length === 0) return true
  return want.every((w) => have.some((h) => h === w || (w.length === 1 && h.startsWith(w))))
}

/**
 * Whether something printed really shows the report is this person's: their birth date, read one way only, or their name
 * with at least two whole words in common. Unlike namesMatch, nothing readable, a birth date that can mean two days, a
 * family name alone or a profile named only "M" is no proof (audit A6).
 */
export function printedForPerson(profile: { name: string; dateOfBirth: string }, printed: PrintedPerson): boolean {
  const days = new Set(printed.days.map((d) => d.slice(0, 10)))
  if (days.size === 1 && days.has(profile.dateOfBirth)) return true
  const want = nameTokens(profile.name)
  const have = nameTokens(printed.name ?? '')
  return new Set(want.filter((w) => w.length > 1 && have.includes(w))).size >= 2 && namesMatch(profile.name, printed.name ?? '')
}

/** A person as printed on a page. `days` are the possible birth dates (yyyy-mm-dd; two when day and month are unclear). */
export interface PrintedPerson {
  name: string | null
  days: string[]
}

/** Letters scans swap ("Rarni" for "Rami") read the same way on both sides. */
const scanFold = (w: string): string => w.replace(/rn/g, 'm').replace(/vv/g, 'w').replace(/[ij]/g, 'l')

/** At most one letter added, left out or changed. */
function oneSlip(a: string, b: string): boolean {
  if (a === b) return true
  if (Math.abs(a.length - b.length) > 1) return false
  let i = 0
  while (i < a.length && i < b.length && a[i] === b[i]) i++
  const ra = a.slice(i)
  const rb = b.slice(i)
  return ra.slice(1) === rb.slice(1) || ra === rb.slice(1) || ra.slice(1) === rb
}

/**
 * Whether two printed people are the same: true, false, or null when nothing printed can be compared (one has only a
 * name and the other only a birth date, or the names are in different alphabets). Different birth dates mean different
 * people. A name that differs by a scan's slip counts as the same only when the birth dates agree, so a brother and
 * sister with close names are never taken for one person.
 */
export function samePerson(a: PrintedPerson, b: PrintedPerson): boolean | null {
  const dates = a.days.length > 0 && b.days.length > 0 ? a.days.some((d) => b.days.includes(d)) : null
  if (dates === false) return false
  const ta = a.name ? nameTokens(a.name) : []
  const tb = b.name ? nameTokens(b.name) : []
  const arabic = (t: string[]): boolean => /[\u0600-\u06ff]/.test(t.join(''))
  if (ta.length === 0 || tb.length === 0 || arabic(ta) !== arabic(tb)) return dates
  const [few, many] = ta.length <= tb.length ? [ta, tb] : [tb, ta]
  if (few.every((w) => many.some((h) => sameWord(w, h)))) return true
  return dates === true && few.every((w) => many.some((h) => sameWord(w, h) || (w.length > 2 && h.length > 2 && oneSlip(scanFold(w), scanFold(h)))))
}
