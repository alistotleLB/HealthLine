// Plausibility checks on extracted values. Pure, no I/O.
// Bounds are deliberately wide: they catch reading errors (a lost decimal point, a value from the
// wrong row, a dropped < sign), never clinical abnormality. A value outside them goes to review.
import type { Comparator, ReviewIssue } from '../shared/types'
import { convertMeasure, normaliseUnit } from './units'

/** Local unit-spelling normaliser (the conversion table lives in units.ts; this only recognises spellings). */
const SUPERSCRIPT_DIGITS: Record<string, string> = { '⁰': '0', '¹': '1', '²': '2', '³': '3', '⁴': '4', '⁵': '5', '⁶': '6', '⁷': '7', '⁸': '8', '⁹': '9' }

export function normalizeUnitSpelling(unit: string): string {
  return unit
    // A power of ten printed with superscripts ("10³/µL", "×10⁹/L") is 10^3 / 10^9, not "103" (audit A15).
    .replace(/10([⁰¹²³⁴⁵⁶⁷⁸⁹]+)/g, (_, d: string) => `10^${[...d].map((c) => SUPERSCRIPT_DIGITS[c]).join('')}`)
    .normalize('NFKC')
    .replace(/[µμ]/g, 'u')
    .replace(/³/g, '3')
    .replace(/²/g, '2')
    .replace(/\s+/g, '')
    .replace(/×/g, 'x')
    .replace(/\*/g, '^')
    .toLowerCase()
}

/** Unit spellings labs print, normalised. Anything else raises 'unknown_unit'. */
const KNOWN_UNITS = new Set(
  [
    'mg/dL', 'mg/dl', 'mg%', 'g/dL', 'g/L', 'mg/L', 'ug/L', 'µg/L', 'ng/L', 'pg/L',
    'mmol/L', 'umol/L', 'µmol/L', 'nmol/L', 'pmol/L', 'mmol/mol', 'mEq/L', 'meq/l',
    'ng/mL', 'pg/mL', 'ug/mL', 'µg/mL', 'ug/dL', 'µg/dL', 'ng/dL', 'mg/mL', 'mg/g', 'mg/mmol',
    'U/L', 'IU/L', 'UI/L', 'mU/L', 'mUI/L', 'mIU/L', 'uIU/mL', 'µIU/mL', 'µUI/mL', 'uUI/mL', 'mIU/mL', 'mUI/mL', 'IU/mL', 'UI/mL', 'U/mL', 'kU/L',
    '%', 'fL', 'fl', 'µm3', 'pg', 's', 'sec', 'seconds', 'min', 'd', 'day', 'days', 'Days', 'cells/mL', 'cells/ml', 'mm/h', 'mm/hr', 'mm/1h', 'mm/1st h', 'ratio', 'INR',
    '/uL', '/µL', '/mm3', '/mm³', '/L', '10^3/uL', '10^3/µL', '10^6/uL', '10^6/µL', 'x10^3/uL', 'x10^3/µL', 'x10^6/uL', 'x10^6/µL',
    '10^9/L', '10^12/L', 'x10^9/L', 'x10^12/L', 'G/L', 'T/L', 'K/uL', 'K/µL', 'M/uL', 'M/µL', 'M/mm3', 'M/mm³', 'K/mm3', 'K/mm³',
    'mL/min/1.73m2', 'mL/min/1.73m²', 'mL/min/1.73 m²', 'mL/min', 'mL/min/{1.73_m2}',
    'g/24h', 'mg/24h', 'mmol/24h', 'pH', '[pH]', '1', 'mOsm/kg', 'cells/uL', 'cells/µL', '/HPF', '/hpf', '/LPF',
    'µkat/L', 'ukat/L', 'nkat/L', 'mm', 'mm/1st hour', 'mm/1sth', 'mm/1hr', 'mg/g creat', 'mg/mmol creat', 'g/(24.h)', 'mg/(24.h)', 'meq/L', 'cells/mm3',
    // Semen analysis (N-033)
    'mL', 'million/mL', 'millions/mL', 'mil/mL', 'mill/mL', 'M/mL', 'mio/mL', '10^6/mL', 'x10^6/mL',
    'million', 'millions', 'mio', '10^6', 'x10^6', 'million/ejaculate', 'millions/ejaculate', 'millions/éjaculat', '10^6/ejaculate', 'x10^6/ejaculate'
  ].map(normalizeUnitSpelling)
)

