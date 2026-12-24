// The model never types a result's value, unit, lab range, status or change (audit A18). It writes a placeholder
// that points to the result, e.g. "Your LDL cholesterol was [value:<resultId>], [status:<resultId>].", and HealthLine
// fills it in from the records. Whatever the model does type is checked by the job it does in the sentence: a number
// must be a date, a count HealthLine worked out, the person's age, or a dose or measurement of a cited timeline
// entry; a status in words must be true of the results the sentence cites. Anything else drops the sentence, so a
// range limit, or another result's value, unit or status, can never stand in for this result's own.

export type Side = 'high' | 'low' | 'out' | 'normal'
type Sides = Record<Side, Set<number>>

/** A change HealthLine worked out: signed, in `unit`. */
export interface FactChange {
  by: number
  percent?: number | null
  unit: string | null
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
  flag?: string | null
  change?: FactChange
  changeFirst?: FactChange
  /** Rate per year; its unit already says "per year". */
  rate?: { perYear: number; unit: string | null }
  /** A calculated value: the results it rests on, cited instead of its own id. */
  basedOn?: string[]
}

/** What one test's sentences may count: all counts, and how many results were on each side of the range. */
interface TestCounts {
  numbers: Set<number>
  sides: Sides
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
  /** Texts with digits that are not values: a formula's name ("CKD-EPI 2021"). */
  readonly fixedTexts = new Set<string>()
  readonly entries = new Map<string, { titles: string[]; texts: string[]; days: Set<string> }>()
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

  /** A test's name, plus the short forms people use: without the part in brackets, and its capitals ("LDL"). */
  addName(name: unknown, test: string): void {
    if (typeof name !== 'string' || !name.trim()) return
    const forms = [name.trim(), name.replace(/\s*\([^)]*\)/g, '').trim(), ...(name.match(/\p{L}*\p{Lu}[\p{L}\d]*\p{Lu}[\p{L}\d]*/gu) ?? [])]
    for (const f of forms) {
      if (f.length < 2) continue
      const key = f.toLowerCase()
      this.names.set(key, (this.names.get(key) ?? new Set()).add(test))
    }
  }

  countsOf(test: string): TestCounts {
    let c = this.counts.get(test)
    if (!c) this.counts.set(test, (c = { numbers: new Set(), sides: noSides() }))
    return c
  }

  addCount(test: string, n: unknown, side?: Side): void {
    if (typeof n !== 'number' || !Number.isFinite(n)) return
    const c = this.countsOf(test)
    c.numbers.add(n)
    if (side) c.sides[side].add(n)
  }

  /** The counts in HealthLine's own wording of a finding: "above the lab range on 3 of 5 reports", "the 4 results
   *  before it were inside the range". */
  addWordingCounts(test: string, wording: unknown): void {
    if (typeof wording !== 'string') return
    for (const m of wording.matchAll(/\b(above|below) the lab range on (\d+)(?: of (\d+))? reports/g)) {
      this.addCount(test, Number(m[2]), m[1] === 'above' ? 'high' : 'low')
      this.addCount(test, Number(m[2]), 'out')
      if (m[3]) this.addCount(test, Number(m[3]))
    }
    for (const m of wording.matchAll(/\bthe (\d+) results before it were inside/g)) this.addCount(test, Number(m[1]), 'normal')
  }

  /** A timeline entry: its title, its texts (doses, measurements) and its days. */
  addEntry(id: unknown, titles: unknown[], source: unknown): void {
    if (typeof id !== 'string') return
    const e = this.entries.get(id) ?? { titles: [], texts: [], days: new Set<string>() }
    for (const t of titles) if (typeof t === 'string' && t.trim()) e.titles.push(t.trim())
    const walk = (v: unknown, key: string): void => {
      if (typeof v === 'string') {
        if (/^(?:id|key)$|Ids?$/.test(key)) return // HealthLine's own codes are never a source of numbers (A57)
        if (/^\d{4}-\d{2}-\d{2}$/.test(v)) e.days.add(v)
        else e.texts.push(v)
      } else if (Array.isArray(v)) for (const x of v) walk(x, key)
      else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, k)
    }
    walk(source, '')
    this.entries.set(id, e)
  }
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
  if (c.by === 0) return 'did not change'
  const pct = typeof c.percent === 'number' && c.unit !== '%' ? ` (${Math.abs(roundPercent(c.percent))}%)` : ''
  return `${c.by > 0 ? 'rose' : 'fell'} by ${withUnit(String(Math.abs(c.by)), c.unit)}${pct}`
}

