// Stage 5 "Review my history": runs the pure finder (src/core/findings) over every test's comparable history and
// words each finding in HealthLine's own plain sentence. The AI may later reword these (services in src/main/ai);
// the counts, periods and evidence always come from here.
import { findAll, type Finding, type Series } from '../../core/findings'
import type { HistoryFinding, Measure, TestHistoryView } from '../../shared/types'
import type { Store } from '../db/store'
import { CALC_PREFIX, deriveAll, isDerivedId } from './derived'
import { buildTestHistory } from './history'

export const KIND_LABEL: Record<Finding['kind'], string> = {
  repeated_out_of_range: 'Repeated out of range',
  sustained_change: 'Sustained change',
  baseline_shift: 'Change from your first result',
  single_unusual: 'One unusual result'
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
export function humanDate(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number)
  return `${d} ${MONTHS[m - 1]} ${y}`
}

/** A value as the screens print it: the lab's decimals kept, the comparator in front. */
export function valueText(m: Pick<Measure, 'value' | 'comparator' | 'decimals'>): string {
  const v = typeof m.decimals === 'number' && m.decimals >= 0 && m.decimals <= 6 ? m.value.toFixed(m.decimals) : String(m.value)
  return `${m.comparator ?? ''}${v}`
}

const months = (n: number): string => (n === 1 ? '1 month' : `${n} months`)

/** HealthLine's own sentence for a finding. Every number in it comes from the finding or its points. */
export function plainText(f: Finding, testName: string, pts: Map<string, HistoryFinding['points'][number]>): string {
  const at = (id: string | undefined): HistoryFinding['points'][number] | undefined => (id ? pts.get(id) : undefined)
  const v = (id: string | undefined): string => {
    const p = at(id)
    return p ? `${valueText(p.measure)} ${p.measure.unit}`.trim() : ''
  }
  const lastId = f.resultIds[f.resultIds.length - 1]
  const lastDate = at(lastId) ? humanDate(at(lastId)!.collectedAt) : ''
  switch (f.kind) {
    case 'repeated_out_of_range': {
      const side = f.direction === 'high' ? 'above' : 'below'
      const o = f.outOfRange!
      if (o.inARowToLatest === o.count)
        return `${testName} was ${side} the lab range on ${o.count} reports in a row, most recently on ${lastDate} (${v(lastId)}).`
      if (o.inARowToLatest > 0) return `${testName} was ${side} the lab range on ${o.count} of ${o.total} reports, including the latest on ${lastDate} (${v(lastId)}).`
      return `${testName} was ${side} the lab range on ${o.count} of ${o.total} reports; the latest, on ${lastDate}, was inside it (${v(lastId)}).`
    }
    case 'sustained_change': {
      const way = f.direction === 'rising' ? 'up' : 'down'
      const never = f.direction === 'rising' ? 'fall' : 'rise'
      const inside = f.allInRange ? ' All of them were inside the lab range.' : ''
      return `${testName} went ${way} from ${v(f.from?.id)} to ${v(f.to?.id)} over ${f.n} results and ${months(f.months)}, with no ${never} in between.${inside}`
    }
    case 'baseline_shift': {
      const way = f.direction === 'rising' ? 'higher' : 'lower'
      const first = at(f.from?.id)
      return `${testName} is now ${v(f.to?.id)}, ${way} than your first comparable result of ${v(f.from?.id)}${first ? ` on ${humanDate(first.collectedAt)}` : ''} by more than usual day-to-day variation. It is still inside the lab range.`
    }
    case 'single_unusual': {
      const side = f.direction === 'high' ? 'above' : 'below'
      const k = f.earlierInRange ?? 0
      return `${testName} was ${side} the lab range on ${lastDate} (${v(lastId)}); the ${k} results before it were inside the range. One result alone is not a pattern.`
    }
  }
}

/** Every test id with confirmed results, plus HealthLine's calculated series. */
function seriesIds(store: Store, profileId: string): string[] {
  const profile = store.getProfile(profileId)
  if (!profile) throw new Error('That profile does not exist.')
  const all = store.confirmedResults(profileId)
  const ids = new Set<string>()
  for (const r of all) if (r.testId && r.value !== null) ids.add(r.testId)
  for (const d of deriveAll(all, profile)) if (d.testId) ids.add(CALC_PREFIX + d.testId)
  return [...ids].sort()
}

function seriesOf(view: TestHistoryView, testId: string): Series | null {
  const unit = view.displayUnit
  if (!unit) return null
  const points = view.points
    .filter((p) => p.measure)
    .map((p) => ({ id: p.resultId, date: p.collectedAt, value: p.measure!.value, comparator: p.measure!.comparator, status: p.status, segment: p.segment ?? 0 }))
  if (points.length < 2) return null
  return { testId, variationId: isDerivedId(testId) ? testId.slice(CALC_PREFIX.length) : testId, unit, points }
}

export interface FindingsRun {
  findings: HistoryFinding[]
  basedOn: { results: number; reports: number; firstOn: string | null; lastOn: string | null }
}

/** All findings for a profile, worded by HealthLine. */
export function buildFindings(store: Store, profileId: string): FindingsRun {
  const views = new Map<string, TestHistoryView>()
  const series: Series[] = []
  for (const id of seriesIds(store, profileId)) {
    let view: TestHistoryView
    try {
      view = buildTestHistory(store, profileId, id)
    } catch {
      continue // a test no longer in the catalogue: nothing to find
    }
    views.set(id, view)
    const s = seriesOf(view, id)
    if (s) series.push(s)
  }

  const findings: HistoryFinding[] = findAll(series).map((f) => {
    const view = views.get(f.testId)!
    const name = isDerivedId(f.testId) ? `${view.test.name} (calculated)` : view.test.name
    const byId = new Map(
      view.points.filter((p) => p.measure).map((p) => [p.resultId, { resultId: p.resultId, collectedAt: p.collectedAt, measure: p.measure!, ref: p.ref, status: p.status }])
    )
    const points = f.resultIds.map((id) => byId.get(id)).filter((p): p is NonNullable<typeof p> => !!p)
    return {
      key: f.key,
      kind: f.kind,
      testId: f.testId,
      testName: name,
      direction: f.direction,
      label: KIND_LABEL[f.kind],
      text: plainText(f, name, byId),
      aiText: null,
      resultIds: f.resultIds,
      n: f.n,
      months: f.months,
      unit: f.unit,
      points
    }
  })

  const confirmed = store.confirmedResults(profileId)
  const dates = [...new Set(confirmed.map((r) => r.collectedAt.slice(0, 10)))].sort()
  return {
    findings,
    basedOn: { results: confirmed.length, reports: new Set(confirmed.map((r) => r.reportId)).size, firstOn: dates[0] ?? null, lastOn: dates[dates.length - 1] ?? null }
  }
}
