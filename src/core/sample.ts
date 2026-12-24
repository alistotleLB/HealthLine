// Sample kinds (N-033): whether a report, a section heading or a printed label is about blood, urine, semen or
// stool. Pure, no I/O. The matcher uses the answer so a urine, semen or stool result is never filed as a blood test
// (core/match.ts), and the app labels each report by the samples its tests were measured in.
import type { SampleKind, TestDef } from '../shared/types'
import { isSpecimenName, specimenKey } from './method'

/** The sample of a row: a known kind, 'unsure' (a non-blood heading but not which sample), or null (no sign). */
export type RowSample = Exclude<SampleKind, 'blood' | 'other'> | 'unsure' | null

/** What a whole report's text names: its non-blood samples, and whether it also has blood parts. */
export interface ReportSamples {
  named: Exclude<SampleKind, 'blood' | 'other'>[]
  blood: boolean
}

/** Lowercase, accents stripped, punctuation to spaces. */
function norm(s: string): string {
  return s
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}

function toks(s: string | null | undefined): string[] {
  return s ? norm(s).split(' ').filter(Boolean) : []
}

/** Words that name a sample when printed in a label or heading. */
const WORDS: Record<Exclude<SampleKind, 'blood' | 'other'>, RegExp> = {
  urine: /^(urin\w*|bandelette|dipstick|ecbu|بول|البول)$/,
  semen: /^(semen|seminal\w*|seminogram\w*|sperm\w*|spermat\w*|spermogram\w*|spermiogram\w*|spermocytogram\w*|ejaculat\w*|motility|motilite|mobilite|vitality|vitalite|liquefaction)$/,
  stool: /^(stool|stools|feces|faeces|fecal|faecal|fecale|fecales|selle|selles|coprolog\w*|coproculture|copro|البراز)$/
}

/** Words that name blood or a blood panel in a heading. */
const BLOOD = /^(blood|sang|sanguin\w*|serum|serique|plasma|hematolog\w*|haematolog\w*|hemogram\w*|cbc|nfs|biochem\w*|biochimi\w*|chemistry|serolog\w*|immunolog\w*|hormon\w*|lipid\w*|coagulation|hemostase|thyroid\w*|electrolytes?|الدم)$/

/** The non-blood samples a label or heading names, in a fixed order. */
export function nonBloodNamed(words: string[]): Exclude<SampleKind, 'blood' | 'other'>[] {
  return (Object.keys(WORDS) as (keyof typeof WORDS)[]).filter((k) => words.some((w) => WORDS[k].test(w)))
}

/** The one urine, semen or stool sample a heading or a printed sample names ("URINE", "Specimen: Urine"), or null. */
export function sampleNamedBy(text: string | null | undefined): Exclude<SampleKind, 'blood' | 'other'> | null {
  const named = nonBloodNamed(toks(text))
  return named.length === 1 ? named[0] : null
}

/** Whether a word is a sample word (stripped when comparing "Urine protein" with a printed "Protein"). */
export function isSampleWord(w: string): boolean {
  return Object.values(WORDS).some((re) => re.test(w))
}

/** Headings used for the parts of a urine, stool or semen examination, never for a blood panel. */
const EXAM_HEADING =
  /\b(physical (examination|exam|characteristics|properties)|macroscopic(al)?( (examination|exam|appearance))?|chemical (examination|exam|analysis)|microscopic(al)? (examination|exam|analysis)|microscopy|sediment|examen (physique|macroscopique|chimique|microscopique|cytologique|direct)|cytologie)\b/

/** The report's own sample phrases: a title or heading naming a urine, semen or stool examination. */
const REPORT_PHRASES: [Exclude<SampleKind, 'blood' | 'other'>, RegExp][] = [
  ['urine', /\b(urinalysis|urine (analysis|examination|exam|report|test|dipstick)|analysis of urine|(routine|complete|full) urine|ecbu|examen (cytobacteriologique )?des urines|analyse (d |des )?urines?|bandelette urinaire)\b/],
  ['semen', /\b(semen (analysis|examination|exam|report|test)|seminal (fluid|analysis)|seminogram\w*|spermogram\w*|spermiogram\w*|spermocytogram\w*|sperm (analysis|examination|count test)|analysis of semen|examen du sperme)\b/],
  ['stool', /\b(stool (analysis|examination|exam|report|test|routine)|examination of (the )?stools?|coprolog\w*|coproculture|examen (parasitologique|coprologique) des selles|analyse (des )?selles|examen des selles)\b/]
]

/** Phrases that show a report also has blood parts. */
const REPORT_BLOOD = /\b(hematology|haematology|hematologie|complete blood count|blood count|cbc|hemogramme?|nfs|biochemistry|biochimie|clinical chemistry|blood chemistry|serum|plasma|lipid profile|lipid panel|bilan lipidique|serology|serologie|immunology|hormones?|thyroid function|liver function|kidney function|renal function|coagulation|whole blood|blood test)\b/

/** What a whole report's printed text names (title and headings). */
export function reportSamplesOf(allText: string | null | undefined): ReportSamples {
  const t = allText ? norm(allText) : ''
  return { named: REPORT_PHRASES.filter(([, re]) => re.test(t)).map(([k]) => k), blood: REPORT_BLOOD.test(t) }
}

