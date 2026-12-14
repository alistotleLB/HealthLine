// Number guard for everything the model writes: a sentence may only use numbers that appear in the data it was
// given (values, counts, months, dates). A number the model worked out, rounded differently or made up fails the
// check and the sentence is dropped. "Accuracy of every number shown" (PROJECT.md).
// A number used as a change ("up by 12", "a drop of 30", "-12") must also be a change HealthLine worked out or
// printed (a change from the previous result, a rate per year, a signed change in the app's wording), so a value,
// count or month that happens to be the same number cannot stand in for one the model worked out (Sol review).

/** The numbers HealthLine allows a sentence to use, and among them the ones that may be used as a change. */
export class AllowedNumbers extends Set<number> {
  readonly changes = new Set<number>()
  /** Adds every number (and change) of another set. */
  addAll(other: Set<number>): this {
    for (const n of other) this.add(n)
    if (other instanceof AllowedNumbers) for (const n of other.changes) this.changes.add(n)
    return this
  }
}

const NUM = /\d+(?:[.,]\d+)?/g

/** Numbers written in a sentence, as numbers ("1,234" is read as 1.234 only when it has 1-2 decimals). */
export function numbersIn(text: string): number[] {
  const out: number[] = []
  for (const m of text.matchAll(NUM)) {
    const raw = m[0]
    // "1,234" with three digits after the comma is a thousands separator; otherwise a comma is a decimal point.
    const s = /^\d{1,3},\d{3}$/.test(raw) ? raw.replace(',', '') : raw.replace(',', '.')
    const n = Number(s)
    if (Number.isFinite(n)) out.push(n)
  }
  return out
}

const N = String.raw`(\d+(?:[.,]\d+)?)`
const ABOUT = String.raw`(?:(?:about|around|roughly|nearly|almost|approximately|some|just)\s+)?`
const SIGN = String.raw`[+\-\u2212]?`
/** A count or period after a verb is not a change ("rose 3 times", "down 2 years in a row"). */
const NOT_COUNT = String.raw`(?!\s*(?:times?|results?|tests?|reports?|readings?|visits?|months?|years?|weeks?|days?|consecutive|in\s+a\s+row)\b)`
const CHANGE_ROLES: RegExp[] = [
  // "rose by 12", "went up 12", "fell about 8", "dropping by 0.4"
  new RegExp(String.raw`\b(?:ris(?:e|es|en|ing)|rose|increas(?:e|ed|es|ing)|climb(?:ed|s|ing)?|gain(?:ed|s|ing)?|fell|fall(?:s|en|ing)?|dropp?(?:ed|s|ing)?|decreas(?:e|ed|es|ing)|declin(?:e|ed|es|ing)|chang(?:e|ed|es|ing)|up|down|improv(?:e|ed|es|ing)|worsen(?:ed|s|ing)?)\s+(?:by\s+)?${ABOUT}${SIGN}${N}${NOT_COUNT}`, 'giu'),
  // "an increase of 12", "a difference of 0.5", "a change of -18"
  new RegExp(String.raw`\b(?:increase|decrease|rise|fall|drop|change|difference|gain|loss|reduction|decline|improvement)\s+of\s+${ABOUT}${SIGN}${N}`, 'giu'),
  // "12 mg/dL higher than", "8% lower than"
  new RegExp(String.raw`${N}\s*(?:%|[\p{L}\u00b5/.0-9]*\p{L}[\p{L}\u00b5/.0-9]*)?\s+(?:higher|lower)\s+than\b`, 'giu'),
  // A signed number standing alone: "+12", "(-70%)", "\u221218" (not a range "3.5-5.0" or a date "2026-05-12").
  new RegExp(String.raw`(?:^|[\s(\[,;:])([+\-\u2212])${N}`, 'gu')
]

