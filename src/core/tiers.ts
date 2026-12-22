// Reference ranges printed as labelled levels, one per line:
//   Desirable: < 200 / Borderline: 200 - 239 / High: >= 240          (cholesterol)
//   Normal: < 5.7 / Prediabetes: 5.7 - 6.4 / Diabetes: > 6.4          (HbA1c)
//   Deficiency: < 25 / Insufficiency: 25 - 74 / Sufficiency: 75 - 250 / Toxicity: > 250   (vitamin D)
//   Fasting Nl.: 70 - 110 / Fasting Impaired: 110 - 125 / ... / Post Prandial: < 140      (glucose)
// The healthy level is chosen by its printed name only, never by its place in the list and never by where the
// result falls. Levels for a condition (fasting, after a meal, men, women) apply only when the test says so.
// Pure: no I/O. See docs/ARCHITECTURE.md ("Ranges printed as levels").
import { parseRange, type NumberOptions, type ParsedRange } from './parse'

export interface Tier {
  /** The level's name as printed, without the colon ("Desirable", "Fasting Nl."). */
  label: string
  /** The range text as printed after the colon ("< 200", "200 - 239"). */
  rangeText: string
  range: ParsedRange
}

const fold = (s: string) =>
  s
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()

/** "Desirable: < 200" -> a tier; anything else -> null. The name has no digits and is at most five words. */
export function parseTierLine(text: string, opts: NumberOptions = {}): Tier | null {
  const m = /^\s*([^\d<>≤≥=:]{2,40}?)\s*:\s*(.+?)\s*$/u.exec(text)
  if (!m) return null
  const label = m[1].trim()
  if (!/\p{L}{2}/u.test(label) || label.split(/\s+/).length > 5) return null
  const range = parseRange(m[2], opts)
  return range ? { label, rangeText: m[2].trim(), range } : null
}

/** Names that mean "the healthy range" (English, French, Arabic). Each must be a whole word. */
const NORMAL_WORDS = ['normal', 'nl', 'desirable', 'optimal', 'sufficiency', 'sufficient', 'reference', 'souhaitable', 'optimale', 'suffisance', 'طبيعي', 'مرغوب']
/** Conditions a level may be printed for. The level applies only when the test is that condition's test. */
const CONDITIONS: { words: string[][]; testIds: string[] }[] = [
  { words: [['fasting'], ['a', 'jeun'], ['fbs']], testIds: ['glucose-fasting', 'insulin-fasting'] },
  { words: [['post', 'prandial'], ['postprandial'], ['pp'], ['after', 'meal'], ['post', 'prandiale']], testIds: ['glucose-pp'] },
  { words: [['random']], testIds: ['glucose-random'] },
  // Sex and age decide by the person, not the test: never chosen here (Review asks).
  { words: [['male'], ['female'], ['men'], ['women'], ['homme'], ['femme'], ['adult'], ['adults'], ['child'], ['children'], ['enfant']], testIds: [] }
]

const hasWords = (toks: string[], words: string[]) => words.every((w) => toks.includes(w))

/**
 * The index of the level that is the healthy range for this test, or null when it cannot be told for certain:
 * no level is named normal/desirable/sufficiency, several are, or the only one is for a condition this test is not.
 */
export function chooseNormalTier(tiers: Tier[], testId: string | null): number | null {
  const fits: number[] = []
  tiers.forEach((t, i) => {
    const toks = fold(t.label).split(' ')
    if (!NORMAL_WORDS.some((w) => toks.includes(w))) return
    // Every condition printed must hold: "Female fasting normal" needs a woman as well as a fasting test.
    const conds = CONDITIONS.filter((c) => c.words.some((w) => hasWords(toks, w)))
    if (!conds.every((c) => testId !== null && c.testIds.includes(testId))) return
    fits.push(i)
  })
  return fits.length === 1 ? fits[0] : null
}

/** Decimal places printed in a number ("6.4" -> 1). */
const placesOf = (text: string): number => {
  const m = /\d[.,](\d+)/.exec(text)
  return m ? m[1].length : 0
}

/**
 * Does `next` carry on the ladder of levels that ends with `prev`? "200 - 239" then ">= 240", "5.7 - 6.4" then
 * "> 6.4", "< 25" then "25 - 74": the next level starts where the last one ended, or one printed step later.
 */
export function continuesTiers(prev: Tier, next: Tier): boolean {
  const step = Math.pow(10, -Math.max(placesOf(prev.rangeText), placesOf(next.rangeText)))
  const up = prev.range.high !== null && next.range.low !== null ? next.range.low - prev.range.high : null
  if (up !== null && up >= -1e-9 && up <= step + 1e-9) return true
  // Descending ladders ("High: > 60" then "Low: < 40" are not continuous; "> 60" then "40 - 60" is).
  const down = prev.range.low !== null && next.range.high !== null ? prev.range.low - next.range.high : null
  return down !== null && down >= -1e-9 && down <= step + 1e-9
}
