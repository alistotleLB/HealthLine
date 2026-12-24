// Review: the extracted rows of one report beside the original page, corrections, date answers and confirming.
// Printed text is never altered. Corrections go through store.correctResult (append-only history) and are never
// reused for another result; only layout facts (date format) and confirmed test aliases are learned.
import { rangeStatus } from '../../core/calc'
import { fmtValue } from '../../core/format'
import { isQualitativeWord, readTypedNumber, readTypedRange } from '../../core/parse'
import { isPerFieldUnit, readInterval } from '../../core/interval'
import { canLearnLabAlias, matchTest, unitContradictsTwin } from '../../core/match'
import { reportSamplesOf, sampleContradicts, sampleKindOf, sampleNamedBy, sampleOfTest, sampleQuestion } from '../../core/sample'
import { nameFits, namesMatch, nameTokens, rivalProfile, samePerson, type PrintedPerson } from '../../core/patient'
import { checkPlausibility } from '../../core/plausibility'
import { aiTestOpen, hasNoValue, needsChecking, waitingNote, waitingRows } from '../../core/review-rules'
import { convertMeasure, isUnitlessUnit, normaliseUnit } from '../../core/units'
import type {
  AiCheckState,
  Comparator,
  CorrectionInput,
  OtherReading,
  ReaderName,
  ReviewPage,
  DateQuestion,
  Measure,
  Profile,
  RefRange,
  ReviewField,
  ReviewIssue,
  ReviewRow,
  ReviewView,
  Sex,
  TestDef
} from '../../shared/types'
import { isRealPastDate, type CorrectableField, type ReportExtract, type StoredReport, type StoredResult, type Store } from '../db/store'
import type { ExtractedReport } from '../extract/types'
import { deleteWithFiles } from './documents'
import { supersedesView, amendQuestionOf, dropWrongLinks, recheckAmendLinks } from './amend'
import { retryBatchOf, stillReading } from './batch'
import { duplicateBlocker, findDuplicates } from './duplicates'
import { dateWithFormat, formatOfAnswer, langOf, pendingNote, withPrintedTime } from './import'
import { detailsOf } from './airead'
import { listPages, pageImagePaths, pageReadings } from './pages'
import { printedDecimals } from './latest'
import { reportedStatus, resultInterval, testChoices } from './history'
import { labQuestionOf } from './labs'
import { unreadBlocker, unreadView } from './unread'

const REVIEW_FIELDS: ReviewField[] = ['test', 'value', 'unit', 'ref', 'labFlag']

/** Correction history field -> the review field it changes. */
const FIELD_OF: Record<string, ReviewField> = {
  value: 'value',
  comparator: 'value',
  qualitative: 'value',
  unit: 'unit',
  refText: 'ref',
  refLow: 'ref',
  refHigh: 'ref',
  labFlag: 'labFlag',
  testId: 'test'
}

// ---------------------------------------------------------------------------
// Parsing what Ali types: core/parse.ts readTypedNumber / readTypedRange (one reader for all typed text, audit A32)
// ---------------------------------------------------------------------------

/**
 * True when a typed value is the value Review shows for the row (core fmtValue, as the edit box is filled), so
 * pressing Enter on the filled box keeps the value as it is. Comparators may come back as "<=" for "≤".
 */
export function isShownValue(text: string, m: Measure | null): boolean {
  if (!m) return false
  const plain = (s: string): string => s.replace(/≤/g, '<=').replace(/≥/g, '>=').replace(/\s+/g, '')
  return plain(text) === plain(fmtValue(m))
}

// ---------------------------------------------------------------------------
// Plausibility (re-run on a corrected row)
// ---------------------------------------------------------------------------

/** A row with no unit for a test that has one (rows added from an unread line start this way). */
export function missingUnitIssue(defaultUnit: string): ReviewIssue {
  return { field: 'unit', kind: 'unknown_unit', severity: 'meaning', message: `Type the unit printed beside the result, such as ${defaultUnit}.` }
}

/** `asPrinted`: also with the value text as printed, to recognise a warning the import gave from the same checks. */
function checkRow(r: StoredResult, test: TestDef | null, asPrinted = false): ReviewIssue[] {
  const out: ReviewIssue[] = []
  if (r.testId === null)
    out.push({ field: 'test', kind: 'unknown_test', severity: 'check', message: 'HealthLine could not tell which test this is. Choose one.' })
  else if (unitContradictsTwin(r.testId, r.unit))
    out.push({ field: 'test', kind: 'unknown_test', severity: 'meaning', message: `The unit "${r.unit}" does not fit ${test?.name ?? 'this test'}; choose the test that matches it.` })
  else if (test && sampleContradicts(r.specimen, test.specimen))
    out.push({ field: 'test', kind: 'unknown_test', severity: 'meaning', message: sampleQuestion(r.specimen!, test.name) })
  if (r.unit && !normaliseUnit(r.unit))
    out.push({ field: 'unit', kind: 'unknown_unit', severity: 'check', message: `The unit "${r.unit}" is not one HealthLine knows.` })
  // A number with no unit, for a test measured in one: it cannot be charted or compared until the unit is typed.
  if (!r.unit && r.value !== null && test?.defaultUnit && !isUnitlessUnit(test.defaultUnit)) out.push(missingUnitIssue(test.defaultUnit))
  if (r.value === null && r.qualitative === null)
    out.push({ field: 'value', kind: 'unparsed', severity: 'meaning', message: 'The value could not be read as a number.' })
  if (r.value !== null) {
    if (r.value < 0) out.push({ field: 'value', kind: 'implausible', severity: 'meaning', message: 'A lab result cannot be negative.' })
    else if (test) {
      // The one plausibility table (core/plausibility.ts), on the value as it stands now (not the printed text,
      // which never changes): audit A32.
      const m = measureOf(r)
      const value = r.value
      out.push(
        ...[m ? fmtValue(m) : String(value), ...(asPrinted ? [r.reportedText] : [])].flatMap((text) => checkPlausibility({
          testId: test.id,
          value,
          comparator: r.comparator,
          text,
          decimals: m?.decimals ?? null,
          unit: r.unit,
          refLow: r.refLow,
          refHigh: r.refHigh
        }))
      )
    }
  }
  return out
}

