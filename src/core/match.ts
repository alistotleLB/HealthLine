// Label -> catalogue test. Pure, no I/O.
// Lab-confirmed aliases are tried first, then catalogue names and aliases (English, French, Arabic),
// accent- and case-insensitive. Clinically distinct tests that share a bare label (fasting vs random
// glucose, absolute vs % differentials) are only chosen when the report says which one it is;
// otherwise the caller gets candidates and testId null.
import type { TestCandidate, TestDef } from '../shared/types'
import { convertMeasure, normaliseUnit } from './units'
import { isSampleWord, rowSampleOf } from './sample'
import type { ReportSamples, RowSample } from './sample'

export interface LabAlias {
  text: string
  testId: string
  labName: string
}

export interface MatchContext {
  /** The lab printing the label; only that lab's confirmed aliases apply. */
  labName?: string | null
  /** The unit printed on the row (helps tell % from absolute counts). */
  unit?: string | null
  /** The report's own fasting marker, when printed (true = fasting, false = not fasting). */
  fasting?: boolean | null
  /** The section heading the row sits under (e.g. "Urinalysis"). */
  section?: string | null
  /** N-033: the samples the whole report names (core/sample.ts reportSamplesOf), for rows under no telling heading. */
  report?: ReportSamples | null
}

export interface MatchResult {
  testId: string | null
  candidates: TestCandidate[]
  /** How the match was made; 'none' means no catalogue test fits. */
  via: 'lab-alias' | 'exact' | 'qualifier' | 'tokens' | 'ambiguous' | 'none'
}

