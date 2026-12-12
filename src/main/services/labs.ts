// Lab names (N-020): Ali corrects a lab's name in place, and says once whether a close spelling is a known lab.
import { closeLab } from '../../core/labs'
import type { ReportSummary } from '../../shared/types'
import type { Store, StoredReport } from '../db/store'

/** The question still worth asking for a report: the lab it looked like still exists, is not its own, and Ali has not said they differ. */
export function labQuestionOf(store: Store, report: StoredReport): { sameAs: string } | null {
  const q = report.extract?.labQuestion
  if (!q) return null
  if (q.sameAs === report.labName || store.labsDistinct(report.labName, q.sameAs)) return null
  if (!store.listLabNames().includes(q.sameAs)) return null
  return q
}

/** The lab facts a screen shows beside a report summary. */
export function withLab<T extends ReportSummary>(store: Store, summary: T, report: StoredReport | null): T {
  if (!report) return summary
  const printed = report.extract?.printedLabName ?? null
  return { ...summary, printedLabName: printed && printed !== report.labName ? printed : null, labQuestion: labQuestionOf(store, report) }
}

function requireReport(store: Store, reportId: unknown): StoredReport {
  if (typeof reportId !== 'string') throw new Error('Report id must be text.')
  const report = store.getReport(reportId)
  if (!report) throw new Error('That report no longer exists.')
  return report
}

/** Corrects the lab's name: every report filed under it follows. A name that is already another lab merges the two. */
export function renameLab(store: Store, reportId: unknown, name: unknown): void {
  const report = requireReport(store, reportId)
  if (typeof name !== 'string') throw new Error('Type the lab name.')
  const from = report.labName
  const typed = name.replace(/\s+/g, ' ').trim()
  if (!typed) throw new Error('Type the lab name.')
  // Typing a known lab's spelling (any case) files it under that lab rather than making a second one.
  const to = store.listLabNames().find((l) => l.toLowerCase() === typed.toLowerCase() && l !== from) ?? typed
  if (from === 'Unknown lab') {
    // "Unknown lab" is not one lab: only this report changes.
    store.updateReportHeader(report.id, { labName: to })
    return
  }
  store.renameLab(from, to)
}

/** Ali's answer to "Is this the same lab as …?". */
export function answerLab(store: Store, reportId: unknown, same: unknown): void {
  const report = requireReport(store, reportId)
  if (typeof same !== 'boolean') throw new Error('Answer yes or no.')
  const q = labQuestionOf(store, report)
  if (!q) return
  if (same) store.renameLab(report.labName, q.sameAs)
  else store.markLabsDistinct(report.labName, q.sameAs)
}

/** A new report's lab, checked against known labs (exported for tests). */
export function closeKnownLab(store: Store, name: string): string | null {
  return closeLab(name, store.listLabNames(), (a, b) => store.labsDistinct(a, b))
}
