// Manual entry: one result typed in by hand, with no document. The text is kept exactly as typed (reportedText),
// parsed with src/core like printed text. Plausibility, unit and duplicate concerns come back as a 'check'
// outcome first; saving again with confirmed=true stores a confirmed report (sourceKind 'manual').
// addManualReport copies a whole paper report: one confirmed manual report holding every typed line.
import { parseNumber, isQualitativeWord } from '../../core/parse'
import { checkPlausibility, checkUnit } from '../../core/plausibility'
import { convertMeasure, normaliseUnit } from '../../core/units'
import type {
  Comparator,
  DuplicateQuestion,
  ManualLineCheck,
  ManualReportInput,
  ManualReportLine,
  ManualReportOutcome,
  ManualResultInput,
  ManualResultOutcome,
  RefRange,
  TestDef
} from '../../shared/types'
import { isRealPastDate, type Store } from '../db/store'
import { ambiguousTyped, parseRangeText } from './review'

/** Lab name shown for a hand-entered result when none was typed. */
export const MANUAL_LAB = 'Entered by hand'

const MAX = { value: 40, unit: 40, ref: 80, lab: 120, note: 1000 }

function invalid(message: string): ManualResultOutcome {
  return { kind: 'invalid', message }
}

function optText(v: unknown, max: number, what: string): string | null | Error {
  if (v === null || v === undefined) return null
  if (typeof v !== 'string') return new Error(`${what} must be text.`)
  const t = v.trim()
  if (t.length > max) return new Error(`${what} is too long (at most ${max} characters).`)
  return t || null
}

/** "2025-05-04" or "2025-05-04T07:55": a real date, not in the future. */
export function validCollectedAt(v: unknown): string | null {
  if (typeof v !== 'string') return null
  const m = /^(\d{4}-\d{2}-\d{2})(?:T(\d{2}):(\d{2}))?$/.exec(v.trim())
  if (!m || !isRealPastDate(m[1])) return null
  if (m[2] !== undefined && (Number(m[2]) > 23 || Number(m[3]) > 59)) return null
  return v.trim()
}

/** A confirmed result of the same test on the same day with the same value (compared in the same unit). */
function findDuplicate(
  store: Store,
  profileId: string,
  testId: string,
  day: string,
  value: { value: number; comparator: Comparator | null; unit: string | null } | null,
  qualitative: string | null
): DuplicateQuestion['existing'] | null {
  for (const c of store.confirmedResults(profileId, testId)) {
    if (c.collectedAt.slice(0, 10) !== day) continue
    let same = false
    if (value && c.value !== null) {
      if ((c.comparator ?? null) !== (value.comparator ?? null)) continue
      if (c.unit === value.unit) same = c.value === value.value
      else if (c.unit && value.unit) {
        const conv = convertMeasure(testId, { value: value.value, comparator: null, unit: value.unit }, c.unit)
        same = !('error' in conv) && Math.abs(conv.measure.value - c.value) <= Math.abs(c.value) * 1e-6
      }
    } else if (qualitative && c.qualitative) same = c.qualitative.trim().toLowerCase() === qualitative.trim().toLowerCase()
    if (same) return { resultId: c.id, reportId: c.reportId, labName: c.labName, collectedAt: c.collectedAt, text: c.reportedText, unit: c.unit }
  }
  return null
}

/** One typed value, read and checked. Shared by addManual (one result) and addManualReport (a paper report). */
interface CheckedLine {
  test: TestDef
  valueText: string
  num: ReturnType<typeof parseNumber>
  qualitative: string | null
  unit: string | null
  ref: RefRange | null
  messages: string[]
  duplicate: DuplicateQuestion['existing'] | null
}

