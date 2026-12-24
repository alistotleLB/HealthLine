// History of one test across reports, in the display unit chosen for the profile (default: the test's own unit).
// Conversions come only from the verified rule table in src/core/units.ts; a result without a verified rule is
// left off the chart with the reason, never guessed. Only confirmed results on confirmed reports are used.
import { changeBetween, rangeStatus, robustTrend } from '../../core/calc'
import { intervalOf, intervalStatus } from '../../core/interval'
import { DERIVED } from '../../core/derived'
import { methodKey, methodsDiffer, specimenKey, specimensDiffer } from '../../core/method'
import { convertMeasure, convertRange, normaliseUnit, unitChoices } from '../../core/units'
import type { ChangeVerdictInfo, ConversionInfo, HistoryPointDetail, Measure, PersonalTarget, RangeStatus, RefRange, ResultInterval, TestCandidate, TestDef, TestHistoryView } from '../../shared/types'
import { calcUnit, CALC_PREFIX, derivedOf, isDerivedId, type DerivedResult } from './derived'
import { unusualOf, verdictInfo } from './insight'
import { changeVerdict, judgeUnit, type ChangeVerdict } from '../../core/variation'
import type { StoredResult, Store } from '../db/store'

/** Decimal places in the value as printed ("2.10" -> 2, "5,6" -> 1). Null when the text does not clearly match the value. */
export function printedDecimals(text: string, value: number): number | null {
  const m = /\d+(?:[.,](\d+))?/.exec(text ?? '')
  if (!m) return null
  const d = m[1]?.length ?? 0
  if (d === 3 && Math.abs(value) >= 1000) return 0 // "1,234" is a thousands separator, not three decimals
  return Number(m[0].replace(',', '.')) === value ? d : null
}

export function refOf(r: StoredResult): RefRange | null {
  if (r.refText === null && r.refLow === null && r.refHigh === null) return null
  return { text: r.refText ?? '', low: r.refLow, high: r.refHigh }
}

/** The value of a result left off the chart, beside its working unit: as printed, or as corrected when it was. */
function leftOutText(r: StoredResult, corrected: boolean): string {
  const m = corrected ? measureOf(r) : null
  return m ? `${m.comparator ?? ''}${m.value.toFixed(m.decimals ?? places(m.value))}` : r.reportedText
}

/** The working value as stored (corrections included), with the precision printed or typed. */
export function measureOf(r: StoredResult): Measure | null {
  if (r.value === null || !Number.isFinite(r.value)) return null
  return { value: r.value, comparator: r.comparator, unit: r.unit ?? '', decimals: r.valueDecimals ?? printedDecimals(r.reportedText, r.value) }
}

/**
 * High, Low or In range from the result as reported: its own value, unit and range, unrounded. Every screen uses this,
 * never the value and range after conversion, which are rounded for display: 101 mg/dL against 70 - 100 is high, yet
 * shown in mmol/L both round to 5.6.
 */
export function reportedStatus(r: StoredResult): RangeStatus {
  const m = measureOf(r)
  if (m) return rangeStatus(m.value, m.comparator, refOf(r))
  // A range of counts ("0 - 2" /HPF): both printed ends against the lab range.
  const iv = intervalOf(r)
  return iv ? intervalStatus(iv, refOf(r)).status : 'unknown'
}

/** A result printed as a range of counts, for display: its ends, unit and whether it crosses a range edge. */
export function resultInterval(r: StoredResult): ResultInterval | null {
  const iv = intervalOf(r)
  return iv ? { ...iv, unit: r.unit, partly: intervalStatus(iv, refOf(r)).partly } : null
}

const canon = (u: string | null | undefined): string => (u ? (normaliseUnit(u) ?? u.trim()) : '')

export type Displayed = { measure: Measure; ref: RefRange | null; conversion: ConversionInfo | null } | { error: string }

/** A result in a display unit. Same unit: as stored, no conversion. Otherwise only by a verified rule. */
export function toDisplay(r: StoredResult, displayUnit: string | null): Displayed {
  const m = measureOf(r)
  if (!m) return { error: 'The result is not a number.' }
  const ref = refOf(r)
  if (!displayUnit || canon(m.unit) === canon(displayUnit)) return { measure: m, ref, conversion: null }
  if (!r.testId) return { error: 'The test is not identified, so its unit cannot be converted.' }
  if (!m.unit) return { error: 'The report gives no unit for this result, so it cannot be converted.' }
  const conv = convertMeasure(r.testId, m, displayUnit)
  if ('error' in conv) return { error: conv.error }
  let outRef: RefRange | null = null
  if (ref) {
    const rr = convertRange(r.testId, ref, m.unit, displayUnit)
    outRef = 'error' in rr ? null : rr.ref
  }
  return { measure: conv.measure, ref: outRef, conversion: conv.conversion.ruleId === 'same-unit' ? null : conv.conversion }
}

