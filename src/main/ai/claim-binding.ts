// Ties the parts of a sentence together (audit A18). result-tokens.ts makes sure every value, status, range, date and
// change comes from HealthLine; here each of them must also be about the same result, and be used for what it is: a
// range limit is never the result, "latest", "now" and "is" need the newest result, "rose" and "fell" must fit the two
// results compared. The sentence is cut into short clauses, each about one result.
//
// The rule is turned round (third review round, 24 Dec 2026): it is not a list of forbidden wording. Every claim a
// sentence makes is recognised here and proven from the records, and the words it uses are then ticked off. Whatever
// word is left must be one of the plain words in PLAIN, which claim nothing. So a word this file does not know
// ("doubled", "potassium" when there is none, "diabetes", "slightly") drops the sentence, and HealthLine's own
// wording is used instead. A new wording is let through only by adding its check here.
import { monthsBetween } from '../../core/calc'
import { askSpans, QUESTION_FOR } from './advice'
import type { EntryFacts, Fact, FactChange, Kind, Records, Side } from './result-tokens'

/** A date as written: any part may be missing ("March 2024", "2025", "June"). */
export interface DayParts {
  y?: number
  m?: number
  d?: number
}
export const fitsDay = (p: DayParts, day: string): boolean => {
  const [y, m, d] = day.split('-').map(Number)
  return (p.y ?? y) === y && (p.m ?? m) === m && (p.d ?? d) === d
}

/** A dose or measurement typed in the sentence, and the cited entries that give it. */
export interface Dose {
  at: number
  end: number
  amount: number
  entries: EntryFacts[]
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
  titles: { at: number; entries: EntryFacts[] }[]
  names: { at: number; end: number; tests: Set<string> }[]
  /** Where a flag of the lab is quoted. */
  flags: { at: number; flag: string }[]
  /** Where a dose or measurement of a cited entry is typed. */
  doses: Dose[]
  /** Every cited result. */
  cited: Map<string, Fact>
  /** Every cited timeline entry. */
  entries: EntryFacts[]
  rec: Records
  /** A draft question for the doctor: sentences ending in "?" may use the words of asking. */
  question: boolean
  /** The day of the timeline entry the sentence before this one was about ("after that start"). */
  prior: string | null
}

const MARKS: Record<Kind, string> = { value: '\uf001', status: '\uf002', range: '\uf003', date: '\uf004', change: '\uf005', change_from_first: '\uf006', rate: '\uf007' }
export const markOf = (kind: Kind): string => MARKS[kind]
export const DATE_MARK = '\uf008'
const V = '\uf001'
const ANY = '[\uf001-\uf007]'
const D = '[\uf004\uf008]\u00a4*'
const N = '\u00a4' // a blanked name

// ---------------------------------------------------------------------------------------------------------------
// The words
// ---------------------------------------------------------------------------------------------------------------

const wordSet = (s: string): Set<string> => new Set(s.trim().split(/\s+/))
/** Words that claim nothing about a result by themselves. Never add a word that says how a result stands, moves, how
 *  often, how much, when, what it means or what to do: those need a check of their own below. */
const PLAIN = wordSet(`
  a an the this that these those it its it's itself they them their there here here's you your yours you're my mine me i we our us
  is are was were be been being am has have had having do does did
  and or but while whereas though although however also as which who what where when why how whether
  of in on at to from for with by about over across between among into since after before than during including hold holds
  report reports result results test tests tested reading readings value values level levels count counts measurement measurements measured checked
  record records recorded lab lab's labs laboratory sample samples collected collection date dates
  shows show showed shown see seen came come stood said says say gives gave given stayed remained remains stays kept keeps
  app app's healthline healthline's
  together respectively following listed finding findings history comparable compared relative versus vs time
  age person
`)
/** ...and in a sentence that cites a timeline entry. */
const PLAIN_ENTRY = wordSet(`started began stopped ended taking take took dose doses medicine medicines supplement supplements medication symptom symptoms illness note notes noted
  document documents doctor doctor's weight weighed pressure pulse temperature daily weekly monthly day per begun entry entries timeline include includes`)
/** Inside "worth asking your doctor about..." (advice.ts askSpans). */
const ASKING = wordSet(`may might could can want wish like worth good idea useful helpful help ask asking discuss discussing raise raising mention mentioning talk talking speak speaking
  bring bringing up review reviewing check checking doctor doctors gp physician pharmacist clinician nurse specialist next visit appointment check-up checkup question questions topic
  if mean means anything would will remember please possible reason reasons behind cause causes explain explains more now both all any`)
/** In a question for the doctor (it ends in "?"). */
const QUESTION = wordSet(`may might could can would should will shall want need needs needed ask talk discuss look looked looking into doctor doctors anything something else
  mean means meaning cause causes caused causing explain explained explains reason reasons behind concern concerned concerning worry worried worrying matter matters serious important
  check checking recheck rechecked repeat repeated retest again next further follow follow-up up other another different more when often soon if think know tell suggest help
  stop start change changes changed taking take supplement supplements medicine medicines medication medications treatment dose diet food lifestyle affect affects affecting related
  link linked watch monitor keep eye on plan visit appointment happen happening happened point worth finding findings possible any too much am going doing get sure
  make makes making explanation follow-ups problem common`)

/** Too plain to stand for a test, whatever a catalogue alias says. */
export const isPlainWord = (w: string): boolean => PLAIN.has(w) || ASKING.has(w) || QUESTION.has(w)

const NUMBERS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve']
const NUM = `(?:\\d+|${NUMBERS.slice(1).join('|')})(?![\\p{L}\\d.,]*\\d)(?![\\p{L}])`
const numberOfWord = (s: string): number => (/^\d+$/.test(s) ? Number(s) : NUMBERS.indexOf(s.toLowerCase()))

const LAB = "(?:(?:the|its|your|their|my|a|an|lab(?:'s|s)?|normal|reference|expected|upper|lower|printed)\\s+)*"
const RANGE = '(?:ranges?|limits?|intervals?)(?![\\p{L}])'
/** What a result is above, below or inside: the lab range, or "normal". */
const LIMITS = `(?:${LAB}${RANGE}|(?:(?:the|what is)\\s+)?normal(?:\\s+(?:levels?|values?))?(?![\\p{L}-]))`
/** A status said in words. */
const CLAIMS: { side: Side; re: RegExp }[] = [
  { side: 'out', re: new RegExp(`\\b(?:out(?:side)?(?:[\\s-]of)?)[\\s-]+${LIMITS}|\\babnormal\\b|\\bflagged\\b`, 'giu') },
  { side: 'high', re: new RegExp(`\\b(?:above|over|exceed(?:s|ed|ing)?|(?:higher|more|greater) than)\\s+${LIMITS}|\\b(?:high|elevated|raised)(?![\\p{L}-])`, 'giu') },
  { side: 'low', re: new RegExp(`\\b(?:below|under|(?:lower|less) than)\\s+${LIMITS}|\\blow(?![\\p{L}-])`, 'giu') },
  { side: 'normal', re: new RegExp(`\\b(?:within|inside|in)[\\s-]+${LIMITS}|\\bnormal\\b(?!\\s+(?:day|variation|ranges?|limits?|intervals?))`, 'giu') }
]
/** "...and the latest was inside it", once the sentence has spoken of the range. */
const CLAIMS_IT: { side: Side; re: RegExp }[] = [
  { side: 'out', re: /\boutside\s+(?:it|that)\b/gi },
  { side: 'high', re: /\babove\s+(?:it|that)\b/gi },
  { side: 'low', re: /\bbelow\s+(?:it|that)\b/gi },
  { side: 'normal', re: /\b(?:within|inside)\s+(?:it|that)\b/gi }
]
const NEGATION = /(\b(?:no|not|never|none|nor|neither|without)\b|\b\p{L}+n't\b)[^.;,:]{0,40}$/iu
const NEITHER = /\b(neither)\b[^.;,:]{1,80}?\b(nor)\b[^.;,:]{0,40}$/i

const COUNTED = '(times?|results?|reports?|tests?|readings?|occasions?|measurements?)(?![\\p{L}])'
const OWNERS = '(?:(?:the|your|its|my|these|all)\\s+)*'
/** "...on 3 of 5 reports", "3 times", "on all 3 reports", "on 3 reports in a row". */
const COUNT_AFTER = new RegExp(`^\\s*,?\\s*(?:(?:on|in|for|at)\\s+)?(?:only\\s+)?(all\\s+)?(?:of\\s+)?${OWNERS}(${NUM})(?:\\s+(?:of|out of)\\s+${OWNERS}(${NUM}))?(?:\\s+(?:${N}+|lab|blood|separate|consecutive))*(?:\\s+${COUNTED})?(\\s+in a row)?`, 'iu')
const ONCE_AFTER = /^\s*(?:only\s+)?(once|twice)\b(?!\s+(?:as|a|the|every)\b)/i
const COUNT_BEFORE = new RegExp(`(?:only\\s+)?(all\\s+)?(?:of\\s+)?${OWNERS}(?<![\\p{L}\\d.,])(${NUM})(?:\\s+(?:of|out of)\\s+${OWNERS}(${NUM}))?(?:\\s+(?:of|the|your|its|my|them|these|lab|blood|separate|consecutive|${N}+))*(?:\\s+${COUNTED})?(\\s+in a row)?\\s*,?\\s*(?:(?:your|the|my|${N}+)\\s*)*(?:\\s(?:was|were|came back|had been|is|are|(?:has|have) been))?\\s*(?:also\\s+)?$`, 'iu')
/** "the 4 results before it were inside the range" */
const COUNT_EARLIER = new RegExp(`(?:the\\s+)?(${NUM})\\s+(?:${N}+\\s+)?(?:results?|reports?|tests?)\\s+before\\s+(?:it|them|that)\\s+(?:was|were)\\s+(?:all\\s+)?$`, 'iu')

/** What went up or down. "Higher than the lab range" is a status, not a move. The bare verb ("increase", "reduce") is an
 *  order unless something shows that it is not, so it is not known here. */
const NOUN_BEFORE = `(?<=\\b(?:an?|the|this|that|any|no|my|your|its)\\s(?:${N}+\\s|(?:sustained|steady)\\s)?)`
const DID_BEFORE = `(?<=\\b(?:did|didn't|not)\\b[^.;,?]{0,60}\\s)`
const UP = `rose|risen|rising|increased|increasing|went up|gone up|going up|climbed|up(?=\\s+(?:from|since|compared)\\b)|higher|${NOUN_BEFORE}(?:increase|rise)|${DID_BEFORE}(?:increase|rise|go up)`
const DOWN = `fell|fallen|falling|decreased|decreasing|dropped|dropping|declined|declining|went down|gone down|going down|come down|came down|down(?=\\s+(?:from|since|compared)\\b)|lower(?!\\s+limits?\\b)|${NOUN_BEFORE}(?:decrease|fall|drop|decline)|${DID_BEFORE}(?:decrease|fall|drop|decline|go down)`
const SAME = "unchanged|(?:did not|didn't|has not|hasn't|have not|haven't) changed?|(?:stayed|remained|was|is) the same|no change"
const CHANGED = `changed|${NOUN_BEFORE}changes?`
const MOVES = new RegExp(`\\b(?:(${SAME})|(${UP})|(${DOWN})|(${CHANGED}))\\b`, 'giu')
/** In a question also "what could make my ferritin fall?". */
const MOVES_ASKED = /(?<=\b(?:to|make|makes|making)\b[^.;,?]{0,40}\s)(?:rise|increase|go up|fall|drop|decrease|go down)\b/giu
const CHANGE_ANY = 2
/** The same way at every result. */
const SUSTAINED = /\b(?:sustained|steady|steadily|consistent|consistently|continued|(?:(?:at|on|with|in)\s+)?(?:every|each)\s+(?:time|test|report|result)|with no (?:fall|rise|drop|increase|decrease) in between|(?:in )?the same (?:way|direction))\b/gi

const VARIATION = /\b(?:(within|inside|smaller than|less than)|(bigger than|larger than|greater than|more than|beyond))\s+(?:(?:the|your)\s+)?(?:usual|normal|typical|expected)\s+day-to-day\s+variation\b/gi

const NOUN = `(?:${N}|results?|reports?|tests?|readings?|values?|measurements?|blood|lab|one\\b|time\\b)`
const SEVERAL = `(?:two|three|four|five|six|\\d+)`
const LATEST = new RegExp(`\\b(?:latest|newest|most recent(?:ly)?|current(?:ly)?|now|at present|at the moment)\\b|\\blast(?=\\s+(?:${SEVERAL}\\s+)?${NOUN})`, 'iu')
const FIRST = /\b(?:first|earliest|oldest)\b(?!\s+(?:of|time|half|two|three|four|five|\d))/i
const PREVIOUS = new RegExp(`\\b(?:previous|prior|preceding|earlier)(?=\\s+(?:(?:lab|blood|confirmed|comparable|in-range)\\s+)?${NOUN})`, 'iu')
const PREVIOUS_IN_COMPARISON = /\b(?:previous|prior|preceding|last)\b/i
/** "Is" and the like just before a value or status: said of today. */
const PRESENT = /\b(?:is|are|remains?|stays?|stands|still)\s+(?:(?:at|still|also|about|both|all|again)\s+){0,3}$/i
/** "Has risen", "is falling": up to today as well. */
const PERFECT = /\b(?:has|have|is|are|keeps?)\s+(?:\p{L}+\s+){0,2}$/iu
/** "Has been", "stayed": true of every result. "Still", "remains": of this one and the one before. */
const STAYED = /\b(?:stayed|kept|(?:has|have|had) been|remained)\s+(?:(?:also|all|both)\s+)?$/i
const STILL = /\b(still|again|remains?|stays?)\s+(?:(?:also|all|both|at)\s+)?$/i
const HIGHEST = /\b(?:highest|peak|maximum)\b/i
const LOWEST = /\b(?:lowest|minimum)\b/i
/** The verb nearest to a claim: said of today, or of a past result? */
const TENSE = /\b(?:(is|are|am|it's|that's|here's|you're|remains?|stays?|stands|shows?|(?:has|have)\s+(?:an?|been))|was|were|had|came|did|stood|showed|gave|stayed|remained|kept|rose|fell|increased|decreased|dropped|declined|climbed|went|changed)\b/gi
const REPORTS = /^(?:report|occasion)/i
/** Samples that may be called blood. */
const BLOOD = new Set(['serum', 'plasma', 'whole-blood'])
const all = (re: RegExp): RegExp => new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g')

/** Sentences of caution, and what HealthLine can't say: true whatever the results are. */
const CAUTION: RegExp[] = [
  /\b(?:(?:one|two|1|2)\s+(?:results?|reports?)(?:\s+alone)?\s+)?(?:cannot|can't|can not|do not|don't|does not|doesn't|is not|isn't|are not|aren't)\s+(?:(?:show|make)\s+)?(?:a|any)\s+(?:trend|pattern)\b/gi,
  /\b(?:cannot|can't|can not|do not|don't|does not|doesn't)\s+(?:show|say|tell|explain)(?:\s+you)?\s+why\b/gi,
  /\bnot a number\b/gi,
  /\byour\s+(?:earlier|previous|last)\s+question\b/gi,
  /\bfollowing on from\b/gi,
  /\bcame back\b/gi
]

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
  titles: EntryFacts[]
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
  { type: 'compare', re: /\b(?:compared (?:with|to)|relative to|versus|vs)\b/giu },
  { type: 'than', re: new RegExp(`\\bthan\\b(?!\\s+(?:${LIMITS}|once\\b|(?:(?:the|your)\\s+)?(?:usual|normal|typical|expected)\\s+day))`, 'giu') },
  { type: 'since', re: /\bsince\b/giu },
  { type: 'after', re: /\bafter\b/giu },
  { type: 'before', re: /\bbefore\b/giu },
  { type: 'aside', re: new RegExp(`\\b(?:while (?:you were )?taking|during(?!\\s+${D}))\\b`, 'giu') },
  { type: 'to', re: new RegExp(`(?<!compared |relative )\\bto\\s+(?:[\\p{L}']+\\s+){0,3}${V}`, 'giu') },
  { type: 'main', re: /\b(?:and|but|while(?! (?:you were )?taking)|whereas|then|though|although|however|or)\b/giu },
  { type: 'main', re: new RegExp(`,\\s*${V}`, 'giu') }
]
const PERIOD = new RegExp(`\\b(?:between|from)\\s+${D}\\s*(?:and|to|[-\\u2013])\\s*${D}`, 'giu')

/** "[value] and [value]", "[value], [status]": said together, so not cut apart. */
function joined(shape: string, at: number): boolean {
  const a = new RegExp(`(${ANY})\\s*,?\\s*$`, 'u').exec(shape.slice(0, at))?.[1]
  const b = new RegExp(`^(?:,|and|or)\\s*(${ANY})`, 'iu').exec(shape.slice(at))?.[1]
  return !!a && !!b && (a === b || (a === V && (b === MARKS.status || b === MARKS.range)))
}

/** Where each sentence of the text ends. */
function unitsOf(shape: string): number[] {
  const ends = [...shape.matchAll(/[.;!?](?=\s|$)|\n/g)].map((m) => m.index + 1)
  if (ends.at(-1) !== shape.length) ends.push(shape.length)
  return ends
}

function split(s: Sentence, ends: number[], solid: number[]): Clause[] {
  const { shape } = s
  const out: Clause[] = []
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
      const titles = s.titles.filter((t) => inside(t.at)).flatMap((t) => t.entries)
      if (type === 'main' && !tokens.length && !typed.length && !titles.length && !solid.some(inside)) {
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
        titles,
        titled: titles.length > 0,
        lead: [],
        carry: new Map()
      })
    })
    // What is left at the end belongs to the clause before it ("...and are still taking it").
    const last = out.at(-1)
    if (carried && last?.unit === unit) {
      last.said += carried
      last.to = end
    }
    start = end
  })
  return out
}

