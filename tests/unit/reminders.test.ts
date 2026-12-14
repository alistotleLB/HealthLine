import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { addMonths, checkRule, doneOn, dueOn, dueWords, reminderState, ruleWords, stripWords } from '../../src/core/reminders'
import { CATALOGUE } from '../../src/main/db/catalogue'
import { migrate } from '../../src/main/db/database'
import { ensureDemoProfile } from '../../src/main/db/demo'
import { Store } from '../../src/main/db/store'
import { buildLatest } from '../../src/main/services/latest'
import { addManual } from '../../src/main/services/manual'
import { listReminders, removeReminder, setReminder } from '../../src/main/services/reminders'

const root = join(process.cwd(), '.test-data')
let store: Store
let dir: string
let pid: string

beforeEach(() => {
  mkdirSync(root, { recursive: true })
  dir = mkdtempSync(join(root, 'reminders-'))
  store = Store.open(dir)
  store.seedCatalogue(CATALOGUE)
  pid = store.createProfile({ name: 'Rami Haddad', dateOfBirth: '1984-03-12', sex: 'male' }).id
})

afterEach(() => {
  store.close()
  rmSync(dir, { recursive: true, force: true })
})

/** A confirmed hand-entered result (dates must be in the real past). */
function result(testId: string, day: string, value: string, unit: string): void {
  const out = addManual(store, { profileId: pid, testId, collectedAt: day, valueText: value, unit, refText: null, labName: null, note: null }, true)
  if (out.kind !== 'saved') throw new Error(`expected saved, got ${JSON.stringify(out)}`)
}

describe('reminder day arithmetic and words (core)', () => {
  it('adds months, ending on the last day of a shorter month', () => {
    expect(addMonths('2026-11-28', 6)).toBe('2027-05-28')
    expect(addMonths('2026-08-31', 6)).toBe('2027-02-28')
    expect(addMonths('2027-08-31', 6)).toBe('2028-02-29')
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28')
    expect(addMonths('2026-12-15', 1)).toBe('2027-01-15')
    expect(addMonths('2026-11-20', 12)).toBe('2027-11-20')
    expect(addMonths('2026-03-10', -3)).toBe('2025-12-10')
  })

  it('a repeating reminder counts from the latest result, else from the day it was set', () => {
    expect(dueOn({ kind: 'every', months: 6 }, '2026-11-28', '2026-12-01')).toBe('2027-05-28')
    expect(dueOn({ kind: 'every', months: 3 }, null, '2026-12-13')).toBe('2027-03-13')
    expect(dueOn({ kind: 'on', day: '2027-01-05' }, '2026-11-28', '2026-12-03')).toBe('2027-01-05')
  })

  it('states: overdue before today, due soon within 30 days, later after', () => {
    expect(reminderState('2026-12-12', '2026-12-13', null)).toBe('overdue')
    expect(reminderState('2026-12-13', '2026-12-13', null)).toBe('soon')
    expect(reminderState('2027-01-12', '2026-12-13', null)).toBe('soon')
    expect(reminderState('2027-01-13', '2026-12-13', null)).toBe('later')
    expect(reminderState('2026-01-01', '2026-12-13', '2026-12-01')).toBe('done')
  })

  it('a dated reminder is done only by a result collected after its since-day', () => {
    const on = { kind: 'on', day: '2027-01-05' } as const
    expect(doneOn(on, '2026-12-03', ['2026-11-28', '2026-12-03'])).toBeNull()
    expect(doneOn(on, '2026-12-03', ['2026-11-28', '2027-01-09', '2026-12-20'])).toBe('2026-12-20')
    expect(doneOn({ kind: 'every', months: 6 }, '2026-12-03', ['2027-01-09'])).toBeNull()
  })

  it('words', () => {
    expect(ruleWords({ kind: 'every', months: 6 })).toBe('Every 6 months')
    expect(ruleWords({ kind: 'every', months: 1 })).toBe('Every month')
    expect(ruleWords({ kind: 'on', day: '2027-01-05' })).toBe('On 5 Jan 2027')
    expect(dueWords('overdue', '2026-11-20', '2026-12-13')).toBe('Overdue by 23 days')
    expect(dueWords('overdue', '2026-12-12', '2026-12-13')).toBe('Overdue by 1 day')
    expect(dueWords('soon', '2026-12-13', '2026-12-13')).toBe('Due today')
    expect(dueWords('soon', '2026-12-14', '2026-12-13')).toBe('Due tomorrow')
    expect(dueWords('soon', '2027-01-05', '2026-12-13')).toBe('Due 5 Jan 2027')
    expect(dueWords('done', '2027-01-05', '2026-12-13', '2026-12-20')).toBe('Done: retested 20 Dec 2026')
    expect(stripWords('HbA1c', 'overdue', '2026-11-20', '2026-12-13')).toBe('HbA1c overdue by 23 days')
    expect(stripWords('Ferritin', 'soon', '2027-01-05', '2026-12-13')).toBe('Ferritin due 5 Jan 2027')
  })

  it('checks rules with plain messages', () => {
    expect(checkRule({ kind: 'every', months: 6 }, '2026-12-13')).toEqual({ kind: 'every', months: 6 })
    expect(() => checkRule({ kind: 'every', months: 0 }, '2026-12-13')).toThrow('from 1 to 60')
    expect(() => checkRule({ kind: 'every', months: 61 }, '2026-12-13')).toThrow('from 1 to 60')
    expect(() => checkRule({ kind: 'every', months: 2.5 }, '2026-12-13')).toThrow('whole number')
    expect(() => checkRule({ kind: 'every', months: '6' }, '2026-12-13')).toThrow('whole number')
    expect(checkRule({ kind: 'on', day: '2026-12-13' }, '2026-12-13')).toEqual({ kind: 'on', day: '2026-12-13' })
    expect(() => checkRule({ kind: 'on', day: '2026-12-12' }, '2026-12-13')).toThrow('today or a later date')
    expect(() => checkRule({ kind: 'on', day: '2026-02-30' }, '2026-12-13')).toThrow('Choose a date')
    expect(() => checkRule({ kind: 'on', day: '2037-01-01' }, '2026-12-13')).toThrow('within 10 years')
    expect(() => checkRule(null, '2026-12-13')).toThrow('"Every" or "On a date"')
  })
})

