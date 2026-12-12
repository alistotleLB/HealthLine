// Calculated values for every confirmed collection of a profile, as result-shaped records so Latest, history,
// comparison and All results can treat them like lab results. Ali, N-021: a lab-printed value of the same test
// (eGFR 88) and HealthLine's own calculation (91) are both kept; calculated records have their own series.
import { DERIVED, calculateDerived, type DerivedContext } from '../../core/derived'
import { normaliseUnit } from '../../core/units'
import type { Profile } from '../../shared/types'
import type { ConfirmedResult } from '../db/store'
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
 * a test printed twice on the same report is ambiguous and blocks the calculations that need it.
 */
export function deriveAll(all: ConfirmedResult[], profile: Profile): DerivedResult[] {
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
        if (!rs || rs.length !== 1) return null
        // Unrounded conversion: rounding an input first would change the result (HOMA-IR 3.73 instead of 3.70).
        const v = exactValue(rs[0], unit)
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
      // Input methods travel with the value, so a method change in an input breaks the calculated series too.
      const methods = [...new Set(inputs.map((id) => (results.find((r) => r.id === id)?.method ?? '').trim().toLowerCase()).filter(Boolean))]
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
        specimen: null,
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