const allFit = (dates: DayParts[], day: string | null): boolean => dates.length === 0 || (day !== null && dates.every((p) => fitsDay(p, day)))
const pad = (n: number): string => String(n).padStart(2, '0')
/** Whether a day lies on the side of a date that a word says. "Since" and "until" take the day itself in; it is never
 *  before or after itself, nor is a day of 2025 before or after 2025. */
function inOrder(type: ClauseType | 'until', p: DayParts, day: string | null): boolean {
  if (p.y === undefined || day === null) return false
  const first = `${p.y}-${pad(p.m ?? 1)}-${pad(p.d ?? 1)}`
  const last = `${p.y}-${pad(p.m ?? 12)}-${pad(p.d ?? 31)}`
  return type === 'before' ? day < first : type === 'after' ? day > last : type === 'until' ? day <= last : day >= first
}
/** The same for the day of a timeline entry. */
const onSide = (type: ClauseType, day: string, of: string): boolean => (type === 'before' ? day < of : type === 'after' ? day > of : day >= of)

/** The direction of a change HealthLine worked out: from the exact percentage when the shown values are equal. */
export function changeSign(c: FactChange): number {
  return Math.sign(c.percent ?? 0) || Math.sign(c.by)
}

const numberOf = (f: Fact): number | null => (f.value !== null && /^-?\d+(?:\.\d+)?$/.test(f.value) ? Number(f.value) : null)
const decimalsOf = (f: Fact): number => f.value?.split('.')[1]?.length ?? 0
/** When a result was collected, with the time when there is one. */
const timeOf = (f: Fact): string => f.at ?? f.day ?? ''

/** The part of a sentence that reads as "the lab range is ...": how it ends before a placeholder. */
function limitBefore(pre: string): { link: string; status: boolean } | null {
  const m = new RegExp(`\\b(?:ranges?|limits?|intervals?)(?:\\s+(?:for|on)\\s+[^,.;]{1,60}?)?(?:\\s+(of|is|was|being|at)\\s+|\\s*([:(,])\\s*|\\s+)(?:about\\s+)?$`, 'iu').exec(pre)
  if (!m) return null
  const status = new RegExp(`\\b(?:above|below|within|inside|outside|out of|in|over|under|exceed\\w*|than)\\s+${LAB}$`, 'iu').test(pre.slice(0, m.index))
  return { link: (m[1] ?? m[2] ?? '').toLowerCase(), status }
}

/** Between the names of a list: "LDL, HDL and your glucose". */
const JOINED = /^[\s,]*(?:(?:and|or|nor|&|your|the|my|both|plus)[\s,]*)*$/i

interface Claim {
  side: Side | null
  at: number
  end: number
  words: string
  /** The result, when a [status:ID] says it: its side is right by itself, but "always" and "3 times" still need a check. */
  fact?: Fact
}
interface Move {
  at: number
  end: number
  /** 1 up, -1 down, 0 no change, CHANGE_ANY some change. */
  sign: number
}

// ---------------------------------------------------------------------------------------------------------------
// Phrases that say which results or which year is meant
// ---------------------------------------------------------------------------------------------------------------

/** "In 2025, the year before your latest ferritin result, ..." */
const YEAR_BEFORE = new RegExp(`\\b(?:in|during)\\s+(${D})(\\s*,\\s+the year before (?:your|my|the)\\s+(?:(latest|newest|most recent)|first|earliest)\\s+)(${N}+)(?:\\s+(?:result|report|test|reading))?(?=\\s*,)`, 'giu')
/** "Between your last two reports", "between your two latest HbA1c results". */
const LAST_TWO = new RegExp(`\\bbetween\\s+(?:your|my|the)\\s+(?:(?:last|latest|newest|most recent)\\s+(?:two|2)|(?:two|2)\\s+(?:last|latest|newest|most recent))\\s+(?:(${N}+)\\s+)?(reports|results|tests|readings)\\b`, 'giu')
/** All that may stand beside LAST_TWO, apart from names, placeholders, moves and statuses: nothing that brings in
 *  another result, date or count. */
const BESIDE_LAST_TWO = wordSet('your my the a an and but while it was were is has have had did in by from to on of there both')

/** The tests named just before a place: more than one when they are listed ("LDL and glucose were both..."). */
function namesBefore(s: Pick<Sentence, 'shape' | 'names'>, at: number): Set<string>[] {
  const names = s.names.filter((n) => n.at < at)
  const out: Set<string>[] = []
  for (let i = names.length - 1; i >= 0; i--) {
    if (out.length && !JOINED.test(s.shape.slice(names[i].end, names[i + 1].at))) break
    out.push(names[i].tests)
  }
  return out
}

/** The way a test went from one result to a later one; null when they can't be compared. */
function wayBetween(a: Fact, b: Fact, rec: Records): number | null {
  for (const c of [b.change, b.changeFirst]) if (c?.from !== undefined && rec.facts.get(c.from) === a) return changeSign(c)
  const [x, y] = [numberOf(a), numberOf(b)]
  return a.group !== b.group || a.unit !== b.unit || x === null || y === null ? null : Math.sign(y - x)
}

/** Proves these phrases from the records and takes them out of the sentence, so that what is left is checked as if it
 *  stood alone. Null when one is there that is not true, or not provable. */
function settle(s: Sentence): Sentence | null {
  const { rec, cited } = s
  let { shape, names } = s
  const facts = [...rec.facts.values()]
  const citedTests = (tests: Set<string>): string[] => [...new Set([...cited.values()].map((f) => f.test))].filter((t) => tests.has(t))
  const remove = (from: number, to: number): void => {
    shape = shape.slice(0, from) + ' '.repeat(to - from) + shape.slice(to)
    names = names.filter((n) => n.at < from || n.at >= to)
  }

  for (const m of s.shape.matchAll(YEAR_BEFORE)) {
    const comma = m.index + m[0].indexOf(m[2], m[0].indexOf(m[1]) + m[1].length)
    const year = s.dates.find((d) => d.at >= m.index && d.at < comma)?.parts
    const name = names.find((n) => n.at === comma + m[2].length)
    if (!year || year.y === undefined || year.m !== undefined || !name) return null
    const tests = citedTests(name.tests)
    // The result it is counted from is cited, and collected in the next year.
    const next = (t: string): boolean => {
      const at = m[3] ? rec.latestTime(t) : rec.earliestTime(t)
      return at !== null && Number(at.slice(0, 4)) === year.y! + 1 && [...cited.values()].some((f) => f.test === t && sameTime(timeOf(f), at))
    }
    if (!tests.length || !tests.every(next)) return null
    remove(comma, m.index + m[0].length)
  }

  const ends = unitsOf(s.shape)
  // "A question for your doctor could be: what might explain the fall in X, the rise in Y and the low Z?": the whole
  // sentence, and nothing but such a list, so that no part is given as the cause of another.
  for (const m of s.shape.matchAll(QUESTION_FOR)) {
    const no = ends.findIndex((e) => m.index < e)
    const list = [...CLAIMS.map((c) => c.re), MOVES].reduce((x, re) => x.replace(re, ' '), s.shape.slice(m.index + m[0].length, ends[no]))
    if (s.shape.slice(ends[no - 1] ?? 0, m.index).trim() || !new RegExp(`^(?:[\\s,${N}]|\\b(?:the|your|my|in|and)\\b)*\\?$`, 'iu').test(list)) return null
  }

  for (const m of s.shape.matchAll(LAST_TWO)) {
    const no = ends.findIndex((e) => m.index < e)
    const [from, to, end] = [ends[no - 1] ?? 0, ends[no], m.index + m[0].length]
    const inUnit = (at: number): boolean => at >= from && at < to
    const rest = s.shape.slice(from, m.index) + ' ; ' + s.shape.slice(end, to)
    const tokens = s.tokens.filter((t) => inUnit(t.at))
    const moved = tokens.some((t) => t.kind === 'change' || t.kind === 'change_from_first') || rest.search(MOVES) >= 0
    const left = [...CLAIMS.map((c) => c.re), MOVES].reduce((x, re) => x.replace(re, ' '), rest)
    if (!moved || tokens.some((t) => t.kind === 'rate') || [...left.matchAll(/[\p{L}\d]+/gu)].some((w) => !BESIDE_LAST_TWO.has(w[0].toLowerCase()))) return null
    const own = names.filter((n) => inUnit(n.at) && !(n.at >= m.index && n.at < end))
    const said = names.find((n) => n.at >= m.index && n.at < end)
    if (!own.length || (m[1] && !said) || own.some((n) => !citedTests(n.tests).length)) return null
    for (const test of new Set([...own.flatMap((n) => citedTests(n.tests)), ...tokens.map((t) => t.fact.test)])) {
      if (said && !said.tests.has(test)) return null
      const mine = tokens.filter((t) => t.fact.test === test)
      const change = mine.find((t) => t.kind === 'change' || t.kind === 'change_from_first')
      const pair = change
        ? [change.fact, rec.facts.get((change.kind === 'change' ? change.fact.change : change.fact.changeFirst)?.from ?? '')]
        : [...cited.values()].filter((f) => f.test === test).sort((a, b) => (timeOf(a) < timeOf(b) ? 1 : -1))
      const [b, a] = pair
      // Its newest result and the one just before it, out of every result it has, and nothing said of any other.
      if (!a || !b || pair.length !== 2 || rec.partial.has(test) || !sameTime(timeOf(b), rec.latestTime(test)) || a.day === null) return null
      if (!mine.every((t) => t.fact === a || t.fact === b) || (change && mine.some((t) => t !== change && (t.kind === 'change' || t.kind === 'change_from_first') && t.fact !== b))) return null
      if (facts.some((f) => f.test === test && f !== a && f !== b && timeOf(f) >= timeOf(a))) return null
      // Every "rose" and "fell" is said of these two, whatever else is cited, and the newer one is where it went.
      const way = wayBetween(a, b, rec)
      for (const x of s.shape.slice(from, to).matchAll(MOVES)) {
        const at = from + x.index
        const before = namesBefore({ shape: s.shape, names: own }, at)
        const about = before.length ? before : own.filter((n) => n.at > at).slice(0, 1).map((n) => n.tests)
        if (about.some((n) => n.has(test)) && (way === null || (x[1] ? way !== 0 : x[2] ? way !== 1 : x[3] ? way !== -1 : way === 0))) return null
      }
      for (const t of mine) {
        const isFrom = new RegExp(`\\bfrom\\s+(?:[\\p{L}${N}']+\\s+){0,3}$`, 'iu').test(s.shape.slice(from, t.at))
        if (t.kind === 'value' ? isFrom !== (t.fact === a) : t.fact === a && t.kind !== 'date') return null
      }
      if (!s.dates.filter((d) => inUnit(d.at)).every((d) => fitsDay(d.parts, a.day!) || fitsDay(d.parts, b.day!))) return null
      // "Your last two reports" or "tests", with no test named: the last two of all reports, whatever they hold.
      if (/^(?:reports|tests)$/i.test(m[2]) && !said) {
        const days = [...(rec.reportDays ?? [])].sort().reverse()
        if (days[0] !== b.day || days[1] !== a.day || days[1] === days[2]) return null
      }
    }
    remove(m.index, end)
  }
  return { ...s, shape, names }
}

