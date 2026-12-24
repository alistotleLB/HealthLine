// Review-screen helpers: words for issues and fields, the order uncertain fields are stepped through,
// and which rows count as clear. Pure functions, no I/O.
import type { AiCheckState, IssueKind, ReaderName, ReviewField, ReviewRow } from '../../../shared/types'
import { needsChecking } from '../../../core/review-rules'

/** The short word shown under an uncertain field, beside its alarm-red underline. */
export const ISSUE_WORD: Record<IssueKind, string> = {
  missing_decimal: 'Decimal point?',
  dropped_comparator: 'Missing < or >?',
  adjacent_row: 'Wrong row?',
  implausible: 'Unlikely value',
  unknown_test: 'Which test?',
  unknown_unit: 'Unknown unit',
  unparsed: "Couldn't read",
  previous_column: 'Previous result',
  readers_disagree: 'Readings differ',
  read_by_one: 'Only one reading',
  low_confidence: 'Hard to read',
  other_page: 'Same report?',
  levels: 'Printed as levels',
  other_unit: 'Other unit'
}

export const FIELD_LABEL: Record<ReviewField, string> = {
  test: 'Test',
  value: 'Result',
  unit: 'Unit',
  ref: 'Lab range',
  labFlag: 'Lab flag'
}

/** Field order inside a row, left to right as on screen. */
export const FIELD_ORDER: ReviewField[] = ['test', 'value', 'unit', 'ref', 'labFlag']

export interface FieldRef {
  resultId: string
  field: ReviewField
}

/**
 * A field needs a look only when it carries an issue: the cross-check flags every field the two readings differ
 * on. Once Ali keeps one reading, the field's readers_disagree issue is gone and the field is settled, though
 * both readings stay visible.
 */
export function isUncertain(row: ReviewRow, field: ReviewField): boolean {
  return row.issues.some((i) => i.field === field)
}

/** The one-key reading choice is open on a field: readings differ and the field still carries their disagreement. */
export function readingChoiceOpen(row: ReviewRow, field: ReviewField): boolean {
  return !row.accepted && field !== 'test' && readingsOf(row, field) !== null && row.issues.some((i) => i.field === field && i.kind === 'readers_disagree')
}

/**
 * Uncertain fields in screen order: rows as given (meaning errors, such as readings that differ, first), fields
 * left to right. A field counts when it has an issue or the readers disagree on it. Accepted rows are skipped.
 */
export function uncertainFields(rows: ReviewRow[]): FieldRef[] {
  const out: FieldRef[] = []
  for (const row of rows) {
    if (row.accepted) continue
    for (const f of FIELD_ORDER) if (isUncertain(row, f)) out.push({ resultId: row.resultId, field: f })
  }
  return out
}

/** The next (delta 1) or previous (-1) uncertain field from the current one, wrapping round; null when there are none. */
export function stepUncertain(list: FieldRef[], current: FieldRef | null, delta: 1 | -1): FieldRef | null {
  if (list.length === 0) return null
  const at = current ? list.findIndex((u) => u.resultId === current.resultId && u.field === current.field) : -1
  if (at < 0) return delta > 0 ? list[0] : list[list.length - 1]
  return list[(at + delta + list.length) % list.length]
}

/** Plain names for the readers: no technical terms such as OCR on screen. */
export const READER_NAME: Record<ReaderName, string> = { text: 'PDF text', ocr: 'Scan', ocr2: 'Second reader', vision: 'AI' }

/**
 * The two readings of a field side by side, e.g. { shown: { reader: 'ocr', text: '59' }, other: { reader: 'vision', text: '5,9' } }.
 * null when only one reader ran or they agree on this field.
 */
export function readingsOf(row: ReviewRow, field: ReviewField): { shown: { reader: ReaderName; text: string }; other: { reader: ReaderName; text: string } } | null {
  const o = row.otherReading
  if (!o || !(field in o.fields)) return null
  const shownReader: ReaderName = o.reader === 'ocr' ? 'vision' : 'ocr'
  return {
    shown: { reader: shownReader, text: printedText(row, field) ?? '' },
    other: { reader: o.reader, text: o.fields[field] ?? '' }
  }
}

