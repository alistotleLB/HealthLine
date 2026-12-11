// Versioned table of unit conversion rules. Pure data: the logic lives in units.ts.
// Every number here comes from a published source looked up on 2026-12-11 (URLs below and in docs/CONVERSIONS.md).
// Never add a factor from memory. Raise RULES_VERSION (and the rule's own version) whenever a rule changes,
// so stored conversions can say which rule produced them.

export const RULES_VERSION = 1

/** Physical kinds of unit that plain prefix scaling can move between. */
export type Dimension = 'mass' | 'molar' | 'count' | 'iu' | 'enzyme'

export interface ScaleRule {
  kind: 'scale'
  id: string
  version: number
  dimension: Dimension
  source: string
}

/** Mass concentration <-> molar concentration for one analyte: mol/L = (g/L) / molarMass. */
export interface MolarMassRule {
  kind: 'molar-mass'
  id: string
  version: number
  testIds: string[]
  substance: string
  molarMass: number // g/mol
  /** Units this analyte is usually shown in; offered as display choices. Canonical spellings. */
  units: string[]
  /** Most decimals worth showing in a unit, as labs print it (caps the significant-figure rule). */
  maxDecimals: Record<string, number>
  source: string
}

/** A linear equation between two units that is not a plain factor: to = slope * from + intercept. */
export interface EquationRule {
  kind: 'equation'
  id: string
  version: number
  testIds: string[]
  from: string
  to: string
  slope: number
  intercept: number
  /** Decimals to show in each unit (the equation's result is always rounded to these). */
  decimals: Record<string, number>
  units: string[]
  source: string
}

const UCUM = 'UCUM metric prefixes (m 1e-3, u 1e-6, n 1e-9, p 1e-12, d 1e-1, k 1e3, G 1e9, T 1e12), Table 1 §27, https://ucum.org/ucum'

export const SCALE_RULES: ScaleRule[] = [
  { kind: 'scale', id: 'scale-mass', version: 1, dimension: 'mass', source: `Plain prefix scaling of mass concentration. ${UCUM}` },
  { kind: 'scale', id: 'scale-molar', version: 1, dimension: 'molar', source: `Plain prefix scaling of molar concentration. ${UCUM}` },
  {
    kind: 'scale',
    id: 'scale-count',
    version: 1,
    dimension: 'count',
    source: `Plain scaling of cell counts (10*3/uL = 10*9/L, 10*6/uL = 10*12/L, 1 mm3 = 1 uL). ${UCUM}; 10* is "the number ten for arbitrary powers", same page`
  },
  { kind: 'scale', id: 'scale-iu', version: 1, dimension: 'iu', source: `Plain prefix scaling of international units per volume. ${UCUM}` },
  { kind: 'scale', id: 'scale-enzyme', version: 1, dimension: 'enzyme', source: `Plain prefix scaling of enzyme units per volume. ${UCUM}` }
]

function pubchem(cid: number, name: string, formula: string, mw: number): string {
  return `PubChem CID ${cid} ${name} (${formula}), molecular weight ${mw} g/mol, https://pubchem.ncbi.nlm.nih.gov/compound/${cid}`
}

