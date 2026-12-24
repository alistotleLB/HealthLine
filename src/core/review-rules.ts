// Review rules shared by the main process and the Review screen, so the count on screen and the check on confirm
// can never disagree (audit A32). Pure, no I/O.
import type { DuplicateQuestion, ReviewIssue, ReviewRow } from '../shared/types'

/** A row with nothing read as its result. It can't be accepted as it is: a value is typed, or the row removed (audit A27). */
export function hasNoValue(r: Partial<Pick<ReviewRow, 'measure' | 'qualitative'>>): boolean {
  return r.measure === null && r.qualitative === null
}

/** Rows Ali left out because they repeat a result already here: nothing about them waits any more (audit A35). */
export function leftOut(duplicates: Pick<DuplicateQuestion, 'resultId' | 'answer'>[]): Set<string> {
  return new Set(duplicates.filter((d) => d.answer === 'skip_new').map((d) => d.resultId))
}

/** The rows still to be settled: not in the records yet, and not left out as a duplicate. */
export function waitingRows<R extends Pick<ReviewRow, 'resultId' | 'added'>>(rows: R[], duplicates: Pick<DuplicateQuestion, 'resultId' | 'answer'>[]): R[] {
  const out = leftOut(duplicates)
  return rows.filter((r) => !r.added && !out.has(r.resultId))
}

/** An added report's note while rows still wait on it, or null. */
export const waitingNote = (n: number): string | null => (n > 0 ? `${n} ${n === 1 ? 'row' : 'rows'} to check` : null)

/**
 * Every test a row may still turn out to be (audit A55): its own, and while its test is not settled (none chosen, or a
 * question about it that nobody answered, the AI's suggestion included) every test it was matched with.
 */
export function possibleTests(r: { testId: string | null; accepted: boolean; review: { issues: ReviewIssue[]; candidates: { testId: string }[] } | null }): string[] {
  const open = !r.testId || (!r.accepted && (r.review?.issues ?? []).some((i) => i.field === 'test' && i.kind === 'unknown_test'))
  return [...(r.testId ? [r.testId] : []), ...(open ? (r.review?.candidates ?? []).map((c) => c.testId) : [])]
}

/** The AI's suggested test is still on the row and Ali has neither accepted it nor chosen a test himself. */
export function aiTestOpen(r: Partial<Pick<ReviewRow, 'aiSuggested' | 'testId' | 'corrected'>>): boolean {
  return !!r.aiSuggested && r.testId === r.aiSuggested && !(r.corrected ?? []).includes('test')
}

/**
 * A row Ali still has to check: one without a value, or whose sample cannot be its test's (accepting does not settle
 * those: a urine creatinine is never filed as the blood test); else not accepted, and nothing corrected, a meaning issue, a check on a field he has not
 * corrected (correcting the flag does not clear a check on the value: audit A18), or the AI's test still open.
 */
export function needsChecking(r: Pick<ReviewRow, 'accepted' | 'corrected' | 'issues'> & Partial<Pick<ReviewRow, 'aiSuggested' | 'testId' | 'measure' | 'qualitative' | 'wrongSample'>>): boolean {
  if (hasNoValue(r) || r.wrongSample) return true
  if (r.accepted) return false
  return r.corrected.length === 0 || r.issues.some((i) => i.severity === 'meaning' || !r.corrected.includes(i.field)) || aiTestOpen(r)
}
