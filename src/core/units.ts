// Unit spelling and conversion. Pure functions; the rule table lives in conversion-rules.ts.
// Canonical spellings are UCUM-compatible (e.g. "umol/L", "10*3/uL", "m[IU]/L"), matching the catalogue's defaultUnit.
import type { ConversionInfo, Measure, RefRange } from '../shared/types'
import {
  EQUATION_RULES,
  MOLAR_MASS_RULES,
  SCALE_RULES,
  type Dimension,
  type EquationRule,
  type MolarMassRule
} from './conversion-rules'

// ---------------------------------------------------------------------------
// Spelling
// ---------------------------------------------------------------------------

const SUPERSCRIPT: Record<string, string> = { '⁰': '0', '¹': '1', '²': '2', '³': '3', '⁴': '4', '⁵': '5', '⁶': '6', '⁷': '7', '⁸': '8', '⁹': '9' }

const VOLUME: Record<string, string> = { l: 'L', dl: 'dL', ml: 'mL', ul: 'uL' }

/** Fixed spellings (keys already lower-cased, spaces removed, micro signs as "u"). */
const FIXED: Record<string, string> = {
  '%': '%',
  percent: '%',
  pourcent: '%',
  'mmol/mol': 'mmol/mol',
  fl: 'fL',
  pg: 'pg',
  s: 's',
  sec: 's',
  secs: 's',
  seconds: 's',
  secondes: 's',
  'mm/h': 'mm/h',
  'mm/hr': 'mm/h',
  'mm/1h': 'mm/h',
  'mm/1sthr': 'mm/h',
  'mm/1èreheure': 'mm/h',
  'mg/g': 'mg/g',
  'mg/gcreat': 'mg/g',
  'mg/gcreatinine': 'mg/g',
  'mg/mmol': 'mg/mmol',
  'ml/min/1.73m2': 'mL/min/{1.73_m2}',
  'ml/min/1,73m2': 'mL/min/{1.73_m2}',
  'ml/min/{1.73_m2}': 'mL/min/{1.73_m2}',
  inr: '{INR}',
  '{inr}': '{INR}',
  ph: '[pH]',
  '[ph]': '[pH]',
  'meq/l': 'meq/L',
  'k/ul': '10*3/uL',
  'k/mm3': '10*3/uL',
  'thou/ul': '10*3/uL',
  'm/ul': '10*6/uL',
  'mil/ul': '10*6/uL',
  '/ul': '/uL',
  '/mm3': '/uL',
  'cells/ul': '/uL',
  'mg%': 'mg/dL',
  'g%': 'g/dL',
  'mg/100ml': 'mg/dL',
  'g/100ml': 'g/dL',
  'ug%': 'ug/dL',
  'ug/100ml': 'ug/dL'
}

/**
 * The canonical (UCUM-compatible) spelling of a printed unit, or null when it is not recognised.
 * normaliseUnit("mg/dl") = "mg/dL", normaliseUnit("µmol/L") = "umol/L", normaliseUnit("K/uL") = "10*3/uL".
 */