class Binding {
  readonly clauses: Clause[]
  private readonly claims: Claim[]
  private readonly moves: Move[]
  private readonly ends: number[]
  private readonly asking: { from: number; to: number }[]
  /** What a "question for your doctor could be: what might explain" asks about: a list, each part about its own test. */
  private readonly asked: { from: number; to: number }[]
  /** Which characters belong to something proven. */
  private readonly used: boolean[]

  constructor(private readonly s: Sentence) {
    const { shape } = s
    this.used = Array.from({ length: shape.length }, () => false)
    this.ends = unitsOf(shape)
    this.asking = askSpans(shape)
    this.asked = [...shape.matchAll(QUESTION_FOR)].map((m) => ({ from: m.index + m[0].length, to: this.unitAt(m.index).to }))
    const variation = [...shape.matchAll(VARIATION)].map((m) => ({ at: m.index, end: m.index + m[0].length }))
    const within = (list: { at: number; end: number }[], x: { at: number; end: number }): boolean => list.some((o) => o !== x && o.at <= x.at && o.end >= x.end)
    const ranged = shape.search(new RegExp(`\\b${RANGE}|[${MARKS.status}${MARKS.range}]`, 'iu'))
    const said = [
      ...CLAIMS.flatMap(({ side, re }) => [...shape.matchAll(re)].map((m) => ({ side, m }))),
      ...CLAIMS_IT.flatMap(({ side, re }) => [...shape.matchAll(re)].filter((m) => ranged >= 0 && ranged < m.index).map((m) => ({ side, m })))
    ].map(({ side, m }): Claim => ({ side, at: m.index, end: m.index + m[0].length, words: m[0] }))
    const known = said.filter((c) => !within(said, c) && !within(variation, c))
    this.claims = [...known, ...s.tokens.filter((t) => t.kind === 'status').map((t): Claim => ({ side: sideOf(t.fact.status), at: t.at, end: t.at + 1, words: '', fact: t.fact }))].sort((a, b) => a.at - b.at)
    const moves = [...shape.matchAll(MOVES)].map((m): Move => ({ at: m.index, end: m.index + m[0].length, sign: m[1] ? 0 : m[2] ? 1 : m[3] ? -1 : CHANGE_ANY }))
    // What could happen is asked, not said ("what could make it rise?").
    const asked = s.question ? [...shape.matchAll(MOVES_ASKED)].map((m) => ({ at: m.index, end: m.index + m[0].length })).filter((m) => /\?/.test(shape.slice(m.end, this.unitAt(m.at).to))) : []
    for (const m of asked) this.mark(m.at, m.end)
    this.moves = moves.filter((m) => !within(asked, m) && !within(known, m) && !within(variation, m)).sort((a, b) => a.at - b.at)
    this.clauses = split(s, this.ends, [...known.map((c) => c.at), ...this.moves.map((m) => m.at)])
  }

  holds(): boolean {
    this.cautions()
    return (
      this.subjects() && this.observations() && this.anchors() && this.comparisons() && this.statuses() && this.directions() && this.variations() && this.timeline() && this.flags() && this.counts() && this.dates() && this.named() && this.provenance() && this.words()
    )
  }

  // --- helpers ---

  private mark(from: number, to: number): void {
    for (let i = from; i < to; i++) this.used[i] = true
  }

  private markAll(re: RegExp, from: number, to: number): void {
    for (const m of this.s.shape.slice(from, to).matchAll(all(re))) this.mark(from + m.index, from + m.index + m[0].length)
  }

  private clauseAt(at: number): Clause | undefined {
    return this.clauses.find((c) => at >= c.from && at < c.to)
  }

  private unitAt(at: number): { from: number; to: number; no: number } {
    const no = this.ends.findIndex((e) => at < e)
    return { from: this.ends[no - 1] ?? 0, to: this.ends[no] ?? this.s.shape.length, no }
  }

  private unitOf(no: number): Clause[] {
    return this.clauses.filter((c) => c.unit === no)
  }

  private isAsking(at: number): boolean {
    return this.asking.some((a) => at >= a.from && at < a.to)
  }

  private subject(at: number): Set<string>[] {
    return namesBefore(this.s, at)
  }

  /** In a list of things to ask about, "the fall in ferritin" and "the low vitamin D" are about the tests that follow,
   *  not about the ones listed before. Only there: elsewhere "the fall in ferritin came from the low vitamin D" would
   *  say that one caused the other. */
  private objectOf(at: number, end: number): Set<string>[] {
    const { shape, names } = this.s
    if (!this.asked.some((a) => at >= a.from && at < a.to)) return []
    const word = shape.slice(at, end)
    const link = /(?:^|\s)(?:increase|rise|decrease|fall|drop|decline|changes?)$/i.test(word)
      ? /^\s+in\s+(?:(?:your|my|the)\s+)?(?=\u00a4)/i.exec(shape.slice(end))
      : this.isAdjective(at, end)
        ? /^\s+/.exec(shape.slice(end))
        : null
    let i = link ? names.findIndex((n) => n.at === end + link[0].length) : -1
    if (i < 0) return []
    const out = [names[i].tests]
    for (; names[i + 1] && JOINED.test(shape.slice(names[i].end, names[i + 1].at)); i++) out.push(names[i + 1].tests)
    return out
  }

  /** "The low vitamin D": said of how it stands. */
  private isAdjective(at: number, end: number): boolean {
    const { shape } = this.s
    return /^(?:high|low|raised|elevated)$/i.test(shape.slice(at, end)) && /\b(?:the|your|my|a|an|this|that)\s+$/i.test(shape.slice(0, at)) && /^\s+\u00a4/.test(shape.slice(end))
  }

  /** ...or, when none is, those named after it in the same sentence ("Within the lab range: LDL and glucose"). */
  private subjectAround(at: number, end: number): Set<string>[] {
    const object = this.objectOf(at, end)
    if (object.length) return object
    const before = this.subject(at)
    if (before.length) return before
    const { to } = this.unitAt(at)
    return this.s.names.filter((n) => n.at >= end && n.at < to).map((n) => n.tests)
  }

  private citedOf(tests: Set<string>[]): Fact[] {
    const facts = [...this.s.cited.values()]
    return tests.length ? facts.filter((f) => tests.some((t) => t.has(f.test))) : facts
  }

  private factsOf(test: string): Fact[] {
    return [...this.s.rec.facts.values()].filter((f) => f.test === test)
  }

  private testsOf(facts: Fact[]): string[] {
    return [...new Set(facts.map((f) => f.test))]
  }

  private isLatest = (f: Fact): boolean => sameTime(timeOf(f), this.s.rec.latestTime(f.test))
  private isFirst = (f: Fact): boolean => sameTime(timeOf(f), this.s.rec.earliestTime(f.test))
  private isEarlier = (f: Fact): boolean => {
    const last = this.s.rec.latestTime(f.test)
    return f.day !== null && (last === null || timeOf(f) < last)
  }
  /** The result just before another one of the same test. */
  private isJustBefore(f: Fact, x: Fact): boolean {
    return timeOf(f) < timeOf(x) && !this.factsOf(f.test).some((o) => timeOf(o) > timeOf(f) && timeOf(o) < timeOf(x))
  }
  private before(x: Fact): Fact | undefined {
    return this.factsOf(x.test).filter((f) => timeOf(f) < timeOf(x)).sort((a, b) => (timeOf(a) < timeOf(b) ? 1 : -1))[0]
  }
  /** "Previous": the one before the newest result, before this report's result, or before the newest one cited. */
  private isPrevious = (f: Fact): boolean => {
    const { rec } = this.s
    return [...this.factsOf(f.test).filter((x) => this.isLatest(x) || rec.isAnchor(x)), ...this.citedOf([new Set([f.test])])].some((x) => this.isJustBefore(f, x))
  }

  /** Marks and reports a negation just before a place, in the same clause. */
  private negated(from: number, at: number): boolean {
    const pre = this.s.shape.slice(from, at)
    const pair = NEITHER.exec(pre)
    if (pair) {
      this.mark(from + pair.index, from + pair.index + pair[1].length)
      const nor = pre.lastIndexOf(pair[2])
      this.mark(from + nor, from + nor + 3)
      return true
    }
    const m = NEGATION.exec(pre)
    if (!m) return false
    this.mark(from + m.index, from + m.index + m[1].length)
    return true
  }

  /** The results a period in the sentence leaves ("since 2 May 2025", "between X and Y", "in 2025"), or null for all. */
  private windowOf(c: Clause): ((f: Fact) => boolean) | null {
    const parts = this.unitOf(c.unit).filter((x) => (x.type === 'since' || x.type === 'after' || x.type === 'before' || x.type === 'period') && x.dates.length && !x.titled)
    const own = (c.dates.length ? c.dates : c.lead).filter((p) => p.d === undefined)
    if (!parts.length && !own.length) return null
    return (f) =>
      allFit(own, f.day) &&
      parts.every((p) => (p.type === 'period' ? inOrder('since', p.dates[0], f.day) && inOrder('until', p.dates[1] ?? p.dates[0], f.day) : p.dates.every((d) => inOrder(p.type, d, f.day))))
  }

  /** True when HealthLine counts n results (or reports) of the test, all of them or on one side of the range. */
  private countIs(n: number, test: string, side: Side | null, noun: string, window: ((f: Fact) => boolean) | null): boolean {
    const { rec } = this.s
    if (!window) return this.countsOf(test, side, noun).has(n)
    if (rec.partial.has(test) || rec.latestTime(test) === null) return false
    const facts = this.factsOf(test).filter((f) => window(f) && (side === null || claimHolds(side, false, f.status)))
    const reports = new Set(facts.map(timeOf)).size
    return REPORTS.test(noun) ? reports === n : /^time/i.test(noun) || !noun ? reports === n && facts.length === n : facts.length === n
  }

  /** Two results of the test on one report: then its results and its reports are not as many. */
  private repeats(test: string): boolean {
    const facts = this.factsOf(test)
    return new Set(facts.map(timeOf)).size < facts.length
  }