/** Lowercase, strip accents, unify punctuation and Arabic letter variants. */
export function normalizeLabel(s: string): string {
  return s
    .normalize('NFKD')
    .replace(/[̀-ًͯ-ٰٟ]/g, '') // Latin accents, Arabic harakat
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[أإآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[µμ]/g, 'u')
    .replace(/[’'`]/g, ' ')
    .replace(/[^\p{L}\p{N}%#+]+/gu, ' ')
    .replace(/([\p{L}\p{N}])([%#])/gu, '$1 $2') // analyser codes: "MONO%" = "mono %"
    .trim()
    .replace(/\s+/g, ' ')
    // Dotted abbreviations: "V.G.M." = "VGM" (only runs of single letters are joined).
    .replace(/(?<![\p{L}\p{N}])\p{L}(?: \p{L}(?![\p{L}\p{N}]))+/gu, (m) => m.replace(/ /g, ''))
    // Every way labs write "high sensitivity" is one word, so it is never dropped as filler (hs-CRP is not CRP).
    .replace(/\b(?:high(?:ly)? sensitiv(?:e|ity)|ultra ?sensibles?|ultra ?sensitive|us)\b/g, 'hs')
}

function tokens(s: string): string[] {
  return normalizeLabel(s).split(' ').filter(Boolean)
}

/**
 * Extra spellings commonly printed by labs, kept here so the matcher does not depend on every
 * spelling being in the catalogue. Applied only to tests present in the catalogue passed in.
 */
const EXTRA_ALIASES: Record<string, string[]> = {
  // Short forms printed by Lebanese labs (seen 2026-12-16): "Chol. T", "Sp. Gravity", "Leuk. Esterase"...
  wbc: ['WBCs'],
  rbc: ['RBCs'],
  'monocytes-pct': ['Mon.'],
  hdl: ['HDL Chol.', 'HDL Cholesterol'],
  ldl: ['LDL Chol.', 'LDL Cholesterol'],
  'chol-hdl-ratio': ['Chol. T / HDL', 'Chol / HDL', 'T. Chol / HDL', 'Total Chol / HDL'],
  'vitamin-b12': ['Vit. B12', 'Vit B12'],
  // Semen analysis as the same labs print it.
  'sperm-concentration': ['Total Sperm Count / ml', 'Sperm Count / ml', 'Sperm count per ml'],
  'sperm-total-number': ['Total Sperm Count / ejaculation', 'Total Sperm Count / ejaculate'],
  'sperm-immotile': ['Non Motile', 'Non-motile', 'Immotile'],
  'semen-leukocytes': ['WBC (semen)', 'White blood cells (semen)'],
  'urine-epithelial-cells': ['Ep. Cells', 'Epith. Cells', 'Epithelial cells'],
  hba1c: ['Hemoglobin A1c', 'Haemoglobin A1c', 'Hb A1c', 'Glycosylated hemoglobin', 'Hémoglobine glyquée', 'HbA1c (NGSP)'],
  'bilirubin-total': ['Bilirubin total', 'Bilirubin, total', 'Total bilirubin'],
  iron: ['Serum iron', 'Iron, serum', 'Fer'],
  'cholesterol-total': ['Cholesterol', 'Cholesterol total', 'Cholestérol', 'Chol. T', 'T. Chol', 'Total Chol.'],
  'vitamin-d': ['25-OH Vitamin D', '25 OH vitamin D', '25-Hydroxy vitamin D', 'Vitamin D 25-OH', 'Vit. D 25-(OH)', 'Vit. D 25-OH', '25-(OH) Vit. D'],
  esr: ['ESR 1st hour', 'VS 1ère heure', 'ESR 1hr', 'ESR 1 hr', 'ESR 1st hr'],
  'urine-colour': ['Colour', 'Color (urine)'],
  'urine-appearance': ['Appearance'],
  'urine-specific-gravity': ['Specific gravity', 'Sp. Gravity', 'Sp Gr'],
  'urine-protein': ['Protein (urine)', 'Urine protein', 'Albumin (urine)', 'Prot.'],
  'urine-glucose': ['Glucose (urine)', 'Urine glucose'],
  'urine-ketones': ['Ketones (urine)', 'Ketone bodies'],
  'urine-blood': ['Blood (urine)', 'Urine blood'],
  'urine-leukocyte-esterase': ['Leukocytes (urine)', 'Leucocytes (urine)', 'Leuk. Esterase', 'Leukocyte esterase', 'Leucocyte esterase'],
  'urine-nitrite': ['Nitrite (urine)'],
  'transferrin-saturation': ['Transferrin saturation', 'Saturation de la transferrine'],
  egfr: ['eGFR', 'eGFR (CKD-EPI)', 'eGFR (CKD-EPI 2021)', 'DFG (CKD-EPI)'],
  crp: ['C reactive protein', 'CRP quantitative'],
  chloride: ['Chlore'],
  'psa-total': ['PSA total', 'PSA, total', 'Total PSA'],
  'testosterone-total': ['Testosterone'],
  ft4: ['Free T4', 'T4 free'],
  ft3: ['Free T3', 'T3 free']
}


/** Families of clinically distinct tests sharing a bare label. */
interface Family {
  /** Tokens identifying the analyte (any one of these sets fully present). */
  base: string[][]
  /** Which test each qualifier selects. */
  qualifiers: { tokens: string[]; testId: string }[]
  /** The tests to offer when no qualifier is printed. */
  members: string[]
}

const FAMILIES: Family[] = [
  {
    base: [['glucose'], ['glycemie'], ['blood', 'sugar'], ['sugar'], ['سكر'], ['السكر']],
    qualifiers: [
      { tokens: ['fasting'], testId: 'glucose-fasting' },
      { tokens: ['jeun'], testId: 'glucose-fasting' },
      { tokens: ['fbs'], testId: 'glucose-fasting' },
      { tokens: ['fbg'], testId: 'glucose-fasting' },
      { tokens: ['صيامي'], testId: 'glucose-fasting' },
      { tokens: ['صائم'], testId: 'glucose-fasting' },
      { tokens: ['الصيامي'], testId: 'glucose-fasting' },
      { tokens: ['random'], testId: 'glucose-random' },
      { tokens: ['rbs'], testId: 'glucose-random' },
      { tokens: ['aleatoire'], testId: 'glucose-random' },
      { tokens: ['non', 'fasting'], testId: 'glucose-random' },
      { tokens: ['عشوائي'], testId: 'glucose-random' },
      { tokens: ['العشوائي'], testId: 'glucose-random' }
    ],
    members: ['glucose-fasting', 'glucose-random']
  },
  {
    // Only fasting insulin is in the catalogue: a bare "Insulin" is fasting only when the report says so.
    base: [['insulin'], ['insuline'], ['insulinemie']],
    qualifiers: [
      { tokens: ['fasting'], testId: 'insulin-fasting' },
      { tokens: ['jeun'], testId: 'insulin-fasting' },
      { tokens: ['صيامي'], testId: 'insulin-fasting' }
    ],
    members: ['insulin-fasting']
  }
]

const FASTING_FAMILY_IDS = new Set(['glucose-fasting', 'glucose-random', 'insulin-fasting'])

/** The sample this row is about (label, then section, then the report): urine, semen, stool, unsure or null. */
function sampleContext(labelToks: string[], ctx: MatchContext): RowSample {
  return rowSampleOf(labelToks, ctx.section, ctx.report)
}

function specimenOf(catalogue: TestDef[], id: string): TestDef['specimen'] | null {
  return catalogue.find((t) => t.id === id)?.specimen ?? null
}

const BLOOD_SPECIMENS = new Set(['serum', 'plasma', 'whole-blood'])

/** Whether a test fits the row's sample. No sample: anything but a urine or semen test (those need their sample). */
function fitsSample(spec: TestDef['specimen'] | null, s: RowSample): boolean {
  if (!spec) return false
  if (s === null) return spec !== 'urine' && spec !== 'semen'
  if (s === 'unsure') return !BLOOD_SPECIMENS.has(spec)
  return spec === s
}

interface IndexEntry {
  testId: string
  norm: string
  toks: string[]
}

const indexCache = new WeakMap<TestDef[], IndexEntry[]>()

function buildIndex(catalogue: TestDef[]): IndexEntry[] {
  const cached = indexCache.get(catalogue)
  if (cached) return cached
  const ids = new Set(catalogue.map((t) => t.id))
  const out: IndexEntry[] = []
  const add = (testId: string, text: string) => {
    const norm = normalizeLabel(text)
    if (norm) out.push({ testId, norm, toks: norm.split(' ') })
  }
  for (const t of catalogue) {
    add(t.id, t.name)
    for (const a of t.aliases) add(t.id, a.text)
  }
  for (const [id, list] of Object.entries(EXTRA_ALIASES)) if (ids.has(id)) for (const a of list) add(id, a)
  indexCache.set(catalogue, out)
  return out
}

function candidate(catalogue: TestDef[], id: string): TestCandidate | null {
  const t = catalogue.find((x) => x.id === id)
  return t ? { testId: t.id, name: t.name } : null
}

function candidates(catalogue: TestDef[], ids: string[]): TestCandidate[] {
  const out: TestCandidate[] = []
  for (const id of ids) {
    const c = candidate(catalogue, id)
    if (c && !out.some((o) => o.testId === id)) out.push(c)
  }
  return out
}

/**
 * What the printed unit says about a %/absolute pair: 'pct' for "%" (or "/100 WBC"), 'count' for a recognised
 * count unit (10^3/uL, /mm3, G/L...), 'none' when no unit was printed, and 'unknown' for anything else (an
 * unreadable or unfamiliar unit). Only 'pct' and 'count' may choose a twin: an unknown unit never means "absolute".
 */
type UnitKind = 'pct' | 'count' | 'none' | 'unknown'
function unitKind(unit: string | null | undefined): UnitKind {
  const t = (unit ?? '').trim()
  if (!t) return 'none'
  if (t === '%' || /^\/\s*100\s*(wbc|gb|leuco|leuk|white)/i.test(t)) return 'pct'
  const n = normaliseUnit(t)
  if (n && /^(?:10\*\d+\/|\/)(?:uL|L|mL|mm3)$|^cells\//.test(n)) return 'count'
  return 'unknown'
}
const isTwin = (id: string) => /-(abs|pct)$/.test(id)

/** A %/absolute test whose unit says the other one ("Lymphocytes, absolute" with "%"): Review asks again. */
export function unitContradictsTwin(testId: string | null, unit: string | null): boolean {
  if (!testId || !isTwin(testId)) return false
  const kind = unitKind(unit)
  return (kind === 'pct' && testId.endsWith('-abs')) || (kind === 'count' && testId.endsWith('-pct'))
}
const twinsOf = (catalogue: TestDef[], id: string): string[] => {
  const m = /^(.*)-(abs|pct)$/.exec(id)
  return m ? [`${m[1]}-pct`, `${m[1]}-abs`].filter((x) => catalogue.some((t) => t.id === x)) : [id]
}

/** Prefer the %/absolute twin that fits the printed unit, the test of the row's sample (urine, semen, stool). */
function refineByContext(catalogue: TestDef[], ids: string[], ctx: MatchContext, labelToks: string[]): string[] {
  let out = [...new Set(ids)]
  const kind = unitKind(ctx.unit)
  if ((kind === 'pct' || kind === 'count') && out.length > 1) {
    const fit = out.filter((id) => (kind === 'pct' ? id.endsWith('-pct') : id.endsWith('-abs')))
    const twins = out.filter((id) => id.endsWith('-pct') || id.endsWith('-abs'))
    if (fit.length === 1 && twins.length === out.length) out = fit
  }
  if (out.length > 1) {
    const s = sampleContext(labelToks, ctx)
    const fit = out.filter((id) => fitsSample(specimenOf(catalogue, id), s))
    if (fit.length >= 1 && fit.length < out.length) out = fit
  }
  return out
}

/** Swap a single-test answer for its %/absolute twin when the printed unit says so. */
function twinForUnit(catalogue: TestDef[], id: string, ctx: MatchContext): string {
  const kind = unitKind(ctx.unit)
  if (kind !== 'pct' && kind !== 'count') return id
  const m = /^(.*)-(abs|pct)$/.exec(id)
  if (!m) return id
  const want = `${m[1]}-${kind === 'pct' ? 'pct' : 'abs'}`
  return catalogue.some((t) => t.id === want) ? want : id
}

function familyFor(labelToks: string[]): Family | null {
  for (const f of FAMILIES) if (f.base.some((b) => b.every((t) => labelToks.includes(t)))) return f
  return null
}

/**
 * Whether a printed label may be remembered as a lab alias for a test. Fasting and random glucose are only
 * learned when the label itself says which one it is: a bare "Glucose" must keep asking on every report.
 */
export function canLearnLabAlias(label: string, testId: string): boolean {
  if (!FASTING_FAMILY_IDS.has(testId)) return true
  const toks = tokens(label)
  const fam = familyFor(toks)
  if (!fam) return true
  return fam.qualifiers.some((q) => hasAll(toks, q.tokens))
}

function hasAll(hay: string[], needles: string[]): boolean {
  return needles.every((n) => hay.includes(n))
}

/**
 * Match a printed label to the catalogue. Returns testId only when the match is certain; otherwise
 * testId is null and candidates lists the closest tests (possibly empty).
 */
export function matchTest(label: string, catalogue: TestDef[], labAliases: LabAlias[] = [], ctx: MatchContext = {}): MatchResult {
  let r = matchCore(label, catalogue, labAliases, ctx)
  // Two names for one test joined by " = " or " - " ("SGOT - AST", "Fe = Iron", "CRP = C Reactive Protein"):
  // decided only when every part, read alone, is the same test. Never split on "/" ("Chol. T / HDL" is a ratio).
  if (!r.testId) {
    const parts = label.split(/\s+[=\-–]\s+/).map((p) => p.trim()).filter(Boolean)
    if (parts.length >= 2) {
      const each = parts.map((p) => matchCore(p, catalogue, labAliases, ctx).testId)
      if (each[0] && each.every((id) => id === each[0])) r = { testId: each[0], candidates: candidates(catalogue, [each[0]]), via: 'tokens' }
    }
  }
  // A remembered %/absolute answer the printed unit contradicts (or cannot confirm) is asked again, never swapped.
  if (r.testId && r.via === 'lab-alias' && isTwin(r.testId)) {
    const kind = unitKind(ctx.unit)
    if (kind === 'unknown' || (kind === 'pct' && !r.testId.endsWith('-pct')) || (kind === 'count' && !r.testId.endsWith('-abs'))) {
      r = { testId: null, candidates: candidates(catalogue, twinsOf(catalogue, r.testId)), via: 'ambiguous' }
    }
  }
  // A lab's remembered answer is checked against this report too ("Glucose" taught as urine glucose, printed in a blood panel).
  const checked = r.testId ? checkFit(r, label, catalogue, ctx) : r
  return checked.testId || checked.candidates.length ? checked : withNearSpellings(checked, label, catalogue)
}

function matchCore(label: string, catalogue: TestDef[], labAliases: LabAlias[], ctx: MatchContext): MatchResult {
  const norm = normalizeLabel(label)
  if (!norm) return { testId: null, candidates: [], via: 'none' }
  const labelToks = norm.split(' ')
  const ids = new Set(catalogue.map((t) => t.id))

  // 1. The lab's own confirmed aliases.
  const labNorm = ctx.labName ? normalizeLabel(ctx.labName) : null
  for (const a of labAliases) {
    if (!ids.has(a.testId)) continue
    if (labNorm && normalizeLabel(a.labName) !== labNorm) continue
    if (!labNorm && a.labName) continue
    if (!canLearnLabAlias(a.text, a.testId)) continue
    if (normalizeLabel(a.text) === norm) return { testId: a.testId, candidates: candidates(catalogue, [a.testId]), via: 'lab-alias' }
  }

  const index = buildIndex(catalogue)
  const sample = sampleContext(labelToks, ctx)

  // 2. Families of clinically distinct tests (blood glucose, insulin): decide only on a printed qualifier.
  const fam = sample ? null : familyFor(labelToks)
  if (fam) {
    const hit = fam.qualifiers.find((q) => hasAll(labelToks, q.tokens))
    // "non fasting" must win over "fasting".
    const nonFasting = fam.qualifiers.find((q) => q.tokens.length > 1 && hasAll(labelToks, q.tokens))
    // "Insulin (non-fasting)", "pas à jeun": a negated fasting word never selects the fasting test.
    const negated = labelToks.some((t) => ['non', 'not', 'pas', 'sans', 'without'].includes(t))
    const chosen = nonFasting ?? (negated ? undefined : hit)
    if (chosen && ids.has(chosen.testId)) return { testId: chosen.testId, candidates: candidates(catalogue, [chosen.testId]), via: 'qualifier' }
    // Otherwise, only the report's own fasting marker may decide.
    const rest = labelToks.filter((t) => !fam.base.some((b) => b.includes(t)))
    const bare = rest.length === 0 || rest.every((t) => ['serum', 'plasma', 'blood', 'sang', 'sanguine', 'level', 'الدم', 'في'].includes(t))
    if (bare) {
      const fastingId = fam.qualifiers.find((q) => q.tokens.includes('fasting'))?.testId
      const randomId = fam.qualifiers.find((q) => q.tokens.includes('random'))?.testId
      if (ctx.fasting === true && fastingId && ids.has(fastingId)) return { testId: fastingId, candidates: candidates(catalogue, [fastingId]), via: 'qualifier' }
      if (ctx.fasting === false && randomId && ids.has(randomId)) return { testId: randomId, candidates: candidates(catalogue, [randomId]), via: 'qualifier' }
      return { testId: null, candidates: candidates(catalogue, fam.members), via: 'ambiguous' }
    }
  }

  const guardFamily = (found: string[]): MatchResult | null => {
    // A bare family label found through an alias (e.g. the catalogue lists "Glucose" under random) must not decide.
    if (found.length === 1 && FASTING_FAMILY_IDS.has(found[0]) && fam && fam.members.includes(found[0])) {
      return { testId: null, candidates: candidates(catalogue, fam.members), via: 'ambiguous' }
    }
    return null
  }

  const decide = (found: string[], via: MatchResult['via']): MatchResult => {
    let list = refineByContext(catalogue, found, ctx, labelToks)
    if (list.length === 1) list = [twinForUnit(catalogue, list[0], ctx)]
    // A %/absolute test whose printed unit cannot be read: never guess which one; offer both.
    if (list.length === 1 && isTwin(list[0]) && unitKind(ctx.unit) === 'unknown') list = twinsOf(catalogue, list[0])
    const g = guardFamily(list)
    if (g) return g
    if (list.length === 1) return { testId: list[0], candidates: candidates(catalogue, list), via }
    return { testId: null, candidates: candidates(catalogue, list), via: 'ambiguous' }
  }

  // 3. Exact label. Under a urine, semen or stool heading try that sample's test first ("Protein" -> "Urine protein",
  // "Volume" -> "Semen volume"): a name of the sample's test that reads as the label once its sample words are dropped.
  if (sample) {
    const bare = labelToks.filter((w) => !isSampleWord(w)).join(' ')
    const hits = bare
      ? index.filter((e) => fitsSample(specimenOf(catalogue, e.testId), sample) && e.toks.filter((w) => !isSampleWord(w)).join(' ') === bare).map((e) => e.testId)
      : []
    if (hits.length) return decide(hits, 'exact')
  }
  // "Neutrophils" printed with % or a count: try the %/# spellings too.
  let exact = index.filter((e) => e.norm === norm || e.norm === `${norm} %` || e.norm === `${norm} #`).map((e) => e.testId)
  if (exact.length) return decide(exact, 'exact')

  // 4. Without bracketed or trailing qualifiers: "ALT (SGPT)", "ESR (1st hour)", "TSH ultrasensible".
  const variants = new Set<string>()
  const noParen = normalizeLabel(label.replace(/\([^)]*\)/g, ' '))
  if (noParen) variants.add(noParen)
  for (const m of label.matchAll(/\(([^)]*)\)/g)) {
    const v = normalizeLabel(m[1])
    if (v) variants.add(v)
  }
  for (const v of variants) {
    exact = index.filter((e) => e.norm === v).map((e) => e.testId)
    if (exact.length) return decide(exact, 'exact')
  }

  // 5. Same words in any order ("Cholesterol, total" = "Total cholesterol").
  const sorted = [...labelToks].sort().join(' ')
  const sameSet = index.filter((e) => [...e.toks].sort().join(' ') === sorted).map((e) => e.testId)
  if (sameSet.length) return decide(sameSet, 'tokens')

  // 6. An alias of two or more words fully contained in the label, or a whole-label alias of the label without filler words.
  const filler = new Set(['serum', 'plasma', 'sanguin', 'serique', 'level', 'test', 'total', 'quantitative'])
  const contained = index.filter((e) => e.toks.length >= 2 && hasAll(labelToks, e.toks))
  if (contained.length) {
    const longest = Math.max(...contained.map((e) => e.toks.length))
    const best = [...new Set(contained.filter((e) => e.toks.length === longest).map((e) => e.testId))]
    const extra = labelToks.filter((t) => !contained.some((e) => e.toks.includes(t)) && !filler.has(t))
    if (extra.length === 0) return decide(best, 'tokens')
  }
  const core = labelToks.filter((t) => !filler.has(t))
  if (core.length && core.length < labelToks.length) {
    const coreNorm = core.join(' ')
    const hits = index.filter((e) => e.norm === coreNorm).map((e) => e.testId)
    if (hits.length) {
      // A dropped "total" or "high sensitivity" can change the test: offer, do not decide.
      const r = decide(hits, 'tokens')
      if (labelToks.some((t) => ['hs', 'total'].includes(t)) && r.testId) {
        return { testId: null, candidates: r.candidates, via: 'ambiguous' }
      }
      return r
    }
  }

  // 7. Nothing certain: offer the closest tests by shared words.
  const scored = new Map<string, number>()
  for (const e of index) {
    const shared = e.toks.filter((t) => labelToks.includes(t) && t.length > 1).length
    if (!shared) continue
    const score = shared / new Set([...e.toks, ...labelToks]).size
    if (score > (scored.get(e.testId) ?? 0)) scored.set(e.testId, score)
  }
  const ranked = [...scored].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([id]) => id)
  const fits = (id: string) => fitsSample(specimenOf(catalogue, id), sample)
  const list = sample ? ranked.filter(fits).concat(ranked.filter((id) => !fits(id))) : ranked
  return { testId: null, candidates: candidates(catalogue, list), via: list.length ? 'ambiguous' : 'none' }
}

// ---------------------------------------------------------------------------
// Checks on a certain match: the report's own context (section, unit) must fit the test, else HealthLine asks.

/** Section words of a serum protein electrophoresis. */
const SPEP_WORDS = /^(electrophor|proteinogramme|protidogramme|spep)/

/** Units of a urine microscopy count (per high- or low-power field). */
const MICROSCOPY_UNIT = /\/\s*(\[?hpf\]?|\[?lpf\]?|champ|c)\s*$/i

type Context = Exclude<RowSample, null> | 'spep' | null

function contextOf(labelToks: string[], ctx: MatchContext): Context {
  const s = sampleContext(labelToks, ctx)
  if (s) return s
  // A count per microscope field is urine unless the section names another specimen (CSF, fluid...).
  const otherSpecimen = /stool|selles?|f(a)?eces|feca|coprolog|csf|lcr|cephalo|liquide|fluid|sputum|crachat|semen|sperm|pleur|ascit|synov/i
  if (ctx.unit && MICROSCOPY_UNIT.test(ctx.unit) && !(ctx.section && otherSpecimen.test(ctx.section))) return 'urine'
  const sec = ctx.section ? tokens(ctx.section) : []
  if ([...labelToks, ...sec].some((t) => SPEP_WORDS.test(t))) return 'spep'
  return null
}

function inContext(t: TestDef, c: Context): boolean {
  if (c === null) return false
  return c === 'spep' ? t.id.startsWith('spep-') : fitsSample(t.specimen, c)
}

/** Whether the printed unit can be this test's unit: true, false, or null when HealthLine cannot tell. */
function unitFits(t: TestDef, unit: string | null | undefined): boolean | null {
  if (!unit?.trim()) return null
  if (t.kind === 'qualitative') return false // a qualitative test has no unit to print
  if (MICROSCOPY_UNIT.test(unit)) return t.defaultUnit === '/[HPF]' || t.defaultUnit === '/[LPF]'
  const u = normaliseUnit(unit)
  if (!u) return null
  if (!t.defaultUnit) return null
  if (u === t.defaultUnit) return true
  const c = convertMeasure(t.id, { value: 1, comparator: null, unit: u }, t.defaultUnit)
  return !('error' in c)
}

function checkFit(r: MatchResult, label: string, catalogue: TestDef[], ctx: MatchContext): MatchResult {
  const t = catalogue.find((x) => x.id === r.testId)
  if (!t) return r
  const labelToks = normalizeLabel(label).split(' ')
  const c = contextOf(labelToks, ctx)
  const ask = (ids: string[]): MatchResult => ({ testId: null, candidates: candidates(catalogue, [...new Set(ids)]), via: 'ambiguous' })
  // Tests that read the same name in another way: every word of the label is in one of their names.
  const index = buildIndex(catalogue)
  const words = labelToks.filter((w) => !isSampleWord(w) && !SPEP_WORDS.test(w))
  const related = (): TestDef[] => {
    const ids = new Set(index.filter((e) => e.testId !== t.id && words.length > 0 && words.every((w) => e.toks.includes(w))).map((e) => e.testId))
    return catalogue.filter((x) => ids.has(x.id))
  }
  // 0. "hs" printed (high sensitivity, ultrasensible) but the test is the standard one while an hs version exists.
  if (labelToks.includes('hs') && !index.some((e) => e.testId === t.id && e.toks.includes('hs'))) {
    const rest = labelToks.filter((w) => w !== 'hs')
    const hsIds = [...new Set(index.filter((e) => e.testId !== t.id && e.toks.includes('hs') && rest.every((w) => e.toks.includes(w))).map((e) => e.testId))]
    const hs = catalogue.filter((x) => hsIds.includes(x.id) && unitFits(x, ctx.unit) !== false)
    if (hs.length === 1) return { testId: hs[0].id, candidates: candidates(catalogue, [hs[0].id]), via: r.via }
    if (hsIds.length) return ask([...hsIds, t.id])
  }
  // 1. The label, section or report says urine, semen, stool or electrophoresis, but the test is not one: never decide.
  if (c && !inContext(t, c)) {
    const twins = related().filter((x) => inContext(x, c) && unitFits(x, ctx.unit) !== false)
    return twins.length === 1 ? { testId: twins[0].id, candidates: candidates(catalogue, [twins[0].id]), via: r.via } : ask([...twins.map((x) => x.id), t.id])
  }
  // 2. A urine, semen or electrophoresis test needs its section (a bare "pH" may be a blood gas).
  if (!c && (t.specimen === 'urine' || t.specimen === 'semen' || t.id.startsWith('spep-'))) return ask([t.id])
  // 3. The printed unit cannot be this test's: a related test it fits (24-hour urine, counts per field), else ask.
  if (unitFits(t, ctx.unit) === false) {
    // Without a section, a urine, semen or electrophoresis test is never picked (it needs its section, rule 2).
    const fit = related().filter((x) => (c ? inContext(x, c) : fitsSample(x.specimen, null) && !x.id.startsWith('spep-')) && unitFits(x, ctx.unit) === true)
    if (fit.length === 1) return { testId: fit[0].id, candidates: candidates(catalogue, [fit[0].id]), via: r.via }
    return ask([...fit.map((x) => x.id), t.id])
  }
  return r
}

// ---------------------------------------------------------------------------
// Near spellings: a one-letter slip ("Cholestrol") or a French plural ("Chlorures") is offered, never decided.

function nearWord(a: string, b: string): boolean {
  if (a === b) return true
  if (a.length < 5 || b.length < 5) return false
  const strip = (w: string): string => w.replace(/(es|s|x)$/, '')
  if (strip(a) === strip(b)) return true
  if (Math.abs(a.length - b.length) > 1) return false
  // One insertion, deletion or substitution.
  let i = 0
  let j = 0
  let edits = 0
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) (i++, j++)
    else {
      if (++edits > 1) return false
      if (a.length > b.length) i++
      else if (b.length > a.length) j++
      else (i++, j++)
    }
  }
  return edits + (a.length - i) + (b.length - j) <= 1
}

function withNearSpellings(r: MatchResult, label: string, catalogue: TestDef[]): MatchResult {
  const toks = normalizeLabel(label).split(' ').filter(Boolean)
  if (toks.length === 0) return r
  const ids = new Set<string>()
  for (const e of buildIndex(catalogue)) {
    if (e.toks.length !== toks.length) continue
    if (e.toks.every((t, k) => nearWord(t, toks[k]))) ids.add(e.testId)
  }
  const list = [...ids].slice(0, 3)
  return list.length ? { testId: null, candidates: candidates(catalogue, list), via: 'ambiguous' } : r
}