export function normaliseUnit(printed: string): string | null {
  if (typeof printed !== 'string') return null
  let s = printed.trim()
  if (!s) return null
  s = s.replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹]/g, (c) => SUPERSCRIPT[c])
  s = s.replace(/\s+/g, '')
  // Labels some labs append to HbA1c units.
  s = s.replace(/\((?:ngsp|dcct|ifcc)\)$/i, '').replace(/(?:ngsp|dcct|ifcc)$/i, '').replace(/hb$/i, '')
  // Case matters for G/L (giga per litre, a cell count) and T/L (tera) versus g/L (grams per litre).
  if (s === 'G/L' || s === 'Giga/L') return '10*9/L'
  if (s === 'T/L' || s === 'Tera/L') return '10*12/L'
  s = s.replace(/[µμ]/g, 'u').replace(/^mcg/i, 'ug').replace(/^mc(mol|iu|ui)/i, 'u$1')
  const k = s.toLowerCase()
  if (k in FIXED) return FIXED[k]

  // Powers of ten per volume: 10^3/uL, 10*3/uL, x10^9/L, ×10E9/L, 10^3/mm3.
  const pow = /^(?:[x×*])?10(?:\^|\*|e|\*\*)?(\d{1,2})\/(ul|l|mm3)$/.exec(k)
  if (pow) {
    const n = Number(pow[1])
    if (pow[2] === 'l') return `10*${n}/L`
    return `10*${n}/uL` // mm3 = uL
  }
  // Mass and molar concentrations.
  const mass = /^(g|mg|ug|ng|pg)\/(l|dl|ml)$/.exec(k)
  if (mass) return `${mass[1]}/${VOLUME[mass[2]]}`
  const molar = /^(mol|mmol|umol|nmol|pmol)\/(l|dl|ml)$/.exec(k)
  if (molar) return `${molar[1]}/${VOLUME[molar[2]]}`
  // International units: IU/L, UI/L (French), mIU/L, mUI/mL, µIU/mL, [IU]/L.
  const iu = /^(m|u)?(?:\[iu\]|iu|ui)\/(l|ml)$/.exec(k)
  if (iu) return `${iu[1] ?? ''}[IU]/${VOLUME[iu[2]]}`
  // Enzyme units: U/L, kU/L, U/mL.
  const enz = /^(k)?u\/(l|ml)$/.exec(k)
  if (enz) return `${enz[1] ?? ''}U/${VOLUME[enz[2]]}`
  return null
}

// ---------------------------------------------------------------------------
// What a canonical unit means
// ---------------------------------------------------------------------------

interface UnitInfo {
  dimension: Dimension
  /** Multiply a value in this unit by scale to get the dimension's base (g/L, mol/L, per L, [IU]/L, U/L). */
  scale: number
}

const PREFIX: Record<string, number> = { '': 1, k: 1e3, m: 1e-3, u: 1e-6, n: 1e-9, p: 1e-12 }
const VOL_L: Record<string, number> = { L: 1, dL: 1e-1, mL: 1e-3, uL: 1e-6 }

function unitInfo(unit: string): UnitInfo | null {
  let m = /^(g|mg|ug|ng|pg)\/(L|dL|mL)$/.exec(unit)
  if (m) return { dimension: 'mass', scale: PREFIX[m[1].slice(0, -1)] / VOL_L[m[2]] }
  m = /^(mol|mmol|umol|nmol|pmol)\/(L|dL|mL)$/.exec(unit)
  if (m) return { dimension: 'molar', scale: PREFIX[m[1].slice(0, -3)] / VOL_L[m[2]] }
  m = /^10\*(\d+)\/(L|uL)$/.exec(unit)
  if (m) return { dimension: 'count', scale: 10 ** Number(m[1]) / VOL_L[m[2]] }
  if (unit === '/uL') return { dimension: 'count', scale: 1 / VOL_L.uL }
  m = /^(m|u)?\[IU\]\/(L|mL)$/.exec(unit)
  if (m) return { dimension: 'iu', scale: PREFIX[m[1] ?? ''] / VOL_L[m[2]] }
  m = /^(k)?U\/(L|mL)$/.exec(unit)
  if (m) return { dimension: 'enzyme', scale: PREFIX[m[1] ?? ''] / VOL_L[m[2]] }
  return null
}

/** Display partners for plain scaling, offered as choices even without an analyte rule. */
const SCALE_PARTNERS: Record<string, string[]> = {
  '10*3/uL': ['10*9/L'],
  '10*9/L': ['10*3/uL'],
  '10*6/uL': ['10*12/L'],
  '10*12/L': ['10*6/uL'],
  'ng/mL': ['ug/L'],
  'ug/L': ['ng/mL'],
  'g/dL': ['g/L'],
  'g/L': ['g/dL'],
  'pg/mL': ['ng/L'],
  'ng/L': ['pg/mL'],
  'm[IU]/L': ['u[IU]/mL'],
  'u[IU]/mL': ['m[IU]/L'],
  'm[IU]/mL': ['[IU]/L'],
  '[IU]/L': ['m[IU]/mL']
}

