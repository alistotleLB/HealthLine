// Review-screen helpers: words for issues and fields, the order uncertain fields are stepped through,
// and which rows count as clear. Pure functions, no I/O.
import type { IssueKind, ReviewField, ReviewRow } from '../../../shared/types'

/** The short word shown under an uncertain field, beside its alarm-red underline. */
export const ISSUE_WORD: Record<IssueKind, string> = {
  missing_decimal: 'Decimal point?',
  dropped_comparator: 'Missing < or >?',
  adjacent_row: 'Wrong row?',
  implausible: 'Unlikely value',
  unknown_test: 'Which test?',
  unknown_unit: 'Unknown unit',
  unparsed: "Couldn't read",
  previous_column: 'Previous result'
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

/** Uncertain fields in screen order: rows as given (meaning errors first), fields left to right. Accepted rows are skipped. */
export function uncertainFields(rows: ReviewRow[]): FieldRef[] {
  const out: FieldRef[] = []
  for (const row of rows) {
    if (row.accepted) continue
    const fields = new Set(row.issues.map((i) => i.field))
    for (const f of FIELD_ORDER) if (fields.has(f)) out.push({ resultId: row.resultId, field: f })
  }
  return out
}

/**
 * Rows Ali still has to accept or correct before confirming. Mirrors the main process: a row is done when
 * accepted, or when corrected and no meaning-level issue is left on it.
 */
export function rowsToAccept(rows: ReviewRow[]): number {
  return rows.filter((r) => !r.accepted && (r.corrected.length === 0 || r.issues.some((i) => i.severity === 'meaning'))).length
}

/** The review toolbar's count line, e.g. "13 rows · 13 to accept · none flagged". */
export function reviewCountLine(rows: ReviewRow[]): string {
  const open = rowsToAccept(rows)
  const flagged = rows.filter((r) => r.issues.length > 0 && !r.accepted).length
  const n = rows.length
  return [`${n} ${n === 1 ? 'row' : 'rows'}`, open > 0 ? `${open} to accept` : 'all checked', flagged > 0 ? `${flagged} flagged` : 'none flagged'].join(' · ')
}

/** Rows with no issues that are not yet accepted: what "Accept all clear rows" accepts. */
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
