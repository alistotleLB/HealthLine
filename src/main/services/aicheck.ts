// The AI vision cross-check of a report's scanned or photographed pages, for import and for "Check with AI" on Review.
// Re-reads the stored OCR page readings and straightened page PNGs, asks the vision model for each OCR page,
// reads both with the same table reader, cross-checks them (extract/compare.ts) and stores per-row reading info
// and the report's check state. It never throws for an AI problem: the state says not_run or failed in one plain sentence.
import type { AiCheckState, ReviewIssue, SourceBox } from '../../shared/types'
import type { Store, StoredResult } from '../db/store'
import { VisionError, visionRead, type PatientIdentity } from '../ai/vision'
import type { AiModelProvider } from '../ai/types'
import { crossCheck } from '../extract/compare'
import { ExtractError, readReport, readReportDetails } from '../extract'
import type { ExtractedReport, ExtractedRow } from '../extract/types'
import type { PageReading } from '../extract/page'
import { rowIssues, storedUnit } from './import'
import { identityOf } from './airead'
import { refreshUnread } from './unread'

const READER_KINDS = new Set(['readers_disagree', 'read_by_one'])

export const AICHECK_MESSAGES = {
  noTable: 'The AI reading found no results table on these pages, so the rows were read once.',
  noPages: 'The page images for this report are missing, so the AI check could not run.',
  failed: 'The AI check could not finish. The rows were read once; you can try again.',
  interrupted: 'HealthLine was closed while it ran',
  notPending: 'Only a report still waiting for review can be checked with AI.'
} as const

/**
 * Called once at app start (beside recoverBatches): a check left 'running' by a run that closed or crashed can
 * never finish, so it becomes 'failed' and Review offers "Check with AI" again. Returns how many were reset.
 */
export function recoverAiChecks(store: Store): number {
  return store.failRunningAiChecks(AICHECK_MESSAGES.interrupted)
}

/** Anything that can hand out the model provider chosen in Settings (the AI service, or a test fake). */
export interface AiCheckAi {
  provider(): AiModelProvider
}

/** Page access (services/pages.ts by default); injectable for tests. */
export interface AiCheckDeps {
  pageReadings(store: Store, reportId: string): PageReading[]
  pageImagePng(store: Store, reportId: string, page: number): Uint8Array | null
  standIn?: boolean
}

async function defaultDeps(): Promise<AiCheckDeps> {
  const pages = await import('./pages')
  return { pageReadings: pages.pageReadings, pageImagePng: pages.pageImagePng }
}

/** Checks running now, by report: a second request (Review's "Check with AI" during import's own check) joins it. */
const running = new Map<string, Promise<void>>()

/** Runs the AI check of one report, or joins the one already running for it, so a report is never paid for twice at once (A17). */
export function runAiCheck(store: Store, ai: AiCheckAi, reportId: string, deps?: AiCheckDeps): Promise<void> {
  const now = running.get(reportId)
  if (now) return now
  const p = runAiCheckOnce(store, ai, reportId, deps).finally(() => running.delete(reportId))
  running.set(reportId, p)
  return p
}