type Kind = 'value' | 'range' | 'status' | 'date' | 'change' | 'change_from_first' | 'rate'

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
- The only numbers you may type are dates, counts of results, reports or months that the input gives, the person's age, and doses or measurements of a timeline entry you cite (with their unit).
- HealthLine throws away a sentence that types a result's value, a range limit, a change, or a status that is not true of the results it cites.`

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
interface DayParts {
  y?: number
  m?: number
  d?: number
}
const monthNo = (s: string): number => MONTHS.indexOf(s.slice(0, 3).toLowerCase()) + 1
const DATE_FORMS: { re: string; read: (g: string[]) => DayParts }[] = [
  { re: '\\b(\\d{4})-(\\d{2})-(\\d{2})\\b', read: (g) => ({ y: +g[0], m: +g[1], d: +g[2] }) },
  { re: `\\b${DAY}\\s+(?:of\\s+)?${MON},?\\s+(\\d{4})\\b`, read: (g) => ({ d: +g[0], m: monthNo(g[1]), y: +g[2] }) },
  { re: `\\b${MON}\\s+${DAY},?\\s+(\\d{4})\\b`, read: (g) => ({ m: monthNo(g[0]), d: +g[1], y: +g[2] }) },
  { re: `\\b${MON},?\\s+(\\d{4})\\b`, read: (g) => ({ m: monthNo(g[0]), y: +g[1] }) },
  { re: `\\b${DAY}\\s+(?:of\\s+)?${MON}(?![\\p{L}])`, read: (g) => ({ d: +g[0], m: monthNo(g[1]) }) },
  { re: `\\b(?:in|since|during|before|after|until|from|to|and|of|early|late|mid)[\\s-]+((?:19|20)\\d{2})\\b(?![.,]?\\d)`, read: (g) => ({ y: +g[0] }) },
  { re: '\\b((?:19|20)\\d{2})(?=\\s+(?:report|result|test|one)s?\\b)', read: (g) => ({ y: +g[0] }) }
]
const fits = (p: DayParts, day: string): boolean => {
  const [y, m, d] = day.split('-').map(Number)
  return (p.y ?? y) === y && (p.m ?? m) === m && (p.d ?? d) === d
}

/** Names with digits that are never values. */
const DIGIT_WORDS = /(?<![\p{L}\d])(?:hba1c|a1c|b\d{1,2}|d2|d3|k1|k2|t3|t4|co2|omega-[369]|covid-19|ckd-epi 2021)(?![\p{L}\d])/giu

const COUNT_NOUN = '(?:times?|results?|tests?|reports?|readings?|visits?|months?|years?|weeks?|days?|in a row|consecutive|occasions?)'
const COUNT_AFTER = new RegExp(`^[\\s-]*(?:${BLANK}+\\s+)?(?:(?:lab|blood|confirmed|comparable|earlier|previous|other|separate|consecutive|more|of|your|the|high|low|flagged|out-of-range|in-range)\\s+){0,3}${COUNT_NOUN}(?![\\p{L}])(?!\\s+(?:lower|higher|more|less|greater|smaller|bigger|as|the)\\b)`, 'iu')
const OF_AFTER = /^\s+(?:of|out of)\s+(?:the\s+|your\s+|its\s+|all\s+)?\d/i
const OF_BEFORE = /\d\s+(?:of|out of)\s+(?:the\s+|your\s+|its\s+|all\s+)?$/i

/** A value written out in words ("your ferritin is thirty"); in words before a count noun it is only a count. */
const SPELLED =
  /\b(?:is|was|were|be|been|of|at|to|by|reached)\s+(?:about\s+|around\s+|nearly\s+|only\s+)?((?:two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\p{L}+teen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|(?:a|one)\s+(?:hundred|thousand))(?:[\s-](?:one|two|three|four|five|six|seven|eight|nine|hundred|thousand|point|and))*)(?![\p{L}])/giu

const UP = /\b(?:rose|risen|rising|increased|increasing|went up|gone up|going up|climbed)\b/gi
const DOWN = /\b(?:fell|fallen|falling|decreased|decreasing|dropped|dropping|declined|went down|gone down|going down)\b/gi