function checkLine(
  store: Store,
  profileId: string,
  collectedAt: string,
  line: { testId?: unknown; valueText?: unknown; unit?: unknown; refText?: unknown }
): CheckedLine | { invalid: string } {
  const test = typeof line.testId === 'string' ? store.getTest(line.testId) : null
  if (!test) return { invalid: 'Choose a test from the list.' }
  const valueText = typeof line.valueText === 'string' ? line.valueText.trim() : ''
  if (!valueText) return { invalid: 'Type the result as it appears, such as 5.6 or <0.01.' }
  if (valueText.length > MAX.value) return { invalid: `The result is too long (at most ${MAX.value} characters).` }
  const unitIn = optText(line.unit, MAX.unit, 'The unit')
  const refIn = optText(line.refText, MAX.ref, 'The lab range')
  for (const x of [unitIn, refIn]) if (x instanceof Error) return { invalid: x.message }

  // The value: a number (with < or > if typed) or a result word. Never guess a "6,800".
  const ambiguous = ambiguousTyped(valueText, null)
  if (ambiguous) return { invalid: `"${ambiguous}" could mean ${ambiguous.replace(',', '')} or ${ambiguous.replace(',', '.')}. Type it without the comma, or with a point.` }
  const num = parseNumber(valueText, { decimalComma: null })
  let qualitative: string | null = null
  if (!num) {
    if (test.kind === 'qualitative' || isQualitativeWord(valueText)) qualitative = valueText
    else return { invalid: 'Type a number such as 5.6, or <0.01 when the lab printed a sign.' }
  }

  const unitText = unitIn as string | null
  const unit = unitText ? (normaliseUnit(unitText) ?? unitText) : null
  if (num && !unit && test.defaultUnit) return { invalid: `Choose the unit printed beside the result, such as ${test.defaultUnit}.` }

  let ref: RefRange | null = null
  if (refIn) {
    const bad = ambiguousTyped(refIn as string, null)
    if (bad) return { invalid: `"${bad}" in the range could mean ${bad.replace(',', '')} or ${bad.replace(',', '.')}. Type it without the comma, or with a point.` }
    ref = parseRangeText(refIn as string, null)
    if (!ref) return { invalid: 'Type the lab range such as 3.5 - 5.0, < 200 or > 40, or leave it empty.' }
  }

  // Concerns: checked first, saved only after an explicit yes.
  const messages: string[] = []
  if (num) {
    for (const issue of checkPlausibility({
      testId: test.id,
      value: num.value,
      comparator: num.comparator,
      text: valueText,
      decimals: num.decimals,
      unit,
      refLow: ref?.low ?? null,
      refHigh: ref?.high ?? null
    }))
      messages.push(issue.message)
    if (num.value < 0) messages.push('A lab result is rarely negative. Check the sign.')
    if (unit) {
      for (const issue of checkUnit(unit)) messages.push(issue.message)
      if (test.defaultUnit && unit !== test.defaultUnit) {
        const conv = convertMeasure(test.id, { value: num.value, comparator: num.comparator, unit }, test.defaultUnit)
        if ('error' in conv)
          messages.push(`HealthLine has no checked way to compare ${unit} with ${test.defaultUnit} for ${test.name}. The result will be kept but left off the chart.`)
      }
    }
  }
  const duplicate = findDuplicate(
    store,
    profileId,
    test.id,
    collectedAt.slice(0, 10),
    num ? { value: num.value, comparator: num.comparator, unit } : null,
    qualitative
  )
  if (duplicate) messages.push(`${test.name} on this date with the same value is already in your records (${duplicate.labName}).`)
  return { test, valueText, num, qualitative, unit, ref, messages, duplicate }
}

function addLine(store: Store, reportId: string, c: CheckedLine, position: number, fasting: boolean | null, note: string | null): string {
  return store.addResult({
    reportId,
    testId: c.test.id,
    position,
    reportedName: c.test.name,
    reportedText: c.valueText, // exactly as typed
    value: c.num ? c.num.value : null,
    comparator: c.num ? c.num.comparator : null,
    unit: c.unit,
    refText: c.ref?.text ?? null,
    refLow: c.ref?.low ?? null,
    refHigh: c.ref?.high ?? null,
    qualitative: c.qualitative,
    fasting,
    status: 'pending',
    note,
    accepted: true,
    valueDecimals: c.num ? c.num.decimals : null
  })
}

export function addManual(store: Store, input: unknown, confirmed: unknown): ManualResultOutcome {
  const i = input as Partial<ManualResultInput> | null
  if (!i || typeof i !== 'object') return invalid('A result needs a test, a date and a value.')
  if (typeof i.profileId !== 'string' || !store.getProfile(i.profileId)) return invalid('Choose a profile first.')
  if (typeof i.testId !== 'string' || !store.getTest(i.testId)) return invalid('Choose a test from the list.')
  const collectedAt = validCollectedAt(i.collectedAt)
  if (!collectedAt) return invalid('Enter the date the blood was taken, such as 2025-05-04. It cannot be in the future.')
  const lab = optText(i.labName, MAX.lab, 'The lab name')
  const note = optText(i.note, MAX.note, 'The note')
  for (const x of [lab, note]) if (x instanceof Error) return invalid(x.message)

  const c = checkLine(store, i.profileId, collectedAt, i)
  if ('invalid' in c) return invalid(c.invalid)
  if ((c.messages.length > 0 || c.duplicate) && confirmed !== true) return { kind: 'check', messages: c.messages, duplicate: c.duplicate }

  let resultId = ''
  let reportId = ''
  store.transaction(() => {
    reportId = store.createReport({
      profileId: i.profileId as string,
      labName: (lab as string | null) ?? MANUAL_LAB,
      collectedAt,
      pages: 0,
      status: 'pending_review',
      sourceKind: 'manual'
    })
    resultId = addLine(store, reportId, c, 0, null, note as string | null)
    store.confirmReport(reportId) // confirms the row too and marks the profile's AI outputs outdated
  })
  return { kind: 'saved', reportId, resultId }
}

