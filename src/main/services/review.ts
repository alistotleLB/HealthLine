// Review: the extracted rows of one report beside the original page, corrections, date answers and confirming.
// Printed text is never altered. Corrections go through store.correctResult (append-only history) and are never
// reused for another result; only layout facts (date format) and confirmed test aliases are learned.
import { rangeStatus } from '../../core/calc'
import { parseNumber } from '../../core/parse'
import { canLearnLabAlias } from '../../core/match'
import { convertMeasure, normaliseUnit } from '../../core/units'
import type {
  AiCheckState,
  Comparator,
  CorrectionInput,
  OtherReading,
  ReaderName,
  ReviewPage,
  DateQuestion,
  DuplicateQuestion,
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
import { removeOriginal } from '../files'
import { supersedesView } from './amend'
import { duplicateBlocker, findDuplicates } from './duplicates'
import { formatOfAnswer, langOf, pendingNote, withPrintedTime } from './import'
import { deletePageImages, listPages } from './pages'
import { printedDecimals } from './latest'
import { testChoices } from './history'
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
// Parsing what Ali types
// ---------------------------------------------------------------------------

/**
 * The first "6,800"-style number in typed text when the report's decimal style is unknown: thousands or
 * decimals? Never guessed for a typed correction. null when nothing is ambiguous.
 */
export function ambiguousTyped(text: string, decimalComma: boolean | null): string | null {
  if (decimalComma !== null) return null
  return /(?<![\d.,])[1-9]\d{0,2},\d{3}(?![\d.,])/.exec(text)?.[0] ?? null
}

/**
 * "0.08", "<0.01", "5,6", "≥ 7 800" -> value, comparator and the decimals typed. null when not a number.
 * Read with the report's decimal style (decimalComma), as the printed values were: "6,800" is 6800 on a
 * decimal-point report and 6.8 on a decimal-comma one.
 */
export function parseTypedValue(text: string, decimalComma: boolean | null = null): { value: number; comparator: Comparator | null; decimals: number } | null {
  const n = parseNumber(text.trim(), { decimalComma })
  if (!n || !Number.isFinite(n.value)) return null
  return { value: n.value, comparator: n.comparator, decimals: n.decimals }
}

const NUM = String.raw`(\d(?:[\d.,  ]*\d)?)`

/** "3.5 - 5.0", "3,5 à 5,0", "4,000 - 11,000", "< 200", "> 40", "up to 5.7". null when it is not a range. Text kept as typed. */
export function parseRangeText(text: string, decimalComma: boolean | null = null): RefRange | null {
  const t = text.trim()
  const n = (s: string): number | null => {
    const p = parseNumber(s.trim(), { decimalComma })
    return p && p.comparator === null ? p.value : null
  }
  let m = new RegExp(String.raw`^${NUM}\s*(?:-|–|—|to|à|a)\s*${NUM}$`, 'i').exec(t)
  if (m) {
    const low = n(m[1])
    const high = n(m[2])
    return low !== null && high !== null && low <= high ? { text: t, low, high } : null
  }
  m = new RegExp(String.raw`^(?:<=|<|≤|up\s*to|inf(?:\.|érieur(?:e)?\s*à)?)\s*${NUM}$`, 'i').exec(t)
  if (m) {
    const high = n(m[1])
    return high === null ? null : { text: t, low: null, high }
  }
  m = new RegExp(String.raw`^(?:>=|>|≥|sup(?:\.|érieur(?:e)?\s*à)?)\s*${NUM}$`, 'i').exec(t)
  if (m) {
    const low = n(m[1])
    return low === null ? null : { text: t, low, high: null }
  }
  return null
}

// ---------------------------------------------------------------------------
// Plausibility (re-run on a corrected row)
// ---------------------------------------------------------------------------

/** Very wide physical limits in the test's default unit: a value outside is almost certainly a misread. */
const PLAUSIBLE: Record<string, [number, number]> = {
  'glucose-fasting': [10, 1500],
  'glucose-random': [10, 1500],
  hba1c: [2, 25],
  creatinine: [0.05, 40],
  urea: [1, 500],
  sodium: [90, 200],
  potassium: [1, 12],
  chloride: [50, 160],
  calcium: [2, 25],
  haemoglobin: [1, 30],
  haematocrit: [5, 80],
  platelets: [1, 3000],
  'cholesterol-total': [20, 2000],
  ldl: [1, 1500],
  hdl: [1, 300],
  triglycerides: [5, 20000],
  tsh: [0.001, 1000],
  ferritin: [0.1, 100000],
  'vitamin-d': [1, 500],
  alt: [0, 20000],
  ast: [0, 20000]
}

/** A row with no unit for a test that has one (rows added from an unread line start this way). */
export function missingUnitIssue(defaultUnit: string): ReviewIssue {
  return { field: 'unit', kind: 'unknown_unit', severity: 'meaning', message: `Type the unit printed beside the result, such as ${defaultUnit}.` }
}

function checkRow(r: StoredResult, test: TestDef | null): ReviewIssue[] {
  const out: ReviewIssue[] = []
  if (r.testId === null)
    out.push({ field: 'test', kind: 'unknown_test', severity: 'check', message: 'HealthLine could not tell which test this is. Choose one.' })
  if (r.unit && !normaliseUnit(r.unit))
    out.push({ field: 'unit', kind: 'unknown_unit', severity: 'check', message: `The unit "${r.unit}" is not one HealthLine knows.` })
  // A number with no unit, for a test measured in one: it cannot be charted or compared until the unit is typed.
  if (!r.unit && r.value !== null && test?.defaultUnit) out.push(missingUnitIssue(test.defaultUnit))
  if (r.value === null && r.qualitative === null)
    out.push({ field: 'value', kind: 'unparsed', severity: 'meaning', message: 'The value could not be read as a number.' })
  if (r.value !== null) {
    if (r.value < 0) out.push({ field: 'value', kind: 'implausible', severity: 'meaning', message: 'A lab result cannot be negative.' })
    else if (test && test.defaultUnit && PLAUSIBLE[test.id] && r.unit) {
      const [lo, hi] = PLAUSIBLE[test.id]
      const conv = convertMeasure(test.id, { value: r.value, comparator: r.comparator, unit: r.unit }, test.defaultUnit)
      if (!('error' in conv) && (conv.measure.value < lo || conv.measure.value > hi))
        out.push({ field: 'value', kind: 'implausible', severity: 'meaning', message: `${r.value} ${r.unit} is not a plausible ${test.name.toLowerCase()} result. Check the decimal point.` })
    }
  }
  return out
}

/** Which issue kinds a correction to a field makes HealthLine check again. */
const RECHECK: Record<ReviewField, ReviewIssue['kind'][]> = {
  value: ['implausible', 'unparsed', 'missing_decimal', 'dropped_comparator', 'adjacent_row', 'unknown_unit'],
  unit: ['unknown_unit', 'implausible'],
  test: ['unknown_test', 'implausible', 'unknown_unit'],
  ref: [],
  labFlag: []
}

// ---------------------------------------------------------------------------
// Patient check
// ---------------------------------------------------------------------------

const TITLES = new Set(['m', 'mr', 'mrs', 'ms', 'mme', 'mlle', 'miss', 'mx', 'dr', 'mister', 'madame', 'monsieur', 'السيد', 'السيدة'])

function nameTokens(name: string): string[] {
  return name
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .split(/[^\p{L}]+/u)
    .filter((t) => t && !TITLES.has(t))
}

/** Every token of the profile name must appear in the printed name (an initial matches a word starting with it). */
export function namesMatch(profileName: string, printed: string): boolean {
  const want = nameTokens(profileName)
  const have = nameTokens(printed)
  if (want.length === 0 || have.length === 0) return true
  return want.every((w) => have.some((h) => h === w || (w.length === 1 && h.startsWith(w))))
}

export function patientWarning(profile: Profile, extract: ReportExtract | null): string | null {
  if (!extract) return null
  const p = extract.printedPatient
  const reasons: string[] = []
  if (p.name && !namesMatch(profile.name, p.name)) reasons.push('name')
  const dobKnown = p.dobIso ? [p.dobIso.slice(0, 10)] : p.dobCandidates.map((c) => c.slice(0, 10))
  if (dobKnown.length > 0 && !dobKnown.includes(profile.dateOfBirth)) reasons.push('date of birth')
  if (p.sex && p.sex !== profile.sex) reasons.push('sex')
  if (reasons.length === 0) return null
  const what = reasons.length === 1 ? reasons[0] : `${reasons.slice(0, -1).join(', ')} and ${reasons[reasons.length - 1]}`
  return `This report may not be ${profile.name}'s: the ${what} printed on it ${reasons.length === 1 ? 'does' : 'do'} not match this profile.`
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

/**
 * A row still needs Ali: not accepted, and either never corrected or still carrying a meaning-level issue
 * (correcting another field of an implausible row does not make its value right).
 */
export function needsChecking(r: Pick<ReviewRow, 'accepted' | 'corrected' | 'issues'> & Partial<Pick<ReviewRow, 'aiSuggested' | 'testId'>>): boolean {
  if (r.accepted) return false
  return r.corrected.length === 0 || r.issues.some((i) => i.severity === 'meaning') || aiTestOpen(r)
}

/** The AI's suggested test is still on the row and Ali has neither accepted it nor chosen a test himself. */
export function aiTestOpen(r: Partial<Pick<ReviewRow, 'aiSuggested' | 'testId' | 'corrected'>>): boolean {
  return !!r.aiSuggested && r.testId === r.aiSuggested && !(r.corrected ?? []).includes('test')
}

export function getReview(store: Store, reportId: string): ReviewView {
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
    return {
      resultId: r.id,
      position: r.position,
      section: r.review?.section ?? null,
      reportedName: r.reportedName,
      reportedText: r.reportedText,
      printedUnit: r.review ? r.review.printedUnit : r.unit,
      printedRef: r.review ? r.review.printedRef : r.refText,
      printedFlag: r.review ? r.review.printedFlag : r.labFlag,
      testId: r.testId,
      testName: r.testId ? (tests.get(r.testId)?.name ?? null) : null,
      candidates: r.review?.candidates ?? [],
      aiSuggested: r.review?.aiSuggested ?? null,
      ownTest: r.testId ? tests.get(r.testId)?.own === true : false,
      measure,
      qualitative: r.qualitative,
      ref,
      status: measure ? rangeStatus(measure.value, measure.comparator, ref) : 'unknown',
      box,
      fieldBoxes: r.review?.fieldBoxes ?? {},
      issues: [...(r.review?.issues ?? [])].sort((a, b) => (a.severity === b.severity ? 0 : a.severity === 'meaning' ? -1 : 1)),
      corrected: REVIEW_FIELDS.filter((f) => corrected.has(f)),
      // A row already in the record needs no accepting (it can still be corrected or removed).
      accepted: r.accepted || r.status === 'confirmed',
      added: r.status === 'confirmed',
      ...readingOf(readings.get(r.id), aiCheck.state)
    }
  })
  rows.sort((a, b) => rank(a) - rank(b) || a.position - b.position)

  const dateQuestions = store.listDateQuestions(report.id)
  const duplicates = findDuplicates(store, report.profileId, report.id)
  const unreadLines = unreadView(store, report.id)
  const blockers: string[] = []
  if (report.status === 'pending_review') {
    for (const q of dateQuestions) {
      if (q.answer) continue
      const what = q.field === 'collectedAt' ? 'collection date' : 'report date'
      if (q.options.some((o) => o.printed)) blockers.push(`Choose the ${what}: two readings of the page give different dates.`)
      else if (q.options.length > 1) blockers.push(`Choose the ${what}: "${q.printed}" can be read two ways.`)
      else blockers.push(`Enter the ${what}: HealthLine could not read one on the report.`)
    }
    const open = rows.filter(needsChecking).length
    if (open > 0) blockers.push(`${open} ${open === 1 ? 'row still needs' : 'rows still need'} checking. Accept or correct each one.`)
    const dup = duplicateBlocker(duplicates)
    if (dup) blockers.push(dup)
    const unread = unreadBlocker(unreadLines)
    // No results table was found on the scan or photo: every line holding a number is listed to add or dismiss.
    if (unread) blockers.push(report.extract?.noTable ? NO_TABLE_NOTE : unread)
    // Rows of a scan are only final once the AI check has settled them (or settled that it could not run).
    if (aiCheck.state === 'running') blockers.push('The AI check is still reading the page images. Wait for it to finish.')
  } else if (report.status === 'confirmed') {
    // N-018: a report added automatically with rows waiting; each is accepted, corrected or removed, then added.
    const open = waitingRows(rows, duplicates).filter(needsChecking).length
    if (open > 0) blockers.push(`${open} ${open === 1 ? 'row still needs' : 'rows still need'} checking. Accept, correct or remove each one.`)
  }

  const p = report.extract?.printedPatient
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
      accession: report.accession,
      fileName: file?.originalName ?? null
    },
    sourceFileId: report.sourceFileId,
    printedPatient: { name: p?.name ?? null, dateOfBirth: p?.dateOfBirth ?? null, sex: (p?.sex ?? null) as Sex | null },
    patientWarning: report.status === 'pending_review' ? patientWarning(profile, report.extract) : null,
    dateQuestions,
    rows,
    blockers,
    pages: pagesOf(store, report),
    aiCheck,
    duplicates,
    supersedes: supersedesView(store, report.id),
    unreadLines,
    autoAdded: report.extract?.autoAdded ?? null,
    aiFirst: report.extract?.aiFirst === true,
    tests: testChoices(store, true)
  }
}

