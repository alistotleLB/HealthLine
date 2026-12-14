// Number guard for everything the model writes: a sentence may only use numbers that appear in the data it was
// given (values, counts, months, dates). A number the model worked out, rounded differently or made up fails the
// check and the sentence is dropped. "Accuracy of every number shown" (PROJECT.md).
// A number used as a change ("up by 12", "a drop of 30", "-12") must also be a change HealthLine worked out or
// printed (a change from the previous result, a rate per year, a signed change in the app's wording), so a value,
// count or month that happens to be the same number cannot stand in for one the model worked out (Sol review).
// 1.2.0: a change also has to agree in direction (up words need a rise, down words a fall) and in kind (a number
// followed by % must be one of HealthLine's percentages, any other one of its amounts), so "rose by 88" for a fall
// of 88, or "fell by 70 ng/mL" for a fall of 70%, is dropped (Opus review).

type ChangeKind = 'pct' | 'amt'
/** 'none' = direction not known (a change printed without a sign or verb, or 0): accepted either way. */
type ChangeDir = 'up' | 'down' | 'none'
const fact = (kind: ChangeKind, dir: ChangeDir, n: number): string => `${kind}|${dir}|${n}`

/** The numbers HealthLine allows a sentence to use, and among them the ones that may be used as a change. */
export class AllowedNumbers extends Set<number> {
  /** Every change's size, whatever its direction and kind. */
  readonly changes = new Set<number>()
  /** Each change as kind|direction|size: what numbersAllowed checks. */
  readonly facts = new Set<string>()
  addChange(kind: ChangeKind, dir: ChangeDir, n: number): void {
    this.changes.add(n)
    this.facts.add(fact(kind, dir, n))
  }
  /** Adds every number (and change) of another set. */
  addAll(other: Set<number>): this {
    for (const n of other) this.add(n)
    if (other instanceof AllowedNumbers) {
      for (const n of other.changes) this.changes.add(n)
      for (const f of other.facts) this.facts.add(f)
    }
    return this
  }
  /** True when HealthLine worked out this change: same size and kind, and the same direction when both are known. */
  hasChange(c: { n: number; kind: ChangeKind; dir: ChangeDir }): boolean {
    const dirs: ChangeDir[] = c.dir === 'none' ? ['up', 'down', 'none'] : [c.dir, 'none']
    return dirs.some((d) => this.facts.has(fact(c.kind, d, c.n)))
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

const UP_WORD = /\b(?:ris(?:e|es|en|ing)|rose|increas\w*|climb\w*|gain\w*|up|higher)\b/i
const DOWN_WORD = /\b(?:fell|fall\w*|drop\w*|decreas\w*|declin\w*|down|lower|loss|reduction)\b/i

/** Numbers a sentence uses as a change: whether written with a minus sign, a percentage or an amount, and the
 *  direction its words or sign give ('none' for "changed by", "a difference of"). */
export function changesIn(text: string): { n: number; minus: boolean; kind: ChangeKind; dir: ChangeDir }[] {
  const out: { n: number; minus: boolean; kind: ChangeKind; dir: ChangeDir }[] = []
  const seen = new Set<number>()
  for (const re of CHANGE_ROLES) {
    for (const m of text.matchAll(re)) {
      const raw = m[m.length - 1]
      const at = (m.index ?? 0) + m[0].lastIndexOf(raw)
      if (seen.has(at)) continue
      seen.add(at)
      const n = numbersIn(raw)[0]
      if (n === undefined) continue
      const minus = /[-\u2212]\s*$/u.test(text.slice(Math.max(0, at - 1), at))
      const plus = /\+\s*$/u.test(text.slice(Math.max(0, at - 1), at))
      const kind: ChangeKind = /^\s*(?:%|per\s?cent\b)/i.test(text.slice(at + raw.length)) ? 'pct' : 'amt'
      const words = m[0].slice(0, m[0].length - raw.length)
      const up = UP_WORD.test(words) && !DOWN_WORD.test(words)
      const down = DOWN_WORD.test(words) && !UP_WORD.test(words)
      const dir: ChangeDir = minus ? 'down' : plus ? 'up' : up ? 'up' : down ? 'down' : 'none'
      out.push({ n, minus, kind, dir })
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
/** Inside such a key, the fields that hold the change itself (signed): not its counts, months, limits or dates. */
const CHANGE_LEAF = /^(?:abs|by|pct|percent|perYear|delta|diff|difference|change|value)$/
const PCT_LEAF = /^(?:pct|percent)$/
/** Text that explains a limit, not a change ("a change beyond +49% or -33%"): its signed numbers are not changes. */
const NOT_CHANGE_TEXT = /^(?:basis|source|formula)$/

/** A test measured in % (HbA1c, haematocrit): its amounts are written with % too ("up by 0.1 %"). */
const PERCENT_UNIT = (o: Record<string, unknown>): boolean => typeof o.unit === 'string' && o.unit.trim() === '%'

function collect(input: unknown, skipIds: boolean): AllowedNumbers {
  const set = new AllowedNumbers()
  const walk = (v: unknown, inChange: boolean, key: string, unitPct = false): void => {
    if (typeof v === 'number') {
      if (Number.isFinite(v)) {
        set.add(v)
        set.add(Math.abs(v))
        // A signed change field: its size, as a percentage or an amount, in the direction of its sign. An amount of a
        // test measured in % may be written either way.
        if (inChange && CHANGE_LEAF.test(key)) {
          const dir: ChangeDir = v > 0 ? 'up' : v < 0 ? 'down' : 'none'
          const pct = PCT_LEAF.test(key)
          set.addChange(pct ? 'pct' : 'amt', dir, Math.abs(v))
          if (!pct && unitPct) set.addChange('pct', dir, Math.abs(v))
        }
      }
    } else if (typeof v === 'string') {
      for (const n of numbersIn(v)) set.add(n)
      // A change printed in words ("down by 18", "-88 ng/mL (-70%)") may be repeated as that change.
      if (!NOT_CHANGE_TEXT.test(key)) for (const c of changesIn(v)) set.addChange(c.kind, c.dir, c.n)
    } else if (Array.isArray(v)) {
      for (const x of v) walk(x, inChange, key, unitPct)
    } else if (v && typeof v === 'object') {
      const o = v as Record<string, unknown>
      const pctHere = unitPct || PERCENT_UNIT(o)
      for (const [k, x] of Object.entries(o)) if (!skipIds || !ID_KEY.test(k)) walk(x, inChange || CHANGE_KEY.test(k), k, pctHere)
    }
  }
  walk(input, false, '')
  return set
}

/** A finding's own wording and counts for a sentence that cites some of its results. The wording also prints values
 *  of the finding's results ("rose from 100 to 120"); a value of a result the sentence does not cite is left out,
 *  so it can only be stated by citing that result too (audit A12). */
export function findingNumbers(finding: unknown, uncitedValues: Set<number>): AllowedNumbers {
  const all = recordNumbers(finding)
  const out = new AllowedNumbers()
  for (const n of all) if (!uncitedValues.has(n)) out.add(n)
  for (const f of all.facts) {
    const [kind, dir, n] = f.split('|')
    if (!uncitedValues.has(Number(n))) out.addChange(kind as ChangeKind, dir as ChangeDir, Number(n))
  }
  return out
}

/** Small counting words the prompts allow as digits too ("2 results"), and ordinary list numbers. */
const ALWAYS = new Set([0, 1, 2])

/** True when every number in the sentence is one the input holds (equal as numbers: "2.10" matches 2.1), and every
 *  number used as a change is one of the input's changes, of the same kind (% or amount) and, when the words say,
 *  the same direction. A minus-signed number may also be a negative value the input holds as it is (a base excess
 *  of -2). */
export function numbersAllowed(text: string, allowed: Set<number>): boolean {
  if (!numbersIn(text).every((n) => ALWAYS.has(n) || allowed.has(n))) return false
  const has = (c: { n: number; kind: ChangeKind; dir: ChangeDir }): boolean => allowed instanceof AllowedNumbers && allowed.hasChange(c)
  return changesIn(text).every((c) => has(c) || (c.minus && allowed.has(-c.n)))
}
