// Leaving a screen that holds typed work which isn't saved (Add by hand): every way out asks first (audit A22).
import { hasUnsavedWork } from './updates'

/**
 * Runs `proceed` at once when nothing typed would be lost. Otherwise hands it to `ask`, which shows the question and
 * runs it only when the person chooses to leave. Returns whether it ran.
 */
export function leaveOrAsk(proceed: () => void, ask: (proceed: () => void) => void): boolean {
  if (hasUnsavedWork()) {
    ask(proceed)
    return false
  }
  proceed()
  return true
}

/** True when leaving Add by hand would lose something typed or chosen. An added test with nothing typed doesn't count. */
export function manualHasTyped(form: { date: string; lab: string; fasting: boolean | null; lines: { value: string; range: string }[] }): boolean {
  return Boolean(form.date || form.lab.trim() || form.fasting !== null || form.lines.some((l) => l.value.trim() || l.range.trim()))
}
