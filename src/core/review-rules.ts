// Review rules shared by the main process and the Review screen, so the count on screen and the check on confirm
// can never disagree (audit A32). Pure, no I/O.
import type { ReviewRow } from '../shared/types'

/** The AI's suggested test is still on the row and Ali has neither accepted it nor chosen a test himself. */
export function aiTestOpen(r: Partial<Pick<ReviewRow, 'aiSuggested' | 'testId' | 'corrected'>>): boolean {
  return !!r.aiSuggested && r.testId === r.aiSuggested && !(r.corrected ?? []).includes('test')
}

/**
 * A row Ali still has to check: not accepted, and nothing corrected, a meaning issue, a check on a field he has not
 * corrected (correcting the flag does not clear a check on the value: audit A18), or the AI's test still open.
 */
export function needsChecking(r: Pick<ReviewRow, 'accepted' | 'corrected' | 'issues'> & Partial<Pick<ReviewRow, 'aiSuggested' | 'testId'>>): boolean {
  if (r.accepted) return false
  return r.corrected.length === 0 || r.issues.some((i) => i.severity === 'meaning' || !r.corrected.includes(i.field)) || aiTestOpen(r)
}