/** The question checkRow asks when the unit or the sample does not fit the row's test: the 'meaning' ones about its identity. */
function isIdentityQuestion(i: ReviewIssue): boolean {
  return i.field === 'test' && i.kind === 'unknown_test' && i.severity === 'meaning'
}

/** Warnings about the value that the page reader can give for reasons this file can't check again. */
const READER_KINDS = new Set<ReviewIssue['kind']>(['implausible', 'missing_decimal', 'dropped_comparator', 'adjacent_row'])

/** Whether checkRow gives this warning about the row as printed: one only the page reader could give can't be worked out
 *  again here, so it stays when the row's test changes ("1,250" can still be 1.25: audit A34). */
function repeatable(r: StoredResult, test: TestDef | null): (i: ReviewIssue) => boolean {
  const mine = checkRow(r, test, true)
  return (i) => !READER_KINDS.has(i.kind) || mine.some((m) => m.kind === i.kind && m.message === i.message)
}

/** Which issue kinds a correction to a field makes HealthLine check again. */
const RECHECK: Record<ReviewField, ReviewIssue['kind'][]> = {
  value: ['implausible', 'unparsed', 'missing_decimal', 'dropped_comparator', 'adjacent_row', 'unknown_unit'],
  unit: ['unknown_unit', 'implausible', 'missing_decimal'],
  test: ['unknown_test', 'implausible', 'missing_decimal', 'dropped_comparator', 'unknown_unit'],
  ref: [],
  labFlag: []
}

// ---------------------------------------------------------------------------
// Patient check
// ---------------------------------------------------------------------------

export { namesMatch }

const mainPatient = (p: ReportExtract['printedPatient']): PrintedPerson => ({ name: p.name, days: p.dobIso ? [p.dobIso.slice(0, 10)] : p.dobCandidates.map((c) => c.slice(0, 10)) })

/** The family's other profiles: a printed name can fit one of them better. */
export const otherProfiles = (store: Store, profileId: string): Profile[] => store.listProfiles().filter((p) => p.id !== profileId)

/** Pages that print someone who is not this profile's person, leaving out the patient the main check already covers. */
export function otherPeople(profile: Profile, extract: ReportExtract | null, family: Profile[] = []): NonNullable<ReportExtract['pagePatients']> {
  const main = extract?.printedPatient
  if (!main) return []
  const first = mainPatient(main)
  const own = { name: profile.name, days: [profile.dateOfBirth] }
  // When page 1 already shows someone else, the main warning names them: their other pages are not listed again.
  const told = samePerson(first, own) === false || rivalProfile(profile, family, first) !== null
  const ownWords = nameTokens(profile.name)
  return (extract.pagePatients ?? []).filter((p) => {
    if (samePerson(p, own) === false || rivalProfile(profile, family, p)) return !(told && samePerson(p, first) === true)
    // A short profile name ("Rami") fits both Rami Haddad and Rami Khalil: pages that disagree with each other are
    // told too, unless this one is the profile's person by birth date or prints no other name than theirs.
    if (told || p.days.includes(profile.dateOfBirth) || nameTokens(p.name ?? '').every((w) => ownWords.includes(w))) return false
    return samePerson(p, first) === false
  })
}

/** "Page 2 is printed for Maya Khalil." for a file that also holds someone else's page. */
function otherPeopleText(profile: Profile, extract: ReportExtract | null, family: Profile[]): string | null {
  const others = otherPeople(profile, extract, family)
  if (others.length === 0) return null
  const who = others.map((p) => (p.name ? `page ${p.page} is printed for ${p.name}` : `page ${p.page} shows another date of birth (${p.dateOfBirth})`))
  const list = who.length === 1 ? who[0] : `${who.slice(0, -1).join(', ')} and ${who[who.length - 1]}`
  return `This file may hold results for more than one person: ${list}. Remove any rows that are not ${profile.name}'s.`
}

/** `family`: the other profiles, one of which the printed name may fit better (otherProfiles). */
export function patientWarning(profile: Profile, extract: ReportExtract | null, family: Profile[] = []): string | null {
  if (!extract) return null
  const p = extract.printedPatient
  const reasons: string[] = []
  const printed = mainPatient(p)
  if (!nameFits(profile, printed)) reasons.push('name')
  const dobKnown = printed.days
  if (dobKnown.length > 0 && !dobKnown.includes(profile.dateOfBirth)) reasons.push('date of birth')
  if (p.sex && p.sex !== profile.sex) reasons.push('sex')
  const others = otherPeopleText(profile, extract, family)
  const rival = reasons.length === 0 ? rivalProfile(profile, family, printed) : null
  if (rival) {
    const which = rival.better
      ? `This report may not be ${profile.name}'s: the name printed on it (${p.name}) fits ${rival.profile.name}'s profile better.`
      : `The name printed on this report (${p.name}) fits more than one profile, and no birth date on it tells them apart. Check that it is ${profile.name}'s.`
    return others ? `${which} ${others}` : which
  }
  if (reasons.length === 0) return others
  const what = reasons.length === 1 ? reasons[0] : `${reasons.slice(0, -1).join(', ')} and ${reasons[reasons.length - 1]}`
  const main = `This report may not be ${profile.name}'s: the ${what} printed on it ${reasons.length === 1 ? 'does' : 'do'} not match this profile.`
  return others ? `${main} ${others}` : main
}

// ---------------------------------------------------------------------------
// Pages of another person or another day (audit A9)
// ---------------------------------------------------------------------------

type PageFacts = Pick<StoredReport, 'id' | 'profileId' | 'status' | 'collectedAt' | 'layoutKey' | 'extract'>