/**
 * Stage 4: a result's exact value in a unit (same unit: as stored; otherwise the unrounded verified conversion), for
 * arithmetic only. Null when bounded, not a number, without a unit, or not convertible.
 */
export function exactValue(r: StoredResult, unit: string): number | null {
  const m = measureOf(r)
  if (!m || m.comparator !== null || !m.unit || !unit) return null
  if (canon(m.unit) === canon(unit)) return m.value
  if (!r.testId) return null
  const c = convertMeasure(r.testId, m, unit, { exact: true })
  return 'error' in c ? null : c.measure.value
}

/**
 * The percentage and usual-variation verdict of a change, from the results as reported: unrounded, and judged in the
 * test's one fixed unit, so the unit shown never changes them. Latest, History, Compare and the AI input all use this
 * (audit A15, A16). pct is null when an exact comparison is not possible; verdict when no published variation applies.
 */
export function exactChange(previous: StoredResult, current: StoredResult, unit: string): { pct: number | null; verdict: ChangeVerdict | null; judgedIn: string | null } {
  const a = exactValue(previous, unit)
  const b = exactValue(current, unit)
  if (a === null || b === null || !current.testId) return { pct: a === null || b === null ? null : changeBetween(b, a).pct, verdict: null, judgedIn: null }
  const ju = judgeUnit(current.testId, unit)
  const ja = exactValue(previous, ju)
  const jb = exactValue(current, ju)
  return { pct: changeBetween(b, a).pct, verdict: ja === null || jb === null ? null : changeVerdict(current.testId, ju, ja, jb), judgedIn: canon(ju) === canon(unit) ? null : ju }
}

/**
 * A change as the screens show it: the amount between the two values shown, the exact percentage, and the verdict in
 * words (testName null: a calculated value, which gets none). Null for results printed with < or >.
 */
export function shownChange(previous: { r: StoredResult; measure: Measure }, current: { r: StoredResult; measure: Measure }, testName: string | null): { change: { abs: number; pct: number | null } | null; verdict: ChangeVerdictInfo | null } {
  if (previous.measure.comparator !== null || current.measure.comparator !== null) return { change: null, verdict: null }
  const c = changeBetween(current.measure.value, previous.measure.value)
  const x = exactChange(previous.r, current.r, current.measure.unit)
  const abs = Number(c.abs.toFixed(Math.max(places(current.measure.value), places(previous.measure.value))))
  return {
    // Rounding for display can turn a tiny change around (5.56 as printed, then 100 mg/dL shown as 5.6): an amount that
    // goes against the exact change is no amount at all (audit A16).
    change: { abs: x.pct !== null && abs * x.pct < 0 ? 0 : abs, pct: x.pct ?? c.pct },
    verdict: testName !== null && x.verdict ? verdictInfo(testName, x.verdict, x.judgedIn) : null
  }
}

/**
 * Which results of one test (oldest first) can be compared: a known change of method or sample type starts a new
 * group; one that is not recorded never does. Every screen and the AI input group with this (audit A51).
 */
export function segmentsOf(results: { method?: string | null; specimen?: string | null }[]): number[] {
  let segment = 0
  let method: string | null = null
  let specimen: string | null = null
  return results.map((r) => {
    const changed = methodsDiffer(method, r.method)
    if (changed || specimensDiffer(specimen, r.specimen)) segment += 1
    // "Immunoassay" after "ECLIA" says less, not something else: the telling name is kept.
    if (methodKey(r.method) && (changed || method === null || methodKey(r.method) !== 'immunoassay')) method = r.method ?? null
    if (specimenKey(r.specimen)) specimen = r.specimen ?? null
    return segment
  })
}

/** The unit a test is shown in for a profile: the saved choice, else the test's default unit. */
export function displayUnitOf(store: Store, profileId: string, test: Pick<TestDef, 'id' | 'defaultUnit'>, saved?: Map<string, string>): string | null {
  const chosen = saved ? (saved.get(test.id) ?? null) : store.getDisplayUnit(profileId, test.id)
  return chosen ?? test.defaultUnit
}