function molarRule(testId: string): MolarMassRule | null {
  return MOLAR_MASS_RULES.find((r) => r.testIds.includes(testId)) ?? null
}

function equationRule(testId: string, from: string, to: string): EquationRule | null {
  return EQUATION_RULES.find((r) => r.testIds.includes(testId) && r.from === from && r.to === to) ?? null
}

// ---------------------------------------------------------------------------
// Routes and precision
// ---------------------------------------------------------------------------

type Route =
  | { kind: 'same' }
  | { kind: 'factor'; factor: number; ruleId: string; ruleVersion: number; source: string; maxDecimals: number | null }
  | { kind: 'equation'; rule: EquationRule }

const NOT_RECOGNISED = (u: string): string => `The unit "${u}" is not one HealthLine recognises.`

function findRoute(testId: string, fromPrinted: string, toPrinted: string): { route: Route; from: string; to: string } | { error: string } {
  const from = normaliseUnit(fromPrinted)
  if (!from) return { error: NOT_RECOGNISED(fromPrinted) }
  const to = normaliseUnit(toPrinted)
  if (!to) return { error: NOT_RECOGNISED(toPrinted) }
  if (from === to) return { route: { kind: 'same' }, from, to }

  const eq = equationRule(testId, from, to)
  if (eq) return { route: { kind: 'equation', rule: eq }, from, to }

  const a = unitInfo(from)
  const b = unitInfo(to)
  if (a && b && a.dimension === b.dimension) {
    const rule = SCALE_RULES.find((r) => r.dimension === a.dimension)!
    const mr = molarRule(testId)
    return {
      route: { kind: 'factor', factor: a.scale / b.scale, ruleId: rule.id, ruleVersion: rule.version, source: rule.source, maxDecimals: mr?.maxDecimals[to] ?? null },
      from,
      to
    }
  }
  if (a && b && ((a.dimension === 'mass' && b.dimension === 'molar') || (a.dimension === 'molar' && b.dimension === 'mass'))) {
    const mr = molarRule(testId)
    if (!mr) {
      return { error: `There is no verified rule to convert this test between ${from} and ${to}: it needs the substance's molar mass, which HealthLine does not have for this test.` }
    }
    const factor = a.dimension === 'mass' ? a.scale / mr.molarMass / b.scale : (a.scale * mr.molarMass) / b.scale
    return {
      route: { kind: 'factor', factor, ruleId: mr.id, ruleVersion: mr.version, source: mr.source, maxDecimals: mr.maxDecimals[to] ?? null },
      from,
      to
    }
  }
  return { error: `There is no verified rule to convert this test from ${from} to ${to}.` }
}

function decimalsOfNumber(v: number): number {
  if (!Number.isFinite(v)) return 0
  const s = String(Math.abs(v))
  if (s.includes('e')) {
    const [mant, exp] = s.split('e')
    const d = (mant.split('.')[1] ?? '').length - Number(exp)
    return Math.max(0, d)
  }
  return (s.split('.')[1] ?? '').length
}

function magnitude(v: number): number {
  return v === 0 ? 0 : Math.floor(Math.log10(Math.abs(v)))
}

/** Significant figures carried by a printed number with this many decimals ("200" = 3, "1.0" = 2, "0.05" = 1). */
function sigFigs(v: number, decimals: number): number {
  if (v === 0) return Math.max(1, decimals)
  return Math.max(1, magnitude(v) + 1 + decimals)
}

function roundTo(v: number, decimals: number): number {
  const r = Number(v.toFixed(decimals))
  return Object.is(r, -0) ? 0 : r
}

function isPowerOfTen(f: number): number | null {
  const l = Math.log10(f)
  const r = Math.round(l)
  return Math.abs(l - r) < 1e-9 ? r : null
}

