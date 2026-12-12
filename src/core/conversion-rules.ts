// Versioned table of unit conversion rules. Pure data: the logic lives in units.ts.
// Every number here comes from a published source looked up on 2026-12-11 or 2026-12-12 (URLs below and in docs/CONVERSIONS.md).
// Never add a factor from memory. Raise RULES_VERSION (and the rule's own version) whenever a rule changes,
// so stored conversions can say which rule produced them.

export const RULES_VERSION = 2

/** Physical kinds of unit that plain prefix scaling can move between. */
export type Dimension =
  | 'mass'
  | 'molar'
  | 'count'
  | 'iu'
  | 'enzyme'
  /** Equivalents (eq/L): charge-weighted amount of substance; converts to molar only through a valence rule. */
  | 'eq'
  /** Mass per mass of urine creatinine (mg/g). */
  | 'per-creatinine-mass'
  /** Mass per amount of urine creatinine (mg/mmol). */
  | 'per-creatinine-molar'
  /** Mass excreted per 24 hours (mg/24 h, g/24 h). */
  | 'mass-per-day'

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
  { kind: 'scale', id: 'scale-enzyme', version: 1, dimension: 'enzyme', source: `Plain prefix scaling of enzyme units per volume. ${UCUM}` },
  { kind: 'scale', id: 'scale-eq', version: 1, dimension: 'eq', source: `Plain prefix scaling of equivalents per volume. ${UCUM}` },
  { kind: 'scale', id: 'scale-per-creatinine-mass', version: 1, dimension: 'per-creatinine-mass', source: `Plain prefix scaling of mass per mass of creatinine. ${UCUM}` },
  { kind: 'scale', id: 'scale-per-creatinine-molar', version: 1, dimension: 'per-creatinine-molar', source: `Plain prefix scaling of mass per amount of creatinine. ${UCUM}` },
  { kind: 'scale', id: 'scale-mass-per-day', version: 1, dimension: 'mass-per-day', source: `Plain prefix scaling of mass per 24 hours. ${UCUM}` }
]

// ---------------------------------------------------------------------------
// Enzyme activity: U, enzyme "international unit" and katal
// ---------------------------------------------------------------------------

const UCUM_U_KAT = 'UCUM Table 19 (§45): U (Unit, catalytic activity) = 1 umol/min; kat (katal) = 1 mol/s; [IU] is an arbitrary unit with no fixed relation in UCUM, https://ucum.org/ucum'
const IUPAC_KATAL = 'IUPAC Technical Report, Dybkaer R., Unit "katal" for catalytic activity, Pure Appl. Chem. 73(6):927-931 (2001): the IUB "(enzyme) unit" = 1 umol/min = 16.67 nkat, https://doi.org/10.1351/pac200173060927'
const GPN_IU = 'GPnotebook, Enzyme kinetics - measurement: enzyme activity in International Units per litre (IU/l), the amount of enzyme that metabolises 1 micromole of substrate per minute, https://gpnotebook.com/en-GB/pages/general-information/enzyme-kinetics/measurement'

/**
 * Tests measured as enzyme catalytic activity. Only for these is an enzyme "international unit" ([IU]/L, UI/L)
 * the same as U/L (both 1 umol substrate/min). Hormone IU (TSH, LH, FSH, insulin, prolactin) are WHO-standard
 * biological units and are never in this set. The catalogue may add ids (ENZYME_TESTS.add('new-enzyme')).
 */
export const ENZYME_TESTS: Set<string> = new Set(['alt', 'ast', 'alp', 'ggt', 'ldh', 'ck', 'ck-mb', 'amylase', 'lipase', 'cholinesterase'])

/** [IU]/L = U/L for enzyme tests only (1 IU = 1 U = 1 umol/min). */
export const ENZYME_IU_RULE: ScaleRule = {
  kind: 'scale',
  id: 'enzyme-iu-is-u',
  version: 1,
  dimension: 'enzyme',
  source: `Enzyme international unit = enzyme unit U = 1 umol/min, so [IU]/L = U/L for enzyme activity only. ${UCUM_U_KAT}; ${IUPAC_KATAL}; ${GPN_IU}`
}

/**
 * U <-> katal. 1 U = 1 umol/min = 1e-6 mol / 60 s = 1/60 ukat, so 1 U/L = 0.016667 ukat/L and 1 ukat/L = 60 U/L.
 */
export const KATAL_RULE: ScaleRule = {
  kind: 'scale',
  id: 'enzyme-u-katal',
  version: 1,
  dimension: 'enzyme',
  source: `1 U = 1 umol/min = (1/60) ukat, so 1 U/L = 0.016667 ukat/L. ${UCUM_U_KAT}; ${IUPAC_KATAL}`
}

