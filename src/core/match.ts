// Label -> catalogue test. Pure, no I/O.
// Lab-confirmed aliases are tried first, then catalogue names and aliases (English, French, Arabic),
// accent- and case-insensitive. Clinically distinct tests that share a bare label (fasting vs random
// glucose, absolute vs % differentials) are only chosen when the report says which one it is;
// otherwise the caller gets candidates and testId null.
import type { TestCandidate, TestDef } from '../shared/types'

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
    .trim()
    .replace(/\s+/g, ' ')
}

function tokens(s: string): string[] {
  return normalizeLabel(s).split(' ').filter(Boolean)
}

/**
 * Extra spellings commonly printed by labs, kept here so the matcher does not depend on every
 * spelling being in the catalogue. Applied only to tests present in the catalogue passed in.
 */
const EXTRA_ALIASES: Record<string, string[]> = {
  hba1c: ['Hemoglobin A1c', 'Haemoglobin A1c', 'Hb A1c', 'Glycosylated hemoglobin', 'Hémoglobine glyquée', 'HbA1c (NGSP)'],
  'bilirubin-total': ['Bilirubin total', 'Bilirubin, total', 'Total bilirubin'],
  iron: ['Serum iron', 'Iron, serum', 'Fer'],
  'cholesterol-total': ['Cholesterol', 'Cholesterol total', 'Cholestérol'],
  'vitamin-d': ['25-OH Vitamin D', '25 OH vitamin D', '25-Hydroxy vitamin D', 'Vitamin D 25-OH'],
  esr: ['ESR 1st hour', 'VS 1ère heure'],
  'urine-colour': ['Colour', 'Color (urine)'],
  'urine-appearance': ['Appearance'],
  'urine-specific-gravity': ['Specific gravity'],
  'urine-protein': ['Protein (urine)', 'Urine protein', 'Albumin (urine)'],
  'urine-glucose': ['Glucose (urine)', 'Urine glucose'],
  'urine-ketones': ['Ketones (urine)', 'Ketone bodies'],
  'urine-blood': ['Blood (urine)', 'Urine blood'],
  'urine-leukocyte-esterase': ['Leukocytes (urine)', 'Leucocytes (urine)'],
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

/** Specimen words: a label carrying one of these belongs to that specimen's test. */
const URINE_WORDS = ['urine', 'urinaire', 'urinaires', 'bandelette', 'dipstick', 'بول', 'البول']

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
  }
]

const FASTING_FAMILY_IDS = new Set(['glucose-fasting', 'glucose-random'])

function isUrineContext(labelToks: string[], section: string | null | undefined): boolean {
  const sec = section ? tokens(section) : []
  return [...labelToks, ...sec].some((t) => URINE_WORDS.includes(t) || /^urin/.test(t))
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

function isPercentUnit(unit: string | null | undefined): boolean | null {
  if (!unit) return null
  return unit.trim() === '%' ? true : false
}

/** Prefer the %/absolute twin that fits the printed unit, the urine twin in a urine context. */
function refineByContext(ids: string[], ctx: MatchContext, labelToks: string[]): string[] {
  let out = [...new Set(ids)]
  const pct = isPercentUnit(ctx.unit)
  if (pct !== null && out.length > 1) {
    const fit = out.filter((id) => (pct ? id.endsWith('-pct') : id.endsWith('-abs')))
    const twins = out.filter((id) => id.endsWith('-pct') || id.endsWith('-abs'))
    if (fit.length === 1 && twins.length === out.length) out = fit
  }
  if (out.length > 1) {
    const urine = isUrineContext(labelToks, ctx.section)
    const fit = out.filter((id) => (urine ? id.startsWith('urine-') : !id.startsWith('urine-')))
    if (fit.length >= 1 && fit.length < out.length) out = fit
  }
  return out
}

/** Swap a single-test answer for its %/absolute twin when the printed unit says so. */
function twinForUnit(catalogue: TestDef[], id: string, ctx: MatchContext): string {
  const pct = isPercentUnit(ctx.unit)
  if (pct === null) return id
  const m = /^(.*)-(abs|pct)$/.exec(id)
  if (!m) return id
  const want = `${m[1]}-${pct ? 'pct' : 'abs'}`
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
  const urine = isUrineContext(labelToks, ctx.section)

  // 2. Families of clinically distinct tests: decide only on a printed qualifier.
  const fam = urine ? null : familyFor(labelToks)
  if (fam) {
    const hit = fam.qualifiers.find((q) => hasAll(labelToks, q.tokens))
    // "non fasting" must win over "fasting".
    const nonFasting = fam.qualifiers.find((q) => q.tokens.length > 1 && hasAll(labelToks, q.tokens))
    const chosen = nonFasting ?? hit
    if (chosen && ids.has(chosen.testId)) return { testId: chosen.testId, candidates: candidates(catalogue, [chosen.testId]), via: 'qualifier' }
    // Otherwise, only the report's own fasting marker may decide.
    const rest = labelToks.filter((t) => !fam.base.some((b) => b.includes(t)))
    const bare = rest.length === 0 || rest.every((t) => ['serum', 'plasma', 'blood', 'sang', 'sanguine', 'level', 'الدم', 'في'].includes(t))
    if (bare) {
      if (ctx.fasting === true && ids.has('glucose-fasting')) return { testId: 'glucose-fasting', candidates: candidates(catalogue, ['glucose-fasting']), via: 'qualifier' }
      if (ctx.fasting === false && ids.has('glucose-random')) return { testId: 'glucose-random', candidates: candidates(catalogue, ['glucose-random']), via: 'qualifier' }
      return { testId: null, candidates: candidates(catalogue, fam.members), via: 'ambiguous' }
    }
  }

  const guardFamily = (found: string[]): MatchResult | null => {
    // A bare family label found through an alias (e.g. the catalogue lists "Glucose" under random) must not decide.
    if (found.length === 1 && FASTING_FAMILY_IDS.has(found[0]) && fam) {
      return { testId: null, candidates: candidates(catalogue, fam.members), via: 'ambiguous' }
    }
    return null
  }

  const decide = (found: string[], via: MatchResult['via']): MatchResult => {
    let list = refineByContext(found, ctx, labelToks)
    if (list.length === 1) list = [twinForUnit(catalogue, list[0], ctx)]
    const g = guardFamily(list)
    if (g) return g
    if (list.length === 1) return { testId: list[0], candidates: candidates(catalogue, list), via }
    return { testId: null, candidates: candidates(catalogue, list), via: 'ambiguous' }
  }

  // 3. Exact label. In a urine section try the urine twin first ("Protein" -> "Urine protein").
  if (urine) {
    const forms = [`urine ${norm}`, `${norm} urine`]
    const hits = index.filter((e) => forms.includes(e.norm)).map((e) => e.testId)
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
  const filler = new Set(['serum', 'plasma', 'sanguin', 'serique', 'level', 'test', 'total', 'quantitative', 'ultrasensible', 'us', 'high', 'sensitivity'])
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
      if (labelToks.some((t) => ['high', 'sensitivity', 'us', 'ultrasensible', 'total'].includes(t)) && r.testId) {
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
  const list = urine ? ranked.filter((id) => id.startsWith('urine-')).concat(ranked.filter((id) => !id.startsWith('urine-'))) : ranked
  return { testId: null, candidates: candidates(catalogue, list), via: list.length ? 'ambiguous' : 'none' }
}
