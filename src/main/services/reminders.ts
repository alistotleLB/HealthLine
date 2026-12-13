// Stage 6 part 6: retest reminders, inside the app only (Ali N-024). Due dates and states are worked out each time
// they are read, from the stored rule and the confirmed results, so a new confirmed result moves a reminder on by
// itself and removing that result moves it back. Only confirmed results on confirmed reports count.
import { checkRule, doneOn, dueOn, dueWords, reminderState } from '../../core/reminders'
import { dayOf } from '../../core/days'
import type { Reminder, ReminderRule, RemindersView } from '../../shared/types'
import type { Store } from '../db/store'
import { today } from './timeline'

const ORDER = { overdue: 0, soon: 0, later: 1, done: 2 } as const

/** Confirmed result days per test, oldest first. */
function resultDays(store: Store, profileId: string): Map<string, string[]> {
  const days = new Map<string, string[]>()
  for (const r of store.confirmedResults(profileId)) {
    if (!r.testId) continue
    const list = days.get(r.testId) ?? []
    list.push(dayOf(r.collectedAt))
    days.set(r.testId, list)
  }
  for (const list of days.values()) list.sort()
  return days
}

export function listReminders(store: Store, profileId: string, day: string = today()): RemindersView {
  const days = resultDays(store, profileId)
  const lastResults: Record<string, string> = {}
  for (const [testId, list] of days) lastResults[testId] = list[list.length - 1]
  const reminders: Reminder[] = store.listReminders(profileId).map((m) => {
    const rule: ReminderRule = m.everyMonths !== null ? { kind: 'every', months: m.everyMonths } : { kind: 'on', day: m.dueOn as string }
    const last = lastResults[m.testId] ?? null
    const due = dueOn(rule, last, m.setOn)
    const done = doneOn(rule, m.sinceDay, days.get(m.testId) ?? [])
    const state = reminderState(due, day, done)
    return {
      id: m.id,
      testId: m.testId,
      testName: m.testName,
      icon: m.icon,
      rule,
      dueOn: due,
      state,
      dueWords: dueWords(state, due, day, done),
      lastResultOn: last,
      doneOn: done,
      note: m.note
    }
  })
  reminders.sort((a, b) => ORDER[a.state] - ORDER[b.state] || a.dueOn.localeCompare(b.dueOn) || a.testName.localeCompare(b.testName))
  return { profileId, today: day, reminders, lastResults }
}

function checkProfileAndTest(store: Store, profileId: unknown, testId: unknown): { profileId: string; testId: string } {
  if (typeof profileId !== 'string' || !store.getProfile(profileId)) throw new Error('That profile does not exist.')
  if (typeof testId !== 'string' || !testId || testId.length > 200 || !store.getTest(testId))
    throw new Error('Reminders can be set on a lab test only, not on a calculated value.')
  return { profileId, testId }
}

/** Adds or changes the test's reminder. A dated reminder counts as done only by a result collected after today and after the newest result known now. */
export function setReminder(store: Store, profileId: unknown, testId: unknown, rule: unknown, day: string = today()): RemindersView {
  const ids = checkProfileAndTest(store, profileId, testId)
  const r = checkRule(rule, day)
  const last = resultDays(store, ids.profileId).get(ids.testId)?.at(-1) ?? null
  // Changing the months of a repeating reminder keeps the day it counts from when the test has no result yet,
  // so re-saving can't quietly clear an overdue reminder. A new reminder, or a change of kind, starts from today.
  const old = store.listReminders(ids.profileId).find((m) => m.testId === ids.testId)
  const setOn = old && old.everyMonths !== null && r.kind === 'every' ? old.setOn : day
  store.setReminder({
    profileId: ids.profileId,
    testId: ids.testId,
    everyMonths: r.kind === 'every' ? r.months : null,
    dueOn: r.kind === 'on' ? r.day : null,
    sinceDay: last && last > day ? last : day,
    setOn
  })
  return listReminders(store, ids.profileId, day)
}

export function removeReminder(store: Store, profileId: unknown, testId: unknown, day: string = today()): RemindersView {
  if (typeof profileId !== 'string' || !store.getProfile(profileId)) throw new Error('That profile does not exist.')
  if (typeof testId !== 'string') throw new Error('That reminder no longer exists.')
  store.removeReminder(profileId, testId)
  return listReminders(store, profileId, day)
}
