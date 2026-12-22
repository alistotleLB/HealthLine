// The invented report in tests/support/overprint-lab.ts copies a real lab's layout tricks: ranges drawn twice,
// an unnamed flag column, "." units, ranges printed as labelled levels, word results and range results.
import { beforeAll, describe, expect, it } from 'vitest'
import { extractPdf, type ExtractedReport } from '../../src/main/extract'
import { CATALOGUE } from '../../src/main/db/catalogue'
import { OVERPRINT_PAGES, SEMEN_PAGES, overprintLabPdf } from '../support/overprint-lab'

const EXPECTED_TEST: Record<string, string> = {
  WBCs: 'wbc',
  'Neut.': 'neutrophils-pct',
  'Lymph.': 'lymphocytes-pct',
  'Mon.': 'monocytes-pct',
  'Eos.': 'eosinophils-pct',
  'Baso.': 'basophils-pct',
  RBCs: 'rbc',
  Hb: 'haemoglobin',
  Ht: 'haematocrit',
  MCV: 'mcv',
  MCH: 'mch',
  MCHC: 'mchc',
  RDW: 'rdw',
  Platelets: 'platelets',
  'ESR - 1hr.': 'esr',
  'Glucose Fasting': 'glucose-fasting',
  HbA1C: 'hba1c',
  Urea: 'urea',
  Creatinine: 'creatinine',
  'Uric Acid': 'uric-acid',
  Na: 'sodium',
  K: 'potassium',
  Cl: 'chloride',
  CO2: 'bicarbonate',
  Ca: 'calcium',
  Mg: 'magnesium',
  'Chol. T': 'cholesterol-total',
  'HDL Chol.': 'hdl',
  'Chol. T / HDL': 'chol-hdl-ratio',
  Triglycerides: 'triglycerides',
  'LDL Chol.': 'ldl',
  'SGOT - AST': 'ast',
  'SGPT - ALT': 'alt',
  GGT: 'ggt',
  'Fe = Iron': 'iron',
  Ferritin: 'ferritin',
  'CRP = C Reactive Protein': 'crp',
  TSH: 'tsh',
  FT4: 'ft4',
  'Vit. B12': 'vitamin-b12',
  'Vit. D 25-(OH)': 'vitamin-d',
  'Urine Color': 'urine-colour',
  'Sp. Gravity': 'urine-specific-gravity',
  pH: 'urine-ph',
  'Leuk. Esterase': 'urine-leukocyte-esterase',
  Nitrites: 'urine-nitrite',
  'Prot.': 'urine-protein',
  Glucose: 'urine-glucose',
  Ketones: 'urine-ketones',
  Urobilinogen: 'urine-urobilinogen',
  Bilirubin: 'urine-bilirubin',
  Blood: 'urine-blood',
  RBC: 'urine-rbc',
  WBC: 'urine-wbc',
  'Ep. Cells': 'urine-epithelial-cells',
  Bacteria: 'urine-bacteria',
  Mucus: 'urine-mucus'
}

const printed = OVERPRINT_PAGES.flat().filter((r): r is Extract<(typeof OVERPRINT_PAGES)[number][number], { name: string }> => 'name' in r)

let report: ExtractedReport
beforeAll(async () => {
  report = await extractPdf(overprintLabPdf(), { catalogue: CATALOGUE })
})
const row = (name: string) => {
  const r = report.rows.find((x) => x.reportedName === name && x.current)
  if (!r) throw new Error(`no row for ${name}`)
  return r
}

describe('a lab that overprints its ranges and leaves columns unnamed', () => {
  it('keeps every printed row, word results included, in printed order', () => {
    expect(report.rows.filter((r) => r.current).map((r) => r.reportedName)).toEqual(printed.map((p) => p.name))
  })

  it('reads each range once, not twice', () => {
    for (const p of printed) {
      if (typeof p.ref !== 'string') continue
      expect(row(p.name).refText, p.name).toBe(p.ref)
    }
    expect(row('Neut.')).toMatchObject({ refLow: 40, refHigh: 65 })
    expect(row('Chol. T / HDL')).toMatchObject({ refLow: null, refHigh: 4.97 })
  })

  it('puts H and L in the flag, not in the unit; "." means no unit', () => {
    for (const p of printed) {
      const r = row(p.name)
      expect(r.labFlag ?? undefined, p.name).toBe(p.flag)
      expect(r.unit, p.name).toBe(p.unit === '.' ? null : p.unit === '/ HPF' ? '/ HPF' : p.unit)
      expect(r.issues.filter((i) => i.kind === 'unknown_unit'), p.name).toEqual([])
    }
  })

  it('matches every test, the % lymphocytes included', () => {
    for (const p of printed) expect(row(p.name).testId, p.name).toBe(EXPECTED_TEST[p.name])
  })

  it('keeps ranges printed as levels whole, and uses the healthy level only when certain', () => {
    expect(row('Chol. T')).toMatchObject({ refText: '< 200', refLow: null, refHigh: 200, refPrinted: 'Desirable: < 200\nBorderline: 200 - 239\nHigh: >= 240' })
    expect(row('LDL Chol.')).toMatchObject({ refText: '< 130', refHigh: 130, refPrinted: 'Desirable: < 130\nBorderline:130 - 159\nHigh: >= 160' })
    expect(row('HbA1C')).toMatchObject({ refText: '< 5.7', refHigh: 5.7, refPrinted: 'Normal: < 5.7\nPrediabetes: 5.7 - 6.4\nDiabetes: > 6.4' })
    expect(row('Vit. D 25-(OH)')).toMatchObject({ refText: '75 - 250', refLow: 75, refHigh: 250 })
    expect(row('Vit. D 25-(OH)').refPrinted!.split('\n')).toHaveLength(4)
    // A fasting level applies to fasting glucose only.
    expect(row('Glucose Fasting')).toMatchObject({ refText: '70 - 110', refLow: 70, refHigh: 110 })
    expect(row('Glucose Fasting').refPrinted!.split('\n')).toHaveLength(4)
    // HDL 47 sits below "Desirable: >=60" but the lab printed no flag: the lab meant another level, so ask.
    expect(row('HDL Chol.')).toMatchObject({ refLow: null, refHigh: null, refPrinted: 'Desirable: >=60\nHigh Risk: < 40' })
    expect(row('HDL Chol.').issues.map((i) => i.kind)).toContain('levels')
    // The cholesterol level that shared HDL's line went back to cholesterol; headings come back too.
    expect(row('Urea').section).toBe('KIDNEY PROFILE')
    expect(row('SGOT - AST').section).toBe('LIVER PROFILE')
  })

  it('keeps a range of counts ("0 - 2" /HPF) as printed, with no number made up', () => {
    expect(row('RBC')).toMatchObject({ reportedText: '0 - 2', qualitative: '0 - 2', value: null, unit: '/ HPF', refText: '0 - 3', refLow: 0, refHigh: 3 })
    expect(row('WBC')).toMatchObject({ reportedText: '2 - 4', qualitative: '2 - 4', value: null, unit: '/ HPF' })
    expect(row('RBC').issues).toEqual([])
  })

  it('reads word results', () => {
    expect(row('Urine Color')).toMatchObject({ qualitative: 'Clear Amber', value: null })
    expect(row('Leuk. Esterase')).toMatchObject({ qualitative: 'Negative', refText: 'Negative' })
    expect(row('Bacteria')).toMatchObject({ qualitative: 'Rare' })
  })
})