async function runAiCheckOnce(store: Store, ai: AiCheckAi, reportId: string, deps?: AiCheckDeps): Promise<void> {
  const report = store.getReport(reportId)
  if (!report) throw new Error('Report not found.')
  // A confirmed or replaced report is never changed by a check.
  if (report.status !== 'pending_review') throw new Error(AICHECK_MESSAGES.notPending)
  // Read by the AI already (N-018): there is no OCR reading to cross-check.
  if (report.extract?.aiFirst) {
    store.setAiCheck(reportId, 'done', null)
    return
  }
  const d = deps ?? (await defaultDeps())
  const readings = d.pageReadings(store, reportId)
  const ocrPages = readings.filter((p) => p.source === 'ocr')
  if (ocrPages.length === 0) {
    store.setAiCheck(reportId, 'not_needed', null)
    return
  }
  const opts = { catalogue: store.listTests(), labAliases: store.listLabAliases() }
  const pageNos = ocrPages.map((p) => p.page)
  let ocrReport: ExtractedReport
  try {
    ocrReport = readReport(readings, opts)
  } catch (err) {
    if (!(err instanceof ExtractError)) throw err
    // No results table on the OCR side: the AI reading still runs, and the rows it finds are added for Ali to
    // check (each one "read by one"). With AI off, Review offers "Check with AI" for it.
    ocrReport = { ...readReportDetails(readings), rows: [] }
  }

  const finish = (state: AiCheckState, message: string | null, vision: ExtractedReport | null) => {
    applyCrossCheck(store, reportId, crossCheck(ocrReport, vision, pageNos), vision !== null)
    store.setAiCheck(reportId, state, message)
    refreshUnread(store, reportId, ocrReport) // N-014: rows the AI found no longer count as unread lines
  }

  let provider: AiModelProvider
  try {
    provider = ai.provider()
  } catch {
    finish('failed', AICHECK_MESSAGES.failed, null)
    return
  }
  const standIn = d.standIn
  if (!standIn) {
    const st = await provider.status().catch(() => null)
    if (!st) return finish('failed', AICHECK_MESSAGES.failed, null)
    if (st.state === 'off') return finish('not_run', st.message, null)
    if (st.state === 'unavailable') return finish('failed', st.message, null)
  }

  // Everything known about who the report is for, so every line printing it is painted white before sending.
  const profile = store.getProfile(report.profileId)
  const printed = report.extract?.printedPatient
  const read = identityOf(profile, ocrReport)
  const identity: PatientIdentity = {
    names: [...read.names, printed?.name].filter((n): n is string => !!n),
    birthDates: [
      ...read.birthDates,
      printed?.dobIso,
      ...(printed?.dobCandidates ?? [])
    ].filter((n): n is string => !!n)
  }
  store.setAiCheck(reportId, 'running', null)
  try {
    await visionCheck(store, reportId, d, provider, readings, ocrPages, opts, finish, identity)
  } finally {
    // Never leave 'running' behind: an unexpected error (or one while storing) settles as failed.
    if (store.getAiCheck(reportId)?.state === 'running') store.setAiCheck(reportId, 'failed', AICHECK_MESSAGES.failed)
  }
}

async function visionCheck(
  store: Store,
  reportId: string,
  d: AiCheckDeps,
  provider: AiModelProvider,
  readings: PageReading[],
  ocrPages: PageReading[],
  opts: Parameters<typeof readReport>[1],
  finish: (state: AiCheckState, message: string | null, vision: ExtractedReport | null) => void,
  identity: PatientIdentity
): Promise<void> {
  const standIn = d.standIn
  const visionPages: PageReading[] = []
  try {
    for (const p of ocrPages) {
      const png = d.pageImagePng(store, reportId, p.page)
      if (!png) return finish('failed', AICHECK_MESSAGES.noPages, null)
      visionPages.push(await visionRead(png, p, { provider, standIn, identity }))
    }
  } catch (err) {
    if (err instanceof VisionError) {
      const st = err.status
      return finish(st.state === 'off' ? 'not_run' : 'failed', st.state === 'ready' ? AICHECK_MESSAGES.failed : st.message, null)
    }
    return finish('failed', AICHECK_MESSAGES.failed, null)
  }

  // Printed-text pages stay as they are; only the OCR pages are replaced by the vision reading.
  const byPage = new Map(visionPages.map((v) => [v.page, v]))
  let vision: ExtractedReport
  try {
    vision = readReport(
      readings.map((p) => byPage.get(p.page) ?? p),
      opts
    )
  } catch (err) {
    if (err instanceof ExtractError) return finish('failed', AICHECK_MESSAGES.noTable, null)
    return finish('failed', AICHECK_MESSAGES.failed, null)
  }
  finish('done', null, vision)
}

/**
 * Stores a cross-checked report against the report's saved results: reading info per row, the reader issues
 * merged into each row's review issues, and new results for rows only the AI found. Rows are matched by printed
 * position (OCR positions are kept by crossCheck), checked against the printed label.
 * `checked` = false means the AI check did not run: the OCR rows are marked read once.
 */
