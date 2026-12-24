// Ties the parts of a sentence together (audit A18, second round). result-tokens.ts makes sure every value, status,
// range, date and change comes from HealthLine; here each of them must also be about the same result, and be used for
// what it is: a range limit is never the result, "latest", "now" and "is" need the newest result, "rose" and "fell"
// must fit the two results compared. The sentence is cut into short clauses, each about one result. Whatever can't be
// tied to one result with certainty makes the sentence fail, and HealthLine's own wording is used instead.
import type { Fact, FactChange, Kind, Records, Side } from './result-tokens'

/** A date as written: any part may be missing ("March 2024", "2025"). */
export interface DayParts {
  y?: number
  m?: number
  d?: number
}
export const fitsDay = (p: DayParts, day: string): boolean => {
  const [y, m, d] = day.split('-').map(Number)
  return (p.y ?? y) === y && (p.m ?? m) === m && (p.d ?? d) === d
}

export interface Token {
  at: number
  kind: Kind
  id: string
  fact: Fact
}

export interface Sentence {
  /** The sentence with test names, entry titles and dates blanked out; tokens and dates are single marks (shapeOf). */
  shape: string
  tokens: Token[]
  dates: { at: number; parts: DayParts }[]
  /** Where a cited timeline entry is named. */
  titles: number[]
  names: { at: number; end: number; tests: Set<string> }[]
  /** Every cited result. */
  cited: Map<string, Fact>
  rec: Records
}

const MARKS: Record<Kind, string> = { value: '\uf001', status: '\uf002', range: '\uf003', date: '\uf004', change: '\uf005', change_from_first: '\uf006', rate: '\uf007' }
export const markOf = (kind: Kind): string => MARKS[kind]
export const DATE_MARK = '\uf008'
const V = '\uf001'
const ANY = '[\uf001-\uf007]'
const D = '[\uf004\uf008]\u00a4*'
const N = '\u00a4' // a blanked name