describe('reminders service', () => {
  it('a repeating reminder moves on by itself when a newer confirmed result arrives', () => {
    result('hba1c', '2025-11-20', '5.4', '%')
    let v = setReminder(store, pid, 'hba1c', { kind: 'every', months: 12 }, '2026-12-13')
    expect(v.reminders).toHaveLength(1)
    expect(v.reminders[0]).toMatchObject({ testId: 'hba1c', testName: 'HbA1c', dueOn: '2026-11-20', state: 'overdue', dueWords: 'Overdue by 23 days', lastResultOn: '2025-11-20' })
    result('hba1c', '2026-12-01', '5.6', '%')
    v = listReminders(store, pid, '2026-12-13')
    expect(v.reminders[0]).toMatchObject({ dueOn: '2027-12-01', state: 'later', lastResultOn: '2026-12-01' })
    expect(v.lastResults.hba1c).toBe('2026-12-01')
  })

  it('a dated reminder is done by a later result, not by one it already knew', () => {
    result('ferritin', '2025-06-01', '61', 'ng/mL')
    let v = setReminder(store, pid, 'ferritin', { kind: 'on', day: '2025-07-01' }, '2025-06-01')
    expect(v.reminders[0]).toMatchObject({ state: 'soon', doneOn: null })
    // Another result on the same day as the one it knew does not count.
    result('ferritin', '2025-06-01', '62', 'ng/mL')
    expect(listReminders(store, pid, '2025-06-02').reminders[0].doneOn).toBeNull()
    expect(listReminders(store, pid, '2025-07-05').reminders[0]).toMatchObject({ state: 'overdue', dueWords: 'Overdue by 4 days' })
    result('ferritin', '2025-07-03', '55', 'ng/mL')
    expect(listReminders(store, pid, '2025-07-05').reminders[0]).toMatchObject({ state: 'done', doneOn: '2025-07-03', dueWords: 'Done: retested 3 Jul 2025' })
  })

  it('changing the months of a repeating reminder on a test with no result keeps the day it counts from', () => {
    setReminder(store, pid, 'tsh', { kind: 'every', months: 6 }, '2026-01-01')
    expect(listReminders(store, pid, '2026-12-13').reminders[0]).toMatchObject({ dueOn: '2026-07-01', state: 'overdue' })
    setReminder(store, pid, 'tsh', { kind: 'every', months: 7 }, '2026-12-13')
    expect(listReminders(store, pid, '2026-12-13').reminders[0]).toMatchObject({ dueOn: '2026-08-01', state: 'overdue' })
    // A change of kind starts again from the day it is saved.
    setReminder(store, pid, 'tsh', { kind: 'on', day: '2027-01-10' }, '2026-12-13')
    setReminder(store, pid, 'tsh', { kind: 'every', months: 6 }, '2026-12-13')
    expect(listReminders(store, pid, '2026-12-13').reminders[0]).toMatchObject({ dueOn: '2027-06-13', state: 'later' })
  })

  it('one reminder per test: setting again replaces the rule; remove takes it away', () => {
    setReminder(store, pid, 'ldl', { kind: 'every', months: 6 }, '2026-12-13')
    const v = setReminder(store, pid, 'ldl', { kind: 'on', day: '2027-03-01' }, '2026-12-13')
    expect(v.reminders.map((r) => [r.testId, r.rule])).toEqual([['ldl', { kind: 'on', day: '2027-03-01' }]])
    expect(removeReminder(store, pid, 'ldl', '2026-12-13').reminders).toEqual([])
  })

  it('sorts overdue and due soon by date, then later, then done', () => {
    result('hba1c', '2025-11-20', '5.4', '%')
    result('tsh', '2026-11-28', '2.1', 'mIU/L')
    setReminder(store, pid, 'tsh', { kind: 'every', months: 12 }, '2026-12-13')
    setReminder(store, pid, 'ferritin', { kind: 'on', day: '2027-01-05' }, '2026-12-13')
    setReminder(store, pid, 'hba1c', { kind: 'every', months: 12 }, '2026-12-13')
    expect(listReminders(store, pid, '2026-12-13').reminders.map((r) => [r.testId, r.state])).toEqual([
      ['hba1c', 'overdue'],
      ['ferritin', 'soon'],
      ['tsh', 'later']
    ])
  })

  it('refuses calculated values, unknown tests, other profiles and bad rules', () => {
    expect(() => setReminder(store, pid, 'calc:egfr', { kind: 'every', months: 6 }, '2026-12-13')).toThrow('lab test only')
    expect(() => setReminder(store, pid, 'no-such-test', { kind: 'every', months: 6 }, '2026-12-13')).toThrow('lab test only')
    expect(() => setReminder(store, 'nobody', 'ldl', { kind: 'every', months: 6 }, '2026-12-13')).toThrow('profile')
    expect(() => setReminder(store, pid, 'ldl', { kind: 'on', day: '2026-12-01' }, '2026-12-13')).toThrow('today or a later date')
    expect(listReminders(store, pid, '2026-12-13').reminders).toEqual([])
  })

  it('pending (unconfirmed) results do not move a reminder', () => {
    result('hba1c', '2025-11-20', '5.4', '%')
    setReminder(store, pid, 'hba1c', { kind: 'every', months: 12 }, '2026-12-13')
    const rep = store.createReport({ profileId: pid, labName: 'Zeitoun Lab', labLocation: null, collectedAt: '2026-12-01T08:00:00', reportDate: '2026-12-01', fasting: null, pages: 1, status: 'pending_review', sourceKind: 'pdf', confirmedAt: null })
    store.addResult({ reportId: rep, profileId: pid, testId: 'hba1c', reportedName: 'HbA1c', reportedText: '5.6', value: 5.6, comparator: null, unit: '%', refText: '< 5.7', refLow: null, refHigh: 5.7, status: 'pending', page: 1 })
    expect(listReminders(store, pid, '2026-12-13').reminders[0]).toMatchObject({ dueOn: '2026-11-20', state: 'overdue' })
  })

  it('the demo profile has three reminders and Latest carries them', () => {
    const profile = ensureDemoProfile(store)
    const v = listReminders(store, profile.id, '2026-12-13')
    expect(v.reminders.map((r) => [r.testId, r.rule.kind, r.dueOn, r.state])).toEqual([
      ['ferritin', 'on', '2027-01-05', 'soon'],
      ['vitamin-d', 'every', '2027-02-28', 'later'],
      ['ldl', 'every', '2027-05-28', 'later']
    ])
    expect(v.reminders[0].note).toContain('Dr Saliba')
    const latest = buildLatest(store, profile.id)
    if (latest.kind !== 'report') throw new Error('expected a report')
    expect(latest.view.reminders.reminders.map((r) => r.testId).sort()).toEqual(['ferritin', 'ldl', 'vitamin-d'])
  })

  it('joining an own test keeps one reminder: the joined test wins', () => {
    store.close()
    store = Store.open(dir)
    const db = (store as unknown as { db: DatabaseSync }).db
    db.prepare("INSERT INTO tests (id, name, category, specimen, kind, icon) VALUES ('own-iron', 'Iron (own)', 'Other tests', 'blood', 'quantitative', 'flask')").run()
    db.prepare("UPDATE tests SET origin = 'own' WHERE id = 'own-iron'").run()
    store.setReminder({ profileId: pid, testId: 'own-iron', everyMonths: 3, dueOn: null, sinceDay: '2026-12-13', setOn: '2026-12-13' })
    store.setReminder({ profileId: pid, testId: 'ferritin', everyMonths: 6, dueOn: null, sinceDay: '2026-12-13', setOn: '2026-12-13' })
    store.mergeOwnTest('own-iron', 'ferritin', pid)
    expect(store.listReminders(pid).map((r) => [r.testId, r.everyMonths])).toEqual([['ferritin', 6]])
  })

  it('joining an own test moves personal targets too; the joined test keeps its own target (A26)', () => {
    const db = (store as unknown as { db: DatabaseSync }).db
    db.prepare("INSERT INTO tests (id, name, category, specimen, kind, icon, origin) VALUES ('own-iron', 'Iron (own)', 'Other tests', 'blood', 'quantitative', 'flask', 'own')").run()
    db.prepare("INSERT INTO tests (id, name, category, specimen, kind, icon, origin) VALUES ('own-zinc', 'Zinc (own)', 'Other tests', 'blood', 'quantitative', 'flask', 'own')").run()
    store.setTarget(pid, 'own-iron', { low: 50, high: 150, unit: 'ng/mL', note: 'moved' })
    store.mergeOwnTest('own-iron', 'ferritin', pid)
    expect(store.getTarget(pid, 'ferritin')?.note).toBe('moved')
    expect(store.getTarget(pid, 'own-iron')).toBeNull()
    store.setTarget(pid, 'own-zinc', { low: 1, high: 2, unit: 'ng/mL', note: 'dropped' })
    store.mergeOwnTest('own-zinc', 'ferritin', pid)
    expect(store.getTarget(pid, 'ferritin')?.note).toBe('moved')
    expect(store.getTarget(pid, 'own-zinc')).toBeNull()
  })

  it("joining an own test leaves another profile's reminder and target on it, without a database error (A26)", () => {
    const db = (store as unknown as { db: DatabaseSync }).db
    db.prepare("INSERT INTO tests (id, name, category, specimen, kind, icon, origin) VALUES ('own-iron', 'Iron (own)', 'Other tests', 'blood', 'quantitative', 'flask', 'own')").run()
    const other = store.createProfile({ name: 'Leila Haddad', dateOfBirth: '1986-05-02', sex: 'female' }).id
    store.setReminder({ profileId: other, testId: 'own-iron', everyMonths: 3, dueOn: null, sinceDay: '2026-12-13', setOn: '2026-12-13' })
    store.setTarget(other, 'own-iron', { low: 1, high: 2, unit: 'ng/mL', note: null })
    expect(() => store.mergeOwnTest('own-iron', 'ferritin', pid)).not.toThrow()
    expect(store.listReminders(other).map((r) => r.testId)).toEqual(['own-iron'])
    expect(store.getTarget(other, 'own-iron')).not.toBeNull()
  })
})