export function buildTestHistory(store: Store, profileId: string, testId: string): TestHistoryView {
  if (typeof profileId !== 'string' || typeof testId !== 'string') throw new Error('Profile and test ids must be text.')
  const profile = store.getProfile(profileId)
  if (!profile) throw new Error('That profile does not exist.')
  // "calc:<testId>" is HealthLine's calculated series of that test (N-021), kept apart from lab-printed values.
  const calcOf = isDerivedId(testId) ? testId.slice(CALC_PREFIX.length) : null
  const test = store.getTest(calcOf ?? testId)
  if (!test) throw new Error('That test is not in the catalogue.')

  const derived = calcOf ? derivedOf(store, profile).filter((d) => d.testId === calcOf) : null
  const results = derived ?? store.confirmedResults(profileId, testId)
  const corrected = store.correctedResultIds(profileId)
  const units = [...new Set(results.filter((r) => r.value !== null && r.unit).map((r) => r.unit as string))]
  const displayUnit = calcOf
    ? calcUnit(store.getDisplayUnit(profileId, testId), derived ?? [])
    : (displayUnitOf(store, profileId, test) ?? units[units.length - 1] ?? null)
  const choices = unitChoices(test.id, [...(test.defaultUnit ? [test.defaultUnit] : []), ...units])

  const points: HistoryPointDetail[] = []
  const excluded: TestHistoryView['excluded'] = []
  for (const r of results) {
    const original = { text: r.reportedText, unit: r.review ? r.review.printedUnit : r.unit, refText: r.review ? r.review.printedRef : r.refText }
    const box = r.review?.box ?? (r.page && r.bbox ? { page: r.page, ...r.bbox } : null)
    const base = {
      resultId: r.id,
      reportId: r.reportId,
      collectedAt: r.collectedAt,
      labName: r.labName,
      original,
      corrected: corrected.has(r.id),
      note: r.note,
      sourceFileId: r.sourceFileId,
      box,
      specimen: r.specimen,
      method: r.method,
      fasting: r.fasting,
      ...('calculated' in r ? { inputIds: (r as DerivedResult).calculated.inputIds } : {})
    }
    if (r.value === null) {
      if (r.qualitative !== null) points.push({ ...base, measure: null, qualitative: r.qualitative, interval: resultInterval(r), ref: refOf(r), status: reportedStatus(r), conversion: null })
      else excluded.push({ resultId: r.id, collectedAt: r.collectedAt, text: r.reportedText, unit: r.unit, reason: 'The value could not be read as a number.' })
      continue
    }
    const shown = toDisplay(r, displayUnit)
    if ('error' in shown) {
      excluded.push({ resultId: r.id, collectedAt: r.collectedAt, text: leftOutText(r, corrected.has(r.id)), unit: r.unit, reason: shown.error })
      continue
    }
    points.push({
      ...base,
      measure: shown.measure,
      exact: exactValue(r, shown.measure.unit),
      ref: shown.ref,
      status: reportedStatus(r),
      conversion: shown.conversion
    })
  }

  const comparability = annotate(points, calcOf ? null : test.name, new Map(results.map((r) => [r.id, r])))
  const numeric = points.filter((p) => p.measure !== null)
  return {
    profile,
    test: { id: test.id, name: test.name, description: test.description, icon: test.icon, kind: test.kind, defaultUnit: test.defaultUnit, ...(test.own ? { own: true } : {}) },
    ...(test.own ? { mergeChoices: testChoices(store, false) } : {}),
    displayUnit,
    unitChoices: choices,
    points,
    excluded,
    rate: robustTrend(numeric.filter((p) => p.segment === lastSegment(numeric)).map((p) => ({ date: p.collectedAt, value: p.measure!.value, comparator: p.measure!.comparator }))),
    calculated: derived?.[0] ? { formula: derived[0].calculated.formula, source: derived[0].calculated.source } : derived ? calcInfo(calcOf!) : null,
    target: targetIn(store.getTarget(profileId, testId), test.id, displayUnit),
    comparability
  }
}

function calcInfo(testId: string): { formula: string; source: string } | null {
  const d = DERIVED.find((x) => x.testId === testId)
  return d ? { formula: d.formula, source: d.source } : null
}

