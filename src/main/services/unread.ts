// Printed lines HealthLine did not read (N-014): found after every reading of a report (import, Retry, the AI
// check), shown on Review, and answered one by one: "Add as a result" makes a pending row from the line's text as
// read (never invented), to be corrected with the usual correction flow; "Not a result" dismisses it.
import { randomUUID } from 'node:crypto'
import { matchTest } from '../../core/match'
import type { ReviewIssue, ReviewView, UnreadLine } from '../../shared/types'
import type { Store, StoredUnreadLine } from '../db/store'
import type { ExtractedReport } from '../extract/types'
import { unreadLines, type Cover } from '../extract/unread'
import { pageReadings } from './pages'
import { getReview, missingUnitIssue, refreshNote } from './review'

/** Lines found again keep their id and answer: same page and the same text, or a box over the same place. */
function sameLine(a: Pick<StoredUnreadLine, 'page' | 'box' | 'text'>, b: Pick<StoredUnreadLine, 'page' | 'box' | 'text'>): boolean {
  if (a.page !== b.page) return false
  if (a.text === b.text) return true
  const x0 = Math.max(a.box.x, b.box.x)
  const x1 = Math.min(a.box.x + a.box.w, b.box.x + b.box.w)
  const y0 = Math.max(a.box.y, b.box.y)
  const y1 = Math.min(a.box.y + a.box.h, b.box.y + b.box.h)
  if (x1 <= x0 || y1 <= y0) return false
  const inter = (x1 - x0) * (y1 - y0)
  const union = a.box.w * a.box.h + b.box.w * b.box.h - inter
  return union > 0 && inter / union >= 0.5
}

/**
 * Finds the report's unread lines again from its stored page readings, the rows of this reading (`ext`, which
 * also holds previous-only rows) and every stored row (rows the AI check or Ali added). Answers stay with lines
 * found again; lines added as results are always kept; unanswered lines no longer found are dropped.
 * Only pending reports change. Never throws: a failure here must not lose an import.
 */
export function refreshUnread(store: Store, reportId: string, ext: Pick<ExtractedReport, 'rows' | 'comments'> | null): void {
  try {
    const report = store.getReport(reportId)
    if (!report || report.status !== 'pending_review') return
    const readings = pageReadings(store, reportId)
    if (readings.length === 0) return
    const stored: Cover[] = store.listReportResults(reportId).map((r) => ({
      box: r.review?.box ?? (r.page && r.bbox ? { page: r.page, ...r.bbox } : null),
      fieldBoxes: r.review?.fieldBoxes ?? {},
      current: true
    }))
    const printed = report.extract?.printedPatient
    const found = unreadLines(
      readings,
      {
        rows: [...(ext?.rows ?? []), ...stored],
        comments: [...(ext?.comments ?? []), ...(report.extract?.comments ?? [])],
        labName: report.labName,
        labLocation: report.labLocation,
        accession: report.accession,
        patient: { name: printed?.name ?? null, dateOfBirth: printed?.dateOfBirth ? { printed: printed.dateOfBirth, iso: null, candidates: [] } : null }
      },
      { textPages: true }
    )
    const before = store.listUnreadLines(reportId)
    const used = new Set<string>()
    const next: StoredUnreadLine[] = []
    for (const f of found) {
      const old = before.find((b) => !used.has(b.id) && sameLine(b, f))
      if (old) used.add(old.id)
      next.push({ id: old?.id ?? randomUUID(), reportId, page: f.page, box: f.box, text: f.text, answer: old?.answer ?? null, resultId: old?.resultId ?? null })
    }
    // A line added as a result is now covered by its row: it stays, answered, so Review can still show it.
    for (const b of before) if (!used.has(b.id) && b.answer === 'added') next.push(b)
    next.sort((a, b) => a.page - b.page || a.box.y - b.box.y || a.box.x - b.box.x)
    store.replaceUnreadLines(reportId, next)
    refreshNote(store, store.getReport(reportId)!)
  } catch {
    // Unread lines are a safety net on top of the reading; the report itself is already saved.
  }
}

