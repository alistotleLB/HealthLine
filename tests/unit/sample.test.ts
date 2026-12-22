// N-033: blood, urine, semen and stool reports are told apart at import. Synthetic labels and word boxes only.
import { describe, expect, it } from 'vitest'
import { CATALOGUE } from '../../src/main/db/catalogue'
import { matchTest } from '../../src/core/match'
import { reportSampleKinds, reportSamplesOf, rowSampleOf, sampleLabel } from '../../src/core/sample'
import { normaliseUnit } from '../../src/core/units'
import { unitLabel } from '../../src/core/format'
import { readReport } from '../../src/main/extract'
import type { PageReading, TextItem } from '../../src/main/extract/page'

const URINE = reportSamplesOf('Cedar Laboratory\nCOMPLETE URINE ANALYSIS\nPhysical examination\nColour Yellow')
const SEMEN = reportSamplesOf('Cedar Laboratory\nSEMEN ANALYSIS (WHO 2021)\nVolume 3.1 mL')
const SPERMO = reportSamplesOf('Laboratoire du Cèdre\nSPERMOGRAMME\nVolume 3,1 mL')
const STOOL = reportSamplesOf('Cedar Laboratory\nStool examination\nMicroscopic examination')
const MIXED = reportSamplesOf('HAEMATOLOGY\nComplete blood count\nURINALYSIS\nChemical examination')
const BLOOD = reportSamplesOf('BIOCHEMISTRY\nGlucose 5.4 mmol/L\nUrine albumin/creatinine ratio 12 mg/g')

const id = (label: string, ctx: Parameters<typeof matchTest>[3]) => matchTest(label, CATALOGUE, [], ctx).testId

describe('what a report names', () => {
  it('finds the one non-blood examination in a title, in English and French', () => {
    expect(URINE).toEqual({ named: ['urine'], blood: false })
    expect(SEMEN).toEqual({ named: ['semen'], blood: false })
    expect(SPERMO).toEqual({ named: ['semen'], blood: false })
    expect(STOOL).toEqual({ named: ['stool'], blood: false })
    expect(reportSamplesOf('ECBU\nExamen cytobactériologique des urines').named).toEqual(['urine'])
    expect(reportSamplesOf('Examen parasitologique des selles').named).toEqual(['stool'])
  })
  it('sees blood parts beside a urinalysis, and a urine row in a blood report is not a urine report', () => {
    expect(MIXED).toEqual({ named: ['urine'], blood: true })
    expect(BLOOD).toEqual({ named: [], blood: true })
    expect(reportSamplesOf(null)).toEqual({ named: [], blood: false })
  })
})

describe('the sample of a row', () => {
  it('reads the label first, then the heading, then the report', () => {
    expect(rowSampleOf('Protein (urine)', 'Biochemistry', MIXED)).toBe('urine')
    expect(rowSampleOf('Sperm concentration', null, null)).toBe('semen')
    expect(rowSampleOf('Occult blood', 'Stool', null)).toBe('stool')
    expect(rowSampleOf('Protein', 'Urinalysis', null)).toBe('urine')
    expect(rowSampleOf('Leukocytes', 'Spermogramme', null)).toBe('semen')
  })
  it('gives an examination heading the report sample, or unsure when the report does not say', () => {
    expect(rowSampleOf('Glucose', 'Chemical examination', URINE)).toBe('urine')
    expect(rowSampleOf('pH', 'Macroscopic examination', SEMEN)).toBe('semen')
    expect(rowSampleOf('Leukocytes', 'Microscopic examination', null)).toBe('unsure')
  })
  it('a blood heading, or a report with blood parts, keeps an unmarked row as blood', () => {
    expect(rowSampleOf('Glucose', 'Haematology', SEMEN)).toBeNull()
    expect(rowSampleOf('Haemoglobin', null, MIXED)).toBeNull()
    expect(rowSampleOf('Volume', null, SEMEN)).toBe('semen')
    expect(rowSampleOf('Glucose', null, BLOOD)).toBeNull()
  })
})

