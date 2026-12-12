// Calculated (derived) values from results of the same collection (BUILD.md section 3).
// Pure arithmetic only: the caller supplies exact numbers already in the units each formula needs
// (converted by the verified rules in units.ts). A bounded input (<, >) or a missing input means no value.
// Every formula carries its plain-words form and its published source, shown beside the calculated row.
import type { Sex } from '../shared/types'
import { ageOn, egfrCkdEpi2021 } from './calc'

/** One input a formula needs: the test, and the unit the formula is written in. */
export interface DerivedInputSpec {
  testId: string
  unit: string
}

/** A formula written in one unit system. A definition may have several (mg/dL and mmol/L). */
export interface DerivedVariant {
  inputs: DerivedInputSpec[]
  unit: string // unit of the result
  decimals: number
  /** Returns the value, or a plain reason it cannot be calculated. Inputs in `inputs` order. */
  compute: (values: number[], ctx: DerivedContext) => number | { refused: string }
}

export interface DerivedContext {
  sex: Sex
  dateOfBirth: string
  collectedAt: string
  /** Fasting state of the collection when the report says it; null = not stated. */
  fasting: boolean | null
}

export interface DerivedDef {
  /** Catalogue test id of the result. */
  testId: string
  formula: string // plain words, shown under the calculated row
  source: string // published source
  /** Tried in order; the first whose inputs are all present is used. */
  variants: DerivedVariant[]
}

const refused = (reason: string) => ({ refused: reason })

export const EGFR_FORMULA = 'CKD-EPI 2021 from creatinine, age and sex (no race term)'
export const EGFR_SOURCE = 'Inker LA et al. N Engl J Med 2021;385:1737-49. doi:10.1056/NEJMoa2102953'