/** A unit HealthLine knows: one of the spellings above, or any unit the converter recognises (units.ts). */
export function isKnownUnit(unit: string): boolean {
  return KNOWN_UNITS.has(normalizeUnitSpelling(unit)) || normaliseUnit(unit) !== null
}

/** Physically plausible bounds per test, per unit spelling (normalised). Wide on purpose. */
type Bounds = [low: number, high: number]
const B: Record<string, Record<string, Bounds>> = {
  'glucose-fasting': { 'mg/dl': [10, 1500], 'mmol/l': [0.5, 85], 'g/l': [0.1, 15] },
  'glucose-random': { 'mg/dl': [10, 1500], 'mmol/l': [0.5, 85], 'g/l': [0.1, 15] },
  hba1c: { '%': [3, 20], 'mmol/mol': [9, 195] },
  // Semen counts in millions: a count printed in full ("4,800,000") beside "million" is a million times too high.
  'sperm-concentration': { '10*6/ml': [0, 1000], 'million/ml': [0, 1000], 'millions/ml': [0, 1000], '10^6/ml': [0, 1000], 'million': [0, 1000] },
  'sperm-total-number': { '10*6': [0, 5000], 'million': [0, 5000], 'millions': [0, 5000], '10^6': [0, 5000] },
  creatinine: { 'mg/dl': [0.1, 25], 'umol/l': [8, 2200], 'mg/l': [1, 250] },
  urea: { 'mg/dl': [2, 500], 'mmol/l': [0.5, 85], 'g/l': [0.02, 5] },
  bun: { 'mg/dl': [1, 250], 'mmol/l': [0.3, 90] },
  'uric-acid': { 'mg/dl': [0.5, 25], 'umol/l': [30, 1500], 'mg/l': [5, 250] },
  sodium: { 'mmol/l': [95, 190], 'meq/l': [95, 190] },
  potassium: { 'mmol/l': [1, 12], 'meq/l': [1, 12] },
  chloride: { 'mmol/l': [60, 150], 'meq/l': [60, 150] },
  bicarbonate: { 'mmol/l': [3, 60], 'meq/l': [3, 60] },
  calcium: { 'mg/dl': [3, 20], 'mmol/l': [0.7, 5], 'mg/l': [30, 200] },
  magnesium: { 'mg/dl': [0.4, 10], 'mmol/l': [0.15, 4] },
  phosphorus: { 'mg/dl': [0.5, 20], 'mmol/l': [0.15, 6.5] },
  'cholesterol-total': { 'mg/dl': [40, 1500], 'mmol/l': [1, 40], 'g/l': [0.4, 15] },
  ldl: { 'mg/dl': [5, 1000], 'mmol/l': [0.1, 26], 'g/l': [0.05, 10] },
  hdl: { 'mg/dl': [3, 250], 'mmol/l': [0.08, 6.5], 'g/l': [0.03, 2.5] },
  triglycerides: { 'mg/dl': [10, 10000], 'mmol/l': [0.1, 115], 'g/l': [0.1, 100] },
  'non-hdl': { 'mg/dl': [10, 1500], 'mmol/l': [0.25, 40] },
  'total-protein': { 'g/dl': [2, 15], 'g/l': [20, 150] },
  albumin: { 'g/dl': [0.5, 7], 'g/l': [5, 70] },
  alt: { 'u/l': [1, 20000], 'ui/l': [1, 20000], 'iu/l': [1, 20000] },
  ast: { 'u/l': [1, 20000], 'ui/l': [1, 20000], 'iu/l': [1, 20000] },
  alp: { 'u/l': [5, 5000], 'ui/l': [5, 5000], 'iu/l': [5, 5000] },
  ggt: { 'u/l': [1, 5000], 'ui/l': [1, 5000], 'iu/l': [1, 5000] },
  'bilirubin-total': { 'mg/dl': [0.05, 50], 'umol/l': [1, 850], 'mg/l': [0.5, 500] },
  'bilirubin-direct': { 'mg/dl': [0, 40], 'umol/l': [0, 700] },
  wbc: { '/ul': [100, 500000], '/mm3': [100, 500000], '10^3/ul': [0.1, 500], 'x10^3/ul': [0.1, 500], 'k/ul': [0.1, 500], '10^9/l': [0.1, 500], 'x10^9/l': [0.1, 500], 'g/l': [0.1, 500] },
  rbc: { '10^6/ul': [0.5, 9], 'x10^6/ul': [0.5, 9], 'm/ul': [0.5, 9], 'm/mm3': [0.5, 9], '10^12/l': [0.5, 9], 'x10^12/l': [0.5, 9], 't/l': [0.5, 9] },
  haemoglobin: { 'g/dl': [2, 25], 'g/l': [20, 250], 'mmol/l': [1.2, 15.5] },
  haematocrit: { '%': [8, 75], 'l/l': [0.08, 0.75] },
  mcv: { fl: [40, 150], 'um3': [40, 150] },
  mch: { pg: [10, 50] },
  mchc: { 'g/dl': [20, 45], 'g/l': [200, 450], '%': [20, 45] },
  rdw: { '%': [8, 40] },
  platelets: { '/ul': [1000, 3000000], '/mm3': [1000, 3000000], '10^3/ul': [1, 3000], 'x10^3/ul': [1, 3000], 'k/ul': [1, 3000], '10^9/l': [1, 3000], 'x10^9/l': [1, 3000], 'g/l': [1, 3000] },
  'neutrophils-pct': { '%': [0, 100] },
  'lymphocytes-pct': { '%': [0, 100] },
  'monocytes-pct': { '%': [0, 100] },
  'eosinophils-pct': { '%': [0, 100] },
  'basophils-pct': { '%': [0, 100] },
  esr: { 'mm/h': [0, 160], 'mm/hr': [0, 160], 'mm/1h': [0, 160] },
  iron: { 'ug/dl': [5, 1000], 'umol/l': [1, 180] },
  tibc: { 'ug/dl': [50, 1000], 'umol/l': [9, 180] },
  'transferrin-saturation': { '%': [1, 100] },
  ferritin: { 'ng/ml': [1, 100000], 'ug/l': [1, 100000] },
  tsh: { 'uiu/ml': [0.001, 500], 'miu/l': [0.001, 500], 'mui/l': [0.001, 500], 'uui/ml': [0.001, 500], 'mu/l': [0.001, 500] },
  ft4: { 'ng/dl': [0.1, 10], 'pmol/l': [1, 130] },
  ft3: { 'pg/ml': [0.5, 30], 'pmol/l': [0.8, 46] },
  'vitamin-d': { 'ng/ml': [2, 250], 'nmol/l': [5, 625] },
  'vitamin-b12': { 'pg/ml': [30, 5000], 'pmol/l': [20, 3700] },
  folate: { 'ng/ml': [0.3, 50], 'nmol/l': [0.7, 115] },
  crp: { 'mg/l': [0, 600], 'mg/dl': [0, 60] },
  'hs-crp': { 'mg/l': [0, 300] },
  egfr: { 'ml/min/1.73m2': [1, 200], 'ml/min/{1.73_m2}': [1, 200], 'ml/min': [1, 200] },
  'psa-total': { 'ng/ml': [0, 5000], 'ug/l': [0, 5000] },
  'urine-ph': { '': [4, 9.5], ph: [4, 9.5], '[ph]': [4, 9.5] },
  'urine-specific-gravity': { '': [1.0, 1.06], '1': [1.0, 1.06] }
}