export function applyCrossCheck(store: Store, reportId: string, report: ExtractedReport, checked: boolean): void {
  store.transaction(() => {
    // Confirmed (or replaced) while the check ran: its rows are final, so nothing is changed or added.
    if (store.getReport(reportId)?.status !== 'pending_review') return
    const results = store.listReportResults(reportId)
    const usedVision = new Set<string>()
    const byPos = new Map(results.map((r) => [r.position, r]))
    const known = store.listResultReadings(reportId)
    // Rows Ali added from a printed line HealthLine did not read: the AI reading of that line pairs with his row.
    const byHand = new Set(
      store
        .listUnreadLines(reportId)
        .filter((l) => l.answer === 'added' && l.resultId)
        .map((l) => l.resultId as string)
    )
    for (const row of report.rows) {
      if (!row.current || !row.readBy) continue
      if (row.readBy.includes('text')) continue
      const onlyVision = row.readBy.length === 1 && row.readBy[0] === 'vision'
      let id: string | null = null
      if (!onlyVision) {
        const r = byPos.get(row.position)
        if (!r || r.reportedName !== row.reportedName || r.reportedText !== row.reportedText) continue
        // No AI reading (AI off, failed): a dual reading's second scan reader (HEALTHLINE_OCR_DUAL=1) stays as stored,
        // with its disagreements; only the AI reading replaces it.
        if (!checked && known.get(r.id)?.readBy.includes('ocr2')) continue
        id = r.id
        const issues = mergeIssues(r.review?.issues ?? [], row.issues)
        store.setReviewIssues(r.id, issues, r)
        // A row accepted while read once is asked again when the readers now disagree.
        if (r.accepted && issues.some((i) => READER_KINDS.has(i.kind))) store.setAccepted(reportId, [r.id], false)
      } else {
        // Added once: a re-run finds it among the rows it added before by page and printed text (positions can
        // change when Retry re-reads pages), never by position alone.
        const existing = results.find(
          (r) =>
            !usedVision.has(r.id) &&
            known.get(r.id)?.readBy.join() === 'vision' &&
            r.page === (row.box?.page ?? null) &&
            r.reportedName === row.reportedName &&
            r.reportedText === row.reportedText
        )
        if (!existing) {
          // The same printed line, added by Ali from the unread lines: his row stands, the AI row is not added again.
          const mine = results.find((r) => !usedVision.has(r.id) && byHand.has(r.id) && overlaps(boxOfResult(r), row.box))
          if (mine) {
            usedVision.add(mine.id)
            continue
          }
        }
        id = existing?.id ?? addVisionRow(store, reportId, row)
        usedVision.add(id)
      }
      store.setResultReading(id, {
        readBy: row.readBy,
        readOnce: !checked && row.readBy.length === 1 && row.readBy[0] === 'ocr',
        otherReading: row.otherReading ?? null,
        confidence: row.confidence ?? null
      })
    }
  })
}

function boxOfResult(r: StoredResult): SourceBox | null {
  return r.review?.box ?? (r.page && r.bbox ? { page: r.page, ...r.bbox } : null)
}

/** Two boxes on the same printed line: same page, overlapping across, and sharing most of the shorter one's height. */
function overlaps(a: SourceBox | null, b: SourceBox | null): boolean {
  if (!a || !b || a.page !== b.page) return false
  const across = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)
  const down = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)
  return across > 0 && down >= 0.5 * Math.min(a.h, b.h)
}

function mergeIssues(stored: ReviewIssue[], fromCheck: ReviewIssue[]): ReviewIssue[] {
  const kept = stored.filter((i) => !READER_KINDS.has(i.kind))
  const add = fromCheck.filter((i) => READER_KINDS.has(i.kind))
  return [...add, ...kept].sort((a, b) => (a.severity === b.severity ? 0 : a.severity === 'meaning' ? -1 : 1))
}

function addVisionRow(store: Store, reportId: string, row: ExtractedRow): string {
  const report = store.getReport(reportId)
  return store.addResult({
    reportId,
    testId: row.testId,
    position: row.position,
    reportedName: row.reportedName,
    reportedText: row.reportedText,
    value: row.value,
    comparator: row.comparator,
    unit: storedUnit(row.unit),
    refText: row.refText,
    refLow: row.refLow,
    refHigh: row.refHigh,
    labFlag: row.labFlag,
    qualitative: row.qualitative,
    specimen: row.specimen ?? null,
    method: row.method ?? null,
    fasting: report?.fasting ?? null,
    status: 'pending',
    page: row.box?.page ?? null,
    bbox: row.box ? { x: row.box.x, y: row.box.y, w: row.box.w, h: row.box.h } : null,
    valueDecimals: row.decimals,
    review: {
      section: row.section,
      labelAlt: row.labelAlt,
      printedUnit: row.unit,
      printedRef: row.refText,
      printedFlag: row.labFlag,
      // The same import checks as every other row (unknown unit, unknown test, unparsed value), beside the reader checks.
      issues: rowIssues(row),
      fieldBoxes: row.fieldBoxes ?? {},
      candidates: row.candidates ?? [],
      box: row.box
    }
  })
}