  /** The counts HealthLine has of a test: of its results, or of its reports ("times": both must be as many). */
  private countsOf(test: string, side: Side | null, noun: string): Set<number> {
    const { rec } = this.s
    const c = rec.counts.get(test)
    if (!c) return new Set()
    const facts = this.factsOf(test)
    const results = side ? c.sides[side] : c.totals
    const said = side ? c.reports.sides[side] : c.reports.totals
    const single = !this.repeats(test) && Math.max(0, ...c.totals) <= facts.length
    const reports = new Set([...said, ...(single ? results : rec.partial.has(test) ? [] : [new Set(facts.filter((f) => side === null || claimHolds(side, false, f.status)).map(timeOf)).size])])
    if (REPORTS.test(noun)) return reports
    if (/^time/i.test(noun) || !noun) return new Set([...reports].filter((x) => !c.totals.size || results.has(x)))
    return c.totals.size || results.size || !single ? results : said
  }

  // --- the checks ---

  /** Fixed sentences of caution, and "HealthLine gives no change", which must be so. */
  private cautions(): void {
    const { shape, cited } = this.s
    for (const re of CAUTION) this.markAll(re, 0, shape.length)
    const newest = this.testsOf([...cited.values()]).map((t) => this.newestCited(t))
    for (const m of shape.matchAll(/\b(?:healthline|the app)\s+(?:(?:does not|doesn't|cannot|can't)\s+give\s+(?:a|any)|gives\s+no)\s+change\b/gi))
      if (newest.length && newest.every((f) => !f.change && !f.changeFirst)) this.mark(m.index, m.index + m[0].length)
    for (const m of shape.matchAll(/\bwithout a range comparison\b/gi)) if ([...cited.values()].every((f) => f.status === null || f.status === 'unknown')) this.mark(m.index, m.index + m[0].length)
  }