export const DERIVED: DerivedDef[] = [
  {
    testId: 'egfr',
    formula: EGFR_FORMULA,
    source: EGFR_SOURCE,
    variants: [
      {
        inputs: [{ testId: 'creatinine', unit: 'mg/dL' }],
        unit: 'mL/min/1.73 m²',
        decimals: 0,
        compute: ([scr], ctx) => {
          if (!(scr > 0)) return refused('Creatinine must be above zero.')
          const age = ageOn(ctx.dateOfBirth, ctx.collectedAt)
          if (age < 18) return refused('CKD-EPI 2021 is for adults (18 and over).')
          return egfrCkdEpi2021(scr, age, ctx.sex)
        }
      }
    ]
  },
  {
    testId: 'non-hdl',
    formula: 'Total cholesterol minus HDL cholesterol',
    source: 'NCEP ATP III, Circulation 2002;106:3143-421. doi:10.1161/circ.106.25.3143',
    variants: (['mg/dL', 'mmol/L'] as const).map((u) => ({
      inputs: [
        { testId: 'cholesterol-total', unit: u },
        { testId: 'hdl', unit: u }
      ],
      unit: u,
      decimals: u === 'mg/dL' ? 0 : 2,
      compute: ([tc, hdl]: number[]) => tc - hdl
    }))
  },
  {
    testId: 'ldl',
    formula: 'Friedewald: total cholesterol − HDL − triglycerides ÷ 5 (mg/dL) or ÷ 2.2 (mmol/L)',
    source: 'Friedewald WT, Levy RI, Fredrickson DS. Clin Chem 1972;18:499-502. doi:10.1093/clinchem/18.6.499',
    variants: (
      [
        ['mg/dL', 5, 400, 0],
        ['mmol/L', 2.2, 4.5, 2]
      ] as const
    ).map(([u, div, maxTg, dec]) => ({
      inputs: [
        { testId: 'cholesterol-total', unit: u },
        { testId: 'hdl', unit: u },
        { testId: 'triglycerides', unit: u }
      ],
      unit: u,
      decimals: dec,
      compute: ([tc, hdl, tg]: number[]) => {
        if (tg > maxTg) return refused(`Friedewald is not valid with triglycerides above ${maxTg} ${u}.`)
        return tc - hdl - tg / div
      }
    }))
  },
  {
    testId: 'tg-hdl-ratio',
    formula: 'Triglycerides ÷ HDL cholesterol, both in mg/dL',
    source: 'McLaughlin T et al. Ann Intern Med 2003;139:802-9. doi:10.7326/0003-4819-139-10-200311180-00007',
    variants: [
      {
        inputs: [
          { testId: 'triglycerides', unit: 'mg/dL' },
          { testId: 'hdl', unit: 'mg/dL' }
        ],
        unit: '{ratio}',
        decimals: 2,
        compute: ([tg, hdl]) => (hdl > 0 ? tg / hdl : refused('HDL must be above zero.'))
      }
    ]
  },
  {
    testId: 'homa-ir',
    formula: 'Fasting glucose (mmol/L) × fasting insulin (µU/mL) ÷ 22.5',
    source: 'Matthews DR et al. Diabetologia 1985;28:412-9. doi:10.1007/BF00280883',
    variants: [
      {
        inputs: [
          { testId: 'glucose-fasting', unit: 'mmol/L' },
          { testId: 'insulin-fasting', unit: 'u[IU]/mL' }
        ],
        unit: '1',
        decimals: 2,
        compute: ([glu, ins], ctx) => (ctx.fasting === false ? refused('HOMA-IR needs a fasting sample, and this report says it was not fasting.') : (glu * ins) / 22.5)
      }
    ]
  },
  {
    testId: 'ast-alt-ratio',
    formula: 'AST ÷ ALT (De Ritis ratio)',
    source: 'De Ritis F, Coltorti M, Giusti G. Clin Chim Acta 1957;2:70-4. doi:10.1016/0009-8981(57)90027-X',
    variants: [
      {
        inputs: [
          { testId: 'ast', unit: 'U/L' },
          { testId: 'alt', unit: 'U/L' }
        ],
        unit: '{ratio}',
        decimals: 2,
        compute: ([ast, alt]) => (alt > 0 ? ast / alt : refused('ALT must be above zero.'))
      }
    ]
  },
  {
    testId: 'transferrin-saturation',
    formula: 'Serum iron ÷ total iron-binding capacity × 100',
    source: 'Elsayed ME, Sharif MU, Stack AG. Adv Clin Chem 2016;75:71-97. doi:10.1016/bs.acc.2016.03.002',
    variants: (['ug/dL', 'umol/L'] as const).map((u) => ({
      inputs: [
        { testId: 'iron', unit: u },
        { testId: 'tibc', unit: u }
      ],
      unit: '%',
      decimals: 0,
      compute: ([fe, tibc]: number[]) => (tibc > 0 ? (fe / tibc) * 100 : refused('TIBC must be above zero.'))
    }))
  },
  {
    testId: 'calcium-corrected',
    // Payne's own formula (abstract, PubMed 4758544): adjusted calcium = calcium - albumin + 4.0, calcium in mg/100 ml,
    // albumin in g/100 ml. SI inputs are converted to these units by the verified rules; the result converts back
    // to mmol/L by the calcium rule, so both unit systems give the same answer.
    formula: 'Payne: calcium − albumin + 4.0 (calcium in mg/dL, albumin in g/dL)',
    source: 'Payne RB, Little AJ, Williams RB, Milner JR. Br Med J 1973;4:643-6. doi:10.1136/bmj.4.5893.643',
    variants: [
      {
        inputs: [
          { testId: 'calcium', unit: 'mg/dL' },
          { testId: 'albumin', unit: 'g/dL' }
        ],
        unit: 'mg/dL',
        decimals: 1,
        compute: ([ca, alb]) => ca - alb + 4.0
      }
    ]
  },
  {
    testId: 'anion-gap',
    formula: 'Sodium − (chloride + bicarbonate)',
    source: 'Kraut JA, Madias NE. Clin J Am Soc Nephrol 2007;2:162-74. doi:10.2215/CJN.03020906',
    variants: [
      {
        inputs: [
          { testId: 'sodium', unit: 'mmol/L' },
          { testId: 'chloride', unit: 'mmol/L' },
          { testId: 'bicarbonate', unit: 'mmol/L' }
        ],
        unit: 'mmol/L',
        decimals: 0,
        compute: ([na, cl, hco3]) => na - (cl + hco3)
      }
    ]
  }
]

/** A value a variant can read: an exact number in the unit asked for, or null when missing, bounded or not convertible. */
export type DerivedLookup = (testId: string, unit: string) => number | null

export type DerivedOutcome =
  | { testId: string; value: number; unit: string; decimals: number; variant: DerivedVariant; def: DerivedDef }
  | { testId: string; refused: string; def: DerivedDef }

/**
 * Calculates one definition for one collection. Null when no variant has all its inputs (nothing to say);
 * a refusal when inputs exist but the formula does not apply (e.g. triglycerides too high for Friedewald).
 * The value is rounded to the variant's decimals so the shown number and the stored number agree.
 */
export function calculateDerived(def: DerivedDef, lookup: DerivedLookup, ctx: DerivedContext): DerivedOutcome | null {
  for (const v of def.variants) {
    const values = v.inputs.map((i) => lookup(i.testId, i.unit))
    if (values.some((x) => x === null || !Number.isFinite(x))) continue
    const out = v.compute(values as number[], ctx)
    if (typeof out !== 'number') return { testId: def.testId, refused: out.refused, def }
    if (!Number.isFinite(out)) return { testId: def.testId, refused: 'The inputs give no finite value.', def }
    return { testId: def.testId, value: roundTo(out, v.decimals), unit: v.unit, decimals: v.decimals, variant: v, def }
  }
  return null
}

/** Half away from zero, so 2.5 -> 3 and -2.5 -> -3 (the laboratory convention), with float noise removed. */
export function roundTo(x: number, decimals: number): number {
  const f = Math.pow(10, decimals)
  const r = Math.sign(x) * Math.round(Math.abs(x) * f + 1e-9) / f
  return Object.is(r, -0) ? 0 : r
}