describe('matching by sample', () => {
  it('a urine report with plain examination headings files urine tests, not blood ones', () => {
    expect(id('Protein', { section: 'Chemical examination', report: URINE })).toBe('urine-protein')
    expect(id('Glucose', { section: 'Chemical examination', report: URINE })).toBe('urine-glucose')
    expect(id('pH', { report: URINE })).toBe('urine-ph')
    expect(id('Leukocytes', { section: 'Microscopic examination', unit: '/HPF', report: URINE })).toBe('urine-wbc')
  })
  it('never files urine leukocytes per microlitre as the blood white-cell count', () => {
    expect(id('Leukocytes', { section: 'Microscopic examination', unit: '/uL', report: URINE })).toBeNull()
    expect(id('Leukocytes', { section: 'Microscopic examination', unit: '/uL' })).toBeNull()
  })
  it('reads a semen analysis into the semen tests', () => {
    const ctx = { report: SEMEN }
    expect(id('Volume', { ...ctx, unit: 'mL' })).toBe('semen-volume')
    expect(id('pH', { ...ctx, section: 'Macroscopic examination' })).toBe('semen-ph')
    expect(id('Sperm concentration', { ...ctx, unit: 'million/mL' })).toBe('sperm-concentration')
    expect(id('Total sperm count', { ...ctx, unit: 'million' })).toBe('sperm-total-number')
    expect(id('Progressive motility', { ...ctx, unit: '%' })).toBe('sperm-motility-progressive')
    expect(id('Total motility', { ...ctx, unit: '%' })).toBe('sperm-motility-total')
    expect(id('Normal forms', { ...ctx, unit: '%' })).toBe('sperm-normal-forms')
    expect(id('Vitality', { ...ctx, unit: '%' })).toBe('sperm-vitality')
    expect(id('Viscosity', ctx)).toBe('semen-viscosity')
    expect(id('Mobilité progressive', { report: SPERMO, unit: '%' })).toBe('sperm-motility-progressive')
  })
  it('semen leukocytes are never the blood white-cell count', () => {
    expect(id('Leukocytes', { report: SEMEN, unit: 'million/mL' })).toBe('semen-leukocytes')
    expect(id('Leukocytes', { section: 'Spermogramme', unit: 'million/mL' })).toBe('semen-leukocytes')
  })
  it('a semen test needs its sample: a bare "Volume" or "Vitality" asks', () => {
    expect(id('Volume', { unit: 'mL' })).toBeNull()
    expect(id('Vitality', {})).toBe('sperm-vitality') // the word itself names semen
  })
  it('blood rows of a mixed blood and urine report stay blood', () => {
    expect(id('Haemoglobin', { unit: 'g/dL', report: MIXED })).toBe('haemoglobin')
    expect(id('Leukocytes', { unit: '10^3/uL', report: MIXED })).toBe('wbc')
    expect(id('Glucose', { section: 'Chemical examination', report: MIXED })).toBe('urine-glucose')
  })
  it('a stool heading keeps stool tests and asks about blood ones', () => {
    expect(id('Occult blood', { section: 'Stool' })).toBe('stool-occult-blood')
    expect(id('Red blood cells', { section: 'Stool examination', unit: '/HPF' })).toBeNull()
  })
})

describe('semen units and catalogue', () => {
  it('reads sperm counts per mL and per sample', () => {
    for (const u of ['million/mL', 'millions/mL', '10^6/mL', 'x10^6/mL', '10*6/mL', 'M/mL']) expect(normaliseUnit(u)).toBe('10*6/mL')
    for (const u of ['million', 'millions', '10^6', 'million/ejaculate']) expect(normaliseUnit(u)).toBe('10*6')
    expect(normaliseUnit('mL')).toBe('mL')
    expect(unitLabel('10*6')).toBe('million')
    expect(unitLabel('10*6/mL')).toBe('10⁶/mL')
  })
  it('semen tests are semen tests, without unchecked LOINC codes', () => {
    const semen = CATALOGUE.filter((t) => t.category === 'Semen analysis')
    expect(semen.length).toBeGreaterThanOrEqual(15)
    for (const t of semen) {
      expect(t.specimen).toBe('semen')
      expect(t.loinc).toBeNull()
      expect(t.loincVerified).toBe(false)
    }
    expect(CATALOGUE.filter((t) => t.category === 'Stool').every((t) => t.specimen === 'stool')).toBe(true)
  })
})

