// Possible duplicates: a new row whose profile, test, collection date and value match a confirmed result.
// Collection time, specimen and accession number decide what the match probably is:
// - any of them printed on both and different -> a separate draw (asked, answered "keep both" until Ali says otherwise);
// - otherwise (same accession and time, or nothing to tell them apart) -> likely the same result twice; Ali must answer.
// Nothing is ever merged or deleted. "skip_new" only keeps the new row out of confirmed results; it stays in its report.
import { convertMeasure, normaliseUnit } from '../../core/units'
import type { DuplicateQuestion, ReviewView } from '../../shared/types'
import type { ConfirmedResult, StoredReport, StoredResult, Store } from '../db/store'
import { dateLabel } from './import'
import { getReview, refreshNote } from './review'

export type DuplicateAnswer = 'keep_both' | 'skip_new'

/** "2025-12-01T07:40" -> "07:40"; null when no time was printed. */
export function timeOf(collectedAt: string): string | null {
  return /T(\d{2}:\d{2})/.exec(collectedAt)?.[1] ?? null
}

const decimalsOf = (n: number): number => (Number.isInteger(n) ? 0 : (String(n).split('.')[1]?.length ?? 0))

const sameUnit = (a: string | null, b: string | null): boolean => (a ?? '') === (b ?? '') || (a !== null && b !== null && normaliseUnit(a) !== null && normaliseUnit(a) === normaliseUnit(b))

/** The match HealthLine needs for a possible duplicate: same test and the same value (converted when the units differ). */
export function sameMeasure(
  testId: string,
  a: Pick<StoredResult, 'value' | 'comparator' | 'unit' | 'qualitative'>,
  b: Pick<StoredResult, 'value' | 'comparator' | 'unit' | 'qualitative' | 'valueDecimals'>
): boolean {
  if (a.value === null || b.value === null) {
    return a.value === null && b.value === null && a.qualitative !== null && b.qualitative !== null && a.qualitative.trim().toLowerCase() === b.qualitative.trim().toLowerCase()
  }
  if ((a.comparator ?? null) !== (b.comparator ?? null)) return false
  if (sameUnit(a.unit, b.unit)) return Math.abs(a.value - b.value) < 1e-9
  if (!a.unit || !b.unit) return false
  const conv = convertMeasure(testId, { value: b.value, comparator: b.comparator, unit: b.unit, decimals: b.valueDecimals ?? decimalsOf(b.value) }, a.unit)
  if ('error' in conv) return false
  const d = decimalsOf(a.value)
  return Number(conv.measure.value.toFixed(d)) === Number(a.value.toFixed(d))
}

interface Draw {
  time: string | null
  accession: string | null
  specimen: string | null
}

/** Plain differences between two draws ("collected at 16:15, not 07:40"); empty when nothing printed tells them apart. */
function differences(n: Draw, e: Draw): string[] {
  const out: string[] = []
  if (n.time && e.time && n.time !== e.time) out.push(`collected at ${n.time}, not ${e.time}`)
  if (n.accession && e.accession && n.accession !== e.accession) out.push(`a different accession number (${n.accession}, not ${e.accession})`)
  if (n.specimen && e.specimen && n.specimen.trim().toLowerCase() !== e.specimen.trim().toLowerCase())
    out.push(`a different specimen (${n.specimen}, not ${e.specimen})`)
  return out
}

