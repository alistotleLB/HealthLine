// Retest reminders (Stage 6 part 6, Ali N-024 "Inside the app only", N-028 direction A). Pure day arithmetic and
// wording; main stores the rules and supplies the result days, the renderer previews "Next due" with the same code.
import type { ReminderRule, ReminderState } from '../shared/types'
import { addDays, daysBetween, fmtDay, isDay } from './days'

/** "Due soon" = due within this many days from today (today included). */
export const SOON_DAYS = 30
/** Longest repeat a reminder can have, in months. */
export const MAX_MONTHS = 60
/** Latest day a dated reminder can be set for, in years from today. */
export const MAX_YEARS_AHEAD = 10

const MONTH_DAYS = (y: number, m: number): number => new Date(Date.UTC(y, m, 0)).getUTCDate()

/** The same day n months later; a day that month lacks becomes its last day (31 Aug + 6 months = 28 or 29 Feb). */
export function addMonths(day: string, n: number): string {
  if (!isDay(day)) throw new Error(`Not a day: ${day}`)
  if (!Number.isInteger(n)) throw new Error('Months must be a whole number.')
  const y = Number(day.slice(0, 4))
  const m = Number(day.slice(5, 7))
  const d = Number(day.slice(8, 10))
  const total = y * 12 + (m - 1) + n
  const ny = Math.floor(total / 12)
  const nm = (total % 12) + 1
  const nd = Math.min(d, MONTH_DAYS(ny, nm))
  return `${String(ny).padStart(4, '0')}-${String(nm).padStart(2, '0')}-${String(nd).padStart(2, '0')}`
}

/** Checks a rule sent from the screen; throws a plain sentence the person can act on. */
export function checkRule(rule: unknown, today: string): ReminderRule {
  const r = rule as Partial<{ kind: unknown; months: unknown; day: unknown }> | null
  if (r && r.kind === 'every') {
    const n = r.months
    if (typeof n !== 'number' || !Number.isInteger(n) || n < 1 || n > MAX_MONTHS) throw new Error(`Choose a whole number of months from 1 to ${MAX_MONTHS}.`)
    return { kind: 'every', months: n }
  }
  if (r && r.kind === 'on') {
    if (!isDay(r.day)) throw new Error('Choose a date for the retest.')
    if (r.day < today) throw new Error('Choose today or a later date.')
    if (r.day > addMonths(today, MAX_YEARS_AHEAD * 12)) throw new Error(`Choose a date within ${MAX_YEARS_AHEAD} years.`)
    return { kind: 'on', day: r.day }
  }
  throw new Error('Choose "Every" or "On a date".')
}

/** When the next retest is due. A repeating reminder counts from the latest confirmed result (else from the day it was set). */
export function dueOn(rule: ReminderRule, lastResultOn: string | null, setOn: string): string {
  if (rule.kind === 'on') return rule.day
  return addMonths(lastResultOn ?? setOn, rule.months)
}

/**
 * A dated reminder is done once a confirmed result for the test was collected after `sinceDay` (the later of the
 * newest result known and the day it was set). Returns that result's day, or null. A repeating reminder is never done:
 * it moves on to count from the newer result instead.
 */
export function doneOn(rule: ReminderRule, sinceDay: string, resultDays: readonly string[]): string | null {
  if (rule.kind !== 'on') return null
  let first: string | null = null
  for (const d of resultDays) if (d > sinceDay && (first === null || d < first)) first = d
  return first
}

export function reminderState(due: string, today: string, done: string | null): ReminderState {
  if (done) return 'done'
  if (due < today) return 'overdue'
  if (due <= addDays(today, SOON_DAYS)) return 'soon'
  return 'later'
}

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`

/** "Every 6 months", "Every month", "On 5 Jan 2027". */
export function ruleWords(rule: ReminderRule): string {
  return rule.kind === 'every' ? (rule.months === 1 ? 'Every month' : `Every ${rule.months} months`) : `On ${fmtDay(rule.day)}`
}

/** "Overdue by 23 days", "Due today", "Due tomorrow", "Due 5 Jan 2027", "Done: retested 2 Jan 2027". */
export function dueWords(state: ReminderState, due: string, today: string, done: string | null = null): string {
  if (state === 'done') return done ? `Done: retested ${fmtDay(done)}` : 'Done'
  const days = daysBetween(today, due)
  if (state === 'overdue') return `Overdue by ${plural(-days, 'day', 'days')}`
  if (days === 0) return 'Due today'
  if (days === 1) return 'Due tomorrow'
  return `Due ${fmtDay(due)}`
}

/** The strip's words for one test: "HbA1c overdue by 23 days", "Ferritin due 5 Jan 2027". */
export function stripWords(testName: string, state: ReminderState, due: string, today: string): string {
  const w = dueWords(state, due, today)
  return `${testName} ${w.charAt(0).toLowerCase()}${w.slice(1)}`
}
