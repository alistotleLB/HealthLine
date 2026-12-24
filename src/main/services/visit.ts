// Stage 6 part 5: the doctor-visit report's data (Ali N-028, direction A). Everything is built here from the store:
// confirmed results in the same units as All results, HealthLine's calculated series marked, the findings of Review
// my history, medicine changes from the Timeline and the questions list. The renderer only sends back which ids are
// ticked; the printed values are always rebuilt here (src/main/visit-pdf.ts), never taken from the screen.
import { dayOf } from '../../core/days'
import type { HistoryFinding, VisitData, VisitFinding, VisitMedicineChange, VisitSeries } from '../../shared/types'
import type { Store } from '../db/store'
import { historyReview } from '../ai/stage5-service'
import { allowedNumbers, numbersAllowed } from '../ai/guard'
import { isCriticalFlag } from '../ai/input'
import { unitLabel } from '../../core/format'
import { reportedStatus, resultInterval } from './history'
import { listQuestions } from './questions'
import { seriesOf, shown } from './sheets'
import { buildTimeline, today } from './timeline'

/** The review guard allows any number from any finding; in a report for the doctor the AI wording of a finding may
 *  use only that finding's own numbers (its values, ranges, dates, count and months). */
export function aiWordingFits(f: Pick<HistoryFinding, 'text' | 'aiText' | 'n' | 'months' | 'points'>): boolean {
  if (!f.aiText) return false
  const own = allowedNumbers({ text: f.text, n: f.n, months: f.months, points: f.points.map((p) => ({ at: p.collectedAt, m: p.measure, ref: p.ref })) })
  return numbersAllowed(f.aiText, own)
}

function monthsText(n: number): string {
  return n < 1 ? 'under a month' : n === 1 ? '1 month' : `${n} months`
}

export function buildVisitData(store: Store, profileId: string, day: string = today()): VisitData {
  const profile = store.getProfile(profileId)
  if (!profile) throw new Error('That profile does not exist.')

  const series: VisitSeries[] = seriesOf(store, profile).map((s) => ({
    key: s.key,
    name: s.test.name,
    calculated: s.calculated !== null,
    values: s.results
      .map((r) => {
        const d = r.value === null ? null : shown(r, s.unit)
        const measure = d ? d.measure : null
        const ref = d ? d.ref : null
        return {
          resultId: r.id,
          reportId: r.reportId,
          collectedAt: r.collectedAt,
          day: dayOf(r.collectedAt),
          measure,
          qualitative: r.qualitative,
          interval: measure ? null : resultInterval(r),
          ref,
          status: reportedStatus(r), // as reported, never from the rounded conversion
          ownUnit: d ? d.ownUnit : false,
          labFlag: r.labFlag?.trim() || null,
          critical: isCriticalFlag(r.labFlag),
          printedRange: !ref && r.refText?.trim() ? [r.refText.trim(), unitLabel(r.unit ?? '')].join(' ').trim() : null
        }
      })
      .sort((a, b) => (a.collectedAt < b.collectedAt ? -1 : a.collectedAt > b.collectedAt ? 1 : 0))
  }))

  // Review my history: the AI's wording only while it is current; otherwise HealthLine's own sentence.
  const review = historyReview(store, profileId)
  const aiCurrent = review.ai !== null && !review.ai.outdated
  const findings: VisitFinding[] = review.findings
    .filter((f) => f.points.length > 0)
    .map((f) => {
      const useAi = aiCurrent && aiWordingFits(f) // else HealthLine's own sentence
      return {
        key: f.key,
        testKey: f.testId,
        text: useAi ? f.aiText! : f.text,
        ai: useAi,
        evidence: `${f.n} ${f.n === 1 ? 'result' : 'results'} · ${monthsText(f.months)}`,
        lastDay: dayOf(f.points[f.points.length - 1].collectedAt)
      }
    })

  const timeline = buildTimeline(store, profileId, day)
  const medicineChanges: VisitMedicineChange[] = timeline.entries
    .filter((e) => e.kind === 'medicine' || e.kind === 'supplement')
    .map((e) => ({ key: e.key, day: e.date, name: e.title, text: e.detail ?? '' }))

  // The last visit: the newest doctor's note or visit note dated before today.
  const visitNoteDocs = new Set(timeline.documents.filter((d) => d.kind === 'visit_note').map((d) => d.id))
  const visit = timeline.entries.find(
    (e) => e.date < day && (e.kind === 'note' || (e.ref.type === 'document' && visitNoteDocs.has(e.ref.documentId)))
  ) // entries are newest first
  const days = [...series.flatMap((s) => s.values.map((v) => v.day)), ...medicineChanges.map((m) => m.day)].sort()

  return {
    profile,
    today: day,
    firstDay: days[0] ?? null,
    lastVisit: visit ? { day: visit.date, title: visit.title } : null,
    findings,
    series: series.filter((s) => s.values.length > 0),
    medicineChanges,
    questions: listQuestions(store, profileId).map((q) => ({ id: q.id, text: q.text, ai: q.source === 'ai' }))
  }
}