// ---------------------------------------------------------------------------
// Equivalents <-> moles (valence)
// ---------------------------------------------------------------------------

/** eq <-> mol for one ion: mol = eq / valence (|charge|). */
export interface ValenceRule {
  kind: 'valence'
  id: string
  version: number
  testIds: string[]
  ion: string
  valence: number
  source: string
}

const UCUM_EQ = 'UCUM Table 19 (§45): eq (equivalents) = 1 mol; "1 eq of Na+ ions is 1 mol, but 1 eq of Ca++ ions is 0.5 mol", https://ucum.org/ucum'
function ion(cid: number, name: string, formula: string, charge: number): string {
  return `PubChem CID ${cid} ${name} (${formula}), formal charge ${charge}, https://pubchem.ncbi.nlm.nih.gov/compound/${cid}`
}

export const VALENCE_RULES: ValenceRule[] = [
  { kind: 'valence', id: 'sodium-valence', version: 1, testIds: ['sodium'], ion: 'Na+', valence: 1, source: `${UCUM_EQ}; ${ion(923, 'Sodium Ion', 'Na+', 1)}` },
  { kind: 'valence', id: 'potassium-valence', version: 1, testIds: ['potassium'], ion: 'K+', valence: 1, source: `${UCUM_EQ}; ${ion(813, 'Potassium Cation', 'K+', 1)}` },
  { kind: 'valence', id: 'chloride-valence', version: 1, testIds: ['chloride'], ion: 'Cl-', valence: 1, source: `${UCUM_EQ}; ${ion(312, 'Chloride', 'Cl-', -1)}` },
  { kind: 'valence', id: 'bicarbonate-valence', version: 1, testIds: ['bicarbonate'], ion: 'HCO3-', valence: 1, source: `${UCUM_EQ}; ${ion(769, 'Bicarbonate Ion', 'CHO3-', -1)}` },
  { kind: 'valence', id: 'calcium-valence', version: 1, testIds: ['calcium'], ion: 'Ca2+', valence: 2, source: `${UCUM_EQ}; ${ion(271, 'Calcium Cation', 'Ca+2', 2)}` },
  { kind: 'valence', id: 'magnesium-valence', version: 1, testIds: ['magnesium'], ion: 'Mg2+', valence: 2, source: `${UCUM_EQ}; ${ion(888, 'Magnesium Cation', 'Mg+2', 2)}` }
]

// ---------------------------------------------------------------------------
// Ratios to urine creatinine: mg/g <-> mg/mmol
// ---------------------------------------------------------------------------

/**
 * A ratio to urine creatinine: mass per gram of creatinine <-> mass per mole of creatinine.
 * (mass / mol creatinine) = (mass / g creatinine) x creatinine molar mass; so mg/g x 113.12 / 1000 = mg/mmol.
 */