function lastSegment(points: HistoryPointDetail[]): number | undefined {
  return points.length ? points[points.length - 1].segment : undefined
}


/**
 * Stage 4: joins points into segments (a known change of method or specimen starts a new one, so incompatible
 * measurements stay disconnected), then adds each point's change from the previous point of its segment, the
 * variation verdict and an unusual-value check against its segment. Returns plain comparability notes.
 */
function annotate(points: HistoryPointDetail[], verdictName: string | null, results: Map<string, StoredResult>): string[] {
  const numeric = points.filter((p) => p.measure !== null)
  const segments = segmentsOf(numeric)
  numeric.forEach((p, i) => (p.segment = segments[i]))
  for (const p of points) if (p.measure === null) p.segment = -1
  for (let i = 0; i < numeric.length; i++) {
    const p = numeric[i]
    const prev = i > 0 && numeric[i - 1].segment === p.segment ? numeric[i - 1] : null
    const same = numeric.filter((q) => q.segment === p.segment)
    p.unusual = unusualOf({ id: p.resultId, measure: p.measure }, same.map((q) => ({ id: q.resultId, measure: q.measure })))
    const c = prev ? shownChange({ r: results.get(prev.resultId)!, measure: prev.measure! }, { r: results.get(p.resultId)!, measure: p.measure! }, verdictName) : null
    p.change = c?.change ?? null
    p.verdict = c?.verdict ?? null
  }
  const notes: string[] = []
  if ((segments.at(-1) ?? 0) > 0) notes.push('Some results use a different method or sample type, so they are not joined to the line and the rate uses only the latest group.')
  return notes
}

function places(n: number): number {
  const s = String(n)
  const dot = s.indexOf('.')
  return s.includes('e') ? 6 : dot < 0 ? 0 : s.length - dot - 1
}

/** The stored target in the display unit when a verified rule converts it; otherwise in its own unit. */
function targetIn(t: PersonalTarget | null, testId: string, displayUnit: string | null): PersonalTarget | null {
  if (!t || !displayUnit || canon(t.unit) === canon(displayUnit)) return t
  const conv = (v: number | null): number | null | undefined => {
    if (v === null) return null
    const c = convertMeasure(testId, { value: v, comparator: null, unit: t.unit }, displayUnit)
    return 'error' in c ? undefined : c.measure.value
  }
  const low = conv(t.low)
  const high = conv(t.high)
  if (low === undefined || high === undefined) return t
  return { ...t, low, high, unit: displayUnit }
}

/**
 * The limits to store when at least one was left as shown: that one stays exactly as stored, and a changed one is worked
 * out in the same stored unit, with as many decimals as it takes to show again what was typed. Null: both changed, or
 * no rule converts back, so both are stored as typed.
 */
function keepUntouched(testId: string, stored: PersonalTarget, shown: PersonalTarget, typed: { low: number | null; high: number | null }): { low: number | null; high: number | null } | null {
  const limit = (k: 'low' | 'high'): number | null | undefined => {
    const v = typed[k]
    if (v === shown[k]) return stored[k]
    if (v === null || canon(shown.unit) === canon(stored.unit)) return v
    const back = convertMeasure(testId, { value: v, comparator: null, unit: shown.unit }, stored.unit, { exact: true })
    if ('error' in back) return undefined
    for (let d = 0; d <= 6; d++) {
      const x = Number(back.measure.value.toFixed(d))
      const again = convertMeasure(testId, { value: x, comparator: null, unit: stored.unit }, shown.unit)
      if (!('error' in again) && again.measure.value === v) return x
    }
    return back.measure.value
  }
  if ((['low', 'high'] as const).every((k) => typed[k] !== shown[k] || stored[k] === null)) return null
  const [low, high] = [limit('low'), limit('high')]
  if (low === undefined || high === undefined) return null
  // Both shown as the same number, but the typed one converts to just past the other (5.6 mmol/L is 101 mg/dL beside a kept
  // 100): it is that same limit, or the range would be saved the wrong way round (audit of 1.4.0, round 3).
  if (low !== null && high !== null && low > high) return typed.low === shown.low ? { low, high: low } : { low: high, high }
  return { low, high }
}