export const MOLAR_MASS_RULES: MolarMassRule[] = [
  {
    kind: 'molar-mass',
    id: 'glucose-mw',
    version: 1,
    testIds: ['glucose-fasting', 'glucose-random'],
    substance: 'glucose',
    molarMass: 180.16,
    units: ['mg/dL', 'mmol/L'],
    maxDecimals: { 'mg/dL': 0, 'mmol/L': 1 },
    source: pubchem(5793, 'D-Glucose', 'C6H12O6', 180.16)
  },
  {
    kind: 'molar-mass',
    id: 'cholesterol-mw',
    version: 1,
    testIds: ['cholesterol-total', 'hdl', 'ldl', 'non-hdl'],
    substance: 'cholesterol',
    molarMass: 386.7,
    units: ['mg/dL', 'mmol/L'],
    maxDecimals: { 'mg/dL': 0, 'mmol/L': 2 },
    source: pubchem(5997, 'Cholesterol', 'C27H46O', 386.7)
  },
  {
    kind: 'molar-mass',
    id: 'triglycerides-mw',
    version: 1,
    testIds: ['triglycerides'],
    substance: 'triglycerides (as triolein, the usual reference)',
    molarMass: 885.4,
    units: ['mg/dL', 'mmol/L'],
    maxDecimals: { 'mg/dL': 0, 'mmol/L': 2 },
    source: pubchem(5497163, 'Triolein', 'C57H104O6', 885.4)
  },
  {
    kind: 'molar-mass',
    id: 'creatinine-mw',
    version: 1,
    testIds: ['creatinine'],
    substance: 'creatinine',
    molarMass: 113.12,
    units: ['mg/dL', 'umol/L'],
    maxDecimals: { 'mg/dL': 2, 'umol/L': 1 },
    source: pubchem(588, 'creatinine', 'C4H7N3O', 113.12)
  },
  {
    kind: 'molar-mass',
    id: 'urea-mw',
    version: 1,
    testIds: ['urea'],
    substance: 'urea',
    molarMass: 60.056,
    units: ['mg/dL', 'mmol/L'],
    maxDecimals: { 'mg/dL': 0, 'mmol/L': 1 },
    source: pubchem(1176, 'Urea', 'CH4N2O', 60.056)
  },
  {
    // BUN is the mass of urea's nitrogen; one urea molecule carries two nitrogen atoms (N2 = 28.014 g/mol),
    // so mmol/L of urea = BUN (g/L) / 28.014.
    kind: 'molar-mass',
    id: 'bun-n2',
    version: 1,
    testIds: ['bun'],
    substance: 'urea nitrogen (2 N per urea, CH4N2O)',
    molarMass: 28.014,
    units: ['mg/dL', 'mmol/L'],
    maxDecimals: { 'mg/dL': 0, 'mmol/L': 1 },
    source: `${pubchem(947, 'Nitrogen', 'N2', 28.014)}; urea formula CH4N2O from ${pubchem(1176, 'Urea', 'CH4N2O', 60.056)}`
  },
  {
    kind: 'molar-mass',
    id: 'vitamin-d-25oh-mw',
    version: 1,
    testIds: ['vitamin-d'],
    substance: '25-hydroxyvitamin D3',
    molarMass: 400.6,
    units: ['ng/mL', 'nmol/L'],
    maxDecimals: { 'ng/mL': 1, 'nmol/L': 1 },
    source: pubchem(5283731, '25-Hydroxyvitamin D3', 'C27H44O2', 400.6)
  },
  {
    kind: 'molar-mass',
    id: 'calcium-aw',
    version: 1,
    testIds: ['calcium'],
    substance: 'calcium',
    molarMass: 40.08,
    units: ['mg/dL', 'mmol/L'],
    maxDecimals: { 'mg/dL': 1, 'mmol/L': 2 },
    source: pubchem(5460341, 'Calcium', 'Ca', 40.08)
  },
  {
    kind: 'molar-mass',
    id: 'iron-aw',
    version: 1,
    testIds: ['iron', 'tibc'],
    substance: 'iron',
    molarMass: 55.84,
    units: ['ug/dL', 'umol/L'],
    maxDecimals: { 'ug/dL': 0, 'umol/L': 1 },
    source: pubchem(23925, 'Iron', 'Fe', 55.84)
  },
  {
    kind: 'molar-mass',
    id: 'magnesium-aw',
    version: 1,
    testIds: ['magnesium'],
    substance: 'magnesium',
    molarMass: 24.305,
    units: ['mg/dL', 'mmol/L'],
    maxDecimals: { 'mg/dL': 1, 'mmol/L': 2 },
    source: pubchem(5462224, 'Magnesium', 'Mg', 24.305)
  },
  {
    kind: 'molar-mass',
    id: 'phosphorus-aw',
    version: 1,
    testIds: ['phosphorus'],
    substance: 'inorganic phosphorus (as P)',
    molarMass: 30.974,
    units: ['mg/dL', 'mmol/L'],
    maxDecimals: { 'mg/dL': 1, 'mmol/L': 2 },
    source: pubchem(5462309, 'Phosphorus', 'P', 30.97376200)
  },
  {
    kind: 'molar-mass',
    id: 'uric-acid-mw',
    version: 1,
    testIds: ['uric-acid'],
    substance: 'uric acid',
    molarMass: 168.11,
    units: ['mg/dL', 'umol/L'],
    maxDecimals: { 'mg/dL': 1, 'umol/L': 0 },
    source: pubchem(1175, 'Uric Acid', 'C5H4N4O3', 168.11)
  },
  {
    kind: 'molar-mass',
    id: 'bilirubin-mw',
    version: 1,
    testIds: ['bilirubin-total', 'bilirubin-direct', 'bilirubin-indirect'],
    substance: 'bilirubin',
    molarMass: 584.7,
    units: ['mg/dL', 'umol/L'],
    maxDecimals: { 'mg/dL': 1, 'umol/L': 0 },
    source: pubchem(5280352, 'Bilirubin', 'C33H36N4O6', 584.7)
  }
]

const NGSP = 'IFCC-NGSP master equation, NGSP "IFCC Standardization of HbA1c" Table 2, https://ngsp.org/ifccngsp.asp'

export const EQUATION_RULES: EquationRule[] = [
  {
    kind: 'equation',
    id: 'hba1c-ngsp-to-ifcc',
    version: 1,
    testIds: ['hba1c'],
    from: '%',
    to: 'mmol/mol',
    slope: 10.93,
    intercept: -23.5,
    decimals: { '%': 1, 'mmol/mol': 0 },
    units: ['%', 'mmol/mol'],
    source: `IFCC (mmol/mol) = 10.93 x NGSP (%) - 23.50. ${NGSP}`
  },
  {
    kind: 'equation',
    id: 'hba1c-ifcc-to-ngsp',
    version: 1,
    testIds: ['hba1c'],
    from: 'mmol/mol',
    to: '%',
    slope: 0.09148,
    intercept: 2.152,
    decimals: { '%': 1, 'mmol/mol': 0 },
    units: ['%', 'mmol/mol'],
    source: `NGSP (%) = 0.09148 x IFCC (mmol/mol) + 2.152. ${NGSP}`
  }
]