/**
 * Convert one number along a route, choosing sensible output decimals:
 * - exact powers of ten (g/L <-> mg/dL) just move the decimal point, keeping the printed significant figures;
 * - other factors keep the printed significant figures, at least 3, capped at the decimals labs print for that unit
 *   (so 90 mg/dL -> 5.0 mmol/L, 1.0 mg/dL -> 88.4 umol/L);
 * - equations (HbA1c) round to the unit's fixed decimals.
 */
function applyRoute(route: Route, v: number, decimals: number, to: string): { value: number; decimals: number } {
  if (route.kind === 'same') return { value: v, decimals }
  if (route.kind === 'equation') {
    const d = route.rule.decimals[to] ?? 1
    return { value: roundTo(route.rule.slope * v + route.rule.intercept, d), decimals: d }
  }
  const raw = v * route.factor
  const p10 = isPowerOfTen(route.factor)
  let d: number
  if (p10 !== null) {
    d = Math.max(0, decimals - p10)
    // A whole number's trailing zeros are not counted as significant (keeping at least 2 figures):
    // 6800 /uL -> 6.8 x10^3/uL, not 6.800, which a decimal-comma reader would take for 6800.
    if (decimals === 0 && p10 < 0 && Number.isInteger(v) && v !== 0) {
      let tz = 0
      for (let x = Math.abs(v); x % 10 === 0; x /= 10) tz++
      const sf = Math.max(2, magnitude(v) + 1 - tz)
      d = Math.min(d, Math.max(0, sf - (magnitude(raw) + 1)))
    }
  } else {
    const sf = Math.max(sigFigs(v, decimals), 3)
    d = Math.max(0, sf - (magnitude(raw) + 1))
    if (route.maxDecimals !== null) d = Math.min(d, route.maxDecimals)
  }
  return { value: roundTo(raw, d), decimals: d }
}