  private newestCited(test: string): Fact {
    return this.citedOf([new Set([test])]).sort((a, b) => (timeOf(a) < timeOf(b) ? 1 : -1))[0]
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
      // "...and then [value]": later than what was said of the test before.
      if (isMain(c) && /\bthen\b/i.test(c.said.replace(/\bsince then\b/gi, ''))) {
        const old = (test: string): Fact[] => [...(carry.get(test) ?? [])].map((id) => this.s.rec.facts.get(id)!)
        const now = [...values, ...details]
        if (!now.length || !now.every((v) => old(v.fact.test).length > 0 && old(v.fact.test).every((f) => timeOf(f) < timeOf(v.fact)))) return false
        this.markAll(/\bthen\b/i, c.from, c.to)
      }
      // "Between X and Y": what the sentence gives lies between them.
      const period = this.unitOf(c.unit).find((x) => x.type === 'period' && x.dates.length === 2)
      if (period && !c.dates.length && !values.every((v) => inOrder('since', period.dates[0], v.fact.day) && inOrder('until', period.dates[1], v.fact.day))) return false
      if (c.type === 'to') {
        const start = this.clauses[i - 1]
        for (const v of values) {
          // "From X to Y" runs forward in time, and "has returned to Y" is about today.
          if (start?.type === 'from' && start.tokens.some((t) => t.kind === 'value' && t.fact.test === v.fact.test && !(t.fact.day !== null && v.fact.day !== null && timeOf(t.fact) <= timeOf(v.fact)))) return false
          if (!c.dates.length && !c.lead.length && PERFECT.test(this.s.shape.slice(start?.from ?? 0, c.from)) && !this.isLatest(v.fact)) return false
        }
      }
      if (!isMain(c)) {
        // "...higher than the previous result of X": the role of the result it is compared with.
        const by = PREVIOUS_IN_COMPARISON.test(c.said) ? this.isPrevious : FIRST.test(c.said) ? this.isFirst : null
        if (by && !values.every((v) => by(v.fact))) return false
        continue
      }
      if (c.dates.length && !c.titled && !/\byou\b/i.test(c.said) && c.firstDate < (values[0]?.at ?? Infinity)) lead = c.dates
      carry = new Map(carry)
      for (const t of new Set(c.tokens.filter((x) => x.kind !== 'date').map((x) => x.fact.test))) {
        const of = (values.some((v) => v.fact.test === t) ? values : details).filter((x) => x.fact.test === t)
        carry.set(t, new Set(of.map((x) => x.id)))
      }
    }
    return true
  }

  /** "Since", "after", "before", "while taking", "compared with": what they point to must be there, and the results
   *  they are said of must lie on that side of it. */
  private anchors(): boolean {
    for (const [i, c] of this.clauses.entries()) {
      if (isMain(c) || c.type === 'period') continue
      const own = this.unitOf(c.unit)
      const claimed = [...this.claims, ...this.moves].filter((x) => x.at >= c.from && x.at < c.to).length > 0
      const moved = this.moves.some((m) => this.clauseAt(m.at)?.unit === c.unit) || own.some((x) => x.tokens.some((t) => t.kind === 'change' || t.kind === 'change_from_first' || t.kind === 'rate'))
      if (c.type === 'compare' || c.type === 'than' || c.type === 'from') {
        if (!moved) return false
        if (!c.dates.length && !c.tokens.length && !FIRST.test(c.said) && !PREVIOUS_IN_COMPARISON.test(c.said)) return false
        this.markRoles(c)
        continue
      }
      const [prev, next] = [this.clauses[i - 1], this.clauses[i + 1]]
      const about = prev?.unit === c.unit && prev.tokens.length ? prev : next?.unit === c.unit ? next : undefined
      const facts = about?.tokens.some((t) => t.kind !== 'date') ? about.tokens.filter((t) => t.kind !== 'date').map((t) => t.fact) : [...this.s.cited.values()]
      if (c.type === 'aside') {
        if (!c.titled || !facts.every((f) => f.day !== null && c.titles.some((e) => e.spans.some((x) => f.day! >= x.from && (x.to === null || f.day! <= x.to))))) return false
        continue
      }
      if (c.dates.length) {
        // "You started zinc before 1 Mar 2025": its own day lies on that side, and "since" is its day.
        const entry = [prev, next].find((x) => x?.unit === c.unit && isMain(x) && x.titled && !x.tokens.length)
        if (entry && !this.entryDays(entry).some((d) => c.dates.every((p) => (c.type === 'since' ? fitsDay(p, d) : inOrder(c.type, p, d))))) return false
        for (const t of about?.tokens ?? []) if (t.kind === 'value' && !c.dates.every((p) => inOrder(c.type, p, t.fact.day))) return false
        // "Since your first LDL result on 6 Mar 2025": that day is the day of the first one.
        if (c.type === 'since' && FIRST.test(c.said)) {
          if (!this.firstOn(c)) return false
          this.markRoles(c)
        }
        continue
      }
      if (c.titled) {
        const days = this.entryDays(c)
        if (!days.length || !facts.every((f) => f.day !== null && days.every((d) => onSide(c.type, f.day!, d)))) return false
        continue
      }
      const that = /^(?:after|since)\s+(?:that(?:\s+(?:start|change|date|day))?|then)\b/i.exec(this.s.shape.slice(c.from, c.to))
      if (that) {
        if (this.s.prior === null || !facts.length || !facts.every((f) => f.day !== null && onSide(c.type, f.day, this.s.prior!))) return false
        this.mark(c.from, c.from + that[0].length)
        continue
      }
      if (c.type === 'since' && (FIRST.test(c.said) || PREVIOUS_IN_COMPARISON.test(c.said))) {
        if (!moved) return false
        this.markRoles(c)
        continue
      }
      // "...after earlier in-range results", "the 4 results before it were inside the range": see statuses().
      if (c.type === 'since' || !claimed || !/\b(?:earlier|previous|prior|it|them)\b/i.test(c.said)) return false
    }
    return true
  }

  /** "Since your first LDL result on 6 Mar 2025": true of every test the sentence is about, and what it changed from is
   *  that first result, not a later one that is only the first HealthLine can compare. */
  private firstOn(c: Clause): boolean {
    const { names, tokens, rec } = this.s
    const { from, to } = this.unitAt(c.from)
    const inside = names.filter((n) => n.at >= c.from && n.at < c.to)
    const tests = this.testsOf(this.citedOf(names.filter((n) => n.at >= from && n.at < to).map((n) => n.tests)))
    if (!tests.length || !tests.every((t) => allFit(c.dates, rec.earliestTime(t)?.slice(0, 10) ?? null))) return false
    // "Your first report", with no test named, is the first of all.
    if (!inside.length && !/\bfirst\s+(?:\p{L}+\s+)?results?\b/iu.test(c.said)) {
      const first = [...(rec.reportDays ?? [])].sort()[0]
      if (!first || !allFit(c.dates, first)) return false
    }
    return tokens
      .filter((t) => t.at >= from && t.at < to && (t.kind === 'change' || t.kind === 'change_from_first'))
      .every((t) => {
        const base = rec.facts.get((t.kind === 'change' ? t.fact.change : t.fact.changeFirst)?.from ?? '')
        return !!base && this.isFirst(base)
      })
  }

  /** The days of the timeline entries a clause names: its start, its stop, or whichever is cited. */
  private entryDays(c: Clause): string[] {
    const own = this.s.shape.slice(c.from, c.to)
    const change = /\b(?:started|began)\b/i.test(own) ? 'start' : /\b(?:stopped|ended)\b/i.test(own) ? 'stop' : null
    return c.titles.filter((e) => !change || e.change === null || e.change === change).flatMap((e) => (change === 'stop' && e.change === null ? e.spans.flatMap((x) => (x.to ? [x.to] : [])) : e.day ? [e.day] : []))
  }

  /** The words of a clause before the first thing it says of a result. */
  private leadIn(c: Clause): string {
    const first = Math.min(c.firstDate, ...c.tokens.map((t) => t.at), ...this.claims.map((x) => x.at).filter((x) => x >= c.from && x < c.to))
    return Number.isFinite(first) ? c.said.slice(0, c.said.length - (c.to - first)) : c.said
  }

  private roleOf(c: Clause): 'latest' | 'first' | 'previous' | null {
    if (!isMain(c)) return null
    return LATEST.test(c.said) ? 'latest' : FIRST.test(c.said) ? 'first' : PREVIOUS.test(c.said) ? 'previous' : null
  }

  private markRoles(c: Clause): void {
    // The words carried over from an empty clause before it are its own too.
    const from = c.to - c.said.length
    for (const re of [LATEST, FIRST, PREVIOUS, HIGHEST, LOWEST, ...(isMain(c) ? [] : [PREVIOUS_IN_COMPARISON])]) this.markAll(re, Math.max(from, this.unitAt(c.from).from), c.to)
  }

  private rolesHold(c: Clause): boolean {
    if (!isMain(c)) return true
    const { shape, rec } = this.s
    const role = this.roleOf(c)
    const pre = this.leadIn(c)
    const both = role === 'latest' && FIRST.test(pre)
    if (both && !this.firstAndLatest(c)) return false
    const several = new RegExp(`\\b(?:latest|last|newest|most recent)\\s+(${SEVERAL})\\b`, 'iu').exec(c.said)
    const earlier = /\bearlier\b/i.test(pre) || /\b(?:previous|prior)\s+(?:\S+\s+)?(?:results|reports|tests|readings)\b/i.test(pre)
    const fits = (f: Fact): boolean =>
      role === 'latest' ? this.isLatest(f) || (both && this.isFirst(f)) : role === 'first' ? this.isFirst(f) : role === 'previous' ? (earlier ? this.isEarlier(f) : this.isPrevious(f)) : true
    const own = c.tokens.map((t) => t.fact)
    if (several) {
      // "Your last three results were X, Y and Z": those three, and no newer one left out.
      const n = numberOfWord(several[1])
      const values = c.tokens.filter((t) => t.kind === 'value')
      for (const test of this.testsOf(own)) {
        const mine = new Set(values.filter((t) => t.fact.test === test).map((t) => t.fact))
        const newest = this.factsOf(test).sort((a, b) => (timeOf(a) < timeOf(b) ? 1 : -1)).slice(0, n)
        if (mine.size !== n || !newest.every((f) => mine.has(f)) || !newest.some(this.isLatest)) return false
      }
      if (!own.length) return false
      const at = c.to - c.said.length + several.index
      this.mark(at, at + several[0].length)
    } else if (role && c.tokens.length && !own.every(fits)) return false
    const about = this.citedOf(this.subject(c.to))
    if ((role === 'latest' || role === 'first') && !both && !c.tokens.length && c.dates.length && !c.titled) {
      for (const t of this.testsOf(about)) {
        const at = role === 'latest' ? rec.latestTime(t) : rec.earliestTime(t)
        if (!allFit(c.dates, at === null ? null : at.slice(0, 10))) return false
      }
    }
    const claimed = [...this.claims, ...this.moves].some((x) => x.at >= c.from && x.at < c.to)
    // "This is your latest LDL": the cited result is.
    if (role && !c.tokens.length && !c.dates.length && !claimed && !c.titled && !(about.length > 0 && about.every(fits))) return false
    const best = HIGHEST.test(c.said) ? 1 : LOWEST.test(c.said) ? -1 : 0
    if (best) {
      const said = own.length ? own : c.dates.length ? about.filter((f) => allFit(c.dates, f.day)) : []
      if (!said.length || !said.every((f) => this.isExtreme(f, best))) return false
    }
    for (const t of c.tokens) {
      const from = shape.slice(c.from, t.at)
      if (t.kind !== 'date' && NEGATION.test(from)) return false
      const limit = limitBefore(from)
      // "Rose by [value]", "a fall of [value]", "[value] higher", "over [value]": a result is not an amount or a limit.
      if (t.kind === 'value' && (/\b(?:by|over|under|above|below)\s+(?:about\s+)?$/i.test(from) || this.moves.some((m) => m.end <= t.at && /^\s+(?:of\s+)?$/i.test(shape.slice(m.end, t.at)) && m.at >= c.from) || /^\s*(?:higher|lower|up|down)\b/i.test(shape.slice(t.at + 1, c.to)))) return false
      // "The change in your LDL was [value]"
      if (t.kind === 'value' && this.moves.some((m) => m.at >= c.from && m.end <= t.at && /^(?:increase|rise|decrease|fall|drop|decline|changes?)$/i.test(shape.slice(m.at, m.end)) && !/\b(?:to|from|at)\s+$/i.test(from))) return false
      // "A lab range of [value]": the result is not the limit.
      if (t.kind === 'value' && limit && (limit.link === 'of' || (!limit.status && limit.link !== '(' && limit.link !== ','))) return false
      if (t.kind === 'range') {
        const said = limit ? !(limit.status && /^(?:is|was|being|at)$/.test(limit.link)) : new RegExp(`${MARKS.status}\\s*(?:of|\\(|,)?\\s*$`, 'u').test(from)
        const after = new RegExp(`^\\s*(?:(?:is|was)\\s+)?${LAB}${RANGE}`, 'iu').test(shape.slice(t.at + 1, c.to))
        if (!said && !after) return false // "Your LDL was [range]": the limit is not the result
      }
      if (t.kind === 'rate' && !c.dates.length && !c.lead.length && !this.isLatest(t.fact)) return false
      if ((t.kind === 'value' || t.kind === 'status') && !best && !this.ofItsTime(c, t.at, [t.fact], t.kind === 'value')) return false
      if (t.kind === 'range') this.markAll(new RegExp(`\\b${LAB}${RANGE}`, 'iu'), c.from, c.to)
    }
    this.markRoles(c)
    return true
  }

  /** "Your first and latest results were X and Y": one of each, in the order the words name them. */
  private firstAndLatest(c: Clause): boolean {
    const given = this.unitOf(c.unit).flatMap((x) => x.tokens).filter((t) => t.kind !== 'change' && t.kind !== 'change_from_first' && t.kind !== 'rate')
    const firstNamed = c.said.search(FIRST) < c.said.search(LATEST)
    const lists = new Map<string, Fact[]>()
    for (const t of given) lists.set(`${t.fact.test} ${t.kind}`, [...(lists.get(`${t.fact.test} ${t.kind}`) ?? []), t.fact])
    return lists.size > 0 && [...lists.values()].every((x) => x.length === 2 && this.isFirst(x[firstNamed ? 0 : 1]) && this.isLatest(x[firstNamed ? 1 : 0]))
  }

  /** "Is high", "shows a high result", or no verb at all: said of today, so of the newest result, unless the sentence
   *  gives the day or which result it means. A bare value without a verb claims nothing about today (`loose`). */
  private ofItsTime(c: Clause | undefined, at: number, facts: Fact[], loose = false): boolean {
    const { shape, rec } = this.s
    const { from, to } = this.unitAt(at)
    const pre = shape.slice(from, at)
    const verb = [...pre.matchAll(TENSE)].pop()
    const near = verb ?? [...shape.slice(at, to).matchAll(TENSE)][0]
    const still = /\b(?:(?:is|are)\s+(?:also\s+)?still|remains?|stays?)\b[^.;,:]*$/i.test(pre)
    // "Your LDL was X, which is high": of the value just given.
    const which = !!verb && !still && /\b(?:which|that)\s+$/i.test(pre.slice(0, verb.index)) && !!c?.tokens.some((t) => t.at < from + verb.index)
    if (which || (near && near[1] === undefined) || (!near && loose)) return !PRESENT.test(shape.slice(c?.from ?? from, at)) || which || this.dated(c) || facts.every(this.isLatest)
    if (!still && this.dated(c)) return true
    return facts.every((f) => this.isLatest(f) || (!near && rec.isAnchor(f)))
  }

  private dated(c: Clause | undefined): boolean {
    if (!c) return false
    const role = this.roleOf(c)
    return c.dates.length > 0 || c.lead.length > 0 || role === 'first' || role === 'previous'
  }

  /** "Since ...", "compared with ..." and "higher than ..." run up to today: a change that ends at an older result must
   *  give its date, or its value ("was X, higher than ..."). */
  private upToNow(at: number, f: Fact): boolean {
    if (this.isLatest(f) || this.s.rec.isAnchor(f)) return true
    const c = this.clauseAt(at)
    const valued = !!c?.tokens.some((t) => t.kind === 'value')
    const open = (x: Clause): boolean => x.type === 'since' || x.type === 'compare' || ((x.type === 'than' || x.type === 'from') && !valued && !x.tokens.some((t) => t.kind === 'value'))
    if (!c || !this.unitOf(c.unit).some(open)) return true
    const end = this.clauses.slice(this.clauses.indexOf(c) + 1).find((x) => x.unit === c.unit && x.type === 'to')
    return [c, end].some((x) => x && isMain(x) && (x.dates.length > 0 || x.lead.length > 0))
  }

  /** The highest or lowest of every result of the test, all of them comparable. */
  private isExtreme(f: Fact, side: number): boolean {
    const n = numberOf(f)
    if (n === null || this.s.rec.partial.has(f.test) || this.s.rec.latestTime(f.test) === null) return false
    return this.factsOf(f.test).every((x) => {
      if (x === f || x.value === null) return true
      if (x.unit !== f.unit || x.group !== f.group) return false
      const o = numberOf(x)
      if (o !== null) return (o - n) * side <= 0
      const bound = /^([<>\u2264\u2265])=?\s*(\d+(?:\.\d+)?)$/.exec(x.value)
      return !!bound && /[<\u2264]/.test(bound[1]) === side > 0 && (Number(bound[2]) - n) * side <= 0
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
      if (!this.upToNow(t.at, t.fact)) return false
      const from = change.from === undefined ? null : (rec.facts.get(change.from) ?? null)
      // Without the id it was compared with, any earlier result of the test may be meant, not a later one.
      const isFrom = (id: string, f: Fact): boolean => (change.from !== undefined ? id === change.from : f.day !== null && t.fact.day !== null && timeOf(f) < timeOf(t.fact))
      const dayFits = (p: DayParts): boolean =>
        from?.day ? fitsDay(p, from.day) : [...rec.facts].some(([id, f]) => f.test === t.fact.test && isFrom(id, f) && f.day !== null && fitsDay(p, f.day))
      for (const c of this.baselines(t.at)) {
        for (const v of c.tokens) if (v.kind === 'value' && v.fact.test === t.fact.test && !isFrom(v.id, v.fact)) return false
        if (c.type === 'period') {
          if (!c.dates.some(dayFits) || !allFit(c.dates.filter((p) => !dayFits(p)), t.fact.day)) return false
        } else if (!c.dates.every(dayFits)) return false
        const other = t.kind === 'change' ? t.fact.changeFirst : t.fact.change
        const sameBase = !!other && (other.from !== undefined && change.from !== undefined ? other.from === change.from : other.by === change.by)
        // The first result HealthLine can compare with is not the first one when an older one was of another sample type.
        if (FIRST.test(c.said) && !/\bcomparable\b/i.test(c.said) && from && rec.earliestTime(t.fact.test) !== null && !this.isFirst(from)) return false
        if (FIRST.test(c.said) && t.kind === 'change' && !sameBase && !(from && this.isFirst(from))) return false
        if (!FIRST.test(c.said) && PREVIOUS_IN_COMPARISON.test(c.said) && t.kind === 'change_from_first' && !sameBase) return false
      }
    }
    return true
  }

  /** "Rose", "a fall", "higher than", "did not change": true of the two results compared. */
  private directions(): boolean {
    const { shape, cited, rec } = this.s
    const over = (m: Move, unit: { from: number; to: number }): boolean => /\bover\s+(?:the\s+)?(?:last\s+)?(?:\d|(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b)/i.test(shape.slice(unit.from, unit.to)) && m.at >= 0
    for (const m of this.moves) {
      if (this.used[m.at]) continue // "HealthLine does not give a change" (cautions)
      const c = this.clauseAt(m.at)
      if (!c) return false
      if (!c.tokens.length && c.titled) {
        if (!this.entryMoved(c, m.sign)) return false
        this.mark(m.at, m.end)
        continue
      }
      const named = this.subjectAround(m.at, m.end)
      const facts = this.citedOf(named)
      if (facts.length === 0 || (cited.size > 0 && !named.every((tests) => facts.some((f) => tests.has(f.test))))) return false
      const negated = m.sign !== 0 && this.negated(c.from, m.at)
      for (const test of this.testsOf(facts)) {
        const whole = over(m, this.unitAt(m.at))
        const way = this.signOf(m.at, c, test, whole)
        const known = rec.directions.get(test)
        // HealthLine's own finding may give the way the test went, when nothing in the sentence says what is compared.
        const seen = way !== undefined ? way : whole && known?.size === 1 ? [...known][0] : null
        if (seen === null) return false
        if ((m.sign === CHANGE_ANY ? seen !== 0 : seen === m.sign) === negated) return false
        if (!this.steadily(m, test, seen)) return false
      }
      this.mark(m.at, m.end)
    }
    return true
  }

  /** "Steadily", "at every test", "with no fall in between": only what HealthLine found to be a sustained change. */
  private steadily(m: Move, test: string, way: number): boolean {
    const { from, to } = this.unitAt(m.at)
    for (const x of this.s.shape.slice(from, to).matchAll(SUSTAINED)) {
      const at = from + x.index
      if (this.used[at]) continue
      if (this.s.rec.sustained.get(test) !== way) return false
      const against = /with no (fall|drop|decrease|rise|increase)/i.exec(x[0])
      if (against && (/^(?:rise|increase)$/i.test(against[1]) ? 1 : -1) === way) return false
      this.sure.push([at, at + x[0].length])
    }
    return true
  }
  private readonly sure: [number, number][] = []

  /** A measurement typed on the timeline went up or down, or a dose was changed. */
  private entryMoved(c: Clause, sign: number): boolean {
    const own = c.titles
    if (sign === CHANGE_ANY && own.some((e) => e.change === 'dose')) return true
    const list = own.filter((e) => e.amount !== null && e.day !== null).sort((a, b) => (a.day! < b.day! ? -1 : 1))
    if (list.length < 2) return false
    // "From 82.4 kg to 84 kg": in the order they were measured.
    const said = this.s.doses.filter((x) => x.at >= c.from && x.at < c.to)
    if (said.length > 2 || (said.length === 2 && !(said[0].entries.includes(list[0]) && said[1].entries.includes(list.at(-1)!)))) return false
    const way = Math.sign(list.at(-1)!.amount! - list[0].amount!)
    return sign === CHANGE_ANY ? way !== 0 : way === sign
  }

  /** The way a test went between the two results a move is about: null when they can't be compared or are not there,
   *  undefined when the sentence does not say which they are. */
  private signOf(at: number, c: Clause, test: string, over: boolean): number | null | undefined {
    const { rec, cited } = this.s
    const mine = [...cited].filter(([, f]) => f.test === test).sort((a, b) => (timeOf(a[1]) < timeOf(b[1]) ? 1 : -1))
    const own = c.tokens.filter((t) => t.kind === 'value' && t.fact.test === test)
    const end = this.endOf(at, test)
    const dates = c.dates.length ? c.dates : c.lead
    const dated = dates.length && isMain(c) ? mine.find(([, f]) => allFit(dates, f.day)) : undefined
    if (dates.length && isMain(c) && !end && !own.length && !dated) return null
    const carried = [...(c.carry.get(test) ?? [])]
    const spoken = !end && !own.length && !dated && carried.length === 1 ? mine.find(([id]) => id === carried[0]) : undefined
    const [id, x]: [string, Fact] = end ? [end.id, end.fact] : own.length === 1 ? [own[0].id, own[0].fact] : (dated ?? spoken ?? mine[0])
    const said = !!end || own.length > 0 || !!dated || !!spoken
    const role = this.roleOf(c)
    if (!this.upToNow(at, x)) return null
    if ((PERFECT.test(this.s.shape.slice(c.from, at)) && !dates.length) || role === 'latest') if (!this.isLatest(x)) return null
    const against = (baseId: string, base: Fact, anyOrder = false): number | null => {
      if (x.change?.from === baseId) return changeSign(x.change)
      if (x.changeFirst?.from === baseId) return changeSign(x.changeFirst)
      // Only inside one group: History never compares across a known change of method or sample type.
      if (base.group !== x.group || base.unit !== x.unit) return null
      const [a, b] = [numberOf(base), numberOf(x)]
      if (a === null || b === null || (!anyOrder && base.day !== null && x.day !== null && timeOf(base) > timeOf(x))) return null
      // Closer than the shown decimals can tell: the true order may be the other way round (audit A16).
      const step = 10 ** -Math.min(decimalsOf(base), decimalsOf(x))
      return a !== b && Math.abs(b - a) < step * 0.999 ? null : Math.sign(b - a)
    }
    const others = [...rec.facts].filter(([k, f]) => k !== id && f.test === test && f.day !== null)
    const earlier = others.filter(([, f]) => x.day !== null && timeOf(f) <= timeOf(x)).sort((a, b) => (timeOf(a[1]) < timeOf(b[1]) ? 1 : -1))
    for (const b of this.baselines(at)) {
      const value = b.tokens.find((t) => t.kind === 'value' && t.fact.test === test)
      if (value) return against(value.id, value.fact, b.type === 'than')
      if (b.dates.length) {
        const base = (b.type === 'than' ? others : earlier).find(([, f]) => b.dates.some((p) => fitsDay(p, f.day!)))
        return base ? against(...base, b.type === 'than') : null
      }
      if (FIRST.test(b.said)) {
        const base = earlier.findLast(([, f]) => this.isFirst(f))
        return base ? against(...base) : null
      }
      if (PREVIOUS_IN_COMPARISON.test(b.said)) return x.change ? changeSign(x.change) : null
      return null
    }
    // Undated, it is said of how things stand: the newest result, or the one of this report.
    if (!said && !over && mine.length < 2 && !this.isLatest(x) && !rec.isAnchor(x)) return null
    const oldest = mine.at(-1)!
    const pair = oldest[0] !== id && timeOf(oldest[1]) !== timeOf(x) ? against(...oldest) : undefined
    if (pair === null) return null
    if (over) return x.changeFirst ? changeSign(x.changeFirst) : (pair ?? (x.change ? changeSign(x.change) : undefined))
    // Two results cited: the sentence is about those two. One: about the one before it.
    if (pair !== undefined) return pair
    const change = x.change ?? x.changeFirst
    return change ? changeSign(change) : undefined
  }

  /** "Within usual day-to-day variation": HealthLine's own verdict on that change. */
  private variations(): boolean {
    const { shape, rec, tokens, cited } = this.s
    for (const m of shape.matchAll(VARIATION)) {
      const beyond = m[2] !== undefined
      const { from } = this.unitAt(m.index)
      const negated = this.negated(from, m.index)
      const base = this.citedOf(this.subject(m.index))
      if (!base.length) return false
      for (const test of this.testsOf(base)) {
        // The two results compared: those of the change stated, else the ones cited, else the newest and the one before.
        const token = tokens.filter((t) => t.at < m.index && t.fact.test === test && (t.kind === 'change' || t.kind === 'change_from_first')).pop()
        const mine = [...cited].filter(([, f]) => f.test === test).sort((a, b) => (timeOf(a[1]) < timeOf(b[1]) ? -1 : 1))
        const [id, x] = token ? [token.id, token.fact] : mine.at(-1)!
        const from = token ? (token.kind === 'change' ? x.change : x.changeFirst)?.from : mine.length === 2 ? mine[0][0] : mine.length === 1 ? x.change?.from : undefined
        const change = [x.change, x.changeFirst].find((c) => c?.from !== undefined && c.from === from)
        const verdict = from === undefined ? undefined : (change?.beyond ?? (rec.beyond.has(`${from}>${id}`) ? true : undefined))
        if (verdict !== (beyond !== negated)) return false
      }
      this.mark(m.index, m.index + m[0].length)
    }
    return true
  }

  /** A status in words is true of the result it is said of, and as often as the sentence says. */
  private statuses(): boolean {
    const { shape, rec } = this.s
    for (const claim of this.claims) {
      const { side, at, end, fact } = claim
      const c = this.clauseAt(at)
      if (!c) return false
      const unit = this.unitAt(at)
      const post = shape.slice(end, unit.to)
      // "Below the limit" of an upper limit says inside, not low: only a placeholder can say it safely.
      const lowerLimit = /lower\s+limit/i.test(claim.words)
      if (/limit/i.test(claim.words) && ((side === 'low' && !lowerLimit) || (side === 'high' && lowerLimit))) return false
      const allTests = /\b(?:no|none of (?:your|the|these)|all (?:of )?(?:your|the))\s+(tests?|results?)\b(?![^.;]{0,20}\u00a4)/i.exec(shape.slice(c.from, at))
      const named = fact ? [new Set([fact.test])] : this.subjectAround(at, end)
      // "Your results were all normal", with no test named, speaks of every test.
      const allResults = !named.length && !c.tokens.length && !c.dates.length && /\b(?:results|tests|values|levels|readings|everything)\b/i.test(c.said) && !/\bthese\b/i.test(c.said)
      const base = fact ? [fact] : (allTests || allResults) && !named.length ? [...rec.facts.values()] : this.citedOf(named)
      if (base.length === 0 || !named.every((tests) => base.some((f) => tests.has(f.test)))) return false
      const tests = this.testsOf(base)
      const holds = (f: Fact, negated: boolean): boolean => (fact && !side ? f.status === fact.status : side !== null && claimHolds(side, negated, f.status))
      this.mark(at, end)

      const window = this.windowOf(c)
      const counted = this.countOf(claim, unit, tests, window)
      if (counted !== null) {
        if (!counted) return false
        const negated = this.negated(c.from, at)
        // "...on 3 of 5 reports, including the latest": the latest too.
        const latestToo = isMain(c) && LATEST.test(c.said)
        if (negated && !/^\s*more than once\b/i.test(post)) return false
        if (latestToo && !negated && !tests.every((t) => this.latestOf(t).length > 0 && this.latestOf(t).every((f) => holds(f, false)))) return false
        const spoken = [...c.tokens.filter((t) => t.kind === 'value' && tests.includes(t.fact.test)).map((t) => t.fact), ...(!latestToo && c.dates.some((p) => p.d !== undefined) ? base.filter((f) => allFit(c.dates, f.day)) : [])]
        if (!negated && !spoken.every((f) => holds(f, false))) return false
        continue
      }

      const negated = fact ? false : this.negated(c.from, at)
      const quantified = this.quantifier(claim, c, unit.to, tests.length > 1 || named.length > 1)
      if (quantified === 'bad') return false
      // "Has been high since 2 May 2025", "stayed within the range", "above it since...": said of every result there.
      const pre = shape.slice(c.from, at)
      const since = this.unitOf(c.unit).some((x) => x.type === 'since' && !this.moves.some((m) => this.clauseAt(m.at)?.unit === c.unit) && !x.titled)
      const stayed = STAYED.test(pre)
      const moved = this.moves.some((m) => this.clauseAt(m.at)?.unit === c.unit) || this.unitOf(c.unit).some((x) => x.tokens.some((t) => t.kind === 'change' || t.kind === 'change_from_first'))
      if (quantified === 'every' || since || (stayed && !moved) || ((allTests || allResults) && !named.length)) {
        const list = [...rec.facts.values()].filter((f) => tests.includes(f.test) && (!window || window(f)))
        const whole = (t: string): boolean => (!rec.partial.has(t) || (rec.runs.has(t) && !/\b(?:always|never|none|no|any)\b/i.test(pre))) && rec.latestTime(t) !== null
        if (!tests.every((t) => whole(t) && list.some((f) => f.test === t)) || !list.every((f) => holds(f, negated))) return false
        continue
      }
      // "...after earlier in-range results": all the earlier ones HealthLine holds.
      if (!fact && new RegExp(`\\b(?:earlier|previous|prior)\\s+(?:(?:\\p{L}+|${N}+)\\s+){0,2}$`, 'iu').test(pre)) {
        const last = base.map(timeOf).sort().at(-1)!
        const old = [...rec.facts.values()].filter((f) => tests.includes(f.test) && f.day !== null && timeOf(f) < last && f.status !== null)
        if (tests.some((t) => rec.partial.has(t) && !rec.unusual.has(t)) || !old.length || !old.every((f) => holds(f, negated))) return false
        this.markAll(/\b(?:earlier|previous|prior)\b/i, c.from, at)
        continue
      }
      const about = fact ? base : this.aboutOf(c, base, at)
      // "The low vitamin D" is said of how things stand: the newest result, or the one of this report.
      if (!fact && this.objectOf(at, end).length && this.isAdjective(at, end) && !c.dates.length && !c.lead.length && !about.every((f) => this.isLatest(f) || rec.isAnchor(f))) return false
      if (about.length === 0 || !named.every((n) => about.some((f) => n.has(f.test)))) return false
      if (!this.ofItsTime(c, at, about)) return false
      if (!fact) {
        const partly = /\bpartly\s+$/i.exec(pre)
        if (partly && about.every((f) => f.status === `partly ${side}`)) this.mark(c.from + partly.index, at)
        else if (!(/flagged/i.test(claim.words) && !negated && about.every((f) => f.flag)) && !about.every((f) => holds(f, negated))) return false
      }
      // "Is still high", "stayed in range" after a change: the result before it as well.
      const still = STILL.exec(pre)
      if (still || stayed) {
        if (!about.every((f) => {
          const old = this.before(f)
          return !!old && holds(old, negated)
        })) return false
        if (still) this.mark(c.from + still.index, c.from + still.index + still[1].length)
      }
    }
    return true
  }

  /** How often a status is said to hold, when the sentence says so: true when HealthLine counted the same. */
  private countOf(claim: Claim, unit: { from: number; to: number }, tests: string[], window: ((f: Fact) => boolean) | null): boolean | null {
    const { shape, rec } = this.s
    const { side, at, end } = claim
    const post = shape.slice(end, unit.to)
    const pre = shape.slice(unit.from, at)
    const often = /^\s*more than once\b/i.exec(post)
    const c = this.clauseAt(at)!
    if (often) {
      this.mark(end, end + often[0].length)
      const negated = NEGATION.test(shape.slice(c.from, at))
      if (negated) this.markAll(/\b(?:no|none)\b/i, c.from, at)
      return side !== null && !window && tests.every((t) => {
        const n = [...this.countsOf(t, side, 'reports')]
        return n.length > 0 && (negated ? Math.max(...n) <= 1 : Math.max(...n) >= 2)
      })
    }
    const once = ONCE_AFTER.exec(post)
    if (once) {
      this.mark(end, end + once[0].length)
      return side !== null && tests.every((t) => this.countIs(/once/i.test(once[1]) ? 1 : 2, t, side, 'times', window))
    }
    const before = COUNT_EARLIER.exec(pre)
    if (before) {
      this.mark(unit.from + before.index, at)
      return tests.every((t) => {
        const x = this.newestCited(t)
        const old = this.factsOf(t).filter((f) => timeOf(f) < timeOf(x))
        const count = /reports?\s+before/i.test(before[0]) ? new Set(old.map(timeOf)).size : old.length
        return side !== null && count === numberOfWord(before[1]) && old.every((f) => claimHolds(side, false, f.status))
      })
    }
    const isCount = (m: RegExpExecArray | null): boolean => !!m && !/^one$/i.test(m[2]) && (m[3] !== undefined || m[4] !== undefined || m[5] !== undefined || /\bof them\b/i.test(m[0]))
    const after = COUNT_AFTER.exec(post)
    const m = isCount(after) ? after! : COUNT_BEFORE.exec(pre)
    if (!m || (m !== after && !isCount(m))) return null
    const from = m === after ? end + m.index : unit.from + m.index
    this.mark(from, from + m[0].length)
    const n = numberOfWord(m[2])
    const noun = m[4] ?? ''
    const row = m[5] !== undefined || /\bconsecutive\b/i.test(m[0])
    if (side === null || !tests.length) return false
    // "3 of 5 reports in a row" and "all 3 in a row" mix two counts; results in a row are reports only when each has one.
    if (row && (m[1] !== undefined || m[3] !== undefined || (!REPORTS.test(noun) && tests.some((t) => this.repeats(t))))) return false
    // "...on 3 reports in a row over 12 months": from the first to the last of that run.
    const span = row ? new RegExp(`^\\s+over\\s+(${NUM})\\s+months?\\b`, 'iu').exec(shape.slice(from + m[0].length, unit.to)) : null
    if (span) {
      this.mark(from + m[0].length, from + m[0].length + span[0].length)
      return !window && tests.every((t) => !!rec.runSpans.get(t)?.some((r) => r.side === side && r.reports === n && r.months === numberOfWord(span[1])))
    }
    return tests.every((t) => {
      if (row) return !window && !!rec.streaks.get(t)?.[side].has(n)
      if (m[3] !== undefined && !this.countIs(numberOfWord(m[3]), t, null, noun, window)) return false
      if (m[1] !== undefined && m[3] === undefined && !this.countIs(n, t, null, noun, window) && !this.stretchHas(t, n, noun)) return false
      return this.countIs(n, t, side, noun, window)
    })
  }

  /** "Always", "none of", "both", "on every report" near a status. every: of all the test's results. list: of the
   *  tests or results the sentence lists. */
  private quantifier(claim: Claim, c: Clause, unitEnd: number, listed: boolean): 'every' | 'list' | 'bad' | null {
    const { shape, names, cited } = this.s
    const from = c.to - c.said.length < c.from ? Math.max(c.to - c.said.length, this.unitAt(c.from).from) : c.from
    const pre = shape.slice(from, claim.at)
    const m = [...pre.matchAll(/\b(always|never|none|no|all|every|each|any|both|neither)\b/gi)].pop()
    const after = /^[^.;,:]{0,20}?\b(every|each|all|any|both)\b/i.exec(shape.slice(claim.end, unitEnd))
    if (!m && !after) return null
    const word = (m ?? after!)[1].toLowerCase()
    const at = m ? from + m.index : claim.end + after!.index + after![0].length - word.length
    if (m && /[.;:]/.test(pre.slice(m.index))) return null
    this.mark(at, at + word.length)
    const several = c.tokens.filter((t) => t.at < claim.at && t.kind === 'value').length > 1
    if (word === 'neither') return 'list'
    // "On both reports": the two results are on two reports.
    if (word === 'both' && new RegExp(`^both\\s+(?:of\\s+)?(?:(?:the|your|my|its|these|${N}+)\\s+)*(?:reports|occasions|times|days|dates)\\b`, 'iu').test(shape.slice(at))) {
      const base = this.citedOf(this.subjectAround(claim.at, claim.end))
      if (!this.testsOf(base).every((t) => new Set(base.filter((f) => f.test === t).map(timeOf)).size === 2)) return 'bad'
    }
    if (word === 'both') return listed || several || cited.size === 2 ? 'list' : 'bad'
    if (word === 'all' && m) {
      const last = names.filter((x) => x.at >= from && x.at < claim.at).pop()
      if ((listed && last && last.end <= at) || several || /^all\s+(?:of\s+)?(?:these|them)\b/i.test(shape.slice(at))) return 'list'
    }
    return 'every'
  }

  private latestOf(test: string): Fact[] {
    return this.factsOf(test).filter(this.isLatest)
  }

  /** The cited results a status in words is said of: the clause's own value or date, else its role, else the result
   *  last spoken of. */
  private aboutOf(c: Clause, base: Fact[], at: number): Fact[] {
    const own = c.tokens.filter((t) => t.kind !== 'date' && base.includes(t.fact)).map((t) => t.fact)
    const role = this.roleOf(c)
    const [prev, next] = [this.clauses[this.clauses.indexOf(c) - 1], this.clauses[this.clauses.indexOf(c) + 1]]
    let about = base
    const carried = this.testsOf(base).flatMap((t) => [...(c.carry.get(t) ?? [])]).map((id) => this.s.rec.facts.get(id)!)
    if (own.length) about = own
    else if (isMain(c) && c.dates.length && !c.titled) about = base.filter((f) => allFit(c.dates, f.day))
    else if (role === 'latest') about = base.filter(this.isLatest)
    else if (role === 'first') about = base.filter(this.isFirst)
    else if (role === 'previous') about = base.filter(this.isPrevious)
    else if (c.lead.length) about = base.filter((f) => allFit(c.lead, f.day))
    else if (carried.length) about = carried
    if (role !== 'latest' && !own.length && !c.dates.length && !c.lead.length && PRESENT.test(this.s.shape.slice(c.from, at)) && !about.every(this.isLatest)) return []
    for (const side of [prev, next])
      if (side && side.unit === c.unit && !side.titled && (side.type === 'after' || side.type === 'before') && side.dates.length) about = about.filter((f) => side.dates.every((p) => inOrder(side.type, p, f.day)))
    return about
  }

  /** The cited entries by what they are about: those of one medicine share its name. */
  private things(): EntryFacts[][] {
    const out: EntryFacts[][] = []
    for (const e of this.s.entries) {
      const same = out.find((x) => x.some((o) => o.titles.some((t) => e.titles.includes(t))))
      if (same) same.push(e)
      else out.push([e])
    }
    return out
  }

  /** The entry a dose is said of: the one named right after it ("10 mg of zinc") or right before it, or the only one.
   *  Null when it could be another's, or when that entry does not give this dose. */
  private doseOf(d: Dose): EntryFacts[] | null {
    const { shape, titles } = this.s
    const { from, to } = this.unitAt(d.at)
    const inUnit = titles.filter((t) => t.at >= from && t.at < to)
    const named = (inUnit.length ? inUnit : titles).sort((a, b) => a.at - b.at)
    const after = named.find((t) => t.at >= d.end && /^\s*(?:dose\s+)?(?:of\s+)?(?:(?:your|the|my)\s+)?$/i.test(shape.slice(d.end, t.at)))
    const before = named.filter((t) => t.at < d.at).pop()
    const beside = before && new RegExp(`^${N}+[\\s,(:${N}\uf004\uf008]*(?:(?:at|is|was|dose|doses|changed|from|to|on|in)\\b[\\s,(:${N}\uf004\uf008]*)*$`, 'iu').test(shape.slice(before.at, d.at)) ? before : undefined
    const list = named.length ? named.map((t) => t.entries) : this.things()
    const single = list.every((x) => x.some((e) => list[0].includes(e))) ? list[0] : undefined
    const own = (after?.entries ?? single ?? beside?.entries ?? []).filter((e) => d.entries.includes(e))
    return own.length ? own : null
  }

  /** The timeline: "started", "stopped" and "taking" are true of a cited entry, on its own day, and a dose is the one
   *  taken then. */
  private timeline(): boolean {
    const { shape, entries, doses } = this.s
    if (!entries.length) return true
    // Outside every clause ("The dose is 50 mcg."): only when the medicine has had one dose.
    if (doses.some((d) => !this.doseOf(d)?.some((e) => !!this.clauseAt(d.at) || e.spans.length < 2))) return false
    type Verb = 'started' | 'stopped' | 'taking' | 'past' | null
    /** "Is taking", "you take", "your supplement is": said of today, and so is "Your supplement: iron", without a verb. */
    const verbOf = (own: string): Verb => {
      if (/\b(?:started|began)\b/i.test(own)) return 'started'
      if (/\b(?:stopped|ended)\b/i.test(own)) return 'stopped'
      if (/\b(?:was|were|took|had|did)\b/i.test(own)) return 'past'
      return /\b(?:take|takes|taking|is|are|am|you're|has|have)\b/i.test(own) ? 'taking' : null
    }
    // A clause without a verb goes on with the one before it ("You are taking zinc | and iron").
    const verbs = new Map<Clause, Verb>()
    const carried = new Set<Clause>()
    for (const [i, c] of this.clauses.entries()) {
      const prev = this.clauses[i - 1]
      const own = c.type === 'aside' ? 'past' : verbOf(shape.slice(c.from, c.to))
      if (!own && isMain(c) && c.titled && prev?.unit === c.unit) {
        verbs.set(c, verbs.get(prev) ?? null)
        carried.add(c)
      } else verbs.set(c, own)
    }
    for (const [i, c] of this.clauses.entries()) {
      const own = shape.slice(c.from, c.to)
      const verb = verbs.get(c)!
      const named = this.s.titles.filter((t) => t.at >= c.from && t.at < c.to).map((t) => t.entries)
      const next = this.clauses[i + 1]
      const days = c.dates.length || !next || !carried.has(next) ? c.dates : next.dates
      const fits = (e: EntryFacts): boolean => {
        const on = verb === 'stopped' ? (e.change === null ? e.spans.flatMap((x) => (x.to ? [x.to] : [])) : [e.day]) : [e.day]
        return on.some((d) => d !== null && allFit(isMain(c) || c.type === 'after' || c.type === 'before' || c.type === 'since' ? days : [], d))
      }
      const change = verb === 'started' ? 'start' : 'stop'
      if ((verb === 'started' || verb === 'stopped') && (named.length || !carried.has(c)) && !(named.length ? named : [entries]).every((x) => x.some((e) => (e.change === change || (e.change === null && !e.medicine)) && fits(e)))) return false
      // Another date beside an entry: one of its own days.
      if (c.titled && verb !== 'started' && verb !== 'stopped' && !c.tokens.length && !c.dates.every((p) => c.titles.some((e) => [...e.days].some((d) => fitsDay(p, d))))) return false
      // "...started zinc and are still taking it": the medicines named before, or all that are cited.
      const words = [...own.matchAll(/\b(?:take|takes|taking)\b/gi)].filter((m) => !/\b(?:started|began|stopped|ended|were|was|while|did)\b[^.;,]*$/i.test(own.slice(0, m.index).replace(/^.*\band\s+(?=(?:are|is|you)\b)/i, '')))
      if ((words.length && c.type !== 'aside') || ((verb === 'taking' || (verb === null && isMain(c) && !days.length)) && named.some((x) => x.some((e) => e.medicine)) && !c.tokens.length)) {
        const earlier = this.s.titles.filter((t) => t.at < c.to).map((t) => t.entries)
        const about = (verb === 'taking' || verb === null) && named.length ? named : earlier.length ? earlier.slice(-1) : this.things()
        const medicines = about.filter((x) => x.some((e) => e.medicine))
        if ((words.length && !medicines.length) || !medicines.every((x) => x.some((e) => e.takingNow))) return false
      }
      const taking = /\b(?:are|you're|is|am)\s+((?:(?:still|currently|now|also)\s+){0,2})taking\b/i.exec(own)
      if (taking) this.mark(c.from + taking.index, c.from + taking.index + taking[0].length)

      // A dose or measurement goes with the date after it, or with the only date there is.
      const said = doses.filter((x) => x.at >= c.from && x.at < c.to)
      const typed = this.s.dates.filter((d) => d.at >= c.from && d.at < c.to)
      const changed = this.moves.some((m) => m.at >= c.from && m.at < c.to)
      const bound = said.map((x) => this.doseOf(x))
      if (bound.some((x) => x === null)) return false
      for (const [k, x] of said.entries()) {
        const after = typed.filter((d) => d.at > x.at && d.at < (said[k + 1]?.at ?? Infinity))
        const near = after.length ? after.slice(0, 1) : said.length === 1 ? typed : []
        if (!bound[k]!.some((e) => near.every((d) => [...e.days].some((day) => fitsDay(d.parts, day))))) return false
        const spans = [...bound[k]![0].spans].sort((a, b) => (a.from < b.from ? -1 : 1))
        if (!bound[k]![0].medicine || !spans.some((p) => p.dose)) continue
        const has = (p: (typeof spans)[number] | undefined, d: Dose): boolean => !!p?.dose && [...p.dose.matchAll(/\d+(?:[.,]\d+)*/g)].some((n) => Number(n[0].replace(',', '.')) === d.amount)
        const starts = bound[k]!.filter((e) => e.change === 'start').map((e) => e.day)
        const on = near.find((d) => d.parts.d !== undefined && d.parts.m !== undefined && d.parts.y !== undefined)?.parts
        const ok = (p: (typeof spans)[number], n: number): boolean => {
          if (!has(p, x)) return false
          if (changed) return said.length === 2 ? (k === 0 ? has(spans[n + 1], said[1]) : has(spans[n - 1], said[0])) : said.length === 1 && (/\bfrom\s+$/i.test(shape.slice(c.from, x.at)) ? n < spans.length - 1 : n > 0)
          if (verb === 'started') return starts.includes(p.from)
          if (verb === 'stopped') return p.to !== null
          if (verb === 'taking' || (verb === null && !days.length)) return p.to === null
          return !on || (inOrder('until', on, p.from) && (p.to === null || inOrder('since', on, p.to)))
        }
        if (!spans.some(ok)) return false
      }
    }
    return true
  }

  /** The lab's own flag, quoted, is that of every result it is said of: those given in the same sentence, else the one
   *  last spoken of. "Results" or a count speaks of all the test has. */
  private flags(): boolean {
    for (const { at, flag } of this.s.flags) {
      const base = this.citedOf(this.subjectAround(at, at))
      const { from, to } = this.unitAt(at)
      const tests = this.testsOf(base)
      const c = this.clauseAt(at) ?? this.clauses.filter((x) => x.from <= at).pop()
      if (!base.length) return false
      const given = this.s.tokens.filter((t) => t.at >= from && t.at < to && tests.includes(t.fact.test)).map((t) => t.fact)
      const many = /\b(?:results|reports|tests|readings|values|times|always)\b/i.test(this.s.shape.slice(from, to))
      const about = given.length ? given : many ? tests.flatMap((t) => this.factsOf(t)) : c ? this.aboutOf(c, base, at) : base
      if (!tests.every((t) => about.some((f) => f.test === t)) || !about.every((f) => f.flag === flag) || !this.ofItsTime(c, at, about)) return false
      this.markAll(/\b(?:marked|flags?)\b/i, from, to)
    }
    return true
  }

  /** Every other count: how many results a test has, how many are cited, how many months apart. */
  private counts(): boolean {
    const { shape, names, rec, cited } = this.s
    for (const [from, to] of this.sure) this.mark(from, to)
    for (const m of shape.matchAll(/\b(?:(?:just|only)\s+)?(?:one|a single|1)\s+unusual(?=\s+result\b)/gi)) {
      const tests = this.testsOf(this.citedOf(this.subject(m.index)))
      if (!tests.length || !tests.every((t) => rec.unusual.has(t))) return false
      this.mark(m.index, m.index + m[0].length)
    }
    for (const m of shape.matchAll(new RegExp(`(?<![\\p{L}\\d.,])(${NUM})`, 'giu'))) {
      if (this.used[m.index]) continue
      const n = numberOfWord(m[1])
      const end = m.index + m[0].length
      const unit = this.unitAt(m.index)
      const post = shape.slice(end, unit.to)
      const pre = shape.slice(unit.from, m.index)
      const c = this.clauseAt(m.index) ?? this.unitOf(unit.no)[0]
      if (/^one$/i.test(m[1]) && /\b(?:latest|newest|recent|previous|first|last|this|that|earlier|highest|lowest)\s+$/i.test(pre)) {
        this.mark(m.index, end)
        continue
      }
      const between = names.filter((x) => x.at >= end && x.at < unit.to && new RegExp(`^\\s+${N}*$`, 'u').test(shape.slice(end, x.end))).map((x) => x.tests)
      const base = this.citedOf(between.length ? between : this.subjectAround(m.index, end))
      const tests = this.testsOf(base)
      if (!tests.length) return false
      const month = /^[\s-]+months?\b(?:\s+apart)?/i.exec(post)
      if (month) {
        if (!tests.every((t) => this.monthsAre(n, t)) || (!/apart/i.test(month[0]) && !this.holdsThroughout(unit.no, tests))) return false
        this.mark(m.index, end + month[0].length)
        continue
      }
      const noun = new RegExp(`^[\\s-]+(?:(?:${N}+|lab|blood|confirmed|comparable|separate)\\s+){0,3}${COUNTED}`, 'iu').exec(post)
      if (!noun) return false
      // "Rose 3 times" is not a number of results.
      if (/^time/i.test(noun[1]) && !/\b(?:tested|measured|checked|recorded)\b[^.;,]{0,20}$/i.test(pre)) return false
      const these = /\bthese\s+(?:are\s+)?$/i.test(pre)
      const ofThese = (t: string): number => (REPORTS.test(noun[1]) ? new Set(base.filter((f) => f.test === t).map(timeOf)).size : base.filter((f) => f.test === t).length)
      const window = c ? this.windowOf(c) : null
      // One report holds its own results, not all of them.
      if (/^(?:results?|tests?)/i.test(noun[1]) && /\breport\s+(?:\p{L}+\s+)?$/iu.test(pre) && !these) return false
      const over = /\b(?:over|across|in|based on)\s+(?:the\s+|your\s+|its\s+)?$/i.test(pre)
      if (!tests.every((t) => (these && ofThese(t) === n) || (over && this.stretchHas(t, n, noun[1])) || this.countIs(n, t, null, noun[1], window))) return false
      if (/\b(?:on|in|over|across|at|for)\s+(?:all\s+)?(?:the\s+|your\s+|its\s+)?$/i.test(pre) && !this.holdsThroughout(unit.no, tests)) return false
      this.markAll(/\b(?:all|only)\s+(?=(?:(?:of|the|your|its|these)\s+)*$)/i, unit.from, m.index)
      this.mark(m.index, end + noun[0].length)
      const basis = /\bbased\s+on\s+(?:(?:all|the|your|my|its|these)\s+)*$/i.exec(pre)
      if (basis) this.mark(unit.from + basis.index, m.index)
    }
    return cited.size > 0 || !names.length
  }

  /** "Over 5 results, your LDL was high", "for 13 months": a status said without its own value, date or role is said of
   *  every result. */
  private holdsThroughout(unit: number, tests: string[]): boolean {
    return this.claims.every((x) => {
      const c = this.clauseAt(x.at)
      if (!c || c.unit !== unit || c.tokens.some((t) => t.kind === 'value') || c.dates.length || this.roleOf(c)) return true
      return tests.every((t) => (!this.s.rec.partial.has(t) || this.s.rec.runs.has(t)) && this.factsOf(t).every((f) => x.side !== null && claimHolds(x.side, false, f.status)))
    })
  }

  /** The two ends of what a sentence says of a test: the change it states, else the two values it gives, else the
   *  results it cites when there are two. */
  private endsOf(test: string): [Fact, Fact] | null {
    const { rec, tokens } = this.s
    const change = tokens.find((t) => t.fact.test === test && (t.kind === 'change' || t.kind === 'change_from_first'))
    const from = change && rec.facts.get((change.kind === 'change' ? change.fact.change : change.fact.changeFirst)?.from ?? '')
    if (change) return from ? [from, change.fact] : null
    const values = [...new Set(tokens.filter((t) => t.kind === 'value' && t.fact.test === test).map((t) => t.fact))]
    const list = (values.length > 1 ? values : this.citedOf([new Set([test])])).sort((a, b) => (timeOf(a) < timeOf(b) ? -1 : 1))
    return list.length > 1 ? [list[0], list.at(-1)!] : null
  }

  /** "Over 5 results and 29 months": a stretch HealthLine gave, or counted between the two results the sentence is
   *  about, all of them comparable. */
  private stretchOf(test: string, is: (s: { results: number; months: number }) => boolean): boolean {
    const { rec } = this.s
    const ends = this.endsOf(test)
    const known = (rec.stretches.get(test) ?? []).filter((x) => !ends || !x.from || !x.to || (rec.facts.get(x.from) === ends[0] && rec.facts.get(x.to) === ends[1]))
    if (known.some(is)) return true
    if (!ends || !ends[0].day || !ends[1].day) return false
    const [a, b] = ends
    const between = this.factsOf(test).filter((f) => timeOf(f) >= timeOf(a) && timeOf(f) <= timeOf(b))
    return is({ results: !rec.partial.has(test) && between.every((f) => f.group === a.group) ? between.length : NaN, months: monthsBetween(a.day!, b.day!) })
  }

  /** "Over 5 reports": the results of that stretch, one on each report. */
  private stretchHas(test: string, n: number, noun: string): boolean {
    return !(REPORTS.test(noun) && this.repeats(test)) && this.stretchOf(test, (s) => s.results === n)
  }

  /** The months a sentence gives fit what it speaks of. */
  private monthsAre(n: number, test: string): boolean {
    return this.stretchOf(test, (s) => s.months === n) || (this.endsOf(test) === null && !!this.s.rec.counts.get(test)?.months.has(n))
  }

  /** What a clause says of its tests in words is so on these dates too. */
  private holdsOn(c: Clause, dates: DayParts[]): boolean {
    if (this.moves.some((m) => m.at >= c.from && m.at < c.to)) return false
    return this.claims
      .filter((x) => x.at >= c.from && x.at < c.to)
      .every((x) => {
        const names = this.subjectAround(x.at, x.end)
        if (x.side === null || !names.length || NEGATION.test(this.s.shape.slice(c.from, x.at))) return false
        return names.every((t) => {
          const then = [...this.s.rec.facts.values()].filter((f) => t.has(f.test) && dates.every((p) => f.day !== null && fitsDay(p, f.day)))
          return then.length > 0 && then.every((f) => claimHolds(x.side!, false, f.status))
        })
      })
  }

  /** A date said of a test, without a value beside it, is a day it was tested. */
  private dates(): boolean {
    const { shape, rec, cited, entries } = this.s
    for (const [i, c] of this.clauses.entries()) {
      // "High in 2025 and 2026": the second date is of the same claim, so it must hold there as well.
      const prev = this.clauses[i - 1]
      if (c.type === 'main' && prev?.unit === c.unit && new RegExp(`^(?:and|or|,)\\s*(?:(?:on|in)\\s+)?${D}[\\s.,;!?]*$`, 'iu').test(shape.slice(c.from, c.to)) && (prev.tokens.some((t) => t.kind !== 'date') || !this.holdsOn(prev, c.dates))) return false
      if (!isMain(c) || !c.dates.length || c.titled || c.tokens.some((t) => t.kind !== 'date')) continue
      const names = this.subject(c.to).length ? this.subject(c.to) : this.unitOf(c.unit).length ? this.subjectAround(c.from, c.from) : []
      const day = (list: (string | null)[]): boolean => c.dates.every((p) => list.some((d) => d !== null && fitsDay(p, d)))
      const facts = [...rec.facts.values()]
      if (names.length ? !names.every((t) => day(facts.filter((f) => t.has(f.test)).map((f) => f.day))) : !day([...[...cited.values()].map((f) => f.day), ...entries.flatMap((e) => [...e.days])])) return false
    }
    return true
  }

  /** Every test named has a cited result, and is the subject of something that was checked ("...and so was your
   *  glucose" is not). */
  private named(): boolean {
    const { names, tokens, shape } = this.s
    const about = new Set<Set<string>>()
    const add = (at: number, end: number): void => this.subjectAround(at, end).forEach((t) => about.add(t))
    for (const t of tokens) add(t.at, t.at + 1)
    for (const x of [...this.claims, ...this.moves]) add(x.at, x.end)
    const taken = new Set(tokens.map((t) => t.fact.test))
    return names.every((n) => {
      if (!this.citedOf([n.tests]).length) return false
      const { from, to } = this.unitAt(n.at)
      if (this.isAsking(n.at) || /\?\s*$/.test(shape.slice(from, to))) return true
      const claims = [...this.claims, ...this.moves].some((x) => x.at >= from && x.at < to)
      return !claims || about.has(n.tests) || [...n.tests].some((t) => taken.has(t))
    })
  }

  /** Who worked a value out, from what, and from which sample. "Calculated" is said only of a value HealthLine did work
   *  out, never of the lab, and beside no other test unless it rests on it. "Using" and "based on" a test are not let
   *  through. "Blood" needs results of blood tests. */
  private provenance(): boolean {
    const { shape, names, rec, cited } = this.s
    const tests = this.testsOf([...cited.values()])
    const calculated = (t: string): boolean => /^calc(?:ulated)?:|\(calculated\)$/.test(t)
    if (tests.every((t) => BLOOD.has(rec.samples.get(t) ?? ''))) this.markAll(/\bblood\b/i, 0, shape.length)
    this.ends.forEach((to, i) => {
      const from = this.ends[i - 1] ?? 0
      const facts = this.testsOf(this.citedOf(names.filter((n) => n.at >= from && n.at < to).map((n) => n.tests)))
      const mine = names.some((n) => n.at >= from && n.at < to) ? facts : []
      const own = [...cited.values()].filter((f) => mine.includes(f.test) && calculated(f.test))
      const rests = (t: string): boolean => [...cited].some(([id, f]) => f.test === t && own.every((o) => o.basedOn?.includes(id)))
      if (own.length && mine.every((t) => calculated(t) || rests(t))) this.markAll(/\b(?:calculated|calculates|calculation)\b/i, from, to)
    })
    // "The lab's eGFR" is not the one HealthLine worked out.
    return ![...shape.matchAll(/\b(?:lab|labs|laboratory)\b/gi)].some((m) => !this.used[m.index] && this.testsOf(this.citedOf(this.subjectAround(m.index, m.index))).some(calculated))
  }

  /** What is left must be plain words. */
  private words(): boolean {
    const { shape, entries, question } = this.s
    // A sign left over ("%", "<", "+") is a claim too.
    if (/[^\p{L}\p{M}\d\s\uf001-\uf008\u00a4.,;:!?'"()\u2010-\u2015\u201c\u201d-]/u.test(shape)) return false
    const texts = new Set(entries.flatMap((e) => e.words))
    for (const m of shape.matchAll(/[\p{L}][\p{L}']*(?:-[\p{L}']+)*|\d+/gu)) {
      if (this.used.slice(m.index, m.index + m[0].length).every(Boolean)) continue
      const word = m[0].toLowerCase()
      const { from, to } = this.unitAt(m.index)
      const known = (w: string): boolean =>
        PLAIN.has(w) ||
        (entries.length > 0 && (PLAIN_ENTRY.has(w) || texts.has(w))) ||
        (this.isAsking(m.index) && ASKING.has(w)) ||
        (question && /\?\s*$/.test(shape.slice(from, to)) && QUESTION.has(w))
      if (known(word)) continue
      // "in-range": its parts may have been dealt with one by one.
      let at = m.index
      const parts = word.split('-').every((w) => {
        const ok = known(w) || this.used.slice(at, at + w.length).every(Boolean)
        at += w.length + 1
        return ok
      })
      if (!parts || !word.includes('-')) return false
    }
    return true
  }
}

const sameTime = (a: string, b: string | null): boolean => a !== '' && b !== null && (a === b || (b.length === 10 && a.slice(0, 10) === b))

const sideOf = (status: string | null): Side | null => (status === 'high' || status === 'low' || status === 'normal' ? status : null)

export function claimHolds(side: Side, negated: boolean, status: string | null): boolean {
  const s = sideOf(status)
  if (!s) return false
  const is = side === 'out' ? s !== 'normal' : s === side
  return negated ? !is : is
}

/** True when everything the sentence says is recognised, proven, and about the result the words give it. */
export function bindingHolds(s: Sentence): boolean {
  const settled = settle(s)
  return settled !== null && new Binding(settled).holds()
}