export interface CreatinineRatioRule {
  kind: 'creatinine-ratio'
  id: string
  version: number
  testIds: string[]
  creatinineMolarMass: number
  units: string[]
  maxDecimals: Record<string, number>
  source: string
}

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
    // Corrected calcium is still a calcium concentration (Payne 1973 adjusts the amount, not the substance).
    testIds: ['calcium', 'calcium-corrected'],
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
  },
  {
    kind: 'molar-mass',
    id: 'testosterone-total-mw',
    version: 1,
    testIds: ['testosterone-total'],
    substance: 'testosterone',
    molarMass: 288.4,
    units: ['ng/dL', 'nmol/L'],
    maxDecimals: { 'ng/dL': 0, 'nmol/L': 2 },
    source: pubchem(6013, 'Testosterone', 'C19H28O2', 288.4)
  },
  {
    kind: 'molar-mass',
    id: 'testosterone-free-mw',
    version: 1,
    testIds: ['testosterone-free'],
    substance: 'testosterone (free fraction)',
    molarMass: 288.4,
    units: ['pg/mL', 'pmol/L'],
    maxDecimals: { 'pg/mL': 1, 'pmol/L': 0 },
    source: pubchem(6013, 'Testosterone', 'C19H28O2', 288.4)
  },
  {
    kind: 'molar-mass',
    id: 'estradiol-mw',
    version: 1,
    testIds: ['estradiol'],
    substance: 'estradiol',
    molarMass: 272.4,
    units: ['pg/mL', 'pmol/L'],
    maxDecimals: { 'pg/mL': 0, 'pmol/L': 0 },
    source: pubchem(5757, 'Estradiol', 'C18H24O2', 272.4)
  },
  {
    kind: 'molar-mass',
    id: 'progesterone-mw',
    version: 1,
    testIds: ['progesterone'],
    substance: 'progesterone',
    molarMass: 314.5,
    units: ['ng/mL', 'nmol/L'],
    maxDecimals: { 'ng/mL': 2, 'nmol/L': 1 },
    source: pubchem(5994, 'Progesterone', 'C21H30O2', 314.5)
  },
  {
    kind: 'molar-mass',
    id: 'cortisol-mw',
    version: 1,
    testIds: ['cortisol'],
    substance: 'cortisol',
    molarMass: 362.5,
    units: ['ug/dL', 'nmol/L'],
    maxDecimals: { 'ug/dL': 1, 'nmol/L': 0 },
    source: pubchem(5754, 'Cortisol', 'C21H30O5', 362.5)
  },
  {
    kind: 'molar-mass',
    id: 'dhea-s-mw',
    version: 1,
    testIds: ['dhea-s'],
    substance: 'dehydroepiandrosterone sulfate',
    molarMass: 368.5,
    units: ['ug/dL', 'umol/L'],
    maxDecimals: { 'ug/dL': 0, 'umol/L': 2 },
    source: pubchem(12594, 'Dehydroepiandrosterone Sulfate', 'C19H28O5S', 368.5)
  },
  {
    // Labs convert B12 as cyanocobalamin (the assay calibrator); serum B12 is mostly methyl-/hydroxocobalamin (1344.4 / 1346.4), under 1% lighter.
    kind: 'molar-mass',
    id: 'vitamin-b12-mw',
    version: 1,
    testIds: ['vitamin-b12'],
    substance: 'vitamin B12 (as cyanocobalamin, the calibrator form)',
    molarMass: 1355.4,
    units: ['pg/mL', 'pmol/L'],
    maxDecimals: { 'pg/mL': 0, 'pmol/L': 0 },
    source: pubchem(5311498, 'Cyanocobalamin', 'C63H88CoN14O14P', 1355.4)
  },
  {
    kind: 'molar-mass',
    id: 'folate-mw',
    version: 1,
    testIds: ['folate'],
    substance: 'folate (as folic acid)',
    molarMass: 441.4,
    units: ['ng/mL', 'nmol/L'],
    maxDecimals: { 'ng/mL': 1, 'nmol/L': 1 },
    source: pubchem(135398658, 'Folic Acid', 'C19H19N7O6', 441.4)
  },
  {
    kind: 'molar-mass',
    id: 'ft4-mw',
    version: 1,
    testIds: ['ft4'],
    substance: 'free thyroxine',
    molarMass: 776.87,
    units: ['ng/dL', 'pmol/L'],
    maxDecimals: { 'ng/dL': 2, 'pmol/L': 1 },
    source: pubchem(5819, 'Thyroxine', 'C15H11I4NO4', 776.87)
  },
  {
    kind: 'molar-mass',
    id: 't4-total-mw',
    version: 1,
    testIds: ['t4-total'],
    substance: 'thyroxine',
    molarMass: 776.87,
    units: ['ug/dL', 'nmol/L'],
    maxDecimals: { 'ug/dL': 1, 'nmol/L': 0 },
    source: pubchem(5819, 'Thyroxine', 'C15H11I4NO4', 776.87)
  },
  {
    kind: 'molar-mass',
    id: 'ft3-mw',
    version: 1,
    testIds: ['ft3'],
    substance: 'free triiodothyronine',
    molarMass: 650.97,
    units: ['pg/mL', 'pmol/L'],
    maxDecimals: { 'pg/mL': 2, 'pmol/L': 1 },
    source: pubchem(5920, 'Liothyronine (3,3\',5-triiodo-L-thyronine)', 'C15H12I3NO4', 650.97)
  },
  {
    kind: 'molar-mass',
    id: 't3-total-mw',
    version: 1,
    testIds: ['t3-total'],
    substance: 'triiodothyronine',
    molarMass: 650.97,
    units: ['ng/dL', 'nmol/L'],
    maxDecimals: { 'ng/dL': 0, 'nmol/L': 2 },
    source: pubchem(5920, 'Liothyronine (3,3\',5-triiodo-L-thyronine)', 'C15H12I3NO4', 650.97)
  },
  {
    kind: 'molar-mass',
    id: 'homocysteine-mw',
    version: 1,
    testIds: ['homocysteine'],
    substance: 'L-homocysteine',
    molarMass: 135.19,
    units: ['umol/L', 'mg/L'],
    maxDecimals: { 'umol/L': 1, 'mg/L': 2 },
    source: pubchem(91552, 'L-Homocysteine', 'C4H9NO2S', 135.19)
  },
  {
    // Ammonia mass is reported as NH3 (not as N): ug/dL x 10 / 17.031 = umol/L (x 0.587).
    kind: 'molar-mass',
    id: 'ammonia-nh3-mw',
    version: 1,
    testIds: ['ammonia'],
    substance: 'ammonia (as NH3)',
    molarMass: 17.031,
    units: ['ug/dL', 'umol/L'],
    maxDecimals: { 'ug/dL': 0, 'umol/L': 0 },
    source: `${pubchem(222, 'Ammonia', 'H3N', 17.031)}; mass reported as NH3, per LabCorp SI table (ammonia ug/dL x 0.59 = umol/L), https://www.labcorp.com/resource/si-unit-conversion-table`
  },
  {
    // Labs convert lactate with lactic acid's mass (90.08; the lactate ion is 89.07).
    kind: 'molar-mass',
    id: 'lactate-mw',
    version: 1,
    testIds: ['lactate'],
    substance: 'lactate (as lactic acid)',
    molarMass: 90.08,
    units: ['mg/dL', 'mmol/L'],
    maxDecimals: { 'mg/dL': 0, 'mmol/L': 1 },
    source: `${pubchem(107689, 'L-Lactic Acid', 'C3H6O3', 90.08)}; lactic-acid mass as in LabCorp SI table (mg/dL x 0.111 = mmol/L), https://www.labcorp.com/resource/si-unit-conversion-table`
  }
]

