// Is a change bigger than a person's usual day-to-day variation? (BUILD.md section 3; Ali, N-021: "Use published
// typical values".) A verdict needs two published numbers for the test: the within-person biological variation
// (CVI) and the measurement's own imprecision (CVA). Labs do not print their CVA, so the published "desirable"
// imprecision (CVA = 0.5 x CVI) stands in for it, and every verdict says it rests on typical values.
//
// Sources
// - CVI: EFLM Biological Variation Database, meta-analysis "within subject" median CV, serum/plasma or whole blood,
//   https://biologicalvariation.eu/meta_calculations (each value read on the site 2026-12-12).
// - Desirable imprecision CVA <= 0.5 x CVI: Fraser CG, Hyltoft Petersen P, Libeer JC, Ricos C. Proposals for setting
//   generally applicable quality goals solely based on biology. Ann Clin Biochem 1997;34:8-12.
// - Log-normal (asymmetric) reference change value: Fokkema MR, Herrmann Z, Muskiet FAJ, Moecks J. Reference change
//   values for brain natriuretic peptides revisited. Clin Chem 2006;52:1602-3. doi:10.1373/clinchem.2006.069369
//   sigma = sqrt(ln(1 + CVT^2)), CVT = sqrt(CVA^2 + CVI^2); RCV up = exp(z*sqrt2*sigma) - 1, down = exp(-z*sqrt2*sigma) - 1;
//   z = 1.96 (two-sided, 95%).
// - HbA1c is judged in % (NGSP, 1.2%), never in mmol/mol (IFCC, 1.6%).
// The EFLM site restricts redistribution of its data; HealthLine keeps only these few values for the owner's own use.

import { convertMeasure } from './units'

export interface BioVariation {
  cvi: number // % within-subject
  measurand: string // EFLM name, as read
  /** The unit a change is always judged in, whatever unit is shown. Needed where converting is more than a factor:
   *  HbA1c's mmol/mol scale has another zero, so the same change is another percentage there (audit A15). */
  judgeIn?: string
}

export const BV_SOURCE = 'EFLM Biological Variation Database (biologicalvariation.eu), within-person CV; desirable imprecision 0.5 × CVI (Fraser 1997); log-normal change limit (Fokkema 2006)'

export const BIO_VARIATION: Record<string, BioVariation> = {
  'glucose-fasting': { cvi: 4.9, measurand: 'Glucose' },
  hba1c: { cvi: 1.2, measurand: 'Haemoglobin A1c (NGSP)', judgeIn: '%' },
  'insulin-fasting': { cvi: 25.4, measurand: 'Insulin' },
  creatinine: { cvi: 4.4, measurand: 'Creatinine' },
  urea: { cvi: 12.9, measurand: 'Urea' },
  'uric-acid': { cvi: 8.1, measurand: 'Urate' },
  sodium: { cvi: 0.5, measurand: 'Sodium' },
  potassium: { cvi: 4.0, measurand: 'Potassium' },
  chloride: { cvi: 1.0, measurand: 'Chloride' },
  bicarbonate: { cvi: 4.0, measurand: 'Carbon dioxide (total)' },
  calcium: { cvi: 1.8, measurand: 'Calcium (Ca)' },
  magnesium: { cvi: 2.9, measurand: 'Magnesium' },
  phosphorus: { cvi: 7.7, measurand: 'Phosphate' },
  'total-protein': { cvi: 2.6, measurand: 'Protein (total)' },
  albumin: { cvi: 2.5, measurand: 'Albumin' },
  alt: { cvi: 12.4, measurand: 'Alanine transaminase (ALT)' },
  ast: { cvi: 8.4, measurand: 'Aspartate transaminase (AST)' },
  ggt: { cvi: 8.2, measurand: 'g-glutamyl transferase activity' },
  'bilirubin-total': { cvi: 20.2, measurand: 'Bilirubin' },
  ldh: { cvi: 4.4, measurand: 'Lactate dehydrogenase (LDH) activity' },
  ck: { cvi: 14.1, measurand: 'Creatine Kinase' },
  amylase: { cvi: 6.8, measurand: 'Amylase' },
  lipase: { cvi: 7.6, measurand: 'Lipase' },
  'cholesterol-total': { cvi: 5.4, measurand: 'Cholesterol' },
  ldl: { cvi: 7.6, measurand: 'LDL Cholesterol' },
  hdl: { cvi: 5.7, measurand: 'HDL cholesterol' },
  triglycerides: { cvi: 19.8, measurand: 'Triglycerides' },
  apob: { cvi: 6.3, measurand: 'Apolipoprotein B' },
  lpa: { cvi: 9.7, measurand: 'Lipoprotein (a)' },
  iron: { cvi: 27.6, measurand: 'Iron' },
  transferrin: { cvi: 3.9, measurand: 'Transferrin' },
  ferritin: { cvi: 12.9, measurand: 'Ferritin' },
  tsh: { cvi: 17.9, measurand: 'Thyroid stimulating hormone (TSH)' },
  ft4: { cvi: 4.8, measurand: 'Thyroxine - free (FT4)' },
  ft3: { cvi: 5.1, measurand: 'Triiodothyronine - free (FT3)' },
  't4-total': { cvi: 6.4, measurand: 'Thyroxine - total (T4)' },
  't3-total': { cvi: 6.2, measurand: 'Total tri-iodothyronine (T3)' },
  'vitamin-d': { cvi: 6.8, measurand: '25-hydroxy vitamin D3' },
  'vitamin-b12': { cvi: 7.2, measurand: 'Cobalamin' },
  folate: { cvi: 11.2, measurand: 'Folate' },
  'testosterone-total': { cvi: 14.3, measurand: 'Testosterone' },
  cortisol: { cvi: 16.4, measurand: 'Cortisol' },
  'psa-total': { cvi: 6.8, measurand: 'Prostate specific antigen (PSA)' },
  crp: { cvi: 34.7, measurand: 'C-reactive protein (CRP)' },
  homocysteine: { cvi: 6.1, measurand: 'Homocysteine - total (tHcy)' },
  haemoglobin: { cvi: 2.7, measurand: 'Haemoglobin (Hb)' },
  haematocrit: { cvi: 2.8, measurand: 'Haematocrit (Hct)' },
  rbc: { cvi: 2.8, measurand: 'Erythrocytes' },
  mcv: { cvi: 0.8, measurand: 'Mean corpuscular volume (MCV)' },
  mch: { cvi: 0.7, measurand: 'Mean corpuscular haemoglobin (MCH)' },
  mchc: { cvi: 1.0, measurand: 'Mean corpuscular haemoglobin concentration (MCHC)' },
  wbc: { cvi: 11.1, measurand: 'Leukocytes' },
  platelets: { cvi: 7.2, measurand: 'Thrombocytes' },
  mpv: { cvi: 2.3, measurand: 'Mean platelet volume (MPV)' },
  'neutrophils-abs': { cvi: 14.6, measurand: 'Neutrophils' },
  'lymphocytes-abs': { cvi: 10.9, measurand: 'Lymphocytes' },
  fibrinogen: { cvi: 10.2, measurand: 'Fibrinogen' }
}