/** Rows of an added report still waiting to be added (a row Ali left out as a duplicate never is). */
export function waitingRows<R extends Pick<ReviewRow, 'resultId' | 'added'>>(rows: R[], duplicates: Pick<DuplicateQuestion, 'resultId' | 'answer'>[]): R[] {
  const skipped = new Set(duplicates.filter((d) => d.answer === 'skip_new').map((d) => d.resultId))
  return rows.filter((r) => !r.added && !skipped.has(r.resultId))
}

/** Review's note for a scan or photo imported without a results table (ReportExtract.noTable). */
export const NO_TABLE_NOTE = 'HealthLine could not find the results table on this page. Add each result line below, or dismiss it.'

export function refreshNote(store: Store, report: StoredReport): void {
  if (report.status === 'confirmed') {
    // An added report with rows waiting (N-018): the note counts them until none is left.
    const view = getReview(store, report.id)
    const n = waitingRows(view.rows, view.duplicates).length
    store.setPendingNote(report.id, n > 0 ? `${n} ${n === 1 ? 'row' : 'rows'} to check` : null)
    return
  }
  if (report.status !== 'pending_review') return
  const view = getReview(store, report.id)
  const open = view.dateQuestions.filter((q) => !q.answer).length
  // Printed lines not read count as rows to check on Latest's pending note.
  const toCheck = view.rows.filter((r) => r.issues.length > 0 && needsChecking(r)).length + view.unreadLines.filter((l) => l.answer === null).length
  store.setPendingNote(report.id, pendingNote(store, report.profileId, report.id, open, toCheck, report.supersedesReportId !== null))
}

