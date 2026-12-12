// History of one test across reports, in the display unit chosen for the profile (default: the test's own unit).
// Conversions come only from the verified rule table in src/core/units.ts; a result without a verified rule is
// left off the chart with the reason, never guessed. Only confirmed results on confirmed reports are used.
import { rangeStatus, robustTrend } from '../../core/calc'
import { convertMeasure, convertRange, normaliseUnit, unitChoices } from '../../core/units'
import type { ConversionInfo, HistoryPointDetail, Measure, RefRange, TestCandidate, TestDef, TestHistoryView } from '../../shared/types'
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

/** The working value as stored (corrections included), with the precision printed or typed. */
export function measureOf(r: StoredResult): Measure | null {
  if (r.value === null || !Number.isFinite(r.value)) return null
  return { value: r.value, comparator: r.comparator, unit: r.unit ?? '', decimals: r.valueDecimals ?? printedDecimals(r.reportedText, r.value) }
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

/** The unit a test is shown in for a profile: the saved choice, else the test's default unit. */
export function displayUnitOf(store: Store, profileId: string, test: Pick<TestDef, 'id' | 'defaultUnit'>, saved?: Map<string, string>): string | null {
  const chosen = saved ? (saved.get(test.id) ?? null) : store.getDisplayUnit(profileId, test.id)
  return chosen ?? test.defaultUnit
}

export function buildTestHistory(store: Store, profileId: string, testId: string): TestHistoryView {
  if (typeof profileId !== 'string' || typeof testId !== 'string') throw new Error('Profile and test ids must be text.')
  const profile = store.getProfile(profileId)
  if (!profile) throw new Error('That profile does not exist.')
  const test = store.getTest(testId)
  if (!test) throw new Error('That test is not in the catalogue.')

  const results = store.confirmedResults(profileId, testId)
  const corrected = store.correctedResultIds(profileId)
  const units = [...new Set(results.filter((r) => r.value !== null && r.unit).map((r) => r.unit as string))]
  const displayUnit = displayUnitOf(store, profileId, test) ?? units[units.length - 1] ?? null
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
      box
    }
    if (r.value === null) {
      if (r.qualitative !== null) points.push({ ...base, measure: null, ref: refOf(r), status: 'unknown', conversion: null })
      else excluded.push({ resultId: r.id, collectedAt: r.collectedAt, text: r.reportedText, unit: r.unit, reason: 'The value could not be read as a number.' })
      continue
    }
    const shown = toDisplay(r, displayUnit)
    if ('error' in shown) {
      excluded.push({ resultId: r.id, collectedAt: r.collectedAt, text: r.reportedText, unit: r.unit, reason: shown.error })
      continue
    }
    points.push({
      ...base,
      measure: shown.measure,
      ref: shown.ref,
      status: rangeStatus(shown.measure.value, shown.measure.comparator, shown.ref),
      conversion: shown.conversion
    })
  }

  const numeric = points.filter((p) => p.measure !== null)
  return {
    profile,
    test: { id: test.id, name: test.name, description: test.description, icon: test.icon, kind: test.kind, defaultUnit: test.defaultUnit, ...(test.own ? { own: true } : {}) },
    ...(test.own ? { mergeChoices: testChoices(store, false) } : {}),
    displayUnit,
    unitChoices: choices,
    points,
    excluded,
    rate: robustTrend(numeric.map((p) => ({ date: p.collectedAt, value: p.measure!.value, comparator: p.measure!.comparator })))
  }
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
  if (!store.getProfile(profileId)) throw new Error('That profile does not exist.')
  const test = store.getTest(testId)
  if (!test) throw new Error('That test is not in the catalogue.')
  if (unit === null) return store.setDisplayUnit(profileId, testId, null)
  const results = store.confirmedResults(profileId, testId)
  const units = [...new Set(results.filter((r) => r.value !== null && r.unit).map((r) => r.unit as string))]
  const choices = unitChoices(test.id, [...(test.defaultUnit ? [test.defaultUnit] : []), ...units])
  const wanted = normaliseUnit(unit) ?? unit
  const match = choices.find((c) => canon(c) === canon(wanted))
  if (!match) throw new Error(`${test.name} cannot be shown in ${unit} by a verified rule.`)
  store.setDisplayUnit(profileId, testId, match)
}
