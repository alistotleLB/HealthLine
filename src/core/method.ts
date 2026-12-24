// The lab's method and the sample a result was measured in (BUILD.md sections 2 and 3, audit A26). Both are kept exactly
// as printed; this file only decides whether two printed names are KNOWN to mean different things, so results are never
// joined across a real change and never split by two spellings of the same thing. Pure.

const fold = (s: string): string =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    // OCR's usual slips inside a word: ECL1A, L0W.
    .replace(/(?<=\p{L})[1|](?=\p{L})/gu, 'i')
    .replace(/(?<=\p{L})0(?=\p{L})/gu, 'o')
    .replace(/\s+/g, ' ')
    .trim()

/** Method names labs print, the telling ones first: "Enzymatic colorimetric (GOD-PAP)" is GOD-PAP. */
const METHODS: [string, RegExp][] = [
  ['ckd-epi 2021', /ckd[- ]?epi\D*2021/],
  ['ckd-epi 2009', /ckd[- ]?epi\D*2009/],
  ['ckd-epi', /ckd[- ]?epi/],
  ['mdrd', /\bmdrd\b/],
  ['cockcroft', /cockcroft/],
  ['friedewald', /friedewald/],
  ['martin-hopkins', /martin[- ]?hopkins/],
  ['lc-ms', /\blc[- ]?ms|mass spectro|spectrometrie de masse/],
  ['hplc', /\bhplc\b|high[- ]performance liquid|chromatographie liquide/],
  ['eclia', /\becl(?:ia)?\b|electro[- ]?ch[ei]mi[- ]?o?[- ]?lumin/],
  ['cmia', /\bcmia\b|microparticle|microparticul/],
  ['clia', /\bclia\b/],
  ['elfa', /\belfa\b/],
  ['elisa', /\belisa\b/],
  ['irma', /\birma\b/],
  ['ria', /\bria\b|radio[- ]?immuno/],
  ['fia', /\bfe?ia\b/],
  ['eia', /\beia\b|\bmeia\b/],
  ['turbidimetry', /turbidi/],
  ['nephelometry', /nephelo/],
  ['immunochromatography', /immuno[- ]?chromato/],
  ['immunofluorescence', /immuno[- ]?fluor/],
  ['hexokinase', /hexokinase/],
  ['god', /\bgod\b|glucose oxidase/],
  ['jaffe', /\bjaffe\b/],
  ['bcg', /\bbcg\b|bromocresol green|vert de bromocresol/],
  ['bcp', /\bbcp\b|bromocresol purple|pourpre de bromocresol/],
  ['biuret', /biuret/],
  ['ise', /\bise\b|ion[- ]selective|electrodes? selective|potentiometr/],
  ['clauss', /\bclauss\b/],
  ['westergren', /westergren/],
  ['electrophoresis', /electrophore/],
  ['pcr', /\bpcr\b/],
  ['flow cytometry', /flow cytometr|cytometrie/],
  ['impedance', /impedance/],
  ['calculated', /\bcalculat|\bcalcule/],
  ['enzymatic', /enzymatic|enzymatique/],
  ['ifcc', /\bifcc\b/],
  // The family only: known to differ from mass spectrometry, not from one of its own members.
  ['immunoassay', /immuno[- ]?(?:assay|dosage|analy|enzym)|(?:chemi|chimi)[- ]?lumin/]
]
const IMMUNO = new Set(['eclia', 'cmia', 'clia', 'elfa', 'elisa', 'irma', 'ria', 'fia', 'eia', 'turbidimetry', 'nephelometry', 'immunoassay'])

/** Words too general to tell one method from another: they never count as a known difference. */
const GENERAL = /^(?:(?:automated|automatise|photometr\w*|spectro[- ]?photometr\w*|colou?rimetr\w*|method|methode|analy[sz]er|automate|standard|test|assay|kinetic|cinetique|uv|end[- ]?point)[\s,/()+-]*)+$/

const familyOf = (folded: string): string | null => METHODS.find(([, re]) => re.test(folded))?.[0] ?? null

/** A name inside brackets in a test's printed label that is a method ("TSH (ECLIA)", "eGFR (CKD-EPI 2021)"), or null. */
export function methodInName(name: string): string | null {
  for (const m of name.matchAll(/[([]([^()[\]]{2,60})[)\]]/g)) if (familyOf(fold(m[1]))) return m[1].trim()
  return null
}

/** The method as compared; null when nothing, or nothing telling, is printed. */
export function methodKey(method: string | null | undefined): string | null {
  // A calculated result carries the methods of its inputs, joined with " + " (services/derived.ts).
  const keys = (method ?? '').split(' + ').flatMap((part) => {
    const f = fold(part)
    if (!/\p{L}/u.test(f)) return []
    const family = familyOf(f)
    if (family) return [family]
    return GENERAL.test(f) ? [] : [f.replace(/[^\p{L}\p{N}]+/gu, ' ').trim()]
  })
  return keys.length ? [...new Set(keys)].sort().join(' + ') : null
}

const SPECIMENS: [string | null, RegExp][] = [
  ['urine 24h', /(?:24\s*-?\s*h|24 heures).*(?:urine)|urines?.*(?:24\s*-?\s*h|24 heures)|بول 24/],
  ['urine', /\burines?\b|بول/],
  ['stool', /\bstools?\b|\bfa?eces\b|\bselles?\b|براز/],
  ['semen', /\bsemen\b|\bsperme?\b|سائل منوي/],
  ['csf', /\bcsf\b|\blcr\b|cerebro ?-?spinal|cephalo ?-?rachidien/],
  ['saliva', /\bsaliv[ae]\b/],
  ['swab', /\bswab\b|ecouvillon/],
  ['plasma', /\bplasma\b|بلازما/],
  ['serum', /\bser(?:um|a)\b|مصل/],
  ['capillary blood', /\bcapillar/],
  ['whole blood', /\bwhole blood\b|\bsang total\b|\bedta\b/],
  // "Blood" alone (venous blood included) says neither serum nor plasma.
  [null, /\bblood\b|\bsang\b|(?:^|\s)دم(?:\s|$)/]
]

/** Is this the name of a sample ("Serum", "EDTA whole blood"), and not a number, a date or a place? */
export function isSpecimenName(text: string): boolean {
  const f = fold(text)
  return f.length <= 60 && SPECIMENS.some(([, re]) => re.test(f))
}

/** The sample as compared; null when nothing telling is printed. */
export function specimenKey(specimen: string | null | undefined): string | null {
  // A calculated result carries the samples of its inputs, joined with " + " (services/derived.ts).
  const keys = (specimen ?? '').split(' + ').flatMap((part) => {
    const f = fold(part)
    const known = SPECIMENS.find(([, re]) => re.test(f))
    return (known ? known[0] : f.replace(/[^\p{L}\p{N}]+/gu, ' ').trim()) || []
  })
  return keys.length ? [...new Set(keys)].sort().join(' + ') : null
}

/** Two names both known, and known to mean different things. */
export const methodsDiffer = (a: string | null | undefined, b: string | null | undefined): boolean => {
  const [x, y] = [methodKey(a), methodKey(b)]
  if ((x === 'immunoassay' && IMMUNO.has(y ?? '')) || (y === 'immunoassay' && IMMUNO.has(x ?? ''))) return false
  return differ(x, y)
}
export const specimensDiffer = (a: string | null | undefined, b: string | null | undefined): boolean => differ(specimenKey(a), specimenKey(b))
const differ = (a: string | null, b: string | null): boolean => a !== null && b !== null && a !== b