const PAGE_DATE = /^Page \d+ prints another collection date \(/

/** The collection date each page prints. A report saved before these were kept has them read from its stored pages. */
function pageDatesOf(store: Store, report: PageFacts): NonNullable<ReportExtract['pageDates']> {
  if (report.extract?.pageDates) return report.extract.pageDates
  const pages = pageReadings(store, report.id)
  return pages.length > 1 ? storedPageDates(detailsOf(pages, { catalogue: store.listTests() })) : []
}

/** What a reading found printed on each page, as stored. */
export function storedPageDates(ext: Pick<ExtractedReport, 'pageCollected'>): NonNullable<ReportExtract['pageDates']> {
  return (ext.pageCollected ?? []).map((p) => ({ page: p.page, printed: p.collected.printed, days: [...new Set((p.collected.iso ? [p.collected.iso] : p.collected.candidates).map((d) => d.slice(0, 10)))] }))
}

/** The days a printed date can be, once it is known whether its report writes the day or the month first. */
export function daysInOrder(printed: string, days: string[], format: 'dmy' | 'mdy' | null | undefined): string[] {
  const day = format && days.length > 1 ? dateWithFormat(printed, format) : null
  return day && days.includes(day) ? [day] : days
}

/** Pages that print a collection date which can't be this report's, with the date as printed. */
export function pagesOfOtherDays(store: Store, report: PageFacts): Map<number, string> {
  const q = store.listDateQuestions(report.id).find((x) => x.field === 'collectedAt')
  // Nothing to compare with until the report has a date, or two it can be.
  if (q && !q.answer && (!q.printed || q.options.length === 0)) return new Map()
  const own = [report.collectedAt.slice(0, 10), ...(q && !q.answer ? q.options.map((o) => o.iso.slice(0, 10)) : [])]
  // The date he was asked about (of two readings, the page reader's comes first): whatever he answered, a page that
  // prints the same text is no other day's.
  const asked = (printed: string): boolean => !!q && (q.printed === printed || q.printed.startsWith(`${printed} / `))
  // "01/02/2025" on a page is one day once his answer, or the lab's earlier reports, say which number is the day.
  const format = (q?.answer && !q.options.some((o) => o.printed) ? formatOfAnswer(q.printed, q.answer) : null) ?? (report.layoutKey ? store.getLabLayout(report.layoutKey)?.dateFormat : null)
  const others = pageDatesOf(store, report).filter((p) => p.days.length > 0 && !daysInOrder(p.printed, p.days, format).some((d) => own.includes(d)) && !asked(p.printed))
  return new Map(others.map((p) => [p.page, p.printed]))
}

/** Every page of a report that is another day's or another person's: what it prints says nothing about this report. */
export function pagesOfOthers(store: Store, report: PageFacts): Set<number> {
  const profile = store.getProfile(report.profileId)
  const people = profile ? otherPeople(profile, report.extract, otherProfiles(store, profile.id)) : []
  return new Set([...pagesOfOtherDays(store, report).keys(), ...people.map((p) => p.page)])
}

/**
 * What must be asked about any row of a page, however the row came in (the import, Retry, the AI check, a printed line
 * Ali adds): the page prints another collection date, or, on a report already in the records, is someone else's (that
 * report's patient check is over). Only accepting the row answers it, never a correction of its value.
 */
export function pageQuestions(store: Store, report: PageFacts): (page: number | null | undefined) => ReviewIssue[] {
  const profile = store.getProfile(report.profileId)
  if (!profile) return () => []
  const people = report.status === 'confirmed' ? otherPeople(profile, report.extract, otherProfiles(store, profile.id)) : []
  const days = pagesOfOtherDays(store, report)
  const ask = (message: string): ReviewIssue => ({ field: 'value', kind: 'other_page', severity: 'meaning', message })
  return (page) => {
    const someone = people.find((p) => p.page === page)
    const printed = page ? days.get(page) : undefined
    return [
      ...(someone ? [ask(`Page ${someone.page} is printed for ${someone.name ?? 'someone with another date of birth'}. Remove this row if it is not ${profile.name}'s.`)] : []),
      ...(printed ? [ask(`Page ${page} prints another collection date (${printed}). Remove this row if it belongs to another report.`)] : [])
    ]
  }
}

/**
 * Compares every waiting report's rows with what their pages print once more: the collection date was answered or found,
 * or rows were added. A row accepted before is asked about again; a question the date now settles goes.
 */
export function recheckPageDates(store: Store, reportId: string): void {
  const report = store.getReport(reportId)
  if (report?.status !== 'pending_review') return
  const questions = pageQuestions(store, report)
  for (const r of store.listReportResults(reportId)) {
    const now = questions(r.review?.box?.page ?? r.page)
    const had = r.review?.issues ?? []
    const fresh = now.filter((i) => !had.some((h) => h.message === i.message))
    const kept = had.filter((i) => !(i.kind === 'other_page' && PAGE_DATE.test(i.message)) || now.some((n) => n.message === i.message))
    if (fresh.length === 0 && kept.length === had.length) continue
    store.setReviewIssues(r.id, [...fresh, ...kept])
    if (fresh.length && r.accepted) store.setAccepted(reportId, [r.id], false)
  }
}

// ---------------------------------------------------------------------------
// The view
// ---------------------------------------------------------------------------

function refOf(r: StoredResult): RefRange | null {
  if (r.refText === null && r.refLow === null && r.refHigh === null) return null
  return { text: r.refText ?? '', low: r.refLow, high: r.refHigh }
}

function measureOf(r: StoredResult): Measure | null {
  if (r.value === null || !Number.isFinite(r.value)) return null
  return { value: r.value, comparator: r.comparator, unit: r.unit ?? '', decimals: r.valueDecimals ?? printedDecimals(r.reportedText, r.value) }
}

type StoredReading = { readBy: ReaderName[]; readOnce: boolean; otherReading: OtherReading | null; confidence: number | null }

/**
 * Which readers found a row and whether it was read once (stored by the AI check, migration 4). No stored reading
 * = printed PDF text. A scanned row read by OCR alone while the AI check has not run (not_run, failed, running)
 * is "read once": clear ones may still be bulk-accepted (N-012). Once the check is done, a row found by one
 * reader only carries a read_by_one issue instead.
 */
export function readingOf(stored: StoredReading | undefined, aiState: AiCheckState): Pick<ReviewRow, 'readBy' | 'readOnce' | 'otherReading' | 'confidence'> {
  const readBy: ReaderName[] = stored && stored.readBy.length > 0 ? [...stored.readBy] : ['text']
  const single = readBy.length === 1 && readBy[0] !== 'text'
  const readOnce = single && (stored?.readOnce === true || aiState === 'not_run' || aiState === 'failed' || aiState === 'running') && aiState !== 'done'
  const c = stored?.confidence
  return {
    readBy,
    readOnce,
    otherReading: stored?.otherReading ?? null,
    confidence: typeof c === 'number' && Number.isFinite(c) ? c : null
  }
}

/** The AI check's stored state; nothing stored means printed text (not needed) or a scan whose check never ran. */
function aiCheckOf(store: Store, reportId: string, readings: Map<string, StoredReading>): ReviewView['aiCheck'] {
  const stored = store.getAiCheck(reportId)
  if (stored) return stored
  const scanned = [...readings.values()].some((r) => r.readBy.some((x) => x !== 'text'))
  return scanned ? { state: 'not_run', message: null } : { state: 'not_needed', message: null }
}

/** The report's pages as stored at import; reports from before Stage 2 (no page rows) are text PDFs shown as PDF pages. */
function pagesOf(store: Store, report: StoredReport): ReviewPage[] {
  let pages: ReviewPage[] = []
  try {
    pages = listPages(store, report.id)
  } catch {
    pages = []
  }
  if (pages.length > 0) return [...pages].sort((a, b) => a.page - b.page)
  if (!report.sourceFileId) return []
  return Array.from({ length: Math.max(1, report.pages) }, (_, i) => ({ page: i + 1, view: 'pdf' as const, imageId: null, reader: 'text' as const, failed: null }))
}

function rank(row: ReviewRow): number {
  if (row.issues.some((i) => i.severity === 'meaning')) return 0
  if (row.issues.length > 0) return 1
  return 2
}

function requireReport(store: Store, reportId: unknown): StoredReport {
  if (typeof reportId !== 'string') throw new Error('Report id must be text.')
  const report = store.getReport(reportId)
  if (!report) throw new Error('That report is no longer in HealthLine.')
  return report
}

export { aiTestOpen, needsChecking, waitingRows }

export function getReview(store: Store, reportId: string): ReviewView {
  // First, so nothing shown or confirmed rests on a link that doesn't hold (one saved by version 1.4.0).
  if (typeof reportId === 'string') for (const id of dropWrongLinks(store, reportId)) refreshNote(store, store.getReport(id)!)
  const report = requireReport(store, reportId)
  const profile = store.getProfile(report.profileId)
  if (!profile) throw new Error('That profile does not exist.')
  const file = report.sourceFileId ? store.getSourceFile(report.sourceFileId) : null
  const tests = new Map(store.listTests().map((t) => [t.id, t]))
  const corrections = store.correctedFields(report.id)
  const stored = store.listReportResults(report.id)
  const readings = store.listResultReadings(report.id)
  const aiCheck = aiCheckOf(store, report.id, readings)

  const rows: ReviewRow[] = stored.map((r) => {
    const measure = measureOf(r)
    const ref = refOf(r)
    const corrected = new Set<ReviewField>()
    for (const f of corrections.get(r.id) ?? []) if (FIELD_OF[f]) corrected.add(FIELD_OF[f])
    const box = r.review?.box ?? (r.page && r.bbox ? { page: r.page, ...r.bbox } : null)
    // The row says itself why accepting is not enough, also when an earlier version saved it without the question.
    const test = r.testId ? tests.get(r.testId) : undefined
    const wrongSample = test !== undefined && sampleContradicts(r.specimen, test.specimen)
    const saved = r.review?.issues ?? []
    const issues: ReviewIssue[] = wrongSample && !saved.some(isIdentityQuestion) ? [{ field: 'test', kind: 'unknown_test', severity: 'meaning', message: sampleQuestion(r.specimen!, test.name) }, ...saved] : [...saved]
    return {
      resultId: r.id,
      position: r.position,
      section: r.review?.section ?? null,
      reportedName: r.reportedName,
      reportedText: r.reportedText,
      printedUnit: r.review ? r.review.printedUnit : r.unit,
      printedRef: r.review ? r.review.printedRef : r.refText,
      printedFlag: r.review ? r.review.printedFlag : r.labFlag,
      method: r.method,
      specimen: r.specimen,
      testId: r.testId,
      testName: test?.name ?? null,
      candidates: r.review?.candidates ?? [],
      aiSuggested: r.review?.aiSuggested ?? null,
      ownTest: test?.own === true,
      wrongSample,
      measure,
      qualitative: r.qualitative,
      ref,
      status: measure ? rangeStatus(measure.value, measure.comparator, ref) : reportedStatus(r),
      interval: measure ? null : resultInterval(r),
      box,
      fieldBoxes: r.review?.fieldBoxes ?? {},
      issues: issues.sort((a, b) => (a.severity === b.severity ? 0 : a.severity === 'meaning' ? -1 : 1)),
      corrected: REVIEW_FIELDS.filter((f) => corrected.has(f)),
      // A row already in the record needs no accepting, unless a later correction raised a warning (audit A8).
      accepted: !wrongSample && (r.accepted || (r.status === 'confirmed' && issues.length === 0)),
      added: r.status === 'confirmed',
      ...readingOf(readings.get(r.id), aiCheck.state)
    }
  })
  rows.sort((a, b) => rank(a) - rank(b) || a.position - b.position)

  const dateQuestions = store.listDateQuestions(report.id)
  const duplicates = findDuplicates(store, report.profileId, report.id)
  const unreadLines = unreadView(store, report.id)
  const amendQuestion = amendQuestionOf(store, report)
  const blockers: string[] = []
  const reading = stillReading(store, report.id)
  const unanswered = (): void => {
    const dup = duplicateBlocker(duplicates)
    if (dup) blockers.push(dup)
    const unread = unreadBlocker(unreadLines)
    // No results table was found on the scan or photo: every line holding a number is listed to add or dismiss.
    if (unread) blockers.push(report.extract?.noTable ? NO_TABLE_NOTE : unread)
    // Rows of a scan are only final once the AI check has settled them (or settled that it could not run).
    if (aiCheck.state === 'running') blockers.push('The AI check is still reading the page images. Wait for it to finish.')
    else if (reading) blockers.push('HealthLine is still reading pages of this report. Wait for it to finish.')
  }
  if (report.status === 'pending_review') {
    for (const q of dateQuestions) {
      if (q.answer) continue
      const what = q.field === 'collectedAt' ? 'collection date' : 'report date'
      if (q.options.some((o) => o.printed)) blockers.push(`Choose the ${what}: two readings of the page give different dates.`)
      else if (q.options.length > 1) blockers.push(`Choose the ${what}: "${q.printed}" can be read two ways.`)
      else blockers.push(`Enter the ${what}: HealthLine could not read one on the report.`)
    }
    const open = waitingRows(rows, duplicates).filter(needsChecking).length
    if (open > 0) blockers.push(`${open} ${open === 1 ? 'row still needs' : 'rows still need'} checking. Accept or correct each one.`)
    if (amendQuestion) blockers.push('Say whether this is another version of a report already in HealthLine.')
    unanswered()
  } else if (report.status === 'confirmed') {
    // N-018: a report added automatically with rows waiting; each is accepted, corrected or removed, then added.
    const open = waitingRows(rows, duplicates).filter(needsChecking).length
    if (open > 0) blockers.push(`${open} ${open === 1 ? 'row still needs' : 'rows still need'} checking. Accept, correct or remove each one.`)
    if (amendQuestion) blockers.push('Say whether this is another version of a report already in HealthLine.')
    unanswered()
  }

  const p = report.extract?.printedPatient
  const family = otherProfiles(store, profile.id)
  return {
    report: {
      id: report.id,
      profileId: report.profileId,
      labName: report.labName,
      printedLabName: report.extract?.printedLabName && report.extract.printedLabName !== report.labName ? report.extract.printedLabName : null,
      labQuestion: labQuestionOf(store, report),
      labLocation: report.labLocation,
      collectedAt: report.collectedAt,
      reportDate: report.reportDate,
      fasting: report.fasting,
      pages: report.pages,
      status: report.status,
      confirmedAt: report.confirmedAt,
      sourceKind: report.sourceKind,
      pendingNote: report.pendingNote,
      samples: store.reportSamples(report.id),
      accession: report.accession,
      fileName: file?.originalName ?? null
    },
    sourceFileId: report.sourceFileId,
    // The birth date as a calendar date when it was read unambiguously, otherwise the text as printed.
    printedPatient: { name: p?.name ?? null, dateOfBirth: p?.dobIso?.slice(0, 10) ?? p?.dateOfBirth ?? null, sex: (p?.sex ?? null) as Sex | null },
    patientWarning: report.status === 'pending_review' ? patientWarning(profile, report.extract, family) : null,
    otherPatients: report.status === 'pending_review' ? otherPeople(profile, report.extract, family).map((o) => ({ page: o.page, name: o.name, dateOfBirth: o.dateOfBirth })) : [],
    linesUnchecked: report.status !== 'superseded' && report.extract?.linesUnchecked === true,
    stillReading: reading,
    retryBatchId: retryBatchOf(store, report.id),
    dateQuestions,
    rows,
    blockers,
    pages: pagesOf(store, report),
    aiCheck,
    duplicates,
    supersedes: supersedesView(store, report.id),
    amendQuestion,
    unreadLines,
    autoAdded: report.extract?.autoAdded ?? null,
    aiFirst: report.extract?.aiFirst === true,
    tests: testChoices(store, true)
  }
}

/** Review's note for a scan or photo imported without a results table (ReportExtract.noTable). */
export const NO_TABLE_NOTE = 'HealthLine could not find the results table on this page. Add each result line below, or dismiss it.'

export function refreshNote(store: Store, report: StoredReport): void {
  if (report.status === 'confirmed') {
    // An added report with rows waiting (N-018): the note counts them until none is left.
    const view = getReview(store, report.id)
    const note = waitingNote(waitingRows(view.rows, view.duplicates).length + view.unreadLines.filter((l) => l.answer === null).length)
    store.setPendingNote(report.id, view.amendQuestion ? [note, 'Another version?'].filter(Boolean).join(', ') : note)
    return
  }
  if (report.status !== 'pending_review') return
  const view = getReview(store, report.id)
  const open = view.dateQuestions.filter((q) => !q.answer).length
  // Printed lines not read count as rows to check on Latest's pending note.
  const toCheck = waitingRows(view.rows, view.duplicates).filter((r) => r.issues.length > 0 && needsChecking(r)).length + view.unreadLines.filter((l) => l.answer === null).length
  store.setPendingNote(report.id, pendingNote(store, report.profileId, report.id, open, toCheck, report.supersedesReportId !== null))
}

export function acceptRows(store: Store, reportId: string, resultIds: unknown): ReviewView {
  const report = requireReport(store, reportId)
  if (!Array.isArray(resultIds) || resultIds.some((id) => typeof id !== 'string')) throw new Error('Row ids must be a list of text.')
  if (report.status === 'superseded') throw new Error('This report was replaced by an amended report.')
  if (report.status === 'pending_review' || report.status === 'confirmed') {
    // A row with no value can't be accepted as it is (audit A27): alone it says so, among others it stays to be checked.
    const ids = (resultIds as string[]).filter((id) => {
      const r = store.getResult(id)
      return !r || !hasNoValue({ measure: measureOf(r), qualitative: r.qualitative })
    })
    if (ids.length === 0 && resultIds.length > 0) throw new Error('This row has no result yet. Type the value printed on the report, or remove the row.')
    // Nor can one whose printed sample is not its test's: a urine creatinine is never filed as the blood test.
    const tests = new Map(store.listTests().map((t) => [t.id, t]))
    const fits = ids.filter((id) => {
      const r = store.getResult(id)
      const test = r?.testId ? tests.get(r.testId) : undefined
      return !r || !test || !sampleContradicts(r.specimen, test.specimen)
    })
    if (fits.length === 0 && ids.length > 0) throw new Error("The sample printed for this row does not fit its test. Choose the test that matches it, or correct the sample.")
    store.setAccepted(report.id, fits)
    refreshNote(store, report)
  }
  return getReview(store, report.id)
}

function validCorrection(input: unknown): CorrectionInput {
  const i = input as CorrectionInput | null
  if (!i || typeof i !== 'object') throw new Error('A correction needs a row, a field and a value.')
  if (typeof i.resultId !== 'string') throw new Error('Row id must be text.')
  if (!REVIEW_FIELDS.includes(i.field as ReviewField) && i.field !== 'method' && i.field !== 'specimen') throw new Error('That field cannot be corrected.')
  if (typeof i.value !== 'string' || i.value.length > 200) throw new Error('The correction must be text of at most 200 characters.')
  if (i.reason !== undefined && i.reason !== null && (typeof i.reason !== 'string' || i.reason.length > 500)) throw new Error('The reason must be short text.')
  return i
}

export function correctRow(store: Store, input: unknown): ReviewView {
  const c = validCorrection(input)
  const result = store.getResult(c.resultId)
  if (!result) throw new Error('That row is no longer in HealthLine.')
  const report = requireReport(store, result.reportId)
  if (report.status === 'superseded') throw new Error('This report was replaced by an amended report and cannot be corrected.')
  const reason = c.reason ?? null
  const text = c.value.trim()
  const decimalComma = report.extract?.decimalComma ?? null

  // The method and sample decide which results can be compared. A sample can also show the test is another one: a urine
  // creatinine must not stay, or feed calculations, as the blood test (audit A26).
  if (c.field === 'method' || c.field === 'specimen') {
    if (text.length > 80) throw new Error('Use at most 80 characters.')
    if ((text || null) === result[c.field]) return getReview(store, report.id)
    store.transaction(() => {
      store.correctResult(result.id, c.field as 'method' | 'specimen', text || null, reason)
      if (c.field !== 'specimen') return
      const updated = store.getResult(result.id)!
      const asked = checkRow(updated, updated.testId ? store.getTest(updated.testId) : null).filter(isIdentityQuestion)
      store.setReviewIssues(result.id, [...asked, ...(updated.review?.issues ?? []).filter((i) => !isIdentityQuestion(i))], result)
      if (asked.length) store.setAccepted(report.id, [result.id], false)
      if (asked.length) store.reopenResult(result.id)
    })
    refreshNote(store, report)
    return getReview(store, report.id)
  }
  const field: ReviewField = c.field

  let changed = false
  const set = (field: CorrectableField, value: string | number | null, old: string | number | null): void => {
    if (value === old) return
    store.correctResult(result.id, field, value, reason)
    changed = true
  }

  store.transaction(() => {
    switch (field) {
      case 'value': {
        // The value as Review shows it (the filled edit box): unchanged, never read again (audit A1).
        if (isShownValue(text, measureOf(result))) break
        // A row with no number (unread, a word, or a range of counts): a typed word result ("Negative",
        // "Clear amber") or a typed range of counts ("0 - 2") is kept as text, exactly as typed.
        if (result.value === null && (readInterval(text) || text.split(/\s+/).every((w) => isQualitativeWord(w)))) {
          set('qualitative', text.trim(), result.qualitative)
          break
        }
        // The other way round: the row has a number and the report prints a word (or, per field, a range of counts).
        if (result.value !== null && (isQualitativeWord(text) || (readInterval(text) && isPerFieldUnit(result.unit)))) {
          set('value', null, result.value)
          set('comparator', null, result.comparator)
          set('qualitative', text, result.qualitative)
          store.setValueDecimals(result.id, null)
          break
        }
        const parsed = readTypedNumber(text, decimalComma)
        if (parsed && 'error' in parsed) throw new Error(parsed.error)
        if (parsed) {
          set('value', parsed.value, result.value)
          set('comparator', parsed.comparator, result.comparator)
          set('qualitative', null, result.qualitative) // a number replaces the word (audit A29)
          store.setValueDecimals(result.id, parsed.decimals)
        } else if (result.qualitative !== null && text) {
          set('qualitative', text, result.qualitative)
        } else throw new Error('Type a number such as 0.08 or <0.01.')
        break
      }
      case 'unit': {
        if (!text || text.length > 40) throw new Error('Type a unit such as mg/dL or mmol/L.')
        set('unit', normaliseUnit(text) ?? text, result.unit)
        break
      }
      case 'ref': {
        if (!text) {
          set('refText', null, result.refText)
          set('refLow', null, result.refLow)
          set('refHigh', null, result.refHigh)
          break
        }
        // The range as printed (the filled edit box): unchanged, never read again.
        if (text === (result.refText ?? '').trim()) break
        const range = readTypedRange(text, decimalComma)
        if (range && 'error' in range) throw new Error(range.error)
        if (!range) throw new Error('Type a range such as 3.5 - 5.0, < 200 or > 40.')
        set('refText', range.text, result.refText)
        set('refLow', range.low, result.refLow)
        set('refHigh', range.high, result.refHigh)
        break
      }
      case 'test': {
        // N-020: "Keep as its own test" makes (or reuses) the lab's own test for the printed name.
        const test = text === OWN_TEST ? store.getTest(store.ensureOwnTest(result.reportedName, result.review?.printedUnit ?? result.unit, result.value === null && result.qualitative !== null ? 'qualitative' : 'quantitative')) : store.getTest(text)
        if (!test) throw new Error('Choose a test from the list.')
        set('testId', test.id, result.testId)
        // The alias for this lab is learned only when the report is confirmed (see confirmReport).
        break
      }
      case 'labFlag': {
        if (text.length > 20) throw new Error('A flag is at most 20 characters, such as H or L.')
        set('labFlag', text || null, result.labFlag)
        break
      }
    }

    // Keeping the shown reading where the two readers differed is a decision too: it is recorded (same value, with
    // the reason), so the field counts as checked and the reading choice does not open again.
    if (!changed && (result.review?.issues ?? []).some((i) => i.field === field && i.kind === 'readers_disagree')) {
      const keep: CorrectableField =
        field === 'value' ? (result.value === null && result.qualitative !== null ? 'qualitative' : 'value') : field === 'ref' ? 'refText' : field === 'test' ? 'testId' : field
      const current = { value: result.value, qualitative: result.qualitative, unit: result.unit, refText: result.refText, testId: result.testId, labFlag: result.labFlag }[keep as string] ?? null
      store.correctResult(result.id, keep, current as string | number | null, reason ?? 'Kept the shown reading')
    }

    // Re-check the corrected row. Issues on the corrected field are resolved by Ali; the rest stay.
    const updated = store.getResult(result.id)!
    const recheck = new Set(RECHECK[field])
    // A new unit can contradict the test (% on an absolute count) or settle that; every other question about which
    // test the row is stays.
    const again = (i: ReviewIssue): boolean => recheck.has(i.kind) || (field === 'unit' && isIdentityQuestion(i))
    // A value warning only the reader could give (its decimals don't match the range, it may belong to the next row) can't
    // be worked out again here, so it stays until its own field is corrected or the row accepted (audit A34).
    const checkable = repeatable(result, result.testId ? store.getTest(result.testId) : null)
    // Whose page it is, and of which day, is not answered by typing a value (audit A9): only by accepting the row.
    const kept = (updated.review?.issues ?? []).filter((i) => i.kind === 'other_page' || (i.field !== field && !(again(i) && checkable(i))))
    const fresh = checkRow(updated, updated.testId ? store.getTest(updated.testId) : null).filter(
      (i) => again(i) && (isIdentityQuestion(i) || !kept.some((k) => k.kind === i.kind && k.field === i.field))
    )
    store.setReviewIssues(result.id, [...kept, ...fresh], result)
    // A new warning must be looked at: accepted rows, and rows already in the records, show none (audit A8).
    const known = (i: ReviewIssue): boolean => (result.review?.issues ?? []).some((b) => b.kind === i.kind && b.field === i.field && b.message === i.message)
    if (updated.accepted && fresh.some((i) => isIdentityQuestion(i) || !known(i))) store.setAccepted(report.id, [result.id], false)
    // A result whose sample or unit now says it is another test leaves the records until that is settled.
    if (fresh.some(isIdentityQuestion)) store.reopenResult(result.id)
  })
  refreshNote(store, report)
  return getReview(store, report.id)
}

/**
 * After Retry read a missing page: rows saved before it were matched without what that page prints. When the whole
 * report names a urine, semen or stool sample, or a row turns out to stand under a heading or beside a sample that does
 * ("URINE"), their blood tests are matched again as if every page had been read at once, so a urine creatinine never stays a blood one. Tests Ali chose himself, and rows that print a blood sample of
 * their own, are left alone. A row that changes is no longer accepted, and one already in the records leaves them until
 * it is checked. `printedOf` gives a row's heading and sample from a new reading of the whole report, when there is one.
 */
export function rematchSamples(store: Store, reportId: string, pageText: string, printedOf: Map<string, { section: string | null; specimen: string | null }> = new Map()): void {
  const report = store.getReport(reportId)
  const samples = reportSamplesOf(pageText)
  if (!report) return
  const tests = store.listTests()
  for (const r of store.listReportResults(reportId)) {
    const test = tests.find((t) => t.id === r.testId)
    const corrected = store.listCorrections(r.id).map((c) => c.field)
    const now = printedOf.get(r.id)
    const newSpecimen = r.specimen === null && !corrected.includes('specimen') ? (now?.specimen ?? null) : null
    if (newSpecimen) store.setPrintedSpecimen(r.id, newSpecimen)
    const specimen = r.specimen ?? newSpecimen
    if (!test || sampleOfTest(test.specimen) !== 'blood' || sampleKindOf(specimen) === 'blood') continue
    if (corrected.includes('testId')) continue
    // The row's own new sign: a sample printed for it, else a heading that names one.
    const section = sampleNamedBy(newSpecimen) ? newSpecimen : (now?.section ?? r.review?.section ?? null)
    const sample = samples.named[0] ?? (section !== (r.review?.section ?? null) ? sampleNamedBy(section) : null)
    if (!sample) continue
    const found = matchTest(r.reportedName, tests, store.listLabAliases(), { labName: report.labName, unit: r.review?.printedUnit ?? r.unit, fasting: report.fasting, section, report: samples })
    if (found.testId === r.testId) continue
    const settled = r.accepted || r.status === 'confirmed'
    store.reopenResult(r.id)
    if (settled && r.review?.aiSuggested === r.testId) {
      // Ali accepted the AI's suggestion: his choice stays, but this page was not there when he made it, so he is asked.
      const ask: ReviewIssue = { field: 'test', kind: 'unknown_test', severity: 'check', message: `Another page says this report is a ${sample} test. Check that ${test.name} is right.` }
      store.setReviewIssues(r.id, [...(r.review.issues ?? []), ask])
      store.setAccepted(reportId, [r.id], false)
      continue
    }
    // The test it was stays among the choices, and counts for calculations while the question is open.
    store.setMatchedTest(r.id, found.testId, [...found.candidates.filter((c) => c.testId !== test.id), { testId: test.id, name: test.name }], section)
    const updated = store.getResult(r.id)!
    const checkable = repeatable(r, test)
    const kept = (updated.review?.issues ?? []).filter((i) => !(RECHECK.test.includes(i.kind) && checkable(i)))
    const fresh = checkRow(updated, found.testId ? (store.getTest(found.testId) ?? null) : null).filter((i) => RECHECK.test.includes(i.kind) && !kept.some((k) => k.kind === i.kind && k.field === i.field))
    // A row already accepted is never changed without asking (audit A31).
    const asked: ReviewIssue[] =
      settled && ![...kept, ...fresh].some((i) => i.field === 'test')
        ? [{ field: 'test', kind: 'unknown_test', severity: 'check', message: `Another page says this report is a ${sample} test, so this row is no longer read as ${test.name}. Check the test.` }]
        : []
    store.setReviewIssues(r.id, [...kept, ...fresh, ...asked])
  }
}

export function answerDate(store: Store, reportId: string, field: unknown, iso: unknown): ReviewView {
  const report = requireReport(store, reportId)
  if (field !== 'collectedAt' && field !== 'reportDate') throw new Error('Field must be collectedAt or reportDate.')
  if (typeof iso !== 'string') throw new Error('The date must be text such as 2025-05-04.')
  if (report.status !== 'pending_review') throw new Error('Dates can only be answered before the report is confirmed.')
  const q: DateQuestion | undefined = store.listDateQuestions(report.id).find((x) => x.field === field)
  if (!q) throw new Error('There is no date question for that field.')
  const day = iso.slice(0, 10)
  // One of the dates offered, or a date typed in the box: either way a real date, not after today (a question saved
  // by an older version may still offer a later one).
  if (!isRealPastDate(day)) throw new Error('Enter a real date, not after today, such as 2025-05-04.')

  // Two readings disagreed: the answer settles which reading was right, not how the lab writes dates.
  const disputed = q.options.some((o) => o.printed)
  const printedAs = q.options.find((o) => o.iso.slice(0, 10) === day)?.printed ?? q.printed
  store.transaction(() => {
    store.answerDateQuestion(report.id, field, day)
    store.setReportDate(report.id, field, withPrintedTime(printedAs, day))
    // Learn the layout's date format (never a value) so later reports from this layout are read the same way.
    const format = q.options.length >= 2 && !disputed ? formatOfAnswer(q.printed, day) : null
    if (report.layoutKey && format) store.rememberDateFormat(report.layoutKey, report.labName, format)
    // The report prints all its dates the same way: answer its other open date question with the same reading.
    if (format) {
      for (const other of store.listDateQuestions(report.id)) {
        if (other.field === field || other.answer || other.options.length < 2 || other.options.some((o) => o.printed)) continue
        const match = other.options.find((o) => formatOfAnswer(other.printed, o.iso.slice(0, 10)) === format)
        if (!match) continue
        const otherDay = match.iso.slice(0, 10)
        store.answerDateQuestion(report.id, other.field, otherDay)
        store.setReportDate(report.id, other.field, withPrintedTime(other.printed, otherDay))
      }
    }
  })
  recheckPageDates(store, report.id)
  recheckAmendLinks(store, report.id)
  refreshNote(store, store.getReport(report.id)!)
  return getReview(store, report.id)
}

/** The value Review sends to keep a row as the lab's own test (N-020). */
export const OWN_TEST = '__own__'

/** A row teaches its lab an alias when Ali chose its test, or accepted the AI's suggestion (N-020). */
function learnsAlias(row: ReviewRow): boolean {
  return row.corrected.includes('test') || (!!row.aiSuggested && row.testId === row.aiSuggested && row.accepted)
}

export function confirmReport(store: Store, reportId: string, opts: unknown): { confirmed: number } {
  const report = requireReport(store, reportId)
  const patientConfirmed = (opts as { patientConfirmed?: unknown } | null)?.patientConfirmed === true
  if (report.status === 'superseded') throw new Error('This report was replaced by an amended report and cannot be confirmed again.')
  if (report.status === 'confirmed') return addWaitingRows(store, report)
  const view = getReview(store, report.id)
  if (view.blockers.length > 0) throw new Error(view.blockers.join(' '))
  if (view.patientWarning && !patientConfirmed) throw new Error(`${view.patientWarning} Confirm that it belongs in this profile first.`)
  store.transaction(() => {
    // A confirmed test identity is the one thing learned from a row: an alias for this lab, from the row's
    // final test. Learned only now, so a wrong pick that was later changed, or a discarded report, teaches nothing.
    const lang = langOf(report.extract?.language ?? 'en')
    for (const row of view.rows) {
      if (!learnsAlias(row) || !row.testId || !report.labName) continue
      if (!canLearnLabAlias(row.reportedName, row.testId)) continue
      store.addLabAlias(row.testId, row.reportedName, lang, report.labName)
    }
    store.confirmReport(report.id) // also marks the profile's AI summaries outdated
  })
  return { confirmed: waitingRows(view.rows, view.duplicates).length }
}

/** An added report's waiting rows, once each is checked, join the record (N-018). */
function addWaitingRows(store: Store, report: StoredReport): { confirmed: number } {
  const view = getReview(store, report.id)
  const waiting = waitingRows(view.rows, view.duplicates)
  if (waiting.length === 0) return { confirmed: 0 }
  if (view.blockers.length > 0) throw new Error(view.blockers.join(' '))
  store.transaction(() => {
    const lang = langOf(report.extract?.language ?? 'en')
    for (const row of waiting) {
      if (!learnsAlias(row) || !row.testId || !report.labName) continue
      if (!canLearnLabAlias(row.reportedName, row.testId)) continue
      store.addLabAlias(row.testId, row.reportedName, lang, report.labName)
    }
    store.confirmWaitingRows(
      report.id,
      waiting.map((r) => r.resultId)
    )
  })
  refreshNote(store, store.getReport(report.id)!)
  return { confirmed: waiting.length }
}

/**
 * Removes one row from a pending or added report (N-018: every result can be removed). Its page stays; an
 * amended report's replaced original is never touched. Returns the updated review.
 */
export function removeRow(store: Store, reportId: string, resultId: string): ReviewView {
  const report = requireReport(store, reportId)
  if (report.status === 'superseded') throw new Error('This report was replaced by an amended report and cannot be changed.')
  const result = store.getResult(resultId)
  if (!result || result.reportId !== report.id) throw new Error('That row is no longer in this report.')
  store.deleteResult(result.id)
  store.pruneOwnTests()
  refreshNote(store, store.getReport(report.id)!)
  return getReview(store, report.id)
}

export function discardReport(store: Store, reportId: string): void {
  const report = requireReport(store, reportId)
  deleteReportWithFiles(store, report.id, () => store.deletePendingReport(report.id).storedPath)
}

/**
 * Discards or deletes a report together with its page pictures and its stored original: all of it or, when Windows holds
 * one of the files, nothing (audit A68). An earlier version it replaced comes back (store.restoreAfterDelete).
 */
export function deleteReportWithFiles(store: Store, reportId: string, remove: () => string | null): void {
  dropWrongLinks(store, reportId)
  const family = store.amendmentFamily(reportId).filter((id) => id !== reportId)
  deleteWithFiles(store, 'this report', () => {
    const images = pageImagePaths(store, reportId)
    const original = remove()
    return original ? [...images, original] : images
  })
  store.pruneOwnTests()
  for (const id of family) refreshNote(store, store.getReport(id)!)
}