describe('the report label', () => {
  it('names what the report is about in plain words', () => {
    expect(sampleLabel(reportSampleKinds(['serum', 'whole-blood']))).toBe('Blood test')
    expect(sampleLabel(reportSampleKinds(['urine']))).toBe('Urine test')
    expect(sampleLabel(reportSampleKinds(['semen', 'other']))).toBe('Semen analysis')
    expect(sampleLabel(reportSampleKinds(['stool']))).toBe('Stool test')
    expect(sampleLabel(reportSampleKinds(['urine', 'plasma']))).toBe('Blood and urine tests')
    expect(sampleLabel(reportSampleKinds(['urine', 'plasma', 'stool']))).toBe('Blood, urine and stool tests')
    expect(sampleLabel(reportSampleKinds(['other']))).toBeNull()
    expect(sampleLabel([])).toBeNull()
    expect(sampleLabel(undefined)).toBeNull()
  })
})

// A whole printed report through the reader: the title names the sample, the headings do not.
const w = (str: string, x0: number, y: number): TextItem => ({ str, x0, x1: x0 + 9 * str.length, top: y - 8.4, bottom: y + 5.6, h: 14, arabic: false })
const line = (y: number, words: [string, number][]) => words.map(([s, x]) => w(s, x, y))
const page = (items: TextItem[]): PageReading => ({ page: 1, source: 'text', width: 1400, height: 1000, items, meanConf: 0.9 })
const top = (title: string) => [
  ...line(20, [[title, 60]]),
  ...line(40, [['Cedar', 60], ['Laboratory', 120]]),
  ...line(70, [['Collected:', 700], ['06/10/2026', 820]]),
  ...line(150, [['Test', 60], ['Result', 500], ['Unit', 650], ['Reference', 800], ['range', 900]])
]

describe('reading whole reports', () => {
  it('a semen analysis with plain headings', () => {
    const r = readReport(
      [
        page([
          ...top('SEMEN ANALYSIS'),
          ...line(190, [['Macroscopic', 60], ['examination', 170]]),
          ...line(220, [['Volume', 60], ['3.2', 500], ['mL', 650], ['1.4', 800], ['-', 835], ['6.0', 850]]),
          ...line(250, [['pH', 60], ['7.8', 500], ['7.2', 800], ['-', 835], ['8.0', 850]]),
          ...line(290, [['Microscopic', 60], ['examination', 170]]),
          ...line(320, [['Sperm', 60], ['concentration', 120], ['45', 500], ['million/mL', 650], ['16', 800], ['-', 835], ['200', 850]]),
          ...line(350, [['Progressive', 60], ['motility', 170], ['42', 500], ['%', 650], ['30', 800], ['-', 835], ['100', 850]]),
          ...line(380, [['Leukocytes', 60], ['0.4', 500], ['million/mL', 650], ['0', 800], ['-', 835], ['1.0', 850]])
        ])
      ],
      { catalogue: CATALOGUE }
    )
    expect(r.rows.flatMap((x) => x.issues.map((i) => i.kind))).not.toContain('unknown_unit')
    expect(r.rows.map((x) => [x.reportedName, x.testId])).toEqual([
      ['Volume', 'semen-volume'],
      ['pH', 'semen-ph'],
      ['Sperm concentration', 'sperm-concentration'],
      ['Progressive motility', 'sperm-motility-progressive'],
      ['Leukocytes', 'semen-leukocytes']
    ])
  })
  it('a urine analysis with plain headings', () => {
    const r = readReport(
      [
        page([
          ...top('URINE ANALYSIS'),
          ...line(190, [['Chemical', 60], ['examination', 150]]),
          ...line(220, [['Specific', 60], ['gravity', 140], ['1.020', 500], ['1.005', 800], ['-', 860], ['1.030', 875]]),
          ...line(250, [['pH', 60], ['6.0', 500], ['5.0', 800], ['-', 835], ['8.0', 850]])
        ])
      ],
      { catalogue: CATALOGUE }
    )
    expect(r.rows.map((x) => [x.reportedName, x.testId])).toEqual([
      ['Specific gravity', 'urine-specific-gravity'],
      ['pH', 'urine-ph']
    ])
  })
})
