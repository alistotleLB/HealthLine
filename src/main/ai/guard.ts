// Number guard for everything the model writes: a sentence may only use numbers that appear in the data it was
// given (values, counts, months, dates). A number the model worked out, rounded differently or made up fails the
// check and the sentence is dropped. "Accuracy of every number shown" (PROJECT.md).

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

/** Every number found anywhere in the input: numeric fields (and their absolute values) and digits inside text
 *  such as dates ("2026-05-12" gives 2026, 5 and 12) or printed values ("<0.01"). */
export function allowedNumbers(input: unknown): Set<number> {
  return collect(input, false)
}

/** Keys that hold HealthLine's own ids (resultId, entryIds, a finding's key...): never shown, so never a source. */
const ID_KEY = /^(id|key)$|Ids?$/

/** Like allowedNumbers, but digits inside ids (random UUIDs, entry keys) are not counted: the scoped checks below
 *  use it so that a stray digit run in an id never lets a number through. */
export function recordNumbers(input: unknown): Set<number> {
  return collect(input, true)
}

function collect(input: unknown, skipIds: boolean): Set<number> {
  const set = new Set<number>()
  const walk = (v: unknown): void => {
    if (typeof v === 'number') {
      if (Number.isFinite(v)) {
        set.add(v)
        set.add(Math.abs(v))
      }
    } else if (typeof v === 'string') {
      for (const n of numbersIn(v)) set.add(n)
    } else if (Array.isArray(v)) {
      for (const x of v) walk(x)
    } else if (v && typeof v === 'object') {
      for (const [k, x] of Object.entries(v as Record<string, unknown>)) if (!skipIds || !ID_KEY.test(k)) walk(x)
    }
  }
  walk(input)
  return set
}

/** A finding's own wording and counts for a sentence that cites some of its results. The wording also prints values
 *  of the finding's results ("rose from 100 to 120"); a value of a result the sentence does not cite is left out,
 *  so it can only be stated by citing that result too (audit A12). */
export function findingNumbers(finding: unknown, uncitedValues: Set<number>): Set<number> {
  const out = new Set<number>()
  for (const n of recordNumbers(finding)) if (!uncitedValues.has(n)) out.add(n)
  return out
}

/** Small counting words the prompts allow as digits too ("2 results"), and ordinary list numbers. */
const ALWAYS = new Set([0, 1, 2])

/** True when every number in the sentence is one the input holds (equal as numbers: "2.10" matches 2.1). */
export function numbersAllowed(text: string, allowed: Set<number>): boolean {
  return numbersIn(text).every((n) => ALWAYS.has(n) || allowed.has(n))
}