/** Tests whose results are often printed with a < or > sign (below or above the assay's limit). */
const OFTEN_BOUNDED = new Set(['crp', 'hs-crp', 'psa-total', 'psa-free', 'd-dimer', 'nt-probnp', 'anti-tpo', 'bilirubin-direct', 'urine-acr', 'lpa', 'estradiol', 'progesterone', 'lh', 'fsh'])

export function plausibleBounds(testId: string, unit: string | null): Bounds | null {
  const table = B[testId]
  if (!table) return null
  const own = table[normalizeUnitSpelling(unit ?? '')]
  if (own || !unit) return own ?? null
  // A unit the table does not list (e.g. mmol/L glucose printed as "mmol/l " or mg% for mg/dL): the bounds of a listed
  // unit, converted by the cited rules in units.ts. One table for every check (audit A32).
  for (const [from, [lo, hi]] of Object.entries(table)) {
    const a = convertMeasure(testId, { value: lo, comparator: null, unit: from, decimals: null }, unit, { exact: true })
    const b = convertMeasure(testId, { value: hi, comparator: null, unit: from, decimals: null }, unit, { exact: true })
    if (!('error' in a) && !('error' in b)) return [a.measure.value, b.measure.value]
  }
  return null
}

export interface PlausibilityInput {
  testId: string | null
  value: number | null
  comparator: Comparator | null
  /** The number exactly as printed, e.g. "08". */
  text: string
  decimals: number | null
  unit: string | null
  refLow: number | null
  refHigh: number | null
}