describe("the lab's H/L on a text page", () => {
  it('asks when the flag does not fit the value and range read, and only then', async () => {
    // MCH 33 against 27 - 32 is marked H on the page; here the lab's flag is moved to MCHC (34 in 30 - 35).
    const pages = OVERPRINT_PAGES.map((rows) =>
      rows.map((r) => ('name' in r && r.name === 'MCH' ? { ...r, flag: undefined } : 'name' in r && r.name === 'MCHC' ? { ...r, flag: 'L' } : r))
    )
    const out = await extractPdf(overprintLabPdf(pages as typeof OVERPRINT_PAGES), { catalogue: CATALOGUE })
    const flagIssue = (name: string) => out.rows.find((r) => r.reportedName === name)!.issues.some((i) => i.field === 'labFlag')
    expect(flagIssue('MCH')).toBe(true)
    expect(flagIssue('MCHC')).toBe(true)
    expect(flagIssue('Hb')).toBe(false)
    // The report as printed: every flag fits, so nothing is asked.
    expect(report.rows.filter((r) => r.issues.some((i) => i.field === 'labFlag')).map((r) => r.reportedName)).toEqual([])
  })
})

describe('the same lab’s semen analysis', () => {
  let semen: ExtractedReport
  beforeAll(async () => {
    semen = await extractPdf(overprintLabPdf(SEMEN_PAGES), { catalogue: CATALOGUE })
  })
  const row = (name: string, n = 0) => semen.rows.filter((r) => r.reportedName === name)[n]

  it('never keeps a clock time as a result', () => {
    expect(semen.rows.map((r) => r.reportedName)).not.toContain('Collection Time')
    expect(semen.rows.map((r) => r.reportedName)).not.toContain('Examination Time')
  })
  it('reads "4 days" beside a Days unit as one value and one unit', () => {
    expect(row('Abstinency')).toMatchObject({ value: 4, unit: 'Days' })
    expect(row('Abstinency').issues.filter((i) => i.field !== 'test')).toEqual([])
  })
  it('reads a description with a comma as a word result', () => {
    expect(row('Appearance')).toMatchObject({ qualitative: 'White, opaque', refText: 'Grey, Opalescent', testId: 'semen-appearance', issues: [] })
  })
  it('keeps a count per field apart from a range per millilitre', () => {
    expect(row('WBC')).toMatchObject({ qualitative: '6-8', unit: '/ HPF', refText: null, refPrinted: '< 1 mil/ml' })
    expect(row('WBC').candidates.map((c) => c.testId)).toEqual(['semen-leukocytes'])
    expect(row('RBC')).toMatchObject({ qualitative: '0-2', unit: '/ HPF', testId: 'semen-rbc' })
  })
  it('does not take a note for a section heading', () => {
    expect(row('WBC').section).toBe('MICROSCOPIC EXAMINATION')
  })
  it('reads results printed as notes as rows of their own', () => {
    expect(row('Progressive Motility', 1)).toMatchObject({ value: 20, unit: '%', section: 'Motility, Third Hour', testId: 'sperm-motility-progressive' })
    expect(row('Non Motile', 1)).toMatchObject({ value: 50, unit: '%', testId: 'sperm-immotile' })
    expect(semen.rows.some((r) => r.issues.some((i) => i.kind === 'unparsed' && i.severity === 'meaning'))).toBe(false)
  })
  it('matches the lab’s semen names', () => {
    expect(row('Total Sperm Count / ml').candidates.map((c) => c.testId)).toEqual(['sperm-concentration'])
    expect(row('Volume').testId).toBe('semen-volume')
    expect(row('Normal Forms').testId).toBe('sperm-normal-forms')
  })
})