export const CREATININE_RATIO_RULES: CreatinineRatioRule[] = [
  {
    // 30 mg/g x 113.12 / 1000 = 3.39 mg/mmol.
    kind: 'creatinine-ratio',
    id: 'urine-acr-creatinine-mw',
    version: 1,
    testIds: ['urine-acr'],
    creatinineMolarMass: 113.12,
    units: ['mg/g', 'mg/mmol'],
    maxDecimals: { 'mg/g': 0, 'mg/mmol': 1 },
    source: `mg/mmol = mg/g x 113.12 / 1000 (creatinine molar mass). ${pubchem(588, 'creatinine', 'C4H7N3O', 113.12)}`
  }
]

// ---------------------------------------------------------------------------
// Documented refusals: no fixed factor exists
// ---------------------------------------------------------------------------

/** A pair of unit kinds that must never be converted for these tests, with a plain one-sentence reason. */
export interface NoRule {
  id: string
  testIds: string[]
  between: [Dimension, Dimension]
  reason: string
  source: string
}

export const NO_RULES: NoRule[] = [
  {
    id: 'lpa-no-mass-molar',
    testIds: ['lpa'],
    between: ['mass', 'molar'],
    reason:
      'Lp(a) cannot be converted between mg/dL and nmol/L, because the factor depends on the size of each person\'s apo(a) and on the assay, so experts advise against any fixed factor.',
    source:
      'Kronenberg F. et al., Lipoprotein(a) in atherosclerotic cardiovascular disease and aortic stenosis: a European Atherosclerosis Society consensus statement, Eur Heart J 43(39):3925-3946 (2022): "This panel does not recommend using a standard factor to convert between mg/dL and nmol/L, as assays vary extensively", https://doi.org/10.1093/eurheartj/ehac361'
  },
  {
    id: 'prolactin-no-mass-iu',
    testIds: ['prolactin'],
    between: ['mass', 'iu'],
    reason:
      'Prolactin cannot be converted between ng/mL and mIU/L, because the factor depends on which WHO prolactin standard and which assay the lab uses.',
    source:
      'NIBSC/WHO 4th International Standard for Prolactin 83/573, instructions for use v5.0 (2016): unitage assigned in IU per ampoule (67 mIU) by calibration against the 3rd IS 84/500, no mass content, https://nibsc.org/documents/ifu/83-573.pdf; Saleem M. et al., Clin Biochem Rev 39(1):3-16 (2018): lack of commutability of the WHO 3rd IS between routine methods, https://pubmed.ncbi.nlm.nih.gov/30072818/'
  },
  {
    id: 'insulin-no-iu-molar',
    testIds: ['insulin-fasting', 'insulin'],
    between: ['iu', 'molar'],
    reason:
      'Insulin cannot be converted between uIU/mL and pmol/L, because labs and assays use different factors (6.00 or 6.945), so the result would depend on which one was assumed.',
    source:
      'Knopp J.L., Holder-Pearson L., Chase J.G., Insulin units and conversion factors: a story of truth, boots, and faster half-truths, J Diabetes Sci Technol 13(3):597-600 (2019): "at least 2 well-accepted conversion factors, where there should be only 1", https://doi.org/10.1177/1932296818805074'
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