function info(route: Route, from: string, to: string): ConversionInfo {
  if (route.kind === 'same') return { from, to, ruleId: 'same-unit', ruleVersion: 1, factor: 1, source: 'No conversion: same unit.' }
  if (route.kind === 'equation') {
    // factor carries the slope; the full equation, intercept included, is in source.
    const r = route.rule
    return { from, to, ruleId: r.id, ruleVersion: r.version, factor: r.slope, source: r.source }
  }
  return { from, to, ruleId: route.ruleId, ruleVersion: route.ruleVersion, factor: route.factor, source: route.source }
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export type ConvertResult = { measure: Measure; conversion: ConversionInfo } | { error: string }

/**
 * Convert a measured value to another unit by a verified rule. Keeps comparators (<0.01 stays bounded).
 * conversion.ruleId is "same-unit" (factor 1) when no conversion was needed. error is one plain sentence.
 */
export function convertMeasure(testId: string, m: Measure, toUnit: string): ConvertResult {
  if (!Number.isFinite(m.value)) return { error: 'The value is not a number, so it cannot be converted.' }
  const r = findRoute(testId, m.unit, toUnit)
  if ('error' in r) return r
  const decimals = m.decimals ?? decimalsOfNumber(m.value)
  const out = applyRoute(r.route, m.value, decimals, r.to)
  return {
    measure: { value: out.value, comparator: m.comparator, unit: r.to, decimals: out.decimals },
    conversion: info(r.route, r.from, r.to)
  }
}

export type ConvertRangeResult = { ref: RefRange; conversion: ConversionInfo } | { error: string }

const NUM_TOKEN = /\d+(?:[.,]\d+)?/g

/** Decimals as printed for a bound, read from the range text when the number appears there. */
function printedDecimals(text: string, bound: number, index: number): number {
  const tokens = text.match(NUM_TOKEN) ?? []
  const pick = (t: string | undefined): number | null => {
    if (!t) return null
    const n = Number(t.replace(',', '.'))
    return Math.abs(n - bound) < 1e-9 ? (t.split(/[.,]/)[1] ?? '').length : null
  }
  return pick(tokens[index]) ?? tokens.map((t) => pick(t)).find((d) => d !== null) ?? decimalsOfNumber(bound)
}

function opBelow(text: string): string {
  const s = text.trim().toLowerCase()
  return /^(<=|=<|≤|⩽|up\s*to)/.test(s) || /ou\s+égal/.test(s) ? '≤' : '<'
}

function opAbove(text: string): string {
  const s = text.trim().toLowerCase()
  return /^(>=|=>|≥|⩾)/.test(s) || /ou\s+égal/.test(s) ? '≥' : '>'
}

/**
 * Convert a reference range. Open ends stay open; the text is rebuilt in the new unit
 * ("70 - 100" -> "3.9 - 5.6", "< 200" -> "< 5.17", "≤ 5.7" keeps "≤"), so strictness reads the same afterwards.
 */
export function convertRange(testId: string, ref: RefRange, fromUnit: string, toUnit: string): ConvertRangeResult {
  const r = findRoute(testId, fromUnit, toUnit)
  if ('error' in r) return r
  const conversion = info(r.route, r.from, r.to)
  if (r.route.kind === 'same') return { ref: { ...ref }, conversion }
  const text = ref.text ?? ''
  const conv = (v: number | null, idx: number): { value: number; decimals: number } | null =>
    v === null || !Number.isFinite(v) ? null : applyRoute(r.route, v, printedDecimals(text, v, idx), r.to)
  let lo = conv(ref.low, 0)
  let hi = conv(ref.high, ref.low === null ? 0 : 1)
  // A power-of-ten move only dropped trailing zeros: show both ends with the same decimals ("4.0 - 11.0").
  if (lo && hi && lo.decimals !== hi.decimals && r.route.kind === 'factor' && isPowerOfTen(r.route.factor) !== null) {
    const d = Math.max(lo.decimals, hi.decimals)
    lo = { value: roundTo(ref.low! * r.route.factor, d), decimals: d }
    hi = { value: roundTo(ref.high! * r.route.factor, d), decimals: d }
  }
  const fmt = (x: { value: number; decimals: number }): string => x.value.toFixed(x.decimals)
  let newText: string
  if (lo && hi) newText = `${fmt(lo)} - ${fmt(hi)}`
  else if (hi) newText = `${opBelow(text)} ${fmt(hi)}`
  else if (lo) newText = `${opAbove(text)} ${fmt(lo)}`
  else newText = text
  return { ref: { text: newText, low: lo ? lo.value : null, high: hi ? hi.value : null }, conversion }
}

/**
 * Units that every given result can be shown in by verified rules: the results' own units, the analyte's usual units
 * and plain-scaling partners (10*3/uL <-> 10*9/L, ng/mL <-> ug/L). Canonical spellings, usual units first.
 * Empty when any given unit is unrecognised or the results share no reachable unit.
 */
export function unitChoices(testId: string, fromUnits: string[]): string[] {
  const from: string[] = []
  for (const u of fromUnits) {
    const n = normaliseUnit(u)
    if (!n) return []
    if (!from.includes(n)) from.push(n)
  }
  if (from.length === 0) return []
  const candidates: string[] = []
  const add = (u: string): void => {
    if (!candidates.includes(u)) candidates.push(u)
  }
  molarRule(testId)?.units.forEach(add)
  EQUATION_RULES.filter((r) => r.testIds.includes(testId)).forEach((r) => r.units.forEach(add))
  const hasAnalyteUnits = candidates.length > 0
  from.forEach(add)
  // Partners (g/dL <-> g/L...) only for tests without usual units of their own, so glucose is not offered in g/dL.
  if (!hasAnalyteUnits) from.forEach((u) => (SCALE_PARTNERS[u] ?? []).forEach(add))
  return candidates.filter((to) => from.every((f) => !('error' in findRoute(testId, f, to))))
}