/** Numbers a sentence uses as a change, each with whether it was written with a minus sign. */
export function changesIn(text: string): { n: number; minus: boolean }[] {
  const out: { n: number; minus: boolean }[] = []
  const seen = new Set<number>()
  for (const re of CHANGE_ROLES) {
    for (const m of text.matchAll(re)) {
      const raw = m[m.length - 1]
      const at = (m.index ?? 0) + m[0].lastIndexOf(raw)
      if (seen.has(at)) continue
      seen.add(at)
      const n = numbersIn(raw)[0]
      if (n === undefined) continue
      out.push({ n, minus: /[-\u2212]\s*$/u.test(text.slice(Math.max(0, at - 1), at)) })
    }
  }
  return out
}

/** Every number found anywhere in the input: numeric fields (and their absolute values) and digits inside text
 *  such as dates ("2026-05-12" gives 2026, 5 and 12) or printed values ("<0.01"). */
export function allowedNumbers(input: unknown): AllowedNumbers {
  return collect(input, false)
}

/** Keys that hold HealthLine's own ids (resultId, entryIds, a finding's key...): never shown, so never a source. */
const ID_KEY = /^(id|key)$|Ids?$/

/** Like allowedNumbers, but digits inside ids (random UUIDs, entry keys) are not counted: the scoped checks below
 *  use it so that a stray digit run in an id never lets a number through. */
export function recordNumbers(input: unknown): AllowedNumbers {
  return collect(input, true)
}

/** Keys whose numbers are changes HealthLine worked out: changeFromPrevious, rate (perYear), delta, difference. */
const CHANGE_KEY = /change|rate|delta|diff/i

function collect(input: unknown, skipIds: boolean): AllowedNumbers {
  const set = new AllowedNumbers()
  const walk = (v: unknown, inChange: boolean): void => {
    if (typeof v === 'number') {
      if (Number.isFinite(v)) {
        set.add(v)
        set.add(Math.abs(v))
        if (inChange) {
          set.changes.add(v)
          set.changes.add(Math.abs(v))
        }
      }
    } else if (typeof v === 'string') {
      for (const n of numbersIn(v)) {
        set.add(n)
        if (inChange) set.changes.add(n)
      }
      // A change printed in words ("down by 18", "-88 ng/mL (-70%)") may be repeated as a change.
      for (const c of changesIn(v)) set.changes.add(c.n)
    } else if (Array.isArray(v)) {
      for (const x of v) walk(x, inChange)
    } else if (v && typeof v === 'object') {
      for (const [k, x] of Object.entries(v as Record<string, unknown>)) if (!skipIds || !ID_KEY.test(k)) walk(x, inChange || CHANGE_KEY.test(k))
    }
  }
  walk(input, false)
  return set
}

/** A finding's own wording and counts for a sentence that cites some of its results. The wording also prints values
 *  of the finding's results ("rose from 100 to 120"); a value of a result the sentence does not cite is left out,
 *  so it can only be stated by citing that result too (audit A12). */
export function findingNumbers(finding: unknown, uncitedValues: Set<number>): AllowedNumbers {
  const all = recordNumbers(finding)
  const out = new AllowedNumbers()
  for (const n of all) if (!uncitedValues.has(n)) out.add(n)
  for (const n of all.changes) if (!uncitedValues.has(n)) out.changes.add(n)
  return out
}

/** Small counting words the prompts allow as digits too ("2 results"), and ordinary list numbers. */
const ALWAYS = new Set([0, 1, 2])

/** True when every number in the sentence is one the input holds (equal as numbers: "2.10" matches 2.1), and every
 *  number used as a change is one of the input's changes. A minus-signed number may also be a negative value the
 *  input holds as it is (a base excess of -2). */
export function numbersAllowed(text: string, allowed: Set<number>): boolean {
  if (!numbersIn(text).every((n) => ALWAYS.has(n) || allowed.has(n))) return false
  const changes = allowed instanceof AllowedNumbers ? allowed.changes : new Set<number>()
  return changesIn(text).every((c) => changes.has(c.n) || (c.minus && allowed.has(-c.n)))
}
