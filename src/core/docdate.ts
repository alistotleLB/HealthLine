// The date to suggest for a new document, from the words read on it (Ali, 2026-12-13: "Suggest a date").
// Only a suggestion: the person checks it before adding. No I/O.
import { DATE_PATTERN, parseDate } from './parse'

export interface DateSuggestion {
  /** YYYY-MM-DD */
  day: string
  /** The date as printed, e.g. "12/03/2025". */
  printed: string
  page: number
}

// Words before a date that say it is the document's own date.
const LABELLED = /\b(date|dated|issued|le|du|fait le|visit|visite|consultation|exam(?:ination)?|examen|report|compte[- ]rendu|prescribed|ordonnance|collected|collection|prélevé|prelevement|prélèvement)(?![a-zà-ÿ])[^\d]{0,30}$/i
// Words before a date that say it is someone's birthday, a validity limit or a future appointment.
const NOT_THE_DOCUMENT = /\b(birth|born|dob|d\.o\.b|naissance|née?|expir\w*|valid until|valable|until|jusqu|next|prochain\w*|follow[- ]?up|rendez[- ]vous|return|renew\w*|refill)(?![a-zà-ÿ])[^\d]{0,30}$/i

const ALL_DATES = new RegExp(DATE_PATTERN.source, 'gi')

interface Found {
  printed: string
  page: number
  order: number
  skip: boolean
  labelled: boolean
  day: string | null
  candidates: string[]
}

/**
 * The most likely date of the document: a date printed after a word such as "Date", "Dated" or "Le" first, otherwise
 * the first date on the document. Birthdays, expiry dates and next appointments are skipped, as are dates after
 * `today` or before 1900. A date such as 04/05/2025 that could be read either way is resolved only when another date
 * on the same document shows the order (a day above 12); otherwise it is not suggested.
 */
export function suggestDocumentDate(pages: { page: number; text: string }[], today: string): DateSuggestion | null {
  const found: Found[] = []
  let order = 0
  for (const p of pages) {
    for (const line of p.text.split('\n')) {
      for (const m of line.matchAll(ALL_DATES)) {
        const before = line.slice(0, m.index)
        const d = parseDate(m[0])
        if (!d) continue
        // A skipped date still shows how the document writes dates.
        found.push({ printed: m[0], page: p.page, order: order++, skip: NOT_THE_DOCUMENT.test(before), labelled: LABELLED.test(before), day: d.iso ? d.iso.slice(0, 10) : null, candidates: d.candidates.map((c) => c.slice(0, 10)) })
      }
    }
  }
  // An unambiguous numeric date tells how this document writes the others.
  let dayFirst: boolean | null = null
  for (const f of found) {
    const m = /^(\d{1,2})[/.-](\d{1,2})[/.-]\d{2,4}$/.exec(f.printed)
    if (!m || !f.day) continue
    if (Number(m[1]) > 12) dayFirst = true
    else if (Number(m[2]) > 12) dayFirst = false
    if (dayFirst !== null) break
  }
  const usable = (f: Found): string | null => {
    const day = f.day ?? (f.candidates.length === 2 && dayFirst !== null ? f.candidates[dayFirst ? 0 : 1] : null)
    return day && day >= '1900-01-01' && day <= today ? day : null
  }
  const ranked = found.filter((f) => !f.skip).sort((a, b) => Number(b.labelled) - Number(a.labelled) || a.order - b.order)
  for (const f of ranked) {
    const day = usable(f)
    if (day) return { day, printed: f.printed, page: f.page }
  }
  return null
}