/** "Scan read 5.9 · AI read 5,9". Empty readings say "nothing". */
export function readingLine(row: ReviewRow, field: ReviewField): string | null {
  const r = readingsOf(row, field)
  if (!r) return null
  const t = (s: string): string => (s.trim() ? s : 'nothing')
  return `${READER_NAME[r.shown.reader]} read ${t(r.shown.text)} · ${READER_NAME[r.other.reader]} read ${t(r.other.text)}`
}

/** The page a row was printed on, for jumping the page view to it. */
export function pageOfRow(row: ReviewRow): number | null {
  if (row.box) return row.box.page
  for (const f of FIELD_ORDER) {
    const b = row.fieldBoxes[f]
    if (b) return b.page
  }
  return null
}

/**
 * May a printed line HealthLine didn't read be answered now? A page read late can leave such lines on a report
 * already in the records: those are open to answer, while an answer given before confirming stays (services/unread.ts).
 */
export function canAnswerLine(status: string, answer: 'added' | 'dismissed' | null): boolean {
  return status === 'pending_review' || (status === 'confirmed' && answer === null)
}

/** Short explanation of the "Read once" marker. */
export const READ_ONCE_HELP = 'Read from the scan only: the AI check did not run, so nothing compared this row. Check it against the page.'

/** One plain sentence for the AI check, or null when there is nothing to say. */
export function aiCheckSentence(state: AiCheckState, message: string | null): string | null {
  switch (state) {
    case 'not_needed':
    case 'done':
      return null
    case 'running':
      return 'Checking the page images with AI…'
    case 'not_run':
      return message ?? 'The AI check has not run on these scanned pages, so each row was read once, from the scan alone.'
    case 'failed':
      return `The AI check didn't finish${message ? `: ${message.replace(/\.$/, '')}` : ''}. Rows were read once, from the scan alone.`
  }
}

/**
 * Rows Ali still has to accept or correct before confirming. Mirrors the main process: a row is done when
 * accepted, or when corrected and no meaning-level issue is left on it.
 */
export function rowsToAccept(rows: ReviewRow[]): number {
  return rows.filter(needsChecking).length // the same rule main checks on confirm (core/review-rules.ts)
}

/** The review toolbar's count line, e.g. "13 rows · 13 to accept · none flagged". */
export function reviewCountLine(rows: ReviewRow[]): string {
  const open = rowsToAccept(rows)
  const flagged = rows.filter((r) => r.issues.length > 0 && !r.accepted).length
  const n = rows.length
  return [`${n} ${n === 1 ? 'row' : 'rows'}`, open > 0 ? `${open} to accept` : 'all checked', flagged > 0 ? `${flagged} flagged` : 'none flagged'].join(' · ')
}

/**
 * Rows with no issues that are not yet accepted: what "Accept all clear rows" accepts. Clear "read once" rows
 * (OCR alone, AI check not run) count as clear (N-012); rows with any issue, and meaning issues above all, are
 * accepted one by one.
 */
export function clearRowIds(rows: ReviewRow[]): string[] {
  return rows.filter((r) => r.issues.length === 0 && !r.accepted).map((r) => r.resultId)
}

/** The issue that decides a field's word: a meaning error wins over a check. */
export function fieldIssue(row: ReviewRow, field: ReviewField): ReviewRow['issues'][number] | null {
  const list = row.issues.filter((i) => i.field === field)
  return list.find((i) => i.severity === 'meaning') ?? list[0] ?? null
}

/** The printed text of a field, exactly as the lab printed it. */
export function printedText(row: ReviewRow, field: ReviewField): string | null {
  switch (field) {
    case 'test':
      return row.reportedName
    case 'value':
      return row.reportedText
    case 'unit':
      return row.printedUnit
    case 'ref':
      return row.printedRef
    case 'labFlag':
      return row.printedFlag
  }
}

/** Index of the row to select after a move, clamped to the list. */
export function stepIndex(length: number, current: number, delta: number): number {
  if (length === 0) return -1
  if (current < 0) return delta > 0 ? 0 : length - 1
  return Math.min(length - 1, Math.max(0, current + delta))
}
