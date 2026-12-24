// Amended reports and identical reports.
// - An amended report (same lab and accession number, marked amended) supersedes the earlier one when it is confirmed.
//   The earlier report stays viewable with status superseded; its results leave charts and the AI.
// - An original imported after its amendment was confirmed is stored superseded right away; one imported while the
//   amendment still waits for review waits too, linked to it, and is superseded when the amendment is confirmed.
// - A report already in the profile (same accession, collection date, amended or not, and identical printed rows),
//   for example a scan or photo of a PDF already imported, is refused with a plain message naming it. Units and
//   reference ranges count too (spacing and case ignored): a reprint that corrects only those is imported.
// - Two amendments of one report imported before either is confirmed: store.confirmReport keeps the later-issued one.
import { methodsDiffer, specimensDiffer } from '../../core/method'
import type { AmendChange, ReviewView } from '../../shared/types'
import type { StoredReport, StoredResult, Store } from '../db/store'
import type { ExtractedReport, PrintedDate } from '../extract/types'
import { dateLabel } from './import'

const norm = (s: string | null | undefined): string =>
  (s ?? '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '')

/** sameLab, also under the name Ali filed the printed lab as (a renamed or merged lab). */
function sameLabAs(store: Store, stored: string | null | undefined, printed: string | null | undefined): boolean {
  if (sameLab(stored, printed)) return true
  const p = printed?.replace(/\s+/g, ' ').trim()
  return !!p && sameLab(stored, store.labFor(p))
}

const labKnown = (s: string | null | undefined): boolean => norm(s) !== '' && norm(s) !== 'unknownlab'

/** Same lab, ignoring case, accents, spaces and punctuation. An unknown lab name on either side counts as the same. */
export function sameLab(a: string | null | undefined, b: string | null | undefined): boolean {
  const x = norm(a)
  const y = norm(b)
  return !x || !y || x === 'unknownlab' || y === 'unknownlab' || x === y
}

/** Printed value text compared loosely: spaces dropped and a decimal comma read as a point ("5,9" = "5.9"). */
const normText = (s: string): string => s.replace(/\s+/g, '').replace(',', '.').toLowerCase()

/** Printed unit or range text compared loosely: spacing, case and the kind of dash ignored ("10 - 20" = "10–20"). */
const looseText = (s: string | null | undefined): string => (s ?? '').replace(/\s+/g, '').replace(/[\u2010-\u2015\u2212]/g, '-').toLowerCase()

/** What a printed flag says, however it is written: "H", "▲ High" and "Above range" are one flag, "HH" is another. */
const flagMeaning = (flag: string | null | undefined): string => {
  // "H*" and "HH" are the critical marks, never a plain H (audit A37).
  const critical = /^(h|l)(?:\1|[*!]+)$/i.exec((flag ?? '').replace(/\s+/g, ''))
  if (critical) return critical[1].toLowerCase().repeat(2)
  const f = norm(flag).replace(/^(high|haut|elevee?|hi|aboverange|above|abovenormal|مرتفعة?)$/, 'h').replace(/^(low|bas|basse|lo|belowrange|below|belownormal|منخفضة?)$/, 'l')
  if (f) return f
  const mark = (flag ?? '').trim()
  return /^[↑▲]$/.test(mark) ? 'h' : /^[↓▼]$/.test(mark) ? 'l' : mark
}

/** Both print a method, or both a sample, and they are known to be different ones. */
type Detailed = { method?: string | null; specimen?: string | null }
const detailChanged = (a: Detailed, b: Detailed): boolean => methodsDiffer(a.method, b.method) || specimensDiffer(a.specimen, b.specimen)

const isAmended = (r: StoredReport): boolean => r.extract?.amended === true

// ---------------------------------------------------------------------------
// Import-time checks
// ---------------------------------------------------------------------------

/** Days a printed collection date may be (one when read, two when it is ambiguous). */
function collectedDays(ext: { collected: Pick<PrintedDate, 'iso' | 'candidates'> | null }): string[] {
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
  // Name, value, unit, range and flag as printed: a reprint that corrects only one of those is a new reading, not a repeat
  // (audit A37).
  const key = (name: string, text: string, unit: string | null, ref: string | null, flag: string | null): string =>
    `${norm(name)}|${normText(text)}|${looseText(unit)}|${looseText(ref)}|${flagMeaning(flag)}`
  const want = rows.map((r) => key(r.reportedName, r.reportedText, r.unit, r.refText, r.labFlag)).sort()
  for (const r of store.reportsByAccession(profileId, ext.accession)) {
    if (!sameLabAs(store, r.labName, ext.labName) || isAmended(r) !== ext.amended || !days.includes(r.collectedAt.slice(0, 10))) continue
    const saved = store.listReportResults(r.id)
    const have = saved
      .map((x) => key(x.reportedName, x.reportedText, x.review ? x.review.printedUnit : x.unit, x.review ? x.review.printedRef : x.refText, x.review ? x.review.printedFlag : x.labFlag))
      .sort()
    // A reprint that corrects the method or the sample is a new reading too; one that prints neither says nothing.
    const other = rows.some((x) => saved.some((s) => s.reportedName === x.reportedName && detailChanged(s, x) && !saved.some((t) => t.reportedName === x.reportedName && !detailChanged(t, x))))
    if (have.length === want.length && have.every((k, i) => k === want[i]) && !other) return r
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
  /** Same report number, but the lab or the collection date does not settle that it is the same report: asked on Review. */
  askAboutId: string | null
}

/** Days a stored report's collection date may be: every date still offered while the question is open. */
function storedDays(store: Store, r: StoredReport): string[] {
  const q = store.listDateQuestions(r.id).find((x) => x.field === 'collectedAt' && !x.answer)
  return q ? q.options.map((o) => o.iso.slice(0, 10)) : [r.collectedAt.slice(0, 10)]
}

/**
 * What an incoming reading means for amendments: called by the import before the report is saved, and by Retry when
 * recovered pages change what is known (`selfId`, the report itself). Labs reuse numbers, so the number alone never
 * replaces anything (audit A2): both must name the same lab and print one and the same collection day. A lab that could
 * not be read, or a date that can mean two days, settles nothing: Review asks.
 */
export function planAmendment(store: Store, profileId: string, ext: Pick<ExtractedReport, 'accession' | 'amended' | 'labName'> & { collected: Pick<PrintedDate, 'iso' | 'candidates'> | null }, selfId: string | null = null): AmendPlan {
  const none: AmendPlan = { supersedesReportId: null, storeSuperseded: false, linkAmendmentId: null, askAboutId: null }
  if (!ext.accession) return none
  const same = store.reportsByAccession(profileId, ext.accession).filter((r) => r.id !== selfId && r.status !== 'superseded' && sameLabAs(store, r.labName, ext.labName))
  const days = collectedDays(ext)
  const oneDay = (list: string[]): string | null => (new Set(list).size === 1 ? list[0] : null)
  const day = oneDay(days)
  const sure = same.filter((r) => day !== null && labKnown(ext.labName) && labKnown(r.labName) && oneDay(storedDays(store, r)) === day)
  // The newest report first; a confirmed one before one waiting for review.
  const pick = (list: StoredReport[]): StoredReport | null => list.find((r) => r.status === 'confirmed') ?? list[0] ?? null
  if (ext.amended) {
    const target = pick(sure)
    return target ? { ...none, supersedesReportId: target.id } : { ...none, askAboutId: pick(same)?.id ?? null }
  }
  const amendment = pick(sure.filter(isAmended))
  if (!amendment) return { ...none, askAboutId: pick(same.filter(isAmended))?.id ?? null }
  // Several amendments can be here before their original: it goes under the first of them, so deleting them all still
  // brings it back (audit A1, A3).
  const link = rootOf(store, amendment.id)
  // Only an amendment already confirmed replaces the original at once. While the amendment still waits for review,
  // the original waits too: confirming the amendment supersedes it, and discarding the amendment leaves it usable.
  return { ...none, storeSuperseded: amendment.status === 'confirmed', linkAmendmentId: link }
}

/** The first report of an amendment family: the one that replaces nothing. */
function rootOf(store: Store, reportId: string): string {
  const seen = new Set<string>()
  let id = reportId
  for (let up = store.getReport(id)?.supersedesReportId; up && !seen.has(up); up = store.getReport(id)?.supersedesReportId) {
    seen.add(up)
    id = up
  }
  return id
}

/** After the original is saved: point its amendment at it, so the review shows what changed. */
export function applyAmendLink(store: Store, plan: AmendPlan, newReportId: string): void {
  if (plan.linkAmendmentId) store.setSupersedes(plan.linkAmendmentId, newReportId)
}

// ---------------------------------------------------------------------------
// Review
// ---------------------------------------------------------------------------

/** The question still worth asking: the other report is still here and in use, and this one is not linked to it. Asked on
 *  an added report too, when a page read later raised it (audit A10). */
export function amendQuestionOf(store: Store, report: StoredReport): ReviewView['amendQuestion'] {
  const q = report.extract?.amendQuestion
  if (!q || q.different || report.status === 'superseded' || report.supersedesReportId) return null
  const other = store.getReport(q.reportId)
  if (!other || other.status === 'superseded' || other.supersedesReportId === report.id) return null
  return { reportId: other.id, labName: other.labName, collectedAt: other.collectedAt, accession: report.accession, thisIsAmended: isAmended(report) }
}

/** Ali's answer: are the two reports versions of one report? The amended one replaces the other, never by itself before it is confirmed. */
export function answerAmendQuestion(store: Store, reportId: unknown, same: unknown): void {
  if (typeof reportId !== 'string') throw new Error('Report id must be text.')
  if (typeof same !== 'boolean') throw new Error('Answer yes or no.')
  const report = store.getReport(reportId)
  if (!report?.extract) throw new Error('That report is no longer in HealthLine.')
  const q = amendQuestionOf(store, report)
  if (!q) return
  const extract = { ...report.extract, amendQuestion: same ? null : { reportId: q.reportId, different: true } }
  store.transaction(() => {
    store.updateReportHeader(report.id, { extract })
    if (!same) return
    if (q.thisIsAmended) {
      store.setSupersedes(report.id, q.reportId)
      store.settleAmendment(report.id)
      return
    }
    const other = store.getReport(q.reportId)!
    store.setSupersedes(rootOf(store, other.id), report.id)
    if (other.status === 'confirmed') store.supersede(report.id)
  })
}

/**
 * After the collection date was settled: what could only be asked before may now be certain, and the reports are linked as
 * the import would have. A link made while the date could still mean another day (a report imported by an older version)
 * no longer holds when the two days differ: Review asks instead (audit A2).
 */
export function recheckAmendLinks(store: Store, reportId: string): void {
  const report = store.getReport(reportId)
  if (!report || report.status !== 'pending_review') return
  const unlink = (amended: StoredReport, original: StoredReport | null): void => {
    if (!original?.extract || !amended.extract || amended.status !== 'pending_review' || storedDays(store, original).includes(storedDays(store, amended)[0])) return
    store.setSupersedes(amended.id, null)
    store.updateReportHeader(amended.id, { extract: { ...amended.extract, amendQuestion: { reportId: original.id } } })
  }
  if (report.supersedesReportId) unlink(report, store.getReport(report.supersedesReportId))
  else for (const id of store.amendmentFamily(report.id)) {
    const child = store.getReport(id)
    if (child?.supersedesReportId === report.id) unlink(child, report)
  }
  const now = store.getReport(reportId)!
  if (!now.extract || now.extract.amendQuestion?.different || store.amendmentFamily(reportId).length > 1) return
  const plan = planAmendment(store, now.profileId, { accession: now.accession, amended: isAmended(now), labName: now.labName, collected: { iso: now.collectedAt, candidates: [] } }, reportId)
  if (!plan.supersedesReportId && !plan.linkAmendmentId) return
  store.updateReportHeader(reportId, { extract: { ...now.extract, amendQuestion: null } })
  if (plan.supersedesReportId) store.setSupersedes(reportId, plan.supersedesReportId)
  applyAmendLink(store, plan, reportId)
  if (plan.storeSuperseded) store.supersede(reportId)
}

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

const printedRange = (r: StoredResult): string | null => (r.review ? r.review.printedRef : r.refText)
const printedFlag = (r: StoredResult): string | null => (r.review ? r.review.printedFlag : r.labFlag)

/** Both printings of a row, with the lab range and the flag named only when they are what changed (audit A37). */
function whatChanged(e: StoredResult, r: StoredResult): { before: string; after: string } | null {
  const range = looseText(printedRange(e)) !== looseText(printedRange(r))
  // A flag that moves with its value goes without saying, unless it is a critical one.
  const value = normText(printed(e)) !== normText(printed(r))
  const flags = [flagMeaning(printedFlag(e)), flagMeaning(printedFlag(r))]
  const flag = flags[0] !== flags[1] && (!value || flags.some((f) => f === 'hh' || f === 'll'))
  const method = methodsDiffer(e.method, r.method)
  const sample = specimensDiffer(e.specimen, r.specimen)
  if (!value && !range && !flag && !method && !sample) return null
  const say = (x: StoredResult): string => {
    const extra = [range && `lab range ${printedRange(x)?.trim() || 'none'}`, flag && `flag ${printedFlag(x)?.trim() || 'none'}`, method && `method ${x.method}`, sample && `sample ${x.specimen}`].filter(Boolean)
    return extra.length ? `${printed(x)} (${extra.join(', ')})` : printed(x)
  }
  return { before: say(e), after: say(r) }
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
    const change = e && whatChanged(e, r)
    if (!e) out.push({ testName: r.reportedName, kind: 'added', before: null, after: printed(r) })
    else if (change) out.push({ testName: r.reportedName, kind: 'changed', ...change })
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