function listOf(parts: string[]): string {
  return parts.length <= 1 ? (parts[0] ?? '') : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`
}

function existingOf(c: ConfirmedResult | (StoredResult & { collectedAt: string; labName: string })): DuplicateQuestion['existing'] {
  return { resultId: c.id, reportId: c.reportId, labName: c.labName, collectedAt: c.collectedAt, text: c.reportedText, unit: c.review?.printedUnit ?? c.unit }
}

function reasonFor(diffs: string[], n: Draw, e: Draw, existing: DuplicateQuestion['existing']): string {
  const what = `${existing.text}${existing.unit ? ` ${existing.unit}` : ''} from ${existing.labName}, ${dateLabel(existing.collectedAt)}`
  if (diffs.length > 0)
    return `Same test, date and value as a result already in HealthLine (${what}), but this one has ${listOf(diffs)}, so it is probably a separate draw. Both are kept unless you choose otherwise.`
  const same: string[] = []
  if (n.accession && e.accession) same.push('the same accession number')
  if (n.time && e.time) same.push('the same collection time')
  if (same.length > 0) return `Same test, date and value as a result already in HealthLine (${what}), with ${listOf(same)}. It may be the same result imported twice.`
  return `Same test, date and value as a result already in HealthLine (${what}). No collection time or accession number tells them apart, so it may be the same result imported twice.`
}

/** A match for one row, preferring a likely duplicate over a separate draw. */
interface Match {
  existing: ConfirmedResult
  diffs: string[]
  draw: Draw
  existingDraw: Draw
}

function drawOf(report: Pick<StoredReport, 'collectedAt' | 'accession'>, r: Pick<StoredResult, 'specimen'>): Draw {
  return { time: timeOf(report.collectedAt), accession: report.accession, specimen: r.specimen }
}

/**
 * Possible-duplicate questions for a report. While it waits for review every row is compared with the profile's
 * confirmed results (the report it amends, and other amendments of it, are left out: those rows are meant to repeat). After confirming, only the
 * questions Ali answered are shown, for the record.
 */
export function findDuplicates(store: Store, profileId: string, reportId: string): DuplicateQuestion[] {
  const report = store.getReport(reportId)
  if (!report || report.profileId !== profileId) return []
  const answers = store.duplicateAnswers(reportId)
  const rows = store.listReportResults(reportId)

  if (report.status !== 'pending_review') {
    const out: DuplicateQuestion[] = []
    for (const r of rows) {
      const a = answers.get(r.id)
      if (!a) continue
      const e = store.getResult(a.existingResultId)
      const er = e ? store.getReport(e.reportId) : null
      if (!e || !er) continue
      const existing = existingOf({ ...e, collectedAt: er.collectedAt, labName: er.labName })
      const diffs = differences(drawOf(report, r), drawOf(er, e))
      out.push({ resultId: r.id, existing, reason: reasonFor(diffs, drawOf(report, r), drawOf(er, e), existing), answer: a.answer })
    }
    return out
  }

  const day = report.collectedAt.slice(0, 10)
  // Rows of another amendment of the same report are meant to repeat too: confirming this one settles which stays.
  const siblings = new Map<string, boolean>()
  const amends = (id: string): boolean => {
    if (!report.supersedesReportId) return false
    if (!siblings.has(id)) siblings.set(id, store.getReport(id)?.supersedesReportId === report.supersedesReportId)
    return siblings.get(id)!
  }
  const confirmed = store
    .confirmedResults(profileId)
    .filter((c) => c.reportId !== report.id && c.reportId !== report.supersedesReportId && c.collectedAt.slice(0, 10) === day && !amends(c.reportId))
  if (confirmed.length === 0) return []
  const reports = new Map<string, StoredReport | null>()
  const reportOf = (id: string): StoredReport | null => {
    if (!reports.has(id)) reports.set(id, store.getReport(id))
    return reports.get(id) ?? null
  }

  const out: DuplicateQuestion[] = []
  for (const r of rows) {
    if (r.testId === null || (r.value === null && r.qualitative === null)) continue
    let best: Match | null = null
    for (const c of confirmed) {
      if (c.testId !== r.testId || !sameMeasure(r.testId, r, c)) continue
      const er = reportOf(c.reportId)
      if (!er) continue
      const draw = drawOf(report, r)
      const existingDraw = drawOf(er, c)
      const diffs = differences(draw, existingDraw)
      if (!best || (best.diffs.length > 0 && diffs.length === 0)) best = { existing: c, diffs, draw, existingDraw }
      if (diffs.length === 0) break
    }
    if (!best) continue
    const existing = existingOf(best.existing)
    const stored = answers.get(r.id)
    out.push({
      resultId: r.id,
      existing,
      reason: reasonFor(best.diffs, best.draw, best.existingDraw, existing),
      // A separate draw is kept unless Ali says otherwise; a likely duplicate waits for his answer.
      answer: stored?.answer ?? (best.diffs.length > 0 ? 'keep_both' : null)
    })
  }
  return out
}

/** One plain sentence for Review's blockers, or null when every question is answered. */
export function duplicateBlocker(questions: DuplicateQuestion[]): string | null {
  const open = questions.filter((q) => q.answer === null).length
  if (open === 0) return null
  return open === 1
    ? 'One row may repeat a result already in HealthLine. Choose to keep both or leave the new one out.'
    : `${open} rows may repeat results already in HealthLine. Choose to keep both or leave the new one out for each.`
}

/** Stores Ali's answer to a possible-duplicate question and returns the updated review. Never merges or deletes. */
export function answerDuplicate(store: Store, reportId: unknown, resultId: unknown, answer: unknown): ReviewView {
  if (typeof reportId !== 'string') throw new Error('Report id must be text.')
  if (typeof resultId !== 'string') throw new Error('Row id must be text.')
  if (answer !== 'keep_both' && answer !== 'skip_new') throw new Error('Answer keep_both or skip_new.')
  const report = store.getReport(reportId)
  if (!report) throw new Error('That report is no longer in HealthLine.')
  if (report.status !== 'pending_review') throw new Error('Duplicate questions can only be answered before the report is confirmed.')
  const q = findDuplicates(store, report.profileId, report.id).find((x) => x.resultId === resultId)
  if (!q) throw new Error('That row has no duplicate question.')
  store.saveDuplicateAnswer(resultId, q.existing.resultId, answer)
  refreshNote(store, report)
  return getReview(store, report.id)
}

/** For manual entry: a confirmed result with the same test, day and value, if any (never blocks on its own). */
export function confirmedMatch(
  store: Store,
  profileId: string,
  m: { testId: string; collectedAt: string; value: number | null; comparator: StoredResult['comparator']; unit: string | null; qualitative: string | null }
): DuplicateQuestion['existing'] | null {
  const day = m.collectedAt.slice(0, 10)
  const c = store
    .confirmedResults(profileId, m.testId)
    .find((c) => c.collectedAt.slice(0, 10) === day && sameMeasure(m.testId, m, c))
  return c ? existingOf(c) : null
}