/**
 * The sample of one row from what is printed around it:
 * 1. its label names one ("Protein (urine)", "Sperm concentration");
 * 2. its section heading names one ("Urinalysis", "Spermogramme"), or names blood (then no other sample applies);
 * 3. a heading for part of an examination ("Microscopic examination"): the report's one non-blood sample, else unsure;
 * 4. no heading that says: the report's one non-blood sample when the report has no blood parts.
 */
export function rowSampleOf(label: string | string[] | null | undefined, section: string | null | undefined, report?: ReportSamples | null): RowSample {
  const lw = Array.isArray(label) ? label : toks(label)
  const fromLabel = nonBloodNamed(lw)
  if (fromLabel.length === 1) return fromLabel[0]
  const sw = toks(section)
  const fromSection = nonBloodNamed(sw)
  if (fromSection.length === 1) return fromSection[0]
  if (fromSection.length > 1) return 'unsure'
  if (sw.some((w) => BLOOD.test(w))) return null
  const named = report?.named ?? []
  if (section && EXAM_HEADING.test(norm(section))) return named.length === 1 ? named[0] : 'unsure'
  if (named.length === 1 && !report?.blood) return named[0]
  return null
}

/**
 * What a printed line says as a section heading: 'blood', 'other' (urine, semen, stool or a part of such an
 * examination), 'mixed' (both), or null when it is not such a heading. Short lines only; a lone "Blood" is a row of a
 * urine test as often as a heading, so it says nothing.
 */
export function headingSample(text: string): 'blood' | 'other' | 'mixed' | null {
  const w = toks(text)
  if (w.length === 0 || w.length > 6) return null
  const blood = w.some((x) => BLOOD.test(x)) && !(w.length === 1 && /^(blood|sang|الدم)$/.test(w[0]))
  const other = nonBloodNamed(w).length > 0 || EXAM_HEADING.test(norm(text))
  return blood && other ? 'mixed' : blood ? 'blood' : other ? 'other' : null
}

/** The sample kind a catalogue test is measured in. */
export function sampleOfTest(specimen: TestDef['specimen']): SampleKind {
  return specimen === 'serum' || specimen === 'plasma' || specimen === 'whole-blood' ? 'blood' : specimen
}

/** The sample kind a printed sample name means ("Serum", "Urine 24 h"), or null when it does not say. */
export function sampleKindOf(printed: string | null | undefined): SampleKind | null {
  const key = specimenKey(printed)
  if (key === null) return isSpecimenName(printed ?? '') ? 'blood' : null
  if (/^(serum|plasma|whole blood|capillary blood)$/.test(key)) return 'blood'
  const word = key.split(' ')[0]
  if (word === 'urine' || word === 'semen' || word === 'stool') return word
  return /^(csf|saliva|swab)$/.test(word) ? 'other' : null
}

/** The sample printed for a result is known not to be the one its test is measured in (audit A26). */
export function sampleContradicts(printed: string | null | undefined, specimen: TestDef['specimen']): boolean {
  const kind = sampleKindOf(printed)
  return kind !== null && sampleOfTest(specimen) !== 'other' && kind !== sampleOfTest(specimen)
}

/**
 * Whether a test the AI suggested can be this row's: never one measured in another sample than the row prints, or than
 * its label, its heading or the whole report name. Its own printed sample decides when there is one.
 */
export function suggestionFits(row: { label: string; section: string | null; specimen?: string | null }, report: ReportSamples | null, specimen: TestDef['specimen']): boolean {
  const kind = sampleOfTest(specimen)
  if (sampleKindOf(row.specimen) !== null) return !sampleContradicts(row.specimen, specimen)
  const named = rowSampleOf(row.label, row.section, report)
  if (kind === 'other') return true
  // No other sample applies: a heading that names blood says so, no heading at all says nothing.
  if (named === null) return kind === 'blood' || !toks(row.section).some((w) => BLOOD.test(w))
  return named === 'unsure' ? kind !== 'blood' : kind === named
}

/** The question asked on Review about such a row. */
export const sampleQuestion = (printed: string, testName: string): string => `The sample is printed as "${printed}", so this is not ${testName}. Choose the test that matches it.`

const ORDER: SampleKind[] = ['blood', 'urine', 'semen', 'stool', 'other']

/** The kinds of sample a report's tests were measured in, blood first, each once. */
export function reportSampleKinds(specimens: TestDef['specimen'][]): SampleKind[] {
  const set = new Set(specimens.map(sampleOfTest))
  return ORDER.filter((k) => set.has(k))
}

const NAME: Record<SampleKind, string> = { blood: 'blood', urine: 'urine', semen: 'semen', stool: 'stool', other: 'other' }

/**
 * The plain label for a report's samples: "Blood test", "Urine test", "Semen analysis", "Stool test",
 * "Blood and urine tests". 'Other' alone or with others adds nothing; null when nothing is known.
 */
export function sampleLabel(kinds: SampleKind[] | null | undefined): string | null {
  const k = (kinds ?? []).filter((x) => x !== 'other')
  if (k.length === 0) return null
  if (k.length === 1) return k[0] === 'semen' ? 'Semen analysis' : `${NAME[k[0]][0].toUpperCase()}${NAME[k[0]].slice(1)} test`
  const names = k.map((x) => NAME[x])
  const joined = names.length === 2 ? names.join(' and ') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
  return `${joined[0].toUpperCase()}${joined.slice(1)} tests`
}