const Z_TWO_SIDED_95 = 1.96

export interface ChangeLimits {
  cvi: number
  cva: number
  /** Percent rise and fall beyond which a change is bigger than usual variation (fall is negative). */
  upPct: number
  downPct: number
  measurand: string
}

/** The unit a test's changes are judged in: one fixed unit where the verdict would depend on it, else `unit`. */
export function judgeUnit(testId: string, unit: string): string {
  return BIO_VARIATION[testId]?.judgeIn ?? unit
}

/** The log-normal change limits for a test (in its judgeUnit), or null when no published variation applies. */
export function changeLimits(testId: string): ChangeLimits | null {
  const bv = BIO_VARIATION[testId]
  if (!bv) return null
  const cvi = bv.cvi
  const cva = 0.5 * cvi
  const cvt = Math.sqrt((cva / 100) ** 2 + (cvi / 100) ** 2)
  const sigma = Math.sqrt(Math.log(1 + cvt * cvt))
  const k = Z_TWO_SIDED_95 * Math.SQRT2 * sigma
  return { cvi, cva, upPct: (Math.exp(k) - 1) * 100, downPct: (Math.exp(-k) - 1) * 100, measurand: bv.measurand }
}

export type ChangeVerdict = { beyond: boolean; direction: 'up' | 'down' | 'none'; limits: ChangeLimits }

/**
 * Verdict on a change between two exact, positive, comparable results (same test, same unit, method not known to
 * differ). Null when no published variation applies, so the caller shows the measured change with no verdict. Values in
 * another unit than the test's judgeUnit are converted to it, unrounded, first.
 */
export function changeVerdict(testId: string, unit: string, previous: number, current: number): ChangeVerdict | null {
  const limits = changeLimits(testId)
  if (!limits) return null
  const to = judgeUnit(testId, unit)
  if (to !== unit) {
    const conv = (value: number): number => {
      const c = convertMeasure(testId, { value, comparator: null, unit }, to, { exact: true })
      return 'error' in c ? NaN : c.measure.value
    }
    previous = conv(previous)
    current = conv(current)
  }
  if (!(previous > 0) || !(current > 0)) return null
  const pct = ((current - previous) / previous) * 100
  const up = pct > 0 && pct >= limits.upPct
  const down = pct < 0 && pct <= limits.downPct
  return { beyond: up || down, direction: pct > 0 ? 'up' : pct < 0 ? 'down' : 'none', limits }
}