describe('migration 14', () => {
  it('rebuilds Stage 0 reminders: open ones keep their date, the earliest per test wins, done ones go', () => {
    const db = new DatabaseSync(':memory:')
    db.exec('PRAGMA foreign_keys = ON')
    migrate(db, 13)
    db.exec(`INSERT INTO profiles (id, name, date_of_birth, sex, is_demo, created_at) VALUES ('p1', 'A', '1980-01-01', 'male', 0, '2026-01-01T00:00:00Z');
      INSERT INTO tests (id, name, category, specimen, kind, icon) VALUES ('vitamin-d', 'Vitamin D', 'Vitamins', 'blood', 'quantitative', 'sun');
      INSERT INTO tests (id, name, category, specimen, kind, icon) VALUES ('tsh', 'TSH', 'Thyroid', 'blood', 'quantitative', 'thyroid');
      INSERT INTO retest_reminders VALUES ('a', 'p1', 'vitamin-d', '2027-03-01', 'later one', NULL, '2026-12-01T10:00:00Z');
      INSERT INTO retest_reminders VALUES ('b', 'p1', 'vitamin-d', '2027-02-28', 'kept', NULL, '2026-12-02T10:00:00Z');
      INSERT INTO retest_reminders VALUES ('c', 'p1', 'tsh', '2026-01-01', NULL, '2026-02-01T00:00:00Z', '2025-12-01T10:00:00Z');`)
    migrate(db)
    const rows = db.prepare('SELECT id, test_id, every_months, due_on, since_day, set_on, note FROM retest_reminders').all()
    expect(rows).toEqual([{ id: 'b', test_id: 'vitamin-d', every_months: null, due_on: '2027-02-28', since_day: '2026-12-02', set_on: '2026-12-02', note: 'kept' }])
    expect(() => db.exec("INSERT INTO retest_reminders VALUES ('x', 'p1', 'tsh', 6, '2027-01-01', '2026-12-13', '2026-12-13', NULL, 'n', 'n')")).toThrow()
    db.close()
  })
})