/** Stage 4: saves or clears the personal target range a doctor gave. */
export function setTarget(store: Store, profileId: unknown, testId: unknown, target: unknown): TestHistoryView {
  if (typeof profileId !== 'string' || typeof testId !== 'string') throw new Error('Profile and test ids must be text.')
  if (target === null) {
    store.setTarget(profileId, testId, null)
    return buildTestHistory(store, profileId, testId)
  }
  const t = target as { low?: unknown; high?: unknown; unit?: unknown; note?: unknown }
  const numOrNull = (v: unknown): number | null => {
    if (v === null || v === undefined) return null
    if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error('A target limit must be a number.')
    return v
  }
  const low = numOrNull(t.low)
  const high = numOrNull(t.high)
  if (low === null && high === null) throw new Error('Give a lower limit, an upper limit or both.')
  if (low !== null && high !== null && low > high) throw new Error('The lower limit must not be above the upper limit.')
  if (typeof t.unit !== 'string' || !t.unit.trim()) throw new Error('The target needs a unit.')
  const note = typeof t.note === 'string' && t.note.trim() ? t.note.trim().slice(0, 200) : null
  // The limits come back as shown, rounded in the display unit. One that was not changed stays as stored: editing the
  // note, or only the other limit, must not turn 100 mg/dL into 5.6 mmol/L and then 101 (audit A47).
  const stored = store.getTarget(profileId, testId)
  const shown = buildTestHistory(store, profileId, testId).target
  const inShown = stored && shown && canon(shown.unit) === canon(t.unit)
  const kept = inShown ? keepUntouched(testId, stored, shown, { low, high }) : null
  store.setTarget(profileId, testId, kept ? { ...kept, unit: stored!.unit, note } : { low, high, unit: t.unit.trim(), note })
  return buildTestHistory(store, profileId, testId)
}

/** Tests a row or an own test can be set to: catalogue tests by category and name, then (when asked) own tests. */
export function testChoices(store: Store, withOwn: boolean): (TestCandidate & { category: string })[] {
  const all = store.listTests().filter((t) => withOwn || !t.own)
  const sorted = [...all.filter((t) => !t.own).sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name)), ...all.filter((t) => t.own)]
  return sorted.map((t) => ({ testId: t.id, name: t.name, category: t.own ? 'Your own tests' : t.category }))
}

/** N-020: an own test is a known test. Returns the known test's history. */
export function mergeOwnTest(store: Store, profileId: string, ownTestId: string, intoTestId: string): TestHistoryView {
  const own = store.getTest(ownTestId)
  if (!own?.own) throw new Error('That test is not one of your own tests.')
  const into = store.getTest(intoTestId)
  if (!into || into.own) throw new Error('Choose a test from the list.')
  store.mergeOwnTest(ownTestId, intoTestId, profileId)
  return buildTestHistory(store, profileId, intoTestId)
}

/** null = the test's default unit. The unit must be one the profile's results can all be shown in. */
export function setDisplayUnit(store: Store, profileId: unknown, testId: unknown, unit: unknown): void {
  if (typeof profileId !== 'string' || typeof testId !== 'string') throw new Error('Profile and test ids must be text.')
  if (unit !== null && typeof unit !== 'string') throw new Error('The unit must be text or nothing.')
  const profile = store.getProfile(profileId)
  if (!profile) throw new Error('That profile does not exist.')
  // "calc:<testId>": the choice is stored under the calculated key, checked against the base test's verified units
  // and the calculated series' own unit.
  const calcOf = isDerivedId(testId) ? testId.slice(CALC_PREFIX.length) : null
  const test = store.getTest(calcOf ?? testId)
  if (!test) throw new Error('That test is not in the catalogue.')
  if (unit === null) return store.setDisplayUnit(profileId, testId, null)
  const derived = calcOf ? derivedOf(store, profile).filter((d) => d.testId === calcOf) : null
  const results = derived ?? store.confirmedResults(profileId, testId)
  const units = [...new Set(results.filter((r) => r.value !== null && r.unit).map((r) => r.unit as string))]
  const choices = unitChoices(test.id, [...(test.defaultUnit ? [test.defaultUnit] : []), ...units])
  const wanted = normaliseUnit(unit) ?? unit
  const match = choices.find((c) => canon(c) === canon(wanted))
  if (!match) throw new Error(`${test.name} cannot be shown in ${unit} by a verified rule.`)
  // A calculated series shown in its formula's own unit needs no stored choice (and keeps that unit's spelling).
  const own = derived ? calcUnit(null, derived) : null
  if (own && canon(own) === canon(match)) return store.setDisplayUnit(profileId, testId, null)
  store.setDisplayUnit(profileId, testId, match)
}