/** Most lines one hand-entered report may hold. */
export const MAX_REPORT_LINES = 200

/**
 * A paper report copied by hand: ONE confirmed report (sourceKind 'manual') holding every typed line.
 * confirmed=false checks each line and saves nothing. confirmed=true saves when every typed line is clear or
 * marked right ("It's right") for exactly the concerns it raises now; otherwise it returns the checks again and saves nothing. Empty lines are left out.
 */
export function addManualReport(store: Store, input: unknown, confirmed: unknown): ManualReportOutcome {
  const i = input as Partial<ManualReportInput> | null
  const bad = (message: string): ManualReportOutcome => ({ kind: 'invalid', message })
  if (!i || typeof i !== 'object') return bad('A hand-entered report needs a date and its lines.')
  if (typeof i.profileId !== 'string' || !store.getProfile(i.profileId)) return bad('Choose a profile first.')
  const collectedAt = validCollectedAt(i.collectedAt)
  if (!collectedAt) return bad('Enter the date the blood was taken, such as 2025-05-04. It cannot be in the future.')
  const lab = optText(i.labName, MAX.lab, 'The lab name')
  if (lab instanceof Error) return bad(lab.message)
  if (i.fasting !== null && i.fasting !== undefined && typeof i.fasting !== 'boolean') return bad('Fasting must be yes, no or not printed.')
  const fasting = i.fasting ?? null
  if (!Array.isArray(i.lines)) return bad('The report needs a list of lines.')
  if (i.lines.length > MAX_REPORT_LINES) return bad(`A report can hold at most ${MAX_REPORT_LINES} lines.`)

  const checks: ManualLineCheck[] = []
  const ready: { line: CheckedLine; index: number }[] = []
  const seen = new Set<string>()
  let blocked = false
  i.lines.forEach((raw: unknown, index) => {
    const line = (raw && typeof raw === 'object' ? raw : {}) as Partial<ManualReportLine>
    const typed = typeof line.valueText === 'string' ? line.valueText.trim() : ''
    if (!typed) {
      checks.push({ index, state: 'empty', messages: [], duplicate: null })
      return
    }
    if (typeof line.testId === 'string' && seen.has(line.testId)) {
      blocked = true
      checks.push({ index, state: 'invalid', messages: ['This test is already on an earlier line. Keep one line per test.'], duplicate: null })
      return
    }
    if (typeof line.testId === 'string') seen.add(line.testId)
    const c = checkLine(store, i.profileId as string, collectedAt, line)
    if ('invalid' in c) {
      blocked = true
      checks.push({ index, state: 'invalid', messages: [c.invalid], duplicate: null })
      return
    }
    const concern = c.messages.length > 0 || c.duplicate !== null
    // "It's right" covers only the concerns the user saw: a new or different concern asks again.
    const approved = Array.isArray(line.approvedMessages) ? line.approvedMessages.filter((m): m is string => typeof m === 'string') : []
    const allApproved = line.markedRight === true && c.messages.every((m) => approved.includes(m))
    if (concern && !allApproved) blocked = true
    checks.push({ index, state: concern ? 'check' : 'ok', messages: c.messages, duplicate: c.duplicate })
    ready.push({ line: c, index })
  })
  const canSave = !blocked && ready.length > 0
  if (confirmed !== true || !canSave) return { kind: 'checked', lines: checks, ready: canSave }

  let reportId = ''
  const resultIds: string[] = []
  store.transaction(() => {
    reportId = store.createReport({
      profileId: i.profileId as string,
      labName: (lab as string | null) ?? MANUAL_LAB,
      collectedAt,
      fasting,
      pages: 0,
      status: 'pending_review',
      sourceKind: 'manual'
    })
    ready.forEach(({ line }, position) => resultIds.push(addLine(store, reportId, line, position, fasting, null)))
    store.confirmReport(reportId) // confirms every row and marks the profile's AI outputs outdated
  })
  return { kind: 'saved', reportId, resultIds }
}
