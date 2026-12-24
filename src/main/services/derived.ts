// Calculated values for every confirmed collection of a profile, as result-shaped records so Latest, history,
// comparison and All results can treat them like lab results. Ali, N-021: a lab-printed value of the same test
// (eGFR 88) and HealthLine's own calculation (91) are both kept; calculated records have their own series.
import { DERIVED, calculateDerived, type DerivedContext } from '../../core/derived'
import { methodKey, specimenKey } from '../../core/method'
import { possibleTests } from '../../core/review-rules'
import { sampleKindOf } from '../../core/sample'
import { normaliseUnit } from '../../core/units'
import type { Profile } from '../../shared/types'
import type { ConfirmedResult, Store } from '../db/store'
import { exactValue } from './history'

export const CALC_PREFIX = 'calc:'

/** A calculated record: shaped like a confirmed result, plus how it was worked out. */
export interface DerivedResult extends ConfirmedResult {
  calculated: { formula: string; source: string; inputIds: string[] }
}

const canon = (u: string): string => normaliseUnit(u) ?? u.trim()

/** "calc:<testId>:<reportId>" */
export function derivedId(testId: string, reportId: string): string {
  return `${CALC_PREFIX}${testId}:${reportId}`
}
export function isDerivedId(id: string): boolean {
  return id.startsWith(CALC_PREFIX)
}

/**
 * Calculated records for all confirmed results of one profile. Inputs come from one report (one collection);
 * a test printed twice on the same report is ambiguous and blocks the calculations that need it, also while the
 * second one still waits to be checked (`waiting`, audit A55). Services call derivedOf, which looks that up.
 */
export function deriveAll(all: ConfirmedResult[], profile: Profile, waiting: Map<string, Set<string>> = new Map()): DerivedResult[] {
  const byReport = new Map<string, ConfirmedResult[]>()
  for (const r of all) {
    // Qualitative results count too: a test printed twice (even once as text) is ambiguous and blocks its use.
    if (!r.testId) continue
    const list = byReport.get(r.reportId) ?? []
    list.push(r)
    byReport.set(r.reportId, list)
  }
  const out: DerivedResult[] = []
  for (const [reportId, results] of byReport) {
    const byTest = new Map<string, ConfirmedResult[]>()
    for (const r of results) byTest.set(r.testId!, [...(byTest.get(r.testId!) ?? []), r])
    const first = results[0]
    const ctx: DerivedContext = {
      sex: profile.sex,
      dateOfBirth: profile.dateOfBirth,
      collectedAt: first.collectedAt,
      fasting: results.find((r) => r.fasting !== null)?.fasting ?? null
    }
    for (const def of DERIVED) {
      const used: string[] = []
      const lookup = (testId: string, unit: string): number | null => {
        const rs = byTest.get(testId)
        if (!rs || rs.length !== 1 || waiting.get(reportId)?.has(testId)) return null
        // Unrounded conversion: rounding an input first would change the result (HOMA-IR 3.73 instead of 3.70).
        // Every input is a blood test: one printed for another sample was matched wrongly (audit A26).
        const sample = sampleKindOf(rs[0].specimen)
        const v = sample !== null && sample !== 'blood' ? null : exactValue(rs[0], unit)
        if (v === null) return null
        used.push(rs[0].id)
        return v
      }
      // The variant written in the units the lab printed comes first, so its own limits apply (Friedewald's
      // 4.5 mmol/L cut-off is checked in mmol/L, not after converting to mg/dL).
      const native = (v: (typeof def.variants)[number]) =>
        v.inputs.filter((i) => {
          const r = byTest.get(i.testId)?.[0]
          return r?.unit ? canon(r.unit) === canon(i.unit) : false
        }).length
      const variants = [...def.variants].sort((x, y) => native(y) - native(x))
      // Variants are tried in order; keep only the ids of the variant that produced the outcome.
      let outcome = null
      for (const v of variants) {
        used.length = 0
        outcome = calculateDerived({ ...def, variants: [v] }, lookup, ctx)
        if (outcome) break
      }
      if (!outcome || !('value' in outcome)) continue
      const inputs = [...used]
      // Input methods and samples travel with the value, so a change of either in an input breaks the calculated series
      // too (audit A26).
      const samples = new Map(inputs.map((id) => results.find((r) => r.id === id)?.specimen ?? null).flatMap((s) => (specimenKey(s) ? [[specimenKey(s), s] as const] : [])))
      const methods = [...new Set(inputs.map((id) => methodKey(results.find((r) => r.id === id)?.method) ?? '').filter(Boolean))]
      out.push({
        ...first,
        id: derivedId(def.testId, reportId),
        testId: def.testId,
        position: Math.max(...inputs.map((id) => results.find((r) => r.id === id)?.position ?? 0)) + 0.5,
        reportedName: `${def.testId} (calculated)`,
        reportedText: outcome.value.toFixed(outcome.decimals),
        value: outcome.value,
        comparator: null,
        unit: outcome.unit,
        refText: null,
        refLow: null,
        refHigh: null,
        labFlag: null,
        qualitative: null,
        specimen: samples.size ? [...samples.values()].join(' + ') : null,
        method: methods.length ? methods.join(' + ') : null,
        page: null,
        bbox: null,
        note: null,
        review: null,
        valueDecimals: outcome.decimals,
        calculated: { formula: def.formula, source: def.source, inputIds: inputs }
      })
    }
  }
  return out
}

/**
 * Tests with a row still to be checked, per confirmed report. A row whose test is not settled, also one the AI only
 * suggested a test for, counts for every test it may be (audit A55). Rows answered "leave out the new one" do not count.
 */
function waitingTests(store: Store, profileId: string): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>()
  for (const rep of store.listReportsWithWaitingRows(profileId)) {
    const answers = store.duplicateAnswers(rep.id)
    const rows = store.listReportResults(rep.id).filter((r) => r.status === 'pending' && answers.get(r.id)?.answer !== 'skip_new')
    out.set(rep.id, new Set(rows.flatMap(possibleTests)))
  }
  return out
}

/** The calculated records every screen, the visit report and the AI input use. */
export function derivedOf(store: Store, profile: Profile, all: ConfirmedResult[] = store.confirmedResults(profile.id)): DerivedResult[] {
  return deriveAll(all, profile, waitingTests(store, profile.id))
}

/** The unit a calculated series is shown in everywhere: the saved choice, else the unit of its newest record (a formula
 *  answers in the units its report printed, so records can differ; audit A53). `series` is oldest first. */
export function calcUnit(saved: string | null | undefined, series: Pick<DerivedResult, 'unit'>[]): string | null {
  return saved ?? series[series.length - 1]?.unit ?? null
}
