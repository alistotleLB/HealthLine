// Amended reports and identical reports.
// - An amended report (same lab and accession number, marked amended) supersedes the earlier one when it is confirmed.
//   The earlier report stays viewable with status superseded; its results leave charts and the AI.
// - An original imported after its amendment was confirmed is stored superseded right away; one imported while the
//   amendment still waits for review waits too, linked to it, and is superseded when the amendment is confirmed.
// - Only a settled collection day links two reports; anything less is asked about, and the answer holds for good.
// - A report already in the profile (same accession, collection date, amended or not, and identical printed rows),
//   for example a scan or photo of a PDF already imported, is refused with a plain message naming it. Units and
//   reference ranges count too (spacing and case ignored): a reprint that corrects only those is imported.
// - Two amendments of one report imported before either is confirmed: store.confirmReport keeps the later-issued one.
import { methodsDiffer, specimensDiffer } from '../../core/method'
import type { AmendChange, DateQuestion, ReviewView } from '../../shared/types'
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

type PrintedDay = Pick<PrintedDate, 'iso' | 'candidates'>

/** Days a printed collection date may be (one when read, two when it is ambiguous). */
const printedDays = (d: PrintedDay | null): string[] => (d ? (d.iso ? [d.iso] : d.candidates) : []).map((x) => x.slice(0, 10))

/** The open question about a stored report's collection date, if there is one. */
const openDate = (store: Store, r: StoredReport) => store.listDateQuestions(r.id).find((x) => x.field === 'collectedAt' && !x.answer)

/** A stored report's collection day once nothing about it is open any more, else null: until then the stored date is only
 *  a suggestion, also when it is the only one offered (audit of 1.4.0, round 3). */
function settledDay(store: Store, r: StoredReport): string | null {
  return openDate(store, r) ? null : r.collectedAt.slice(0, 10)
}

/** The date just read is the one still asked about: the same text (of two readings, either one), or the same days. */
function sameOpenDate(q: DateQuestion, read: PrintedDate | null): boolean {
  if (!q.printed || !read) return false
  if (q.printed === read.printed || q.options.some((o) => o.printed === read.printed)) return true
  const [asked, now] = [new Set(q.options.map((o) => o.iso.slice(0, 10))), new Set(printedDays(read))]
  return asked.size > 0 && asked.size === now.size && [...asked].every((d) => now.has(d))
}

/**
 * A report already in the profile that this reading repeats exactly (rows as printed), or null. `collected` is the date
 * as the import settles it: the lab's remembered format can tell 1 February from 2 January.
 */
export function identicalReport(store: Store, profileId: string, ext: ExtractedReport, collected: PrintedDay | null = ext.collected): StoredReport | null {
  if (!ext.accession) return null
  const days = printedDays(collected)
  const rows = ext.rows.filter((r) => r.current)
  if (days.length === 0 || rows.length === 0) return null
  // Name, value, unit, range and flag as printed: a reprint that corrects only one of those is a new reading, not a repeat
  // (audit A37).
  const key = (name: string, text: string, unit: string | null, ref: string | null, flag: string | null): string =>
    `${norm(name)}|${normText(text)}|${looseText(unit)}|${looseText(ref)}|${flagMeaning(flag)}`
  const want = rows.map((r) => ({ row: r, key: key(r.reportedName, r.reportedText, r.unit, r.refText, r.labFlag) }))
  for (const r of store.reportsByAccession(profileId, ext.accession)) {
    // A date still open is compared as printed: a clear date that is one of the two it can be may be the other report's.
    const q = openDate(store, r)
    const sameDay = q ? sameOpenDate(q, ext.collected) : days.includes(r.collectedAt.slice(0, 10))
    if (!sameLabAs(store, r.labName, ext.labName) || isAmended(r) !== ext.amended || !sameDay) continue
    const saved = store
      .listReportResults(r.id)
      .map((x) => ({ row: x, key: key(x.reportedName, x.reportedText, x.review ? x.review.printedUnit : x.unit, x.review ? x.review.printedRef : x.refText, x.review ? x.review.printedFlag : x.labFlag) }))
    // Row by row: a reprint that corrects the method or the sample is a new reading too; one that prints neither says nothing.
    if (pairAll(want, saved, (a, b) => a.key === b.key && !detailChanged(a.row, b.row))) return r
  }
  return null
}