/** Review's list of a report's unread lines. */
export function unreadView(store: Store, reportId: string): UnreadLine[] {
  return store.listUnreadLines(reportId).map((l) => ({ id: l.id, page: l.page, box: l.box, text: l.text, answer: l.answer, resultId: l.resultId }))
}

/** The plain sentence for unanswered lines, or null. */
export function unreadBlocker(lines: Pick<UnreadLine, 'answer'>[]): string | null {
  const n = lines.filter((l) => l.answer === null).length
  if (n === 0) return null
  return n === 1 ? '1 printed line was not read. Add or dismiss it.' : `${n} printed lines were not read. Add or dismiss each one.`
}

/**
 * The line's text split where the first number starts: the words before it are the label as read, the rest the
 * value text as read. Nothing is parsed or tidied; a line with no words before its number has an empty label.
 */
export function splitLine(text: string): { name: string; rest: string } {
  const t = text.trim()
  const m = /(^|\s)[<>≤≥]?\s*[-+]?\d/.exec(t)
  if (!m || m.index === 0) return { name: '', rest: t }
  const name = t.slice(0, m.index).trim()
  return /\p{L}/u.test(name) ? { name, rest: t.slice(m.index).trim() } : { name: '', rest: t }
}

export function answerUnread(store: Store, reportId: string, id: string, answer: 'dismissed' | 'add'): ReviewView {
  const report = store.getReport(reportId)
  if (!report) throw new Error('That report is no longer in HealthLine.')
  if (report.status !== 'pending_review') throw new Error('Printed lines can only be answered before the report is confirmed.')
  const line = store.getUnreadLine(id)
  if (!line || line.reportId !== reportId) throw new Error('That printed line is no longer on this report.')
  if (line.answer === 'added') {
    if (answer === 'add') return getReview(store, reportId)
    throw new Error('This line was already added as a result. Correct or remove that row instead.')
  }
  if (answer === 'dismissed') {
    store.answerUnreadLine(id, 'dismissed', null)
  } else {
    store.transaction(() => {
      const { name, rest } = splitLine(line.text)
      const tests = store.listTests()
      const match = name ? matchTest(name, tests, store.listLabAliases(), { labName: report.labName }) : { testId: null, candidates: [] }
      // The test picker offers the candidates: with no close match, every test (Ali chooses; nothing is guessed).
      const candidates = match.candidates.length ? match.candidates : [...tests].sort((a, b) => a.name.localeCompare(b.name)).map((t) => ({ testId: t.id, name: t.name }))
      const issues: ReviewIssue[] = [
        { field: 'value', kind: 'unparsed', severity: 'meaning', message: 'Added from a printed line HealthLine did not read. Type the value as printed.' }
      ]
      if (!match.testId) issues.push({ field: 'test', kind: 'unknown_test', severity: 'check', message: 'Choose which test this line is.' })
      // No unit is read from the line: a test measured in one needs it typed before the row can be confirmed.
      const unitOf = match.testId ? store.getTest(match.testId)?.defaultUnit : null
      if (unitOf) issues.push(missingUnitIssue(unitOf))
      const position = store.listReportResults(reportId).reduce((m, r) => Math.max(m, r.position + 1), 0)
      const resultId = store.addResult({
        reportId,
        testId: match.testId,
        position,
        reportedName: name,
        reportedText: rest,
        value: null,
        unit: null,
        fasting: report.fasting,
        status: 'pending',
        page: line.page,
        bbox: { x: line.box.x, y: line.box.y, w: line.box.w, h: line.box.h },
        review: {
          section: null,
          labelAlt: null,
          printedUnit: null,
          printedRef: null,
          printedFlag: null,
          issues,
          fieldBoxes: {},
          candidates,
          box: line.box
        }
      })
      store.answerUnreadLine(id, 'added', resultId)
    })
  }
  refreshNote(store, report)
  return getReview(store, reportId)
}
