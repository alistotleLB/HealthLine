// Amended reports and identical reports.
// - An amended report (same lab and accession number, marked amended) supersedes the earlier one when it is confirmed.
//   The earlier report stays viewable with status superseded; its results leave charts and the AI.
// - An original imported after its amendment was confirmed is stored superseded right away; one imported while the
//   amendment still waits for review waits too, linked to it, and is superseded when the amendment is confirmed.
// - A report already in the profile (same accession, collection date, amended or not, and identical printed rows),
//   for example a scan or photo of a PDF already imported, is refused with a plain message naming it. Units and
//   reference ranges count too (spacing and case ignored): a reprint that corrects only those is imported.
// - Two amendments of one report imported before either is confirmed: store.confirmReport keeps the later-issued one.
import type { AmendChange, ReviewView } from '../../shared/types'
import type { StoredReport, StoredResult, Store } from '../db/store'
import type { ExtractedReport } from '../extract/types'
import { dateLabel } from './import'

const norm = (s: string | null | undefined): string =>
  (s ?? '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '')

/** Same lab, ignoring case, accents, spaces and punctuation. An unknown lab name on either side counts as the same. */
/** sameLab, also under the name Ali filed the printed lab as (a renamed or merged lab). */
function sameLabAs(store: Store, stored: string | null | undefined, printed: string | null | undefined): boolean {
  if (sameLab(stored, printed)) return true
  const p = printed?.replace(/\s+/g, ' ').trim()
  return !!p && sameLab(stored, store.labFor(p))
}

export function sameLab(a: string | null | undefined, b: string | null | undefined): boolean {
  const x = norm(a)
  const y = norm(b)
  return !x || !y || x === 'unknownlab' || y === 'unknownlab' || x === y
}

/** Printed value text compared loosely: spaces dropped and a decimal comma read as a point ("5,9" = "5.9"). */
const normText = (s: string): string => s.replace(/\s+/g, '').replace(',', '.').toLowerCase()

/** Printed unit or range text compared loosely: spacing, case and the kind of dash ignored ("10 - 20" = "10–20"). */
const looseText = (s: string | null | undefined): string => (s ?? '').replace(/\s+/g, '').replace(/[\u2010-\u2015\u2212]/g, '-').toLowerCase()

const isAmended = (r: StoredReport): boolean => r.extract?.amended === true

// ---------------------------------------------------------------------------
// Import-time checks
// ---------------------------------------------------------------------------

/** Days a printed collection date may be (one when read, two when it is ambiguous). */
function collectedDays(ext: ExtractedReport): string[] {
  if (!ext.collected) return []
  if (ext.collected.iso) return [ext.collected.iso.slice(0, 10)]
  return ext.collected.candidates.map((c) => c.slice(0, 10))
}

/** A report already in the profile that this reading repeats exactly (rows as printed), or null. */
export function identicalReport(store: Store, profileId: string, ext: ExtractedReport): StoredReport | null {
  if (!ext.accession) return null
  const days = collectedDays(ext)
  const rows = ext.rows.filter((r) => r.current)
  if (days.length === 0 || rows.length === 0) return null
  // Name, value, unit and range as printed: a reprint that corrects only units or ranges is a new reading, not a repeat.
  const key = (name: string, text: string, unit: string | null, ref: string | null): string => `${norm(name)}|${normText(text)}|${looseText(unit)}|${looseText(ref)}`
  const want = rows.map((r) => key(r.reportedName, r.reportedText, r.unit, r.refText)).sort()
  for (const r of store.reportsByAccession(profileId, ext.accession)) {
    if (!sameLabAs(store, r.labName, ext.labName) || isAmended(r) !== ext.amended || !days.includes(r.collectedAt.slice(0, 10))) continue
    const have = store
      .listReportResults(r.id)
      .map((x) => key(x.reportedName, x.reportedText, x.review ? x.review.printedUnit : x.unit, x.review ? x.review.printedRef : x.refText))
      .sort()
    if (have.length === want.length && have.every((k, i) => k === want[i])) return r
  }
  return null
}

/** Plain sentence naming a report already in HealthLine, for a refused import. */
export function alreadyInMessage(store: Store, reportId: string | null): string {
  const r = reportId ? store.getReport(reportId) : null
  if (!r) return 'This file is already in this profile. Nothing was added.'
  const acc = r.accession ? `, accession ${r.accession}` : ''
  const state = r.status === 'pending_review' ? ' It is waiting for review.' : r.status === 'superseded' ? ' It was replaced by an amended report.' : ''
  return `This report is already in HealthLine: ${r.labName}, collected ${dateLabel(r.collectedAt)}${acc}. Nothing was added.${state}`
}

export interface AmendPlan {
  /** For an amended report: the earlier report it replaces once confirmed. */
  supersedesReportId: string | null
  /** For an original whose amendment is already here: store it superseded right away. */
  storeSuperseded: boolean
  /** The amendment to link to the new original (its supersedes link is empty). */
  linkAmendmentId: string | null
}

/** What an incoming reading means for amendments: called by the import before the report is saved. */
export function planAmendment(store: Store, profileId: string, ext: ExtractedReport): AmendPlan {
  const none: AmendPlan = { supersedesReportId: null, storeSuperseded: false, linkAmendmentId: null }
  if (!ext.accession) return none
  const same = store.reportsByAccession(profileId, ext.accession).filter((r) => sameLabAs(store, r.labName, ext.labName))
  if (ext.amended) {
    // The newest report it can replace: a confirmed one first, else one waiting for review.
    const live = same.filter((r) => r.status !== 'superseded')
    const target = live.find((r) => r.status === 'confirmed') ?? live[0] ?? null
    return { ...none, supersedesReportId: target?.id ?? null }
  }
  const amendment = same.find((r) => isAmended(r) && r.status !== 'superseded')
  if (!amendment) return none
  const link = amendment.supersedesReportId ? null : amendment.id
  // Only an amendment already confirmed replaces the original at once. While the amendment still waits for review,
  // the original waits too: confirming the amendment supersedes it, and discarding the amendment leaves it usable.
  if (amendment.status !== 'confirmed') return { supersedesReportId: null, storeSuperseded: false, linkAmendmentId: link }
  return { supersedesReportId: null, storeSuperseded: true, linkAmendmentId: link }
}

/** After the original is saved: point its amendment at it, so the review shows what changed. */
export function applyAmendLink(store: Store, plan: AmendPlan, newReportId: string): void {
  if (plan.linkAmendmentId) store.setSupersedes(plan.linkAmendmentId, newReportId)
}

// ---------------------------------------------------------------------------
// Review
// ---------------------------------------------------------------------------

/** The earlier report this one amends (set at import), or null. */
export function amendmentOf(store: Store, profileId: string, reportId: string): StoredReport | null {
  const report = store.getReport(reportId)
  if (!report || report.profileId !== profileId || !report.supersedesReportId) return null
  return store.getReport(report.supersedesReportId)
}

const printed = (r: StoredResult): string => {
  const unit = r.review ? r.review.printedUnit : r.unit
  return unit ? `${r.reportedText} ${unit}` : r.reportedText
}

const rowKey = (r: StoredResult): string => r.testId ?? `name:${norm(r.reportedName)}`

/** What changed between two reports, row by row, as printed. Unchanged rows are left out. */
export function amendChanges(earlier: StoredResult[], amended: StoredResult[]): AmendChange[] {
  const before = new Map<string, StoredResult[]>()
  for (const r of earlier) before.set(rowKey(r), [...(before.get(rowKey(r)) ?? []), r])
  const out: AmendChange[] = []
  for (const r of amended) {
    const list = before.get(rowKey(r))
    const e = list?.shift()
    if (!e) out.push({ testName: r.reportedName, kind: 'added', before: null, after: printed(r) })
    else if (normText(printed(e)) !== normText(printed(r))) out.push({ testName: r.reportedName, kind: 'changed', before: printed(e), after: printed(r) })
  }
  for (const list of before.values()) for (const e of list) out.push({ testName: e.reportedName, kind: 'removed', before: printed(e), after: null })
  return out
}

/** ReviewView.supersedes for a report: the report it replaces and what changed. */
export function supersedesView(store: Store, reportId: string): ReviewView['supersedes'] {
  const report = store.getReport(reportId)
  if (!report) return null
  const earlier = amendmentOf(store, report.profileId, report.id)
  if (!earlier) return null
  return {
    reportId: earlier.id,
    labName: earlier.labName,
    collectedAt: earlier.collectedAt,
    changes: amendChanges(store.listReportResults(earlier.id), store.listReportResults(report.id))
  }
}
