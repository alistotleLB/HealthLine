// The model never types a result's value, unit, lab range, status or change (audit A18). It writes a placeholder
// that points to the result, e.g. "Your LDL cholesterol was [value:<resultId>], [status:<resultId>].", and HealthLine
// fills it in from the records. Whatever the model does type is checked by the job it does in the sentence: a number
// must be a date, a count HealthLine worked out, the person's age, or a dose or measurement of a cited timeline
// entry. This file reads the sentence: it finds the placeholders, test names, entries, flags, doses and dates in it.
// claim-binding.ts then proves every claim the sentence makes with them, and drops it when any word is left that is
// neither proven nor plain.
import { monthsBetween } from '../../core/calc'
import { CATALOGUE } from '../db/catalogue'
import { bindingHolds, changeSign, DATE_MARK, type DayParts, type Dose, fitsDay, isPlainWord, markOf } from './claim-binding'

export type Side = 'high' | 'low' | 'out' | 'normal'
type Sides = Record<Side, Set<number>>

/** A change HealthLine worked out: signed, in `unit`. */
export interface FactChange {
  by: number
  percent?: number | null
  unit: string | null
  /** The id of the result it was compared with, when known. */
  from?: string
  /** HealthLine's verdict: bigger than usual day-to-day variation. Null or absent when there is none. */
  beyond?: boolean | null
}

/** One result (or calculated value) a placeholder may point to, exactly as HealthLine would write it. */
export interface Fact {
  /** Which test it belongs to. */
  test: string
  value: string | null
  unit: string | null
  range: string | null
  /** high, low, normal, partly high, partly low; anything else means no comparison. */
  status: string | null
  /** yyyy-mm-dd */
  day: string | null
  /** The full time of collection, when it is known: two results of one day are not both the latest. */
  at?: string | null
  /** Its comparison group, as History has them (segmentsOf): results of different groups are never compared. */
  group?: string | null
  flag?: string | null
  change?: FactChange
  changeFirst?: FactChange
  /** Rate per year; its unit already says "per year". */
  rate?: { perYear: number; unit: string | null }
  /** A calculated value: the results it rests on, cited instead of its own id. */
  basedOn?: string[]
}

/** What one test's sentences may count: how many results it has, how many were on each side of the range, the same of
 *  reports (as HealthLine's own wording gives them), and HealthLine's own periods. */
interface TestCounts {
  totals: Set<number>
  sides: Sides
  reports: { totals: Set<number>; sides: Sides }
  months: Set<number>
}

/** A stretch of results HealthLine described: "over 5 results and 29 months", from one result to another. */
export interface Stretch {
  results: number
  months: number
  from?: string
  to?: string
}

/** A cited entry of the timeline. */
export interface EntryFacts {
  titles: string[]
  texts: string[]
  /** The words of its texts, in lower case. */
  words: string[]
  days: Set<string>
  /** The day of the entry itself. */
  day: string | null
  change: 'start' | 'dose' | 'stop' | null
  medicine: boolean
  takingNow: boolean
  /** When it was so: the medicine was taken (at which dose), the symptom lasted. A null end means still. */
  spans: { from: string; to: string | null; dose?: string | null }[]
  /** The measurement ("82.4 kg"). */
  amount: number | null
  /** A doctor's note: what it says. Its title is who wrote it. */
  note: string | null
}

const noSides = (): Sides => ({ high: new Set(), low: new Set(), out: new Set(), normal: new Set() })

/** Everything the placeholders and checks need, built from the model's exact input. */
export class Records {
  readonly facts = new Map<string, Fact>()
  readonly names = new Map<string, Set<string>>()
  readonly counts = new Map<string, TestCounts>()
  readonly units = new Set<string>()
  /** Days any sentence may name: today and the report dates. */
  readonly days = new Set<string>()
  /** The newest time of a test when the records given here do not show it (null: a newer result exists elsewhere). */
  readonly newest = new Map<string, string | null>()
  /** Tests not all of whose results are here: their first or highest result, "always" and "never" are not known. */
  readonly partial = new Set<string>()
  /** ...except the first comparable one, when HealthLine named it. */
  readonly oldest = new Map<string, string>()
  /** The way a test moved, from HealthLine's own findings: 1 up, -1 down. */
  readonly directions = new Map<string, Set<number>>()
  /** Tests that moved the same way at every result, and which way. */
  readonly sustained = new Map<string, number>()
  /** Tests whose newest results HealthLine found to be the only unusual ones. */
  readonly unusual = new Set<string>()
  /** Tests whose evidence here is one whole unbroken run, though older or other results may exist. */
  readonly runs = new Set<string>()
  /** Pairs of results that differ by more than usual day-to-day variation, as "from>to". */
  readonly beyond = new Set<string>()
  readonly stretches = new Map<string, Stretch[]>()
  /** How many reports in a row were on one side of the range. */
  readonly streaks = new Map<string, Sides>()
  /** The same runs, with the months from their first report to their last. */
  readonly runSpans = new Map<string, { side: Side; reports: number; months: number }[]>()
  /** The day of every report of the person, one for each; null when they are not all known here. */
  reportDays: string[] | null = null
  /** The results of the report a summary is about. */
  readonly anchors = new Set<Fact>()
  /** Texts with digits that are not values: a formula's name ("CKD-EPI 2021"). */
  readonly fixedTexts = new Set<string>()
  readonly entries = new Map<string, EntryFacts>()
  /** The catalogue's sample of a test ("serum", "urine"); absent when the catalogue does not know the test. */
  readonly samples = new Map<string, string>()
  ageYears: number | null = null