const LAB = "(?:(?:the|its|your|their|a|an|lab(?:'s|s)?|normal|reference|expected|upper|lower|printed)\\s+)*"
const RANGE = '(?:range|limits?|interval)(?![\\p{L}])'
/** A status said in words. */
const CLAIMS: { side: Side; re: RegExp }[] = [
  { side: 'out', re: new RegExp(`\\b(?:out(?:side)?(?:[\\s-]of)?)[\\s-]+${LAB}${RANGE}|\\babnormal\\b|\\bflagged\\b`, 'giu') },
  { side: 'high', re: new RegExp(`\\b(?:above|over|exceed(?:s|ed|ing)?|(?:higher|more|greater) than)\\s+${LAB}${RANGE}|\\b(?:high|elevated|raised)(?![\\p{L}-])`, 'giu') },
  { side: 'low', re: new RegExp(`\\b(?:below|under|(?:lower|less) than)\\s+${LAB}${RANGE}|\\b(?:low|deficient)(?![\\p{L}-])`, 'giu') },
  { side: 'normal', re: new RegExp(`\\b(?:within|inside|in)[\\s-]+${LAB}${RANGE}|\\bnormal\\b(?!\\s+(?:day|variation|range|limits?|interval))|\\b(?:healthy|optimal)\\b`, 'giu') }
]
/** "...and the latest was inside it", once the sentence has spoken of the range. */
const CLAIMS_IT: { side: Side; re: RegExp }[] = [
  { side: 'out', re: /\boutside\s+(?:it|that)\b/gi },
  { side: 'high', re: /\babove\s+(?:it|that)\b/gi },
  { side: 'low', re: /\bbelow\s+(?:it|that)\b/gi },
  { side: 'normal', re: /\b(?:within|inside)\s+(?:it|that)\b/gi }
]
const NEGATED = /(?:\b(?:no|not(?! only)|never|none|nor|neither|without|rather than|instead of|far from|hardly)\b|n't\b)[^.;,:]{0,40}$|\b(?:almost|nearly)\s+$/i
const CLAIM_COUNT_AFTER = /^\s*(?:(?:on|in|for)\s+)?(?:all\s+)?(\d+)\s*(?:times|of\b|out of\b|(?:\p{L}+\s+)?(?:reports|results|tests|readings|occasions)|in a row)/iu
const CLAIM_COUNT_BEFORE =
  /(\d+)\s+(?:(?:of|out of)\s+(?:the\s+|your\s+|its\s+)?\d+\s+)?(?:(?:of|the|your|its|them|lab|blood|earlier|other|previous|\u00a4+)\s+)*(?:times|results?|tests?|reports?|readings?)?\s*(?:before it\s+)?(?:was|were|came|had been)?\s*$/iu

/** "Higher than X", "higher on D1 than on D2"; never "higher than the lab range", which is a status. */
const THAN = `[^.;,]{0,40}?\\bthan\\b(?!\\s+${LAB}${RANGE})`
const UP = `rose|risen|rising|increased|increasing|went up|gone up|going up|climbed|up from|higher(?=${THAN})`
const DOWN = `fell|fallen|falling|decreased|decreasing|dropped|dropping|declined|went down|gone down|going down|down from|lower(?=${THAN})`
const SAME = "unchanged|(?:did not|didn't|has not|hasn't) changed?|(?:stayed|remained|was|is) the same"
const MOVES = new RegExp(`\\b(?:(${UP})|(${DOWN})|(${SAME}))\\b`, 'giu')

const NOUN = `(?:${N}|results?|reports?|tests?|readings?|values?|measurements?|blood|lab|one\\b|time\\b)`
const LATEST = new RegExp(`\\b(?:latest|newest|most recent(?:ly)?|current(?:ly)?|now|at present|at the moment|nowadays|today)\\b|\\blast\\s+${NOUN}`, 'iu')
const FIRST = /\b(?:first|earliest|oldest)\b(?!\s+(?:of|time|half|two|three|four|five|\d))/i
const PREVIOUS = new RegExp(`\\b(?:previous|prior|preceding|earlier)\\s+(?:(?:lab|blood|confirmed|comparable)\\s+)?${NOUN}`, 'iu')
const PREVIOUS_IN_COMPARISON = /\b(?:previous|prior|preceding|last)\b/i
/** "Is" and the like just before a value or status: said of today. */
const PRESENT = /\b(?:is|are|remains?|stays?|sits|stands|still|(?:has|have) been)\s+(?:(?:at|still|also|only|just|about|both|all|again|well|slightly|consistently)\s+){0,3}$/i
/** "Has risen", "has returned to": up to today as well. */
const PERFECT = /\b(?:has|have|is|are|keeps?)\s+(?:\p{L}+\s+){0,2}$/iu
/** "Always", "none of your results", "on every report": said of every result of the test, not only the cited ones. */
const EVERY_BEFORE = /\b(?:always|never|none|no|all|every|each|any)\b[^.;,:]{0,50}$/i
const EVERY_AFTER = /^[^.;,:]{0,20}\b(?:every|each|all)\b/i
const HIGHEST = /\b(?:highest|peak|maximum|largest)\b/i
const LOWEST = /\b(?:lowest|minimum|smallest)\b/i

/** main: says something of a result. to: "to X" after a change. The others only give what it is compared with. */
type ClauseType = 'main' | 'to' | 'from' | 'compare' | 'since' | 'after' | 'before' | 'than' | 'aside' | 'period'
interface Clause {
  from: number
  to: number
  type: ClauseType
  unit: number
  /** Its words, with those of the empty clauses before it ("Your latest LDL" | "and glucose were ..."). */
  said: string
  tokens: Token[]
  dates: DayParts[]
  firstDate: number
  titled: boolean
  /** A leading "On 2 May 2025, ..." of the same sentence, for a clause without a date of its own. */
  lead: DayParts[]
  /** The result each test was last said to have, before this clause. */
  carry: Map<string, Set<string>>
}

const partsOf = (day: string): DayParts => {
  const [y, m, d] = day.split('-').map(Number)
  return { y, m, d }
}
const isMain = (c: Clause): boolean => c.type === 'main' || c.type === 'to'

const BREAKS: { type: ClauseType; re: RegExp }[] = [
  { type: 'from', re: new RegExp(`\\bfrom\\s+(?:[\\p{L}${N}']+\\s+){0,6}${V}`, 'giu') },
  { type: 'from', re: /(?<=\b(?:up|down)\s)from\b/giu },
  { type: 'compare', re: /\b(?:compared (?:with|to)|relative to|versus|vs|unlike)\b/giu },
  { type: 'than', re: new RegExp(`\\bthan\\b(?!\\s+${LAB}${RANGE})`, 'giu') },
  { type: 'since', re: /\bsince\b/giu },
  { type: 'after', re: /\bafter\b/giu },
  { type: 'before', re: /\b(?:before|until)\b/giu },
  { type: 'aside', re: /\bwhile taking\b/giu },
  { type: 'to', re: new RegExp(`(?<!compared |relative |close )\\bto\\s+(?:[\\p{L}']+\\s+){0,3}${V}`, 'giu') },
  { type: 'main', re: /\b(?:and|but|while(?! taking)|whereas|then|yet|though|although|however|or)\b/giu },
  { type: 'main', re: new RegExp(`,\\s*${V}`, 'giu') }
]
const PERIOD = new RegExp(`\\b(?:between|from)\\s+${D}\\s*(?:and|to|until|[-\\u2013])\\s*${D}`, 'giu')

/** "[value] and [value]", "[value], [status]": said together, so not cut apart. */
function joined(shape: string, at: number): boolean {
  const a = new RegExp(`(${ANY})\\s*,?\\s*$`, 'u').exec(shape.slice(0, at))?.[1]
  const b = new RegExp(`^(?:,|and|or)\\s*(${ANY})`, 'iu').exec(shape.slice(at))?.[1]
  return !!a && !!b && (a === b || (a === V && (b === MARKS.status || b === MARKS.range)))
}

function split(s: Sentence, solid: number[]): Clause[] {
  const { shape } = s
  const out: Clause[] = []
  const ends = [...shape.matchAll(/[.;!?](?=\s|$)|\n/g)].map((m) => m.index + 1)
  if (ends.at(-1) !== shape.length) ends.push(shape.length)
  let start = 0
  ends.forEach((end, unit) => {
    const text = shape.slice(start, end)
    const cuts = new Map<number, ClauseType>([[0, 'main']])
    const periods = [...text.matchAll(PERIOD)].map((m) => ({ from: m.index, to: m.index + m[0].length }))
    for (const { type, re } of BREAKS)
      for (const m of text.matchAll(re)) {
        if (periods.some((p) => m.index >= p.from && m.index < p.to) || cuts.get(m.index) !== undefined && m.index > 0) continue
        if (type === 'main' && joined(text, m.index)) continue
        cuts.set(m.index, type)
      }
    for (const p of periods) {
      cuts.set(p.from, 'period')
      if (!cuts.has(p.to)) cuts.set(p.to, 'main')
    }
    // A comparison ends at its comma or right after its date: what follows is the main statement again.
    for (const [at, type] of [...cuts]) {
      if (type === 'main' || type === 'to' || type === 'period') continue
      const next = Math.min(text.length, ...[...cuts.keys()].filter((x) => x > at))
      const body = text.slice(at, next)
      const date = new RegExp(`${D}(?!\\s*\\()`, 'u').exec(body)
      const stops = [body.indexOf(','), date ? date.index + date[0].length : -1].filter((x) => x > 0 && x < body.length)
      if (stops.length) cuts.set(at + Math.min(...stops), 'main')
    }
    const at = [...cuts.keys()].sort((a, b) => a - b)
    let carried = ''
    let lastSaid = ''
    at.forEach((a, i) => {
      const [from, to] = [start + a, start + (at[i + 1] ?? text.length)]
      const inside = (x: number): boolean => x >= from && x < to
      const type = cuts.get(a)!
      const tokens = s.tokens.filter((t) => inside(t.at))
      const typed = s.dates.filter((d) => inside(d.at))
      const own = shape.slice(from, to)
      const titled = s.titles.some(inside)
      if (type === 'main' && !tokens.length && !typed.length && !titled && !solid.some(inside)) {
        carried += own
        return
      }
      let said = isMain({ type } as Clause) ? carried + own : own
      if (isMain({ type } as Clause)) {
        carried = ''
        // "Your latest LDL was X and HDL Y": the second half has no verb of its own, so "latest" covers it too.
        const upTo = tokens[0] ? shape.slice(from, tokens[0].at) : own
        if (type === 'main' && tokens.length && /^(?:and|,)/i.test(own) && !/\b(?:was|were|is|are|had|has|been|came|stood|measured)\b/i.test(upTo) && LATEST.test(lastSaid)) said = `latest ${said}`
        lastSaid = said
      }
      const dateTokens = tokens.filter((t) => t.kind === 'date' && t.fact.day)
      out.push({
        from,
        to,
        type,
        unit,
        said,
        tokens,
        dates: [...typed.map((d) => d.parts), ...dateTokens.map((t) => partsOf(t.fact.day!))],
        firstDate: Math.min(Infinity, ...typed.map((d) => d.at), ...dateTokens.map((t) => t.at)),
        titled,
        lead: [],
        carry: new Map()
      })
    })
    start = end
  })
  return out
}

const allFit = (dates: DayParts[], day: string | null): boolean => dates.length === 0 || (day !== null && dates.every((p) => fitsDay(p, day)))
const pad = (n: number): string => String(n).padStart(2, '0')
/** Whether a day lies on the side of a date that "after"/"since" or "before" says. */
function inOrder(type: ClauseType, p: DayParts, day: string | null): boolean {
  if (p.y === undefined || day === null) return p.y === undefined
  return type === 'before' ? day <= `${p.y}-${pad(p.m ?? 12)}-${pad(p.d ?? 31)}` : day >= `${p.y}-${pad(p.m ?? 1)}-${pad(p.d ?? 1)}`
}

/** The direction of a change HealthLine worked out: from the exact percentage when the shown values are equal. */
export function changeSign(c: FactChange): number {
  return Math.sign(c.percent ?? 0) || Math.sign(c.by)
}

const numberOf = (f: Fact): number | null => (f.value !== null && /^-?\d+(?:\.\d+)?$/.test(f.value) ? Number(f.value) : null)

/** The part of a sentence that reads as "the lab range is ...": how it ends before a placeholder. */
function limitBefore(pre: string): { link: string; status: boolean } | null {
  const m = new RegExp(`\\b(?:range|limits?|interval)(?:\\s+(?:for|on)\\s+[^,.;]{1,60}?)?(?:\\s+(of|is|was|being|at)\\s+|\\s*([:(,])\\s*|\\s+)(?:about\\s+)?$`, 'iu').exec(pre)
  if (!m) return null
  const status = new RegExp(`\\b(?:above|below|within|inside|outside|out of|in|over|under|exceed\\w*|than)\\s+${LAB}$`, 'iu').test(pre.slice(0, m.index))
  return { link: (m[1] ?? m[2] ?? '').toLowerCase(), status }
}

class Binding {
  readonly clauses: Clause[]
  private readonly claims: { side: Side; m: RegExpExecArray }[]
  private readonly moves: { at: number; end: number; sign: number }[]

  constructor(private readonly s: Sentence) {
    const { shape } = s
    const ranged = shape.search(new RegExp(`\\b${RANGE}|[${MARKS.status}${MARKS.range}]`, 'iu'))
    this.claims = [
      ...CLAIMS.flatMap(({ side, re }) => [...shape.matchAll(re)].map((m) => ({ side, m }))),
      ...CLAIMS_IT.flatMap(({ side, re }) => [...shape.matchAll(re)].filter((m) => ranged >= 0 && ranged < m.index).map((m) => ({ side, m })))
    ]
    this.moves = [...shape.matchAll(MOVES)].map((m) => ({ at: m.index, end: m.index + m[0].length, sign: m[1] ? 1 : m[2] ? -1 : 0 }))
    this.clauses = split(s, [...this.claims.map((c) => c.m.index), ...this.moves.map((m) => m.at)])
  }

  holds(): boolean {
    if (this.s.cited.size === 0 && this.s.names.length === 0) return true
    return this.subjects() && this.observations() && this.comparisons() && this.directions() && this.statuses()
  }

  private clauseAt(at: number): Clause | undefined {
    return this.clauses.find((c) => at >= c.from && at < c.to)
  }

  /** The tests named just before a place: more than one when they are listed ("LDL and glucose were both..."). */
  private subject(at: number): Set<string>[] {
    const names = this.s.names.filter((n) => n.at < at)
    const out: Set<string>[] = []
    for (let i = names.length - 1; i >= 0; i--) {
      if (out.length && !/^[\s,]*(?:(?:and|or|nor|&|your|the|my|both|plus|as well as)[\s,]*)*$/i.test(this.s.shape.slice(names[i].end, names[i + 1].at))) break
      out.push(names[i].tests)
    }
    return out
  }

  private citedOf(tests: Set<string>[]): Fact[] {
    const all = [...this.s.cited.values()]
    return tests.length ? all.filter((f) => tests.some((t) => t.has(f.test))) : all
  }

  private isLatest = (f: Fact): boolean => f.day !== null && f.day === this.s.rec.latestDay(f.test)
  private isFirst = (f: Fact): boolean => f.day !== null && f.day === this.s.rec.earliestDay(f.test)
  private isEarlier = (f: Fact): boolean => {
    const last = this.s.rec.latestDay(f.test)
    return f.day !== null && (last === null || f.day < last)
  }

  /** "LDL and glucose were [status of glucose]" says something of LDL too: each listed test needs its placeholder. */
  private subjects(): boolean {
    return this.s.tokens.every((t) => {
      if (t.kind === 'date' || t.kind === 'range') return true
      const unit = this.clauseAt(t.at)?.unit
      const own = this.clauses.filter((c) => c.unit === unit).flatMap((c) => c.tokens)
      const listed = this.subject(t.at)
      return listed.length < 2 || listed.every((tests) => own.some((x) => tests.has(x.fact.test)))
    })
  }

  /** Every value, status, range and date of a clause belongs to one result, in the role the words give it. */
  private observations(): boolean {
    let carry = new Map<string, Set<string>>()
    let floating = new Map<string, string>()
    let lead: DayParts[] = []
    let unit = -1
    for (const [i, c] of this.clauses.entries()) {
      if (c.unit !== unit) {
        unit = c.unit
        lead = []
        floating = new Map()
      }
      c.carry = new Map(carry)
      if (isMain(c) && !c.dates.length) c.lead = lead
      const values = c.tokens.filter((t) => t.kind === 'value')
      const details = c.tokens.filter((t) => t.kind !== 'value' && t.kind !== 'date')
      const role = this.roleOf(c)
      if (!this.rolesHold(c)) return false

      for (const d of details) {
        const same = values.filter((v) => v.fact.test === d.fact.test)
        const change = d.kind === 'change' ? d.fact.change : d.kind === 'change_from_first' ? d.fact.changeFirst : undefined
        if (same.length) {
          const ids = new Set(same.map((v) => v.id))
          if (ids.size > 1 || !(ids.has(d.id) || (change?.from !== undefined && ids.has(change.from)))) return false
          continue
        }
        if (details.some((x) => x.fact.test === d.fact.test && x.id !== d.id)) return false
        if (!isMain(c) || role || c.dates.length || c.lead.length) continue
        const before = carry.get(d.fact.test)
        if (before) {
          if (!(before.size === 1 && before.has(d.id)) && !(change?.from !== undefined && before.has(change.from))) return false
        } else if (!change) floating.set(d.fact.test, d.id)
      }
      for (const v of values) {
        const waiting = floating.get(v.fact.test)
        if (isMain(c) && !role && !c.dates.length && waiting !== undefined && waiting !== v.id) return false
      }
      // A date in the clause, or leading the sentence, is the day of everything the clause says.
      if (c.type !== 'period') for (const t of [...values, ...details]) if (!allFit(c.dates.length ? c.dates : c.lead, t.fact.day)) return false
      if (c.type === 'to') {
        const start = this.clauses[i - 1]
        for (const v of values) {
          // "From X to Y" runs forward in time, and "has returned to Y" is about today.
          if (start?.type === 'from' && start.tokens.some((t) => t.kind === 'value' && t.fact.test === v.fact.test && !(t.fact.day !== null && v.fact.day !== null && t.fact.day <= v.fact.day))) return false
          if (!c.dates.length && !c.lead.length && PERFECT.test(this.s.shape.slice(start?.from ?? 0, c.from)) && !this.isLatest(v.fact)) return false
        }
      }
      // "...after 3 Feb 2026": the result must lie on that side of the date.
      if ((c.type === 'after' || c.type === 'since' || c.type === 'before') && c.dates.length) {
        const [prev, next] = [this.clauses[i - 1], this.clauses[i + 1]]
        const about = prev?.unit === c.unit && prev.tokens.length ? prev : next?.unit === c.unit ? next : undefined
        for (const t of about?.tokens ?? []) if (t.kind === 'value' && !c.dates.every((p) => inOrder(c.type, p, t.fact.day))) return false
      }
      if (!isMain(c)) continue
      if (c.dates.length && !c.titled && !/\byou\b/i.test(c.said) && c.firstDate < (values[0]?.at ?? Infinity)) lead = c.dates
      carry = new Map(carry)
      for (const t of new Set(c.tokens.filter((x) => x.kind !== 'date').map((x) => x.fact.test))) {
        const of = (values.some((v) => v.fact.test === t) ? values : details).filter((x) => x.fact.test === t)
        carry.set(t, new Set(of.map((x) => x.id)))
      }
    }
    return true
  }

  /** The words of a clause before the first thing it says of a result. */
  private leadIn(c: Clause): string {
    const first = Math.min(c.firstDate, ...c.tokens.map((t) => t.at), ...this.claims.map((x) => x.m.index).filter((x) => x >= c.from && x < c.to))
    return Number.isFinite(first) ? c.said.slice(0, c.said.length - (c.to - first)) : c.said
  }

  private roleOf(c: Clause): 'latest' | 'first' | 'previous' | null {
    if (!isMain(c)) return null
    const pre = this.leadIn(c)
    return LATEST.test(c.said) ? 'latest' : FIRST.test(pre) ? 'first' : PREVIOUS.test(pre) ? 'previous' : null
  }

  private rolesHold(c: Clause): boolean {
    const { shape, rec } = this.s
    const role = this.roleOf(c)
    const pre = this.leadIn(c)
    const both = role === 'latest' && FIRST.test(pre)
    const several = new RegExp(`\\b(?:latest|last|newest|most recent)\\s+(?:two|three|four|five|\\d+)\\b`, 'i').test(c.said)
    const fits = (f: Fact): boolean => (role === 'latest' ? this.isLatest(f) || (both && this.isFirst(f)) : role === 'first' ? this.isFirst(f) : role === 'previous' ? this.isEarlier(f) : true)
    if (role && c.tokens.length && !(several ? c.tokens.some((t) => fits(t.fact)) : c.tokens.every((t) => fits(t.fact)))) return false
    if ((role === 'latest' || role === 'first') && !both && !c.tokens.length && c.dates.length && !c.titled) {
      const tests = new Set(this.citedOf(this.subject(c.to)).map((f) => f.test))
      for (const t of tests) {
        const day = role === 'latest' ? rec.latestDay(t) : rec.earliestDay(t)
        if (!allFit(c.dates, day)) return false
      }
    }
    for (const t of c.tokens) {
      const own = shape.slice(c.from, t.at)
      if (t.kind !== 'date' && NEGATED.test(own)) return false
      const best = HIGHEST.test(pre) ? 1 : LOWEST.test(pre) ? -1 : 0
      const limit = limitBefore(own)
      if (t.kind === 'value') {
        // "A lab range of [value]": the result is not the limit.
        if (limit && !limit.status && limit.link !== '(' && limit.link !== ',') return false
        if (best && !this.isExtreme(t.fact, best)) return false
      }
      if (t.kind === 'range') {
        const said = limit ? !(limit.status && /^(?:is|was|being|at)$/.test(limit.link)) : new RegExp(`${MARKS.status}\\s*(?:of|\\(|,)?\\s*$`, 'u').test(own)
        const after = new RegExp(`^\\s*(?:(?:is|was)\\s+)?${LAB}${RANGE}`, 'iu').test(shape.slice(t.at + 1, c.to))
        if (!said && !after) return false // "Your LDL was [range]": the limit is not the result
      }
      const now = t.kind === 'rate' || ((t.kind === 'value' || t.kind === 'status') && PRESENT.test(own) && !best)
      if (now && !c.dates.length && !c.lead.length && !this.isLatest(t.fact)) return false
    }
    return true
  }

  private isExtreme(f: Fact, side: number): boolean {
    const n = numberOf(f)
    if (n === null || this.s.rec.partial.has(f.test)) return false
    return [...this.s.rec.facts.values()].filter((x) => x.test === f.test && x.unit === f.unit).every((x) => {
      const o = numberOf(x)
      return o === null || (o - n) * side <= 0
    })
  }

  /** The comparison clauses ("since the first report", "from X") that go with a change said at `at`. */
  private baselines(at: number): Clause[] {
    const unit = this.clauseAt(at)?.unit
    const movers = [...this.s.tokens.filter((t) => t.kind === 'change' || t.kind === 'change_from_first').map((t) => t.at), ...this.moves.map((m) => m.at)]
      .filter((x) => this.clauseAt(x)?.unit === unit)
      .sort((a, b) => a - b)
    return this.clauses.filter((c) => {
      if (c.unit !== unit || isMain(c) || c.type === 'aside' || c.type === 'before' || (c.type === 'after' && (c.titled || !c.dates.length))) return false
      const prev = movers.filter((x) => x < c.from).pop()
      const next = movers.find((x) => x >= c.from)
      const apart = prev !== undefined && /\b(?:and|but|while|whereas|then)\b/i.test(this.s.shape.slice(prev, c.from))
      return (prev === undefined || (apart && next !== undefined) ? next : prev) === at
    })
  }

  /** The value a change ends at: "rose to X". */
  private endOf(at: number, test: string): Token | undefined {
    const i = this.clauses.findIndex((c) => at >= c.from && at < c.to)
    const later = [...this.moves.map((m) => m.at), ...this.s.tokens.filter((t) => t.kind === 'change' || t.kind === 'change_from_first').map((t) => t.at)].filter((x) => x > at)
    const next = this.clauses.slice(i + 1).find((c) => c.unit === this.clauses[i]?.unit && c.type === 'to')
    if (!next || later.some((x) => x < next.from)) return undefined
    return next.tokens.find((t) => t.kind === 'value' && t.fact.test === test)
  }

  /** A [change:ID] is compared with the result, date or report HealthLine compared it with. */
  private comparisons(): boolean {
    const { rec } = this.s
    for (const t of this.s.tokens) {
      const change = t.kind === 'change' ? t.fact.change : t.kind === 'change_from_first' ? t.fact.changeFirst : undefined
      if (!change) continue
      const end = this.endOf(t.at, t.fact.test)
      if (end && end.id !== t.id) return false
      const fromDay = change.from === undefined ? null : (rec.facts.get(change.from)?.day ?? null)
      // Without the id it was compared with, any earlier result of the test may be meant, not a later one.
      const isFrom = (id: string, f: Fact): boolean => (change.from !== undefined ? id === change.from : f.day !== null && t.fact.day !== null && f.day < t.fact.day)
      const dayFits = (p: DayParts): boolean =>
        fromDay !== null ? fitsDay(p, fromDay) : [...rec.facts].some(([id, f]) => f.test === t.fact.test && isFrom(id, f) && f.day !== null && fitsDay(p, f.day))
      for (const c of this.baselines(t.at)) {
        for (const v of c.tokens) if (v.kind === 'value' && v.fact.test === t.fact.test && !isFrom(v.id, v.fact)) return false
        if (c.type === 'period') {
          if (!c.dates.some(dayFits) || !allFit(c.dates.filter((p) => !dayFits(p)), t.fact.day)) return false
        } else if (!c.dates.every(dayFits)) return false
        const other = t.kind === 'change' ? t.fact.changeFirst : t.fact.change
        const sameBase = !!other && (other.from !== undefined && change.from !== undefined ? other.from === change.from : other.by === change.by)
        if (FIRST.test(c.said) && t.kind === 'change' && !sameBase && !(fromDay !== null && fromDay === rec.earliestDay(t.fact.test))) return false
        if (!FIRST.test(c.said) && PREVIOUS_IN_COMPARISON.test(c.said) && t.kind === 'change_from_first' && !sameBase) return false
      }
    }
    return true
  }

  /** "Rose", "fell", "higher than", "did not change": true of the two results compared. */
  private directions(): boolean {
    const { shape, cited, rec } = this.s
    for (const { at, end, sign } of this.moves) {
      const c = this.clauseAt(at)
      const named = this.subject(at)
      if (!c) continue
      if (cited.size === 0) {
        if (named.length) return false // a test named, but none of its results cited
        continue
      }
      if (!c.tokens.length && c.titled) continue // the dose or weight of a timeline entry
      const facts = this.citedOf(named)
      if (facts.length === 0) return false
      const negated = sign !== 0 && NEGATED.test(shape.slice(c.from, at))
      const over = /^[^.;,]{0,30}\bover\s+(?:the\s+)?(?:last\s+)?(?:\d|the\b|time\b)/i.test(shape.slice(end))
      for (const test of new Set(facts.map((f) => f.test))) {
        const way = this.signOf(at, c, test, over)
        const known = rec.directions.get(test)
        const ok = way !== null ? way === sign : sign !== 0 && !!known?.has(sign)
        if (ok === negated) return false
      }
    }
    return true
  }

  private signOf(at: number, c: Clause, test: string, over: boolean): number | null {
    const { rec, cited } = this.s
    const mine = [...cited].filter(([, f]) => f.test === test)
    const own = c.tokens.filter((t) => t.kind === 'value' && t.fact.test === test)
    const newest = [...mine].sort((a, b) => ((a[1].day ?? '') < (b[1].day ?? '') ? 1 : -1))
    const end = this.endOf(at, test)
    const uptoNow = PERFECT.test(this.s.shape.slice(c.from, at)) && !c.dates.length && !c.lead.length
    const dated = c.dates.length && isMain(c) ? newest.find(([, f]) => allFit(c.dates, f.day)) : undefined
    const [id, x]: [string, Fact] = end ? [end.id, end.fact] : own.length === 1 ? [own[0].id, own[0].fact] : (dated ?? newest[0])
    if (uptoNow && !this.isLatest(x)) return null
    const against = (baseId: string, base: Fact, anyOrder = false): number | null => {
      if (x.change?.from === baseId) return changeSign(x.change)
      if (x.changeFirst?.from === baseId) return changeSign(x.changeFirst)
      const [a, b] = [numberOf(base), numberOf(x)]
      if (a === null || b === null || base.unit !== x.unit || (!anyOrder && base.day !== null && x.day !== null && base.day > x.day)) return null
      return Math.sign(b - a)
    }
    const earlier = [...rec.facts].filter(([k, f]) => k !== id && f.test === test && f.day !== null && x.day !== null && f.day <= x.day).sort((a, b) => (a[1].day! < b[1].day! ? 1 : -1))
    for (const b of this.baselines(at)) {
      const value = b.tokens.find((t) => t.kind === 'value' && t.fact.test === test)
      if (value) return against(value.id, value.fact, b.type === 'than')
      if (b.dates.length) {
        const base = (b.type === 'than' ? [...rec.facts].filter(([k, f]) => k !== id && f.test === test && f.day !== null) : earlier).find(([, f]) => b.dates.some((p) => fitsDay(p, f.day!)))
        return base ? against(...base, b.type === 'than') : null
      }
      if (FIRST.test(b.said)) {
        const base = earlier.findLast(([, f]) => this.isFirst(f))
        return base ? against(...base) : null
      }
    }
    const change = over ? (x.changeFirst ?? x.change) : (x.change ?? x.changeFirst)
    if (over && rec.directions.get(test)?.size === 1) return [...rec.directions.get(test)!][0]
    if (change) return changeSign(change)
    const oldest = newest.at(-1)!
    return oldest[0] !== id && oldest[1].day !== x.day ? against(...oldest) : null
  }

  /** A status in words is true of the result it is said of. */
  private statuses(): boolean {
    const { shape, rec } = this.s
    for (const { side, m } of this.claims) {
      const at = m.index
      const pre = shape.slice(0, at)
      const post = shape.slice(at + m[0].length)
      // "Below the limit" of an upper limit says inside, not low: only a placeholder can say it safely.
      const lowerLimit = /lower\s+limit/i.test(m[0])
      if (/limit/i.test(m[0]) && ((side === 'low' && !lowerLimit) || (side === 'high' && lowerLimit))) return false
      const named = this.subject(at)
      const base = this.citedOf(named)
      if (base.length === 0 || !named.every((tests) => base.some((f) => tests.has(f.test)))) return false
      const c = this.clauseAt(at)
      const negated = NEGATED.test(pre)
      const tests = [...new Set(base.map((f) => f.test))]
      const latestToo = !!c && isMain(c) && LATEST.test(c.said)
      const counts = tests.map((t) => rec.counts.get(t)?.sides[side] ?? new Set<number>())
      const counted = CLAIM_COUNT_AFTER.exec(post) ?? CLAIM_COUNT_BEFORE.exec(pre)
      const twice = /^\s*more than once\b/i.test(post)
      if (twice || counted) {
        if (twice && !counts.every((s) => s.size > 0 && (negated ? Math.max(...s) <= 1 : Math.max(...s) >= 2))) return false
        if (!twice && counted && (negated || !counts.some((s) => s.has(Number(counted[1]))))) return false
        // "...on 3 of 5 reports, including the latest": the latest too.
        if (latestToo && !tests.every((t) => this.latestOf(t).length > 0 && this.latestOf(t).every((f) => claimHolds(side, negated, f.status)))) return false
        if (!negated && c && c.tokens.some((t) => t.kind === 'value' && tests.includes(t.fact.test) && !claimHolds(side, false, t.fact.status))) return false
        continue
      }
      // "...after earlier in-range results": all the earlier ones HealthLine holds.
      if (new RegExp(`\\b(?:earlier|previous|prior)\\s+(?:(?:\\p{L}+|${N}+)\\s+){0,2}$`, 'iu').test(pre)) {
        const last = base.map((f) => f.day ?? '').sort().at(-1)!
        const old = [...rec.facts.values()].filter((f) => tests.includes(f.test) && f.day !== null && f.day < last && f.status !== null)
        if (!old.length || !old.every((f) => claimHolds(side, negated, f.status))) return false
        continue
      }
      if (EVERY_BEFORE.test(shape.slice(c?.from ?? 0, at)) || EVERY_AFTER.test(post)) {
        const every = [...rec.facts.values()].filter((f) => tests.includes(f.test))
        if (tests.some((t) => rec.partial.has(t) || rec.latestDay(t) === null) || !every.every((f) => claimHolds(side, negated, f.status))) return false
        continue
      }
      const about = c ? this.aboutOf(c, base, at) : base
      if (about.length === 0 || !named.every((n) => about.some((f) => n.has(f.test)))) return false
      if (/flagged/i.test(m[0]) && !negated && about.every((f) => f.flag)) continue
      if (/\bpartly\s+$/i.test(pre) && about.every((f) => f.status === `partly ${side}`)) continue
      if (!about.every((f) => claimHolds(side, negated, f.status))) return false
    }
    return true
  }

  private latestOf(test: string): Fact[] {
    return [...this.s.rec.facts.values()].filter((f) => f.test === test && this.isLatest(f))
  }

  /** The cited results a status in words is said of: the clause's own value or date, else its role, else the result
   *  last spoken of. */
  private aboutOf(c: Clause, base: Fact[], at: number): Fact[] {
    const own = c.tokens.filter((t) => t.kind !== 'date' && base.includes(t.fact)).map((t) => t.fact)
    const role = this.roleOf(c)
    const [prev, next] = [this.clauses[this.clauses.indexOf(c) - 1], this.clauses[this.clauses.indexOf(c) + 1]]
    let about = base
    const carried = [...new Set(base.map((f) => f.test))].flatMap((t) => [...(c.carry.get(t) ?? [])]).map((id) => this.s.rec.facts.get(id)!)
    if (own.length) about = own
    else if (isMain(c) && c.dates.length && !c.titled) about = base.filter((f) => allFit(c.dates, f.day))
    else if (role === 'latest') about = base.filter(this.isLatest)
    else if (role === 'first') about = base.filter(this.isFirst)
    else if (role === 'previous') about = base.filter(this.isEarlier)
    else if (c.lead.length) about = base.filter((f) => allFit(c.lead, f.day))
    else if (carried.length) about = carried
    if (role !== 'latest' && !own.length && !c.dates.length && !c.lead.length && PRESENT.test(this.s.shape.slice(c.from, at)) && !about.every(this.isLatest)) return []
    for (const side of [prev, next])
      if (side && side.unit === c.unit && !side.titled && (side.type === 'after' || side.type === 'before') && side.dates.length) about = about.filter((f) => side.dates.every((p) => inOrder(side.type, p, f.day)))
    return about
  }
}

const sideOf = (status: string | null): Side | null => (status === 'high' || status === 'low' || status === 'normal' ? status : null)

function claimHolds(side: Side, negated: boolean, status: string | null): boolean {
  const s = sideOf(status)
  if (!s) return false
  const is = side === 'out' ? s !== 'normal' : s === side
  return negated ? !is : is
}

/** True when everything the sentence says of a result is about that one result, in the role the words give it. */
export function bindingHolds(s: Sentence): boolean {
  return new Binding(s).holds()
}