const LAB = "(?:(?:the|its|your|their|a|an|lab(?:'s|s)?|normal|reference|expected|upper|lower|printed)\\s+)*"
const RANGE = '(?:range|limits?|interval)(?![\\p{L}])'
/** A status said in words. `limit`: about a limit, where "below" may mean inside the range. */
const CLAIMS: { side: Side; re: RegExp }[] = [
  { side: 'out', re: new RegExp(`\\b(?:out(?:side)?(?:[\\s-]of)?)[\\s-]+${LAB}${RANGE}|\\babnormal\\b|\\bflagged\\b`, 'giu') },
  { side: 'high', re: new RegExp(`\\b(?:above|over|exceed(?:s|ed|ing)?|(?:higher|more|greater) than)\\s+${LAB}${RANGE}|\\b(?:high|elevated|raised)(?![\\p{L}-])`, 'giu') },
  { side: 'low', re: new RegExp(`\\b(?:below|under|(?:lower|less) than)\\s+${LAB}${RANGE}|\\b(?:low|deficient)(?![\\p{L}-])`, 'giu') },
  { side: 'normal', re: new RegExp(`\\b(?:within|inside|in)[\\s-]+${LAB}${RANGE}|\\bnormal\\b(?!\\s+(?:day|variation|range|limits?|interval))|\\b(?:healthy|optimal)\\b`, 'giu') }
]
const NEGATED = /(?:\b(?:no|not|never|none|nor|neither|without)\b|n't\b)[^.;,:]{0,40}$/i
const CLAIM_COUNT_AFTER = /^\s*(?:(?:on|in|for)\s+)?(?:all\s+)?(\d+)\s*(?:times|of\b|out of\b|(?:\p{L}+\s+)?(?:reports|results|tests|readings|occasions)|in a row)/iu
const CLAIM_COUNT_BEFORE =
  /(\d+)\s+(?:(?:of|out of)\s+(?:the\s+|your\s+|its\s+)?\d+\s+)?(?:(?:of|the|your|its|them|lab|blood|earlier|other|previous|\u00a4+)\s+)*(?:times|results?|tests?|reports?|readings?)?\s*(?:before it\s+)?(?:was|were|came|had been)?\s*$/iu

const sideOf = (status: string | null): Side | null => (status === 'high' || status === 'low' || status === 'normal' ? status : null)

function claimHolds(side: Side, negated: boolean, status: string | null): boolean {
  const s = sideOf(status)
  if (!s) return false
  const is = side === 'out' ? s !== 'normal' : s === side
  return negated ? !is : is
}

/**
 * Fills in a sentence's placeholders and checks everything else it says against the results and entries it cites.
 * Null when anything does not hold: the sentence is then dropped. `ids` are the ids it cites, all known to the
 * caller; a result a placeholder points to is added to them when `allowed` lets it be cited.
 */
export function fillAndCheck(text: string, ids: string[], rec: Records, allowed: (id: string) => boolean): { text: string; ids: string[] } | null {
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
  const citedTests = new Set(facts.map((f) => f.test))

  // From here `work` is the same text, same length, with what has been dealt with blanked out.
  let work = base.replace(/[\u2018\u2019]/g, "'")
  const cover = (re: RegExp): void => {
    work = work.replace(re, blank)
  }
  const phrase = (s: string): RegExp => new RegExp(`(?<![\\p{L}\\d])${esc(s)}(?![\\p{L}\\d])`, 'giu')
  // The lab's own flag, quoted ('the flag "H"'), is not a status in words.
  for (const f of facts) if (f.flag) cover(new RegExp(`["\\u201c]${esc(f.flag)}["\\u201d]`, 'gu'))
  for (const s of rec.fixedTexts) cover(phrase(s))
  const titlesAt: number[] = []
  for (const e of entries)
    for (const t of e.titles)
      work = work.replace(phrase(t), (m, at: number) => {
        titlesAt.push(at)
        return blank(m)
      })

  // Which tests the sentence names, and where.
  const named: { at: number; tests: Set<string> }[] = []
  for (const [name, tests] of [...rec.names].sort((a, b) => b[0].length - a[0].length))
    work = work.replace(phrase(name), (m, at: number) => {
      named.push({ at, tests })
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
  // A value and the date right after it must be of the same result.
  for (const { at, t } of placed) {
    if (t.kind !== 'value') continue
    const rest = base.slice(at + 1)
    const lead = /^\s*,?\s*\(?(?:on|from|in)?\s*/i.exec(rest)![0].length
    const next = tokenAt(rest, lead)
    if (next?.kind === 'date' && next.fact.day !== t.fact.day) return null
    for (const f of DATE_FORMS) {
      const m = new RegExp(f.re, 'iu').exec(rest)
      if (!m || !/^[\s,(]*(?:on|from|in)?\s*$/i.test(rest.slice(0, m.index))) continue
      if (!t.fact.day || !fits(f.read(m.slice(1)), t.fact.day)) return null
      break
    }
  }

  cover(DIGIT_WORDS)

  // Dates: only days HealthLine gave (today, the reports, the cited results and entries).
  const days = [...rec.days, ...facts.flatMap((f) => (f.day ? [f.day] : [])), ...entries.flatMap((e) => [...e.days])]
  let datesOk = true
  for (const f of DATE_FORMS)
    work = work.replace(new RegExp(f.re, 'giu'), (m, ...g) => {
      if (!days.some((d) => fits(f.read(g as string[]), d))) datesOk = false
      return blank(m)
    })
  if (!datesOk) return null

  // Every other typed number needs a job it is allowed to do.
  const counts = new Set([...citedTests].flatMap((t) => [...(rec.counts.get(t)?.numbers ?? [])]))
  for (const m of work.matchAll(/\d+(?:[.,]\d+)*/g)) {
    const pre = work.slice(0, m.index)
    const post = work.slice(m.index + m[0].length)
    if (/\p{L}$/u.test(pre)) return null // "LDL140": digits stuck to a word HealthLine does not know
    const n = Number(m[0].replace(',', '.'))
    if (/\b(?:aged?|you are|you're|you were)\s+$/i.test(pre) || /^[\s-]*years?[\s-]old\b/i.test(post)) {
      if (n !== rec.ageYears) return null
      continue
    }
    // A dose stated of the entry, not of a lab test named closer to it ("your ferritin was 65 mg").
    const at = m.index
    const lastTest = Math.max(-1, ...named.filter((x) => x.at < at).map((x) => x.at))
    const ofEntry = lastTest < 0 || titlesAt.some((x) => (x > lastTest && x < at) || (x > at && x - at < 20))
    if (ofEntry && entryNumber(m[0], pre, post, entries, units, named.length > 0)) continue
    const isCount = Number.isInteger(n) && (COUNT_AFTER.test(post) || OF_AFTER.test(post) || OF_BEFORE.test(pre) || /^(?:st|nd|rd|th)\b/i.test(post))
    if (!isCount || (n > 2 && !counts.has(n))) return null
  }

  for (const m of work.matchAll(SPELLED)) if (!COUNT_AFTER.test(work.slice(m.index + m[0].length)) && !/^\s+(?:of|or)\b/i.test(work.slice(m.index + m[0].length))) return null

  // "Rose" or "fell" must agree with a change HealthLine worked out for the cited results of that test, if it has one.
  for (const [re, sign] of [[UP, 1], [DOWN, -1]] as const)
    for (const m of work.matchAll(re)) {
      const near = before(m.index)
      const changes = facts.filter((f) => !near || near.has(f.test)).flatMap((f) => [f.change, f.changeFirst].filter((c): c is FactChange => !!c))
      if (changes.length && !NEGATED.test(work.slice(0, m.index)) && !changes.some((c) => Math.sign(c.by) === sign)) return null
    }

  // A unit written on its own must be one of the cited results' units.
  for (const u of units) if (u.includes('/') && phrase(u).test(work) && !facts.some((f) => sameUnit(u, f.unit)) && !entries.some((e) => e.texts.some((x) => x.includes(u)))) return null

  if (facts.length > 0 || named.length > 0) {
    for (const { side, re } of CLAIMS)
      for (const m of work.matchAll(re)) {
        const pre = work.slice(0, m.index)
        const post = work.slice(m.index + m[0].length)
        const near = before(m.index)
        // "Below the limit" of an upper limit says inside, not low: only a placeholder can say it safely.
        const lowerLimit = /lower\s+limit/i.test(m[0])
        if (/limit/i.test(m[0]) && ((side === 'low' && !lowerLimit) || (side === 'high' && lowerLimit))) return null
        const about = facts.filter((f) => !near || near.has(f.test))
        if (about.length === 0) return null
        const negated = NEGATED.test(pre)
        const tests = [...new Set(about.map((f) => f.test))]
        const sides = tests.map((t) => rec.counts.get(t)?.sides[side] ?? new Set<number>())
        if (/^\s*more than once\b/i.test(post)) {
          if (!sides.every((s) => s.size > 0 && (negated ? Math.max(...s) <= 1 : Math.max(...s) >= 2))) return null
          continue
        }
        const counted = CLAIM_COUNT_AFTER.exec(post) ?? CLAIM_COUNT_BEFORE.exec(pre)
        if (counted) {
          if (negated || !sides.some((s) => s.has(Number(counted[1])))) return null
          continue
        }
        if (/flagged/i.test(m[0]) && !negated && about.every((f) => f.flag)) continue
        if (/\bpartly\s+$/i.test(pre) && about.every((f) => f.status === `partly ${side}`)) continue
        if (!about.every((f) => claimHolds(side, negated, f.status))) return null
      }
  }

  const filled = base.replace(/[\ue000-\uf8ff]/g, (c) => tokens[c.charCodeAt(0) - MARK].out)
  return { text: filled, ids: [...cited] }
}

/** True when a typed number is a dose or measurement of a cited timeline entry, with the entry's own unit. */
function entryNumber(raw: string, pre: string, post: string, entries: { texts: string[] }[], units: string[], testNamed: boolean): boolean {
  if (entries.length === 0) return false
  const labUnit = units.map((u) => new RegExp(`^\\s*${esc(u)}(?![\\p{L}\\d/])`, 'iu')).some((re) => re.test(post))
  const wordAfter = (s: string): string => (/^\s?([\p{L}%\u00b0\u00b5\u03bc][\p{L}\u00b0]*(?:\/[\p{L}]+)?)/u.exec(s)?.[1] ?? '').toLowerCase()
  const said = wordAfter(post)
  const n = Number(raw.replace(',', '.'))
  const own = new Set<string>()
  for (const e of entries)
    for (const t of e.texts)
      for (const m of t.matchAll(/\d+(?:[.,]\d+)*/g)) if (Number(m[0].replace(',', '.')) === n) own.add(wordAfter(t.slice(m.index + m[0].length)))
  if (own.size === 0) return false
  if (said && own.has(said)) return true
  // Without its unit ("120/80", "120 over 80") only when no lab test is named that the number could be taken for.
  return own.has('') && !labUnit && !testNamed && !/%\s*$/.test(pre)
}

// ---------------------------------------------------------------------------------------------------------------
// Medical advice
// ---------------------------------------------------------------------------------------------------------------

const ASK_DOCTOR = /\b(?:you (?:could|may|might|can|should)(?: want to| wish to| like to)?|(?:may|might|could) be worth|(?:is|are) worth) (?:ask(?:ing)?|discuss(?:ing)?|talk(?:ing)?|rais(?:e|ing)|mention(?:ing)?)\b/gi
const TELLS =
  /\b(?:you (?:should|must|need to|ought|have to|had better|could try|can (?:stop|start|take|skip|increase|reduce))|recommend\w*|advis(?:e|ed|able)|consider (?:taking|starting|stopping|changing|increasing|reducing|adding|switching)|try (?:to|taking|eating)|(?:safe|best|important|time|better|necessary) to (?:stop|start|take|skip|increase|decrease|reduce|double|halve|change|continue|keep|see|eat|avoid)|(?:do not|don't|never) (?:stop|start|take|skip|change|increase|reduce)|(?:should|must|needs? to|ought to) be (?:stopped|started|taken|increased|decreased|reduced|doubled|halved|changed|continued|treated)|immediately|go to (?:the |a |an )?(?:hospital|emergency|er|doctor|clinic)|seek (?:\w+ )?(?:care|help|attention|advice)|emergency)\b/i
const ORDERS =
  /(?:^|[.;:!?]\s+|,?\s(?:and|so|then|or|please)\s+|,\s+)(?:please\s+)?(?:stop|start|take|increase|decrease|double|halve|skip|avoid|reduce|switch|continue|keep|eat|drink|cut|lower|raise|see|call|get)\s+(?:taking|using|the|your|a|an|more|less|fewer|it|this|to|on|with|eating|drinking|iron|vitamins?|supplements?|medicines?|medication|\d)/i

/** An order whatever follows it ("Stop atorvastatin"), except the nouns ("start of the course", "increase in LDL"). */
const ORDERS_ANY = /(?:^|[.;:!?,]\s+(?:and\s+|so\s+|then\s+)?|\band\s+)(?:please\s+)?(?:stop|start|take|skip|avoid|double|halve|increase|decrease|reduce|continue)\s+(?!(?:of|in|and|or|date|day|dates|entry|entries)\b)\p{L}/iu

/** True when a sentence tells the person what to do about their health, whether or not it cites a result (audit
 *  A58). Saying that something is worth asking the doctor about is not advice; "you started X on..." is a record. */
export function givesAdvice(text: string): boolean {
  const t = text.replace(/[\u2018\u2019]/g, "'").replace(ASK_DOCTOR, ' ')
  return TELLS.test(t) || ORDERS.test(t) || ORDERS_ANY.test(t)
}