/** Can every item of one list be paired with its own item of the other? */
function pairAll<A, B>(a: A[], b: B[], fits: (x: A, y: B) => boolean): boolean {
  if (a.length !== b.length) return false
  const pairOf = new Map<B, A>()
  const place = (x: A, tried: Set<B>): boolean => {
    for (const y of b) {
      if (tried.has(y) || !fits(x, y)) continue
      tried.add(y)
      const holder = pairOf.get(y)
      if (holder !== undefined && !place(holder, tried)) continue
      pairOf.set(y, x)
      return true
    }
    return false
  }
  return a.every((x) => place(x, new Set()))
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

/**
 * What an incoming reading means for amendments: called by the import before the report is saved, and by planAgain for a
 * report already here (`selfId`). Labs reuse numbers, so the number alone never replaces anything (audit A2): both must
 * name the same lab and have one and the same settled collection day. A lab that could not be read, or a date that is still
 * open, settles nothing: Review asks. Reports Ali called different are left alone, whichever of them he said it on, and
 * when two of those both fit he is asked which one it is.
 */
export function planAmendment(store: Store, profileId: string, ext: Pick<ExtractedReport, 'accession' | 'amended' | 'labName'> & { collected: PrintedDay | null }, selfId: string | null = null): AmendPlan {
  const none: AmendPlan = { supersedesReportId: null, storeSuperseded: false, linkAmendmentId: null, askAboutId: null }
  if (!ext.accession) return none
  const own = selfId ? store.amendmentFamily(selfId) : []
  const same = store
    .reportsByAccession(profileId, ext.accession)
    .filter((r) => !own.includes(r.id) && r.status !== 'superseded' && sameLabAs(store, r.labName, ext.labName) && !(selfId && store.keptApart(selfId, r.id)))
  const days = new Set(printedDays(ext.collected))
  const day = days.size === 1 ? [...days][0] : null
  const sure = same.filter((r) => day !== null && labKnown(ext.labName) && labKnown(r.labName) && settledDay(store, r) === day)
  // The newest report first; a confirmed one before one waiting for review.
  const pick = (list: StoredReport[]): StoredReport | null => list.find((r) => r.status === 'confirmed') ?? list[0] ?? null
  const oneReport = (list: StoredReport[]): boolean => !list.some((a, i) => list.slice(i + 1).some((b) => store.keptApart(a.id, b.id)))
  if (ext.amended) {
    const target = oneReport(sure) ? pick(sure) : null
    return target ? { ...none, supersedesReportId: target.id } : { ...none, askAboutId: pick(same)?.id ?? null }
  }
  const amendments = sure.filter(isAmended)
  const amendment = oneReport(amendments) ? pick(amendments) : null
  if (!amendment) return { ...none, askAboutId: pick(same.filter(isAmended))?.id ?? null }
  // Several amendments can be here before their original: it goes under the first of them, so deleting them all still
  // brings it back (audit A1, A3).
  const link = rootOf(store, amendment.id)
  // Only an amendment already confirmed replaces the original at once. While the amendment still waits for review,
  // the original waits too: confirming the amendment supersedes it, and discarding the amendment leaves it usable.
  return { ...none, storeSuperseded: amendment.status === 'confirmed', linkAmendmentId: link }
}

/**
 * Plans a saved report again with what is known about it now, exactly as an import would (a page recovered by Retry, a
 * date answered, a link that did not hold). A report that already amends another, or an original that already has its
 * amendment, is left as it is.
 */
export function planAgain(store: Store, reportId: string): void {
  const r = store.getReport(reportId)
  if (!r || r.status === 'superseded' || r.supersedesReportId || (!isAmended(r) && store.amendmentFamily(r.id).length > 1)) return
  const day = settledDay(store, r)
  const plan = planAmendment(store, r.profileId, { accession: r.accession, amended: isAmended(r), labName: r.labName, collected: day ? { iso: day, candidates: [] } : null }, r.id)
  if (r.extract && (r.extract.amendQuestion?.reportId ?? null) !== plan.askAboutId)
    store.updateReportHeader(r.id, { extract: { ...r.extract, amendQuestion: plan.askAboutId ? { reportId: plan.askAboutId } : null } })
  if (!plan.supersedesReportId && !plan.linkAmendmentId) return
  if (plan.supersedesReportId) store.setSupersedes(r.id, plan.supersedesReportId)
  applyAmendLink(store, plan, r.id)
  if (r.status === 'confirmed') store.settleAmendment(r.id)
  else if (plan.storeSuperseded) store.supersede(r.id)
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

/** The question still worth asking (store.openAmendQuestion). Asked on an added report too, when a page read later raised it
 *  (audit A10). */
export function amendQuestionOf(store: Store, report: StoredReport): ReviewView['amendQuestion'] {
  const other = store.openAmendQuestion(report)
  return other && { reportId: other.id, labName: other.labName, collectedAt: other.collectedAt, accession: report.accession, thisIsAmended: isAmended(report) }
}

/** Ali's answer: are the two reports versions of one report? The amended one replaces the other, never by itself before it is confirmed. */
export function answerAmendQuestion(store: Store, reportId: unknown, same: unknown): void {
  if (typeof reportId !== 'string') throw new Error('Report id must be text.')
  if (typeof same !== 'boolean') throw new Error('Answer yes or no.')
  if (!store.getReport(reportId)?.extract) throw new Error('That report is no longer in HealthLine.')
  store.transaction(() => {
    dropWrongLinks(store, reportId)
    const report = store.getReport(reportId)!
    const q = amendQuestionOf(store, report)
    if (!q) return
    if (!same) {
      store.saveAmendAnswer(report.id, q.reportId, false)
      planAgain(store, report.id) // another report with this number may still have to be asked about
      return
    }
    const [amended, original] = q.thisIsAmended ? [report.id, q.reportId] : [rootOf(store, q.reportId), report.id]
    store.saveAmendAnswer(report.id, q.thisIsAmended ? original : amended, true)
    store.updateReportHeader(report.id, { extract: { ...store.getReport(report.id)!.extract!, amendQuestion: null } })
    store.setSupersedes(amended, original)
    if (report.status === 'confirmed') store.settleAmendment(report.id)
    else if (!q.thisIsAmended && store.getReport(q.reportId)!.status === 'confirmed') store.supersede(report.id)
  })
}

/**
 * Links that don't hold: an amendment still waiting for review that points at a report of another day, of a day nobody
 * has settled, or of a lab that is another or that nobody could read, without Ali having said they are one report (version 1.4.0 linked by the number alone). They are undone and
 * asked about instead, before anything is replaced. Every screen and action that uses a link comes through here first.
 * Returns the reports that changed.
 */
export function dropWrongLinks(store: Store, reportId: string): string[] {
  const changed: string[] = []
  for (const id of store.getReport(reportId) ? store.amendmentFamily(reportId) : []) {
    const amended = store.getReport(id)
    const original = amended?.supersedesReportId ? store.getReport(amended.supersedesReportId) : null
    if (!amended?.extract || !original || amended.status !== 'pending_review' || store.amendAnswer(amended.id, original.id)) continue
    const day = settledDay(store, amended)
    if (day === null) continue // its own open date is answered before it can be confirmed
    const oneLab = labKnown(amended.labName) && labKnown(original.labName) && sameLabAs(store, original.labName, amended.labName)
    if (oneLab && settledDay(store, original) === day) continue
    store.transaction(() => {
      store.setSupersedes(amended.id, null)
      // Older versions could retire the original while the amendment still waited.
      if (!store.amendmentFamily(original.id).some((x) => store.getReport(x)?.status === 'confirmed')) store.restoreUnconfirmedOriginal(original.id)
      planAgain(store, amended.id)
      const now = store.getReport(amended.id)!
      if (!now.supersedesReportId && !now.extract?.amendQuestion) store.updateReportHeader(now.id, { extract: { ...now.extract!, amendQuestion: { reportId: original.id } } })
    })
    changed.push(amended.id, original.id)
  }
  return changed
}

/** After a date was settled: what could only be asked before may now be certain, and the reports are linked as the import
 *  would have; a link that no longer holds is asked about instead (audit A2). */
export function recheckAmendLinks(store: Store, reportId: string): void {
  if (store.getReport(reportId)?.status !== 'pending_review') return
  dropWrongLinks(store, reportId)
  planAgain(store, reportId)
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