  addFact(id: unknown, f: Fact): void {
    if (typeof id !== 'string' || !id) return
    this.facts.set(id, f)
    this.addUnit(f.unit)
  }

  addUnit(unit: unknown): void {
    if (typeof unit === 'string' && unit.trim()) this.units.add(unit.trim())
  }

  addDay(day: unknown): void {
    if (typeof day === 'string' && /^\d{4}-\d{2}-\d{2}/.test(day)) this.days.add(day.slice(0, 10))
  }

  /** A test's name, plus the forms people use: without the part in brackets or after a comma, the other way round
   *  ("Glucose, fasting": "fasting glucose"), one or many, its capitals ("LDL") and the English names the catalogue
   *  knows it by. Never a form that is another test's name: "TSH receptor antibodies" are not "TSH". */
  addName(name: unknown, test: string, testId?: unknown): void {
    const own = (typeof testId === 'string' ? testId : test).replace(/^calc(?:ulated)?:/, '')
    const known = CATALOGUE.find((t) => t.id === own)
    if (known) this.samples.set(test, known.specimen)
    if (typeof name === 'string' && name.trim()) {
      const whole = name.trim()
      const bare = whole.replace(/\s*\([^)]*\)/g, '').trim()
      const head = bare.split(',')[0].trim()
      const forms = [whole, bare, head]
      const added = /\(([^)]+)\)/.exec(whole)?.[1] ?? (bare.includes(',') ? bare.slice(bare.indexOf(',') + 1).trim() : null)
      if (added && added !== 'calculated') forms.push(`${added} ${head}`)
      // "HDL" is not the short form of "Non-HDL cholesterol" or of a ratio.
      if (!/\/|\bratio\b/i.test(whole)) forms.push(...(whole.match(/(?<!\bnon-)(?<![\p{L}\d])(?:\p{L}*\p{Lu}[\p{L}\d]*\p{Lu}[\p{L}\d]*|[A-Z]\d{1,2})(?![\p{L}\d])/giu)?.filter((x) => /\p{Lu}.*\p{Lu}|\p{Lu}\d/u.test(x)) ?? []))
      for (const f of [...forms]) if (/^\p{L}{4,}$/u.test(f)) forms.push(/s$/i.test(f) ? f.slice(0, -1) : `${f}s`)
      for (const f of forms) if ((f === whole && !known) || !otherTests(f, known?.name ?? whole, own)) this.addForm(f, test)
    }
    if (typeof testId !== 'string') return
    for (const a of known?.aliases ?? []) if (a.lang === 'en' && a.text.length >= 3) this.addForm(a.text, test)
  }

  private addForm(form: string, test: string): void {
    const key = form.trim().toLowerCase()
    if (key.length < 2 || isPlainWord(key)) return
    this.names.set(key, (this.names.get(key) ?? new Set()).add(test))
  }

  /** When a test's newest result was collected, which "latest", "now" and "is" need; null when it is not known. */
  latestTime(test: string): string | null {
    const given = this.newest.get(test)
    return given !== undefined ? given : (this.timesOf(test).at(-1) ?? null)
  }

  earliestTime(test: string): string | null {
    return this.oldest.get(test) ?? (this.partial.has(test) ? null : (this.timesOf(test)[0] ?? null))
  }

  private timesOf(test: string): string[] {
    return [...this.facts.values()].flatMap((f) => (f.test === test && f.day ? [f.at ?? f.day] : [])).sort()
  }

  isAnchor(f: Fact): boolean {
    return this.anchors.has(f)
  }

  countsOf(test: string): TestCounts {
    let c = this.counts.get(test)
    if (!c) this.counts.set(test, (c = { totals: new Set(), sides: noSides(), reports: { totals: new Set(), sides: noSides() }, months: new Set() }))
    return c
  }

  /** How many results a test has, or how many of them were on one side of the range; of: 'reports' counts reports. */
  addCount(test: string, n: unknown, side?: Side, of?: 'reports'): void {
    if (typeof n !== 'number' || !Number.isFinite(n)) return
    const c = of ? this.countsOf(test).reports : this.countsOf(test)
    if (side) c.sides[side].add(n)
    else c.totals.add(n)
  }

  addMonths(test: string, n: unknown): void {
    if (typeof n === 'number' && Number.isFinite(n)) this.countsOf(test).months.add(n)
  }

  addStretch(test: string, s: Stretch): void {
    this.stretches.set(test, [...(this.stretches.get(test) ?? []), s])
  }

  addStreak(test: string, n: number, side: Side, months: unknown): void {
    if (typeof months === 'number' && Number.isFinite(months)) this.runSpans.set(test, [...(this.runSpans.get(test) ?? []), { side, reports: n, months }])
    let c = this.streaks.get(test)
    if (!c) this.streaks.set(test, (c = noSides()))
    c[side].add(n)
  }

  /** The runs of reports in a row on one side of the range, from the results themselves: only when all are here. */
  addStreaks(test: string): void {
    const reports = new Map<string, (string | null)[]>()
    for (const f of this.facts.values()) if (f.test === test && f.day) reports.set(f.at ?? f.day, [...(reports.get(f.at ?? f.day) ?? []), f.status])
    const list = [...reports].sort((a, b) => (a[0] < b[0] ? -1 : 1))
    for (const side of ['high', 'low', 'out', 'normal'] as const) {
      let run: string[] = []
      for (const [at, st] of [...list, ['', []] as [string, string[]]]) {
        if (st.length && st.every((x) => (side === 'out' ? x === 'high' || x === 'low' : x === side))) run.push(at.slice(0, 10))
        else {
          if (run.length) this.addStreak(test, run.length, side, monthsBetween(run[0], run.at(-1)!))
          run = []
        }
      }
    }
  }

  /** What HealthLine's own wording of a finding says of a test: "above the lab range on 3 of 5 reports", "the 4 results
   *  before it were inside the range", the way it moved and whether at every result. `ids` are its results. */
  addWording(test: string, wording: unknown, f: { ids: string[]; results: unknown; months: unknown }): void {
    this.addMonths(test, f.months)
    if (typeof wording !== 'string') return
    const [from, to] = [f.ids[0], f.ids.at(-1)]
    for (const m of wording.matchAll(/\b(?:(went up|rose|higher than)|went down|fell|lower than)\b/g)) this.directions.set(test, (this.directions.get(test) ?? new Set()).add(m[1] ? 1 : -1))
    const steady = /\bwith no (fall|rise) in between/.exec(wording)
    if (steady) {
      this.sustained.set(test, steady[1] === 'fall' ? 1 : -1)
      if (typeof f.results === 'number' && /\bAll of them were inside the lab range/.test(wording)) this.addCount(test, f.results, 'normal')
    }
    if (typeof f.results === 'number' && typeof f.months === 'number' && !/ the lab range on \d+ (?:of|reports)\b/.test(wording)) this.addStretch(test, { results: f.results, months: f.months, from, to })
    if (from && to && /\bby more than usual day-to-day variation\b/.test(wording)) this.beyond.add(`${from}>${to}`)
    if (/\balone is not a pattern\b/.test(wording)) this.unusual.add(test)
    for (const m of wording.matchAll(/\b(above|below) the lab range on (\d+)(?: of (\d+))? reports( in a row)?/g)) {
      const side = m[1] === 'above' ? 'high' : 'low'
      if (m[4]) this.addStreak(test, Number(m[2]), side, f.months)
      this.addCount(test, Number(m[2]), side, 'reports')
      if (m[3]) this.addCount(test, Number(m[3]), undefined, 'reports')
    }
    for (const m of wording.matchAll(/\bthe (\d+) results before (?:it|them) were inside/g)) this.addCount(test, Number(m[1]), 'normal')
  }

  /** A timeline entry: its title, its texts (doses, measurements) and its days. Given twice, what it holds is added. */
  addEntry(id: unknown, titles: unknown[], source: unknown, about: Partial<Pick<EntryFacts, 'day' | 'change' | 'medicine' | 'takingNow' | 'spans' | 'amount' | 'note'>> = {}): void {
    if (typeof id !== 'string') return
    const e: EntryFacts = this.entries.get(id) ?? { titles: [], texts: [], words: [], days: new Set<string>(), day: null, change: null, medicine: false, takingNow: false, spans: [], amount: null, note: null }
    for (const t of titles) if (typeof t === 'string' && t.trim()) e.titles.push(t.trim())
    const walk = (v: unknown, key: string): void => {
      if (typeof v === 'string') {
        if (/^(?:id|key)$|Ids?$/.test(key)) return // HealthLine's own codes are never a source of numbers (A57)
        if (/^\d{4}-\d{2}-\d{2}$/.test(v)) e.days.add(v)
        else {
          e.texts.push(v)
          e.words.push(...(v.toLowerCase().match(/[\p{L}']+/gu) ?? []))
        }
      } else if (Array.isArray(v)) for (const x of v) walk(x, key)
      else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, k)
    }
    walk(source, '')
    this.entries.set(id, Object.assign(e, about))
  }
}

const headOf = (name: string): string => name.replace(/\s*\((?:fasting|random|calculated)\)/i, '').split(',')[0].trim().toLowerCase()
/** Whether a form of a name is what the catalogue calls another test. "Glucose" may be short for either glucose. */
function otherTests(form: string, name: string, own: string): boolean {
  const key = form.trim().toLowerCase()
  const calls = (t: (typeof CATALOGUE)[number]): boolean => [t.name, ...t.aliases.filter((a) => a.lang === 'en').map((a) => a.text)].some((x) => x.toLowerCase() === key)
  const hits = CATALOGUE.filter(calls)
  return !hits.some((t) => t.id === own) && hits.some((t) => headOf(t.name) !== headOf(name))
}

// ---------------------------------------------------------------------------------------------------------------
// The words the app fills in
// ---------------------------------------------------------------------------------------------------------------

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

function dayText(day: string): string {
  const [y, m, d] = day.split('-').map(Number)
  return `${d} ${MONTH_NAMES[m - 1].slice(0, 3)} ${y}`
}

const STATUS_TEXT: Record<string, string> = {
  high: 'above the lab range',
  low: 'below the lab range',
  normal: 'within the lab range',
  'partly high': 'partly above the lab range',
  'partly low': 'partly below the lab range'
}

/** A percentage as the screens show it (renderer lib/format.ts fmtPct): whole, one decimal below 1%. */
export function roundPercent(pct: number): number {
  const size = Number(Math.abs(pct).toFixed(Math.abs(pct) < 1 && pct !== 0 ? 1 : 0))
  return size === 0 ? 0 : Math.sign(pct) * size
}

const withUnit = (n: string, unit: string | null): string => (unit ? `${n} ${unit}` : n)

function changeText(c: FactChange | undefined): string | null {
  if (!c || !Number.isFinite(c.by)) return null
  const way = changeSign(c)
  if (way === 0) return 'did not change'
  const pct = typeof c.percent === 'number' && c.unit !== '%' ? Math.abs(roundPercent(c.percent)) : null
  const verb = way > 0 ? 'rose' : 'fell'
  // Smaller than the shown values can tell (5.6 and 5.6, exactly 1% apart): never "did not change", and no amount that
  // the values shown would contradict (audit A16).
  if (Math.sign(c.by) !== way) return pct ? `${verb} by ${pct}%` : `${verb} slightly`
  return `${verb} by ${withUnit(String(Math.abs(c.by)), c.unit)}${pct === null ? '' : ` (${pct}%)`}`
}

export type Kind = 'value' | 'range' | 'status' | 'date' | 'change' | 'change_from_first' | 'rate'

function fill(kind: Kind, f: Fact): string | null {
  switch (kind) {
    case 'value':
      return f.value === null ? null : withUnit(f.value, f.unit)
    case 'range':
      return f.range
    case 'status':
      return STATUS_TEXT[f.status ?? ''] ?? null
    case 'date':
      return f.day ? dayText(f.day) : null
    case 'change':
      return changeText(f.change)
    case 'change_from_first':
      return changeText(f.changeFirst)
    case 'rate': {
      if (!f.rate || !Number.isFinite(f.rate.perYear)) return null
      const n = f.rate.perYear
      return n === 0 ? 'has not changed over the period' : `is ${n > 0 ? 'rising' : 'falling'} by about ${withUnit(String(Math.abs(n)), f.rate.unit)}`
    }
  }
}

/** The part of every prompt that explains the placeholders. */
export const PLACEHOLDER_RULES = `Placeholders for results:
- Never type a result's value, unit, lab range, status, change or rate yourself. Write a placeholder with the result's exact id from the input, and HealthLine fills it in:
  [value:ID] becomes the value with its unit, e.g. "140 mg/dL".
  [status:ID] becomes "above the lab range", "below the lab range" or "within the lab range". Use it only when the input gives that result a status of high, low or normal, or partly outside.
  [range:ID] becomes the lab's range, e.g. "70 - 99 mg/dL".
  [date:ID] becomes the day the result was collected, e.g. "14 Feb 2025".
  [change:ID] becomes the change from the previous result, as a verb: "rose by 12 mg/dL (9%)" or "fell by 12 mg/dL (9%)".
- Use a placeholder only when the input holds that fact for that id. Write no unit after a placeholder.
- Name the test just before its placeholders, and keep to one test per sentence where you can.
- Example: "Your LDL cholesterol was [value:ID] on [date:ID], [status:ID]." Example: "Since the previous report your LDL cholesterol [change:ID]."
- Everything one part of a sentence says must be about one result: never put one result's status, range or date beside another's value. Give an older result its date.
- Write about results in the past tense ("was"). Use "latest", "current", "now" or "is" only for the newest result of that test, and never when "newerResultExists" is true or "latestResultAt" is later.
- [range:ID] comes after the words "lab range" or right after [status:ID]; it is never the result itself.
- The only numbers you may type are dates, counts of results, reports or months that the input gives, the person's age, and doses or measurements of a timeline entry you cite (with their unit).
- HealthLine throws away a sentence that types a result's value, a range limit, a change, or a status that is not true of the results it cites.
- HealthLine checks every word, and throws away a sentence with a claim it can't check. Use plain words it knows: "was", "rose", "fell", "increased", "decreased", "higher than", "lower than", "changed", "did not change"; "above", "below", "within" or "outside the lab range", "high", "low", "normal"; "latest", "previous", "first", "highest", "lowest"; "3 of 5 reports", "over 5 results and 29 months". Never "slightly", "well above", "doubled", "stable", "improved", "good", "all your other results", "recently" or "last year": name the test, or give the date.`

// ---------------------------------------------------------------------------------------------------------------
// Checks
// ---------------------------------------------------------------------------------------------------------------

const TOKEN = /\[(value|range|status|date|change_from_first|change|rate):([^\]\s]+)\]/g
/** Stands for a filled placeholder (one private-use character each) and for text already dealt with. */
const MARK = 0xe000
const BLANK = '\u00a4'
const blank = (s: string): string => BLANK.repeat(s.length)
const esc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const sameUnit = (a: string, b: string | null): boolean => {
  const n = (u: string): string => u.toLowerCase().replace(/[\u00b5\u03bc]/g, 'u').replace(/\s+/g, '')
  return b !== null && n(a) === n(b)
}

const MON = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?'
const DAY = '(\\d{1,2})(?:st|nd|rd|th)?'
const monthNo = (s: string): number => MONTHS.indexOf(s.slice(0, 3).toLowerCase()) + 1
const DATE_FORMS: { re: string; read: (g: string[]) => DayParts }[] = [
  { re: '\\b(\\d{4})-(\\d{2})-(\\d{2})\\b', read: (g) => ({ y: +g[0], m: +g[1], d: +g[2] }) },
  { re: `\\b${DAY}\\s+(?:of\\s+)?${MON},?\\s+(\\d{4})\\b`, read: (g) => ({ d: +g[0], m: monthNo(g[1]), y: +g[2] }) },
  { re: `\\b${MON}\\s+${DAY},?\\s+(\\d{4})\\b`, read: (g) => ({ m: monthNo(g[0]), d: +g[1], y: +g[2] }) },
  { re: `\\b${MON},?\\s+(\\d{4})\\b`, read: (g) => ({ m: monthNo(g[0]), y: +g[1] }) },
  { re: `\\b${DAY}\\s+(?:of\\s+)?${MON}(?![\\p{L}])`, read: (g) => ({ d: +g[0], m: monthNo(g[1]) }) },
  { re: `\\b(?:in|since|during|before|after|until|from|to|and|of|early|late|mid)[\\s-]+((?:19|20)\\d{2})\\b(?![.,]?\\d)`, read: (g) => ({ y: +g[0] }) },
  { re: '\\b((?:19|20)\\d{2})(?=\\s+(?:report|result|test|one)s?\\b)', read: (g) => ({ y: +g[0] }) },
  // A month alone ("your June LDL"), with a capital; "May" only where a month is meant.
  { re: `(?<![\\p{L}\\d])${MON}(?![\\p{L}\\d])`, read: (g) => ({ m: monthNo(g[0]) }) }
]

/**
 * Fills in a sentence's placeholders and checks everything else it says against the results and entries it cites.
 * Null when anything does not hold: the sentence is then dropped. `ids` are the ids it cites, all known to the
 * caller; a result a placeholder points to is added to them when `allowed` lets it be cited. `question`: a draft
 * question for the doctor, which may use the words of asking. `prior`: the day of the timeline entry that the sentence
 * shown before this one was about ("after that start"); `entryDay` gives it for the next. `quote`: the doctor's note
 * that the text quotes, for the checks on advice and causes.
 */
export function fillAndCheck(
  text: string,
  ids: string[],
  rec: Records,
  allowed: (id: string) => boolean,
  { question = false, prior = null }: { question?: boolean; prior?: string | null } = {}
): { text: string; ids: string[]; entryDay: string | null; quote?: string } | null {
  const note = ids.length === 1 ? rec.entries.get(ids[0]) : undefined
  const quoted = note ? quoteNote(text, note) : null
  if (quoted) return { text: quoted, ids: [...ids], entryDay: note!.day, quote: note!.note! }
  const cited = new Set(ids)
  const tokens: { kind: Kind; id: string; fact: Fact; out: string }[] = []
  let bad = /[\ue000-\uf8ff\u00a4]/.test(text)
  let base = text.replace(TOKEN, (_m, kind: Kind, id: string) => {
    const fact = rec.facts.get(id)
    const out = fact ? fill(kind, fact) : null
    const cites = fact?.basedOn ?? [id]
    if (!fact || out === null || tokens.length >= 200 || !cites.every(allowed)) {
      bad = true
      return ''
    }
    for (const c of cites) cited.add(c)
    tokens.push({ kind, id, fact, out })
    return String.fromCharCode(MARK + tokens.length - 1)
  })
  // A placeholder HealthLine does not know, or a code left in the text.
  if (bad || /\[\s*[a-z_ ]+:|[0-9a-f]{8}-[0-9a-f]{4}-/i.test(base)) return null
  const tokenAt = (s: string, i: number): (typeof tokens)[number] | undefined => tokens[s.charCodeAt(i) - MARK]
  // A dash right before a number would turn its sign round ("-90 mg/dL"). Before a status it is only a dash.
  for (const m of base.matchAll(/[-\u2010-\u2015\u2212]\s*([\ue000-\uefff]|(?<=\s[-\u2010-\u2015\u2212])\d)/g)) {
    const t = tokenAt(m[1], 0)
    if (!t || (t.kind !== 'status' && t.kind !== 'date')) return null
  }

  // A unit typed after a placeholder: dropped from the text when it repeats the result's own, else the sentence goes.
  const units = [...rec.units].sort((a, b) => b.length - a.length)
  const unitRe = units.length ? new RegExp(`^\\s*(${units.map(esc).join('|')})(?![\\p{L}\\d/])`, 'iu') : null
  for (let i = 0; i < base.length; i++) {
    const t = tokenAt(base, i)
    if (!t || t.kind === 'status' || t.kind === 'date') continue
    const m = unitRe?.exec(base.slice(i + 1))
    if (!m) continue
    if (!sameUnit(m[1], t.fact.unit)) return null
    base = base.slice(0, i + 1) + base.slice(i + 1 + m[0].length)
  }

  const facts = [...cited].map((id) => rec.facts.get(id)).filter((f): f is Fact => !!f)
  for (const t of tokens) if (!facts.includes(t.fact)) facts.push(t.fact)
  const entries = [...cited].map((id) => rec.entries.get(id)).filter((e): e is NonNullable<typeof e> => !!e)

  // From here `work` is the same text, same length, with what has been dealt with blanked out.
  let work = base.replace(/[\u2018\u2019]/g, "'")
  const cover = (re: RegExp): void => {
    work = work.replace(re, blank)
  }
  const phrase = (s: string): RegExp => new RegExp(`(?<![\\p{L}\\d])${esc(s)}(?![\\p{L}\\d])`, 'giu')
  // The lab's own flag, quoted ('the flag "H"'), is not a status in words.
  const flags: { at: number; flag: string }[] = []
  for (const flag of new Set(facts.flatMap((f) => (f.flag ? [f.flag] : []))))
    work = work.replace(new RegExp(`["\\u201c]${esc(flag)}["\\u201d]`, 'gu'), (m, at: number) => {
      flags.push({ at, flag })
      return blank(m)
    })
  for (const s of rec.fixedTexts) cover(phrase(s))
  const titles: { at: number; entries: EntryFacts[] }[] = []
  for (const t of [...new Set(entries.flatMap((e) => e.titles))].sort((x, y) => y.length - x.length))
    work = work.replace(phrase(t), (m, at: number) => {
      titles.push({ at, entries: entries.filter((e) => e.titles.includes(t)) })
      return blank(m)
    })

  // Which tests the sentence names, and where.
  const named: { at: number; end: number; tests: Set<string> }[] = []
  for (const [name, tests] of [...rec.names].sort((a, b) => b[0].length - a[0].length))
    work = work.replace(phrase(name), (m, at: number) => {
      named.push({ at, end: at + m.length, tests })
      return blank(m)
    })
  named.sort((a, b) => a.at - b.at)
  const before = (at: number): Set<string> | undefined => named.filter((n) => n.at < at).pop()?.tests

  // A placeholder must belong to the test named just before it ("your LDL was [value of glucose]" is dropped), or
  // the sentence lists its tests and their placeholders in the same order.
  const placed = [...base].flatMap((_c, i) => {
    const t = tokenAt(base, i)
    return t ? [{ at: i, t }] : []
  })
  const near = placed.every(({ at, t }) => {
    const n = before(at)
    return n ? n.has(t.fact.test) : named.length === 0 || named.some((x) => x.tests.has(t.fact.test))
  })
  if (!near) {
    const order = placed.map((p) => p.t.fact.test).filter((x, i, a) => x !== a[i - 1])
    if (order.length !== named.length || !order.every((x, i) => named[i].tests.has(x))) return null
  }

  // Dates: only days HealthLine gave (today, the reports, the cited results and entries).
  const days = [...rec.days, ...facts.flatMap((f) => (f.day ? [f.day] : [])), ...entries.flatMap((e) => [...e.days])]
  let datesOk = true
  const typedDates: { at: number; parts: DayParts }[] = []
  for (const f of DATE_FORMS)
    work = work.replace(new RegExp(f.re, 'giu'), (m, ...g) => {
      const parts = f.read(g as string[])
      if (parts.y === undefined && parts.d === undefined) {
        const from = (g as unknown[]).find((x): x is number => typeof x === 'number')!
        if (!/^\p{Lu}/u.test(m) || (/^may$/i.test(m) && !/\b(?:in|since|by|your|last|the|of|from|to|until|before|after|between|and|my)\s$/i.test(work.slice(0, from)))) return m
      }
      if (!days.some((d) => fitsDay(parts, d))) datesOk = false
      // "since 2025": the leading word stays readable for the clause checks.
      const at = (g as unknown[]).find((x): x is number => typeof x === 'number')!
      const word = /^(?:\p{L}+[\s-]+)(?=(?:19|20)\d{2}$)/u.exec(m)
      const skip = word && /^(?:in|since|during|before|after|until|from|to|and|of|early|late|mid)\b/i.test(m) ? word[0].length : 0
      typedDates.push({ at: at + skip, parts })
      return m.slice(0, skip) + blank(m.slice(skip))
    })
  if (!datesOk) return null

  // The person's age, and a dose or measurement of a cited entry. Any other number is a count, or drops the sentence
  // (claim-binding.ts).
  const doses: Dose[] = []
  // The age is that of today; in a report summary, that of the report's day. It is never said of another day.
  const anchorDays = [...rec.anchors].map((f) => f.day)
  const ageFits = (pre: string, post: string): boolean =>
    anchorDays.length
      ? !/\b(?:are|you're)\s+$/i.test(pre) && [...facts.map((f) => f.day), ...days.filter((d) => typedDates.some((x) => fitsDay(x.parts, d)))].every((d) => d === anchorDays[0])
      : /(?:^|[.;!?]\s+|\b(?:and|but)\s+)(?:you are|you're)\s+$/i.test(pre) && /^(?:[\s-]*years?[\s-]old)?(?:[.;!?]|\s*,?\s+(?:and|but)\s+(?:your|this|the)\b|\s*$)/i.test(post)
  for (const m of [...work.matchAll(/\d+(?:[.,]\d+)*/g)]) {
    const at = m.index
    const pre = work.slice(0, at)
    const post = work.slice(at + m[0].length)
    if (/\p{L}$/u.test(pre)) return null // "LDL140": digits stuck to a word HealthLine does not know
    let end = at + m[0].length
    if (/\b(?:aged?|you are|you're|you were)\s+$/i.test(pre) || /^[\s-]*years?[\s-]old\b/i.test(post)) {
      if (Number(m[0].replace(',', '.')) !== rec.ageYears || !ageFits(pre, post)) return null
      end += /^[\s-]*years?(?:[\s-]old)?\b/i.exec(post)?.[0].length ?? 0
    } else {
      // A dose stated of the entry, not of a lab test named closer to it ("your ferritin was 65 mg").
      const lastTest = Math.max(-1, ...named.filter((x) => x.at < at).map((x) => x.at))
      const ofEntry = lastTest < 0 || titles.some((x) => (x.at > lastTest && x.at < at) || (x.at > at && x.at - at < 20))
      const own = ofEntry ? entryNumber(m[0], pre, post, entries, units, named.length > 0) : null
      if (!own) continue
      end += own.length
      doses.push({ at, end, amount: Number(m[0].replace(',', '.')), entries: own.entries })
    }
    work = work.slice(0, at) + blank(work.slice(at, end)) + work.slice(end)
  }

  // Value, status, range, date and change of one claim belong to one result, each in its own role.
  const shape = work.split('')
  for (const { at, t } of placed) shape[at] = markOf(t.kind)
  for (const d of typedDates) shape[d.at] = DATE_MARK
  const results = new Map([...cited].flatMap((id) => (rec.facts.has(id) ? [[id, rec.facts.get(id)!] as const] : [])))
  for (const t of tokens) results.set(t.id, t.fact)
  const tokensAt = placed.map(({ at, t }) => ({ at, kind: t.kind, id: t.id, fact: t.fact }))
  if (!bindingHolds({ shape: shape.join(''), tokens: tokensAt, dates: typedDates, titles, names: named, flags, doses, cited: results, entries, rec, question, prior })) return null

  const filled = base.replace(/[\ue000-\uf8ff]/g, (c) => tokens[c.charCodeAt(0) - MARK].out)
  const entryDays = new Set(titles.flatMap((t) => t.entries.flatMap((e) => (e.day ? [e.day] : []))))
  return { text: filled, ids: [...cited], entryDay: entryDays.size === 1 ? [...entryDays][0] : null }
}

const NOTE_FILL = new Set(['was', 'were', 'is', 'are', 'the', 'your', 'a', 'an', 'to', 'that'])
const NOTE_LINK = new Set(['and', 'also', 'that', 'to'])
const wordsOf = (s: string): string[] => s.toLowerCase().split(/\s+/).map((w) => w.replace(/^[^\p{L}\d]+|[^\p{L}\d]+$/gu, '')).filter(Boolean)

/** Whether a report of a note gives whole sentences of it, in its own words and order. Only little words may come and
 *  go ("ferritin was lower", "to recheck"), and what the note has in brackets. */
function reportsNote(said: string, note: string): boolean {
  const words = wordsOf(said)
  const sentences = note.replace(/\([^()]*\)/g, ' ').split(/(?<=[.;!?])\s+|\n+/).map(wordsOf).filter((s) => s.some((w) => !NOTE_FILL.has(w)))
  /** Where a sentence of the note ends when the report gives it from word i. */
  const past = (i: number, own: string[]): number | null => {
    let k = 0
    while (k < own.length) {
      if (words[i] === own[k]) {
        i++
        k++
      } else if (words[i] !== undefined && NOTE_FILL.has(words[i])) i++
      else if (NOTE_FILL.has(own[k])) k++
      else return null
    }
    return i
  }
  const from = (i: number, next: number): boolean =>
    sentences.slice(next).some((own, n) => {
      const starts = [i]
      while (NOTE_LINK.has(words[starts.at(-1)!])) starts.push(starts.at(-1)! + 1)
      return starts.some((x) => {
        const end = past(x, own)
        return end !== null && (end === words.length || from(end, next + n + 1))
      })
    })
  return words.length > 0 && from(0, 0)
}

/** "A note from Dr Saliba on 3 Dec 2026 says ...": the person's own record of what someone else wrote, not a claim about
 *  a result. When the sentence says whose note it is and really reports it, HealthLine shows the whole note in its own
 *  words, so nothing it says is left out or turned round. Null when it is any other sentence. */
function quoteNote(text: string, e: EntryFacts): string | null {
  if (e.note === null || e.day === null) return null
  const said = text.replace(/[\u2018\u2019]/g, "'")
  for (const title of e.titles) {
    const m = new RegExp(`^(?:a|the|your)\\s+note\\s+(?:from|by)\\s+${esc(title.replace(/[\u2018\u2019]/g, "'"))}(?:,?\\s+(?:on|of|dated|from)\\s+([^,:]{4,20}?))?,?\\s+(?:says|said)(?:\\s+that\\b|\\s*:)?\\s+(\\S.*)$`, 'iu').exec(said)
    if (!m) continue
    const dayFits = m[1] === undefined || DATE_FORMS.slice(0, 3).some((f) => {
      const d = new RegExp(`^${f.re}$`, 'iu').exec(m[1])
      return !!d && fitsDay(f.read(d.slice(1)), e.day!)
    })
    if (dayFits && reportsNote(m[2], e.note)) return `A note from ${title} on ${dayText(e.day)} says: "${e.note.replace(/\s+/g, ' ').trim()}"`
  }
  return null
}

/** The cited timeline entries a typed number is a dose or measurement of, with the entry's own unit; `length` is that of
 *  the unit written after it. Null when there are none. */
function entryNumber(raw: string, pre: string, post: string, entries: EntryFacts[], units: string[], testNamed: boolean): { entries: EntryFacts[]; length: number } | null {
  const labUnit = units.map((u) => new RegExp(`^\\s*${esc(u)}(?![\\p{L}\\d/])`, 'iu')).some((re) => re.test(post))
  const wordAfter = (s: string): string => /^\s?([\p{L}%\u00b0\u00b5\u03bc][\p{L}\u00b0]*(?:\/[\p{L}]+)?)/u.exec(s)?.[1] ?? ''
  const said = wordAfter(post)
  const n = Number(raw.replace(',', '.'))
  // For each entry, the units it writes after this number.
  const own = entries.map((e) => ({ e, after: new Set(e.texts.flatMap((t) => [...t.matchAll(/\d+(?:[.,]\d+)*/g)].filter((m) => Number(m[0].replace(',', '.')) === n).map((m) => wordAfter(t.slice(m.index + m[0].length)).toLowerCase()))) }))
  const same = said ? own.filter((x) => x.after.has(said.toLowerCase())) : []
  if (same.length) return { entries: same.map((x) => x.e), length: post.indexOf(said) + said.length }
  // Without its unit ("120/80", "120 over 80") only when no lab test is named that the number could be taken for.
  const bare = own.filter((x) => x.after.has(''))
  return bare.length && !labUnit && !testNamed && !/%\s*$/.test(pre) ? { entries: bare.map((x) => x.e), length: 0 } : null
}