export function acceptRows(store: Store, reportId: string, resultIds: unknown): ReviewView {
  const report = requireReport(store, reportId)
  if (!Array.isArray(resultIds) || resultIds.some((id) => typeof id !== 'string')) throw new Error('Row ids must be a list of text.')
  if (report.status === 'superseded') throw new Error('This report was replaced by an amended report.')
  if (report.status === 'pending_review' || report.status === 'confirmed') {
    // On an added report only rows still waiting can be accepted.
    const ids = report.status === 'confirmed' ? (resultIds as string[]).filter((id) => store.getResult(id)?.status === 'pending') : (resultIds as string[])
    store.setAccepted(report.id, ids)
    refreshNote(store, report)
  }
  return getReview(store, report.id)
}

function validCorrection(input: unknown): CorrectionInput {
  const i = input as CorrectionInput | null
  if (!i || typeof i !== 'object') throw new Error('A correction needs a row, a field and a value.')
  if (typeof i.resultId !== 'string') throw new Error('Row id must be text.')
  if (!REVIEW_FIELDS.includes(i.field)) throw new Error('That field cannot be corrected.')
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
  const ambiguous = (s: string): void => {
    const bad = ambiguousTyped(s, decimalComma)
    if (bad) throw new Error(`"${bad}" could mean ${bad.replace(',', '')} or ${bad.replace(',', '.')}. Type it without the comma, or with a point.`)
  }

  let changed = false
  const set = (field: CorrectableField, value: string | number | null, old: string | number | null): void => {
    if (value === old) return
    store.correctResult(result.id, field, value, reason)
    changed = true
  }

  store.transaction(() => {
    switch (c.field) {
      case 'value': {
        ambiguous(text)
        const parsed = parseTypedValue(text, decimalComma)
        if (parsed) {
          set('value', parsed.value, result.value)
          set('comparator', parsed.comparator, result.comparator)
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
        ambiguous(text)
        const range = parseRangeText(text, decimalComma)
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
    if (!changed && (result.review?.issues ?? []).some((i) => i.field === c.field && i.kind === 'readers_disagree')) {
      const keep: CorrectableField =
        c.field === 'value' ? (result.value === null && result.qualitative !== null ? 'qualitative' : 'value') : c.field === 'ref' ? 'refText' : c.field === 'test' ? 'testId' : c.field
      const current = { value: result.value, qualitative: result.qualitative, unit: result.unit, refText: result.refText, testId: result.testId, labFlag: result.labFlag }[keep as string] ?? null
      store.correctResult(result.id, keep, current as string | number | null, reason ?? 'Kept the shown reading')
    }

    // Re-check the corrected row. Issues on the corrected field are resolved by Ali; the rest stay.
    const updated = store.getResult(result.id)!
    const recheck = new Set(RECHECK[c.field])
    const kept = (updated.review?.issues ?? []).filter((i) => i.field !== c.field && !recheck.has(i.kind))
    const fresh = checkRow(updated, updated.testId ? store.getTest(updated.testId) : null).filter(
      (i) => recheck.has(i.kind) && !kept.some((k) => k.kind === i.kind && k.field === i.field)
    )
    store.setReviewIssues(result.id, [...kept, ...fresh], result)
  })
  refreshNote(store, report)
  return getReview(store, report.id)
}

export function answerDate(store: Store, reportId: string, field: unknown, iso: unknown): ReviewView {
  const report = requireReport(store, reportId)
  if (field !== 'collectedAt' && field !== 'reportDate') throw new Error('Field must be collectedAt or reportDate.')
  if (typeof iso !== 'string') throw new Error('The date must be text such as 2025-05-04.')
  if (report.status !== 'pending_review') throw new Error('Dates can only be answered before the report is confirmed.')
  const q: DateQuestion | undefined = store.listDateQuestions(report.id).find((x) => x.field === field)
  if (!q) throw new Error('There is no date question for that field.')
  const day = iso.slice(0, 10)
  // One of the dates offered, or a date typed in the box: a real date, not after today.
  if (!q.options.some((o) => o.iso.slice(0, 10) === day) && !isRealPastDate(day)) throw new Error('Enter a real date, not after today, such as 2025-05-04.')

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
  return { confirmed: view.rows.length }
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
    store.setPendingNote(report.id, null)
  })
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
  if (report.status === 'pending_review') deletePageImages(store, reportId)
  const { storedPath } = store.transaction(() => {
    const out = store.deletePendingReport(reportId)
    // A pending amendment discarded: an original stored superseded because of it (never confirmed) waits for review again.
    if (report.supersedesReportId && store.restoreUnconfirmedOriginal(report.supersedesReportId)) {
      const original = store.getReport(report.supersedesReportId)
      if (original) refreshNote(store, original)
    }
    return out
  })
  store.pruneOwnTests()
  if (storedPath) removeOriginal(store, storedPath)
}