/** Issues that change meaning (wrong number, lost sign) or need a check. Empty = nothing suspicious. */
export function checkPlausibility(input: PlausibilityInput): ReviewIssue[] {
  const issues: ReviewIssue[] = []
  const { testId, value, comparator, text, unit } = input
  if (value === null) return issues

  const digits = text.replace(/^[<>=≤≥\s]+/, '').trim()
  // "08", "012": a leading zero before more digits means a decimal point was lost.
  if (/^0\d/.test(digits)) {
    issues.push({ field: 'value', kind: 'missing_decimal', severity: 'meaning', message: `The value "${text}" looks like it lost a decimal point.` })
    return issues
  }

  const bounds = testId ? plausibleBounds(testId, unit) : null
  if (bounds) {
    const [lo, hi] = bounds
    if (value > hi || value < lo) {
      const fits = (v: number) => v >= lo && v <= hi
      const lostDecimal = value > hi && (input.decimals ?? 0) === 0 && [10, 100, 1000].some((f) => fits(value / f))
      if (lostDecimal) {
        issues.push({ field: 'value', kind: 'missing_decimal', severity: 'meaning', message: `The value "${text}" is too high to be real for this test; a decimal point may be missing.` })
      } else {
        issues.push({ field: 'value', kind: 'implausible', severity: 'meaning', message: `The value "${text}" is outside what is possible for this test in ${unit ?? 'this unit'}.` })
      }
    }
  } else if (input.refHigh !== null && input.refHigh > 0 && (input.decimals ?? 0) === 0 && value >= input.refHigh * 50) {
    // No bounds known: a whole number 50x above the lab's own upper limit is likely a lost decimal point.
    issues.push({ field: 'value', kind: 'missing_decimal', severity: 'meaning', message: `The value "${text}" is far above the lab's range; a decimal point may be missing.` })
  }

  // A detection-limit-looking value without its sign: "0.01" for a test usually reported as "<0.01".
  if (!comparator && testId && OFTEN_BOUNDED.has(testId)) {
    const pow10 = value > 0 && Math.abs(Math.log10(value) - Math.round(Math.log10(value))) < 1e-9 && value < 1
    if (pow10) {
      issues.push({ field: 'value', kind: 'dropped_comparator', severity: 'meaning', message: `The value "${text}" may have lost a "<" sign the lab printed.` })
    }
  }
  return issues
}

/** 'unknown_unit' when the printed unit spelling is not one labs normally use. */
export function checkUnit(unit: string | null): ReviewIssue[] {
  if (!unit) return []
  if (isKnownUnit(unit)) return []
  return [{ field: 'unit', kind: 'unknown_unit', severity: 'check', message: `The unit "${unit}" is not one HealthLine recognises.` }]
}
