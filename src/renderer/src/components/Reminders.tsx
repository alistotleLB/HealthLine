// Stage 6 part 6: retest reminders inside the app (Ali N-024), direction A "Strip on Latest" (N-028).
// The strip above the Latest table, the tag under a test's name, the side column's "Retest reminder" row with its
// editor, and the "Retest reminders" list. Due dates and words come from core/reminders.ts, the same code main uses.
// "Overdue" is never put in the lab-flag column (N-028): it is about the retest, not the result.
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { ChevronDown, ChevronRight, Clock } from 'lucide-react'
import { MAX_MONTHS, dueOn, ruleWords, stripWords } from '../../../core/reminders'
import { isDay } from '../../../core/days'
import type { Reminder, ReminderRule, RemindersView } from '../../../shared/types'
import { getApi } from '../api'
import { errorText } from '../lib/errors'
import { fmtDate } from '../lib/format'
import { Dialog } from './Dialog'
import { TestIcon } from './TestIcon'
import '../styles/reminders.css'

const lowerFirst = (s: string): string => s.charAt(0).toLowerCase() + s.slice(1)

/** Reminders the strip and the table call out: overdue or due within 30 days. */
export const isDue = (r: Reminder): boolean => r.state === 'overdue' || r.state === 'soon'

/** "Retest overdue" / "Retest due soon" under a test's name in the Latest table. */
export function DueTag({ reminder }: { reminder: Reminder }) {
  if (!isDue(reminder)) return null
  return (
    <span className={reminder.state === 'overdue' ? 'due-tag is-overdue' : 'due-tag'} title={reminder.dueWords}>
      <Clock aria-hidden="true" size={13} strokeWidth={2.25} />
      {reminder.state === 'overdue' ? 'Retest overdue' : 'Retest due soon'}
    </span>
  )
}

const STRIP_MAX = 3

/** "2 tests due: HbA1c overdue by 23 days · Ferritin due 5 Jan 2027   See reminders". Hidden when nothing is due. */
export function RemindersStrip({ view, onSeeAll }: { view: RemindersView; onSeeAll: () => void }) {
  const due = view.reminders.filter(isDue)
  if (!due.length) return null
  const shown = due.slice(0, STRIP_MAX)
  const more = due.length - shown.length
  return (
    <section className="reminder-strip" aria-label="Retests due">
      <Clock aria-hidden="true" size={22} className="reminder-strip-icon" />
      <p className="reminder-strip-text">
        <strong>{due.length === 1 ? '1 test due:' : `${due.length} tests due:`}</strong>{' '}
        {shown.map((r, i) => (
          <span key={r.id}>
            {i > 0 && ' · '}
            <span className="reminder-strip-item">{stripWords(r.testName, r.state, r.dueOn, view.today)}</span>
          </span>
        ))}
        {more > 0 && ` and ${more} more`}
      </p>
      <button type="button" className="reminder-strip-link" onClick={onSeeAll}>
        See reminders
      </button>
    </section>
  )
}

/**
 * Every N months / On a date, with the next due date worked out as the person types (same code as main).
 * Save, Cancel, and Remove reminder when one exists. Escape cancels.
 */
export function ReminderEditor({
  profileId,
  testId,
  testName,
  reminder,
  today,
  lastResultOn,
  onSaved,
  onCancel
}: {
  profileId: string
  testId: string
  testName: string
  reminder: Reminder | null
  today: string
  lastResultOn: string | null
  onSaved: (view: RemindersView, message: string) => void
  onCancel: () => void
}) {
  const id = 'rem' + useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const [kind, setKind] = useState<ReminderRule['kind']>(reminder?.rule.kind ?? 'every')
  const [months, setMonths] = useState(reminder?.rule.kind === 'every' ? String(reminder.rule.months) : '6')
  const [day, setDay] = useState(reminder?.rule.kind === 'on' ? reminder.rule.day : '')
  const [error, setError] = useState<{ field: 'months' | 'day' | 'form'; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const firstRef = useRef<HTMLInputElement>(null)
  const secondRef = useRef<HTMLInputElement>(null)
  const boxRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    ;(kind === 'every' ? firstRef : secondRef).current?.focus({ preventScroll: true })
    // The side column is long: bring the whole editor into view, not only its first radio.
    boxRef.current?.scrollIntoView?.({ block: 'nearest' })
    // Only when the editor opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const n = /^\d{1,2}$/.test(months.trim()) ? Number(months.trim()) : NaN
  const rule: ReminderRule | null =
    kind === 'every' ? (n >= 1 && n <= MAX_MONTHS ? { kind: 'every', months: n } : null) : isDay(day) && day >= today ? { kind: 'on', day } : null
  const next = rule ? dueOn(rule, lastResultOn, today) : null

  const save = async (): Promise<void> => {
    if (!rule) {
      setError(
        kind === 'every'
          ? { field: 'months', text: `Type a whole number of months from 1 to ${MAX_MONTHS}.` }
          : { field: 'day', text: day ? 'Choose today or a later date.' : 'Choose a date for the retest.' }
      )
      return
    }
    setBusy(true)
    setError(null)
    try {
      const api = await getApi()
      onSaved(await api.reminders.set(profileId, testId, rule), `Reminder saved: ${testName}, ${lowerFirst(ruleWords(rule))}.`)
    } catch (e) {
      setError({ field: 'form', text: `Couldn't save the reminder. ${errorText(e)}` })
    } finally {
      setBusy(false)
    }
  }

  const remove = async (): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      const api = await getApi()
      onSaved(await api.reminders.remove(profileId, testId), `Reminder removed: ${testName}.`)
    } catch (e) {
      setError({ field: 'form', text: `Couldn't remove the reminder. ${errorText(e)}` })
    } finally {
      setBusy(false)
    }
  }

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>): void => {
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      onCancel()
    } else if (e.key === 'Enter' && (e.target as HTMLElement).tagName === 'INPUT') {
      e.preventDefault()
      void save()
    }
  }

  return (
    <div ref={boxRef} className="reminder-editor" role="group" aria-labelledby={`${id}-title`} onKeyDown={onKeyDown}>
      <h3 id={`${id}-title`} className="reminder-editor-title">
        Retest reminder
        <span className="sr-only">: {testName}</span>
      </h3>
      <div className="reminder-choice">
        <label className="radio">
          <input ref={firstRef} type="radio" name={`${id}-kind`} checked={kind === 'every'} onChange={() => setKind('every')} />
          Every
        </label>
        <input
          className="input reminder-months tnum"
          type="number"
          inputMode="numeric"
          min={1}
          max={MAX_MONTHS}
          step={1}
          value={months}
          aria-label="Number of months"
          aria-invalid={error?.field === 'months'}
          aria-describedby={error?.field === 'months' ? `${id}-err` : undefined}
          onChange={(e) => {
            setMonths(e.target.value)
            setKind('every')
            if (error?.field === 'months') setError(null)
          }}
          onFocus={() => setKind('every')}
        />
        <span>months</span>
      </div>
      <div className="reminder-choice">
        <label className="radio">
          <input ref={secondRef} type="radio" name={`${id}-kind`} checked={kind === 'on'} onChange={() => setKind('on')} />
          On a date
        </label>
        <input
          className="input reminder-day"
          type="date"
          min={today}
          value={day}
          aria-label="Retest date"
          aria-invalid={error?.field === 'day'}
          aria-describedby={error?.field === 'day' ? `${id}-err` : undefined}
          onChange={(e) => {
            setDay(e.target.value)
            setKind('on')
            if (error?.field === 'day') setError(null)
          }}
          onFocus={() => setKind('on')}
        />
      </div>
      {error && (
        <p id={`${id}-err`} className="field-error" role="alert">
          {error.text}
        </p>
      )}
      <div className="reminder-next" aria-live="polite">
        {next ? (
          <>
            <p className="reminder-next-due">Next due: {fmtDate(next)}</p>
            <p className="caption">
              {kind === 'on'
                ? 'Counts as done once a newer result for this test is confirmed.'
                : lastResultOn
                  ? `Counts from the latest result, on ${fmtDate(lastResultOn)}. Moves on by itself when a new result is confirmed.`
                  : 'Counts from today, as this test has no confirmed result yet.'}
            </p>
          </>
        ) : (
          <p className="caption">{kind === 'every' ? `Type a number of months from 1 to ${MAX_MONTHS}.` : 'Choose a date from today on.'}</p>
        )}
      </div>
      <div className="reminder-actions">
        <button type="button" className="btn btn-secondary" onClick={onCancel} disabled={busy}>
          Cancel
        </button>
        <button type="button" className="btn btn-primary" onClick={() => void save()} disabled={busy}>
          {busy ? 'Saving…' : 'Save'}
        </button>
      </div>
      {reminder && (
        <button type="button" className="text-link reminder-remove" onClick={() => void remove()} disabled={busy}>
          Remove reminder
        </button>
      )}
    </div>
  )
}

/** Short line for a reminder: "Every 6 months · Due 28 May 2027", "On 20 Feb 2027", "On 5 Jan 2027 · Overdue by 36 days". */
export function summaryOf(r: Reminder): string {
  if (r.rule.kind === 'on' && (r.state === 'soon' || r.state === 'later')) return ruleWords(r.rule)
  return `${ruleWords(r.rule)} · ${r.dueWords}`
}

/** The side column's "Retest reminder" row for the selected test, opening the editor below it. */
export function ReminderRow({
  profileId,
  testId,
  testName,
  view,
  onChanged
}: {
  profileId: string
  testId: string
  testName: string
  view: RemindersView
  onChanged: () => Promise<void>
}) {
  const reminder = view.reminders.find((r) => r.testId === testId) ?? null
  const [open, setOpen] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const editorId = 'rem-ed' + useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const close = (): void => {
    setOpen(false)
    buttonRef.current?.focus()
  }
  return (
    <div className="reminder-row">
      <button
        ref={buttonRef}
        type="button"
        className={open ? 'row-button reminder-button is-open' : 'row-button reminder-button'}
        aria-expanded={open}
        aria-controls={open ? editorId : undefined}
        onClick={() => {
          setMessage(null)
          setOpen((o) => !o)
        }}
      >
        <Clock aria-hidden="true" size={18} className={reminder && isDue(reminder) ? 'reminder-button-icon is-due' : 'reminder-button-icon'} />
        <span className="stack">
          <span className="reminder-button-title">Retest reminder</span>
          <span className={reminder && isDue(reminder) ? 'caption reminder-button-due' : 'caption'}>{reminder ? summaryOf(reminder) : 'Not set'}</span>
        </span>
        {open ? <ChevronDown aria-hidden="true" size={18} className="row-button-chevron" /> : <ChevronRight aria-hidden="true" size={18} className="row-button-chevron" />}
      </button>
      {open && (
        <div id={editorId} className="reminder-pop">
          <ReminderEditor
            profileId={profileId}
            testId={testId}
            testName={testName}
            reminder={reminder}
            today={view.today}
            lastResultOn={reminder?.lastResultOn ?? view.lastResults[testId] ?? null}
            onCancel={close}
            onSaved={(_v, text) => {
              setMessage(text)
              close()
              void onChanged()
            }}
          />
        </div>
      )}
      <p className="reminder-saved" role="status">
        {message}
      </p>
    </div>
  )
}

/** "Next retest: Ferritin, due 5 Jan 2027" at the foot of the side column, with the way to the full list. */
export function NextRetest({ view, onSeeAll }: { view: RemindersView; onSeeAll: () => void }) {
  if (!view.reminders.length) return null
  const next = view.reminders.find((r) => r.state !== 'done')
  return (
    <p className="caption next-retest">
      {next ? (
        <>
          Next retest: <strong>{next.testName}</strong>, {lowerFirst(next.dueWords)}.{' '}
        </>
      ) : (
        'No retest is waiting. '
      )}
      <button type="button" className="text-link" onClick={onSeeAll}>
        See reminders
      </button>
    </p>
  )
}

/** Every reminder of the profile, due first; each can be changed or removed in place. */
export function RemindersDialog({
  profileId,
  initial,
  onChanged,
  onClose
}: {
  profileId: string
  initial: RemindersView
  onChanged: () => Promise<void>
  onClose: () => void
}) {
  const [view, setView] = useState(initial)
  const [editing, setEditing] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const changeRefs = useRef(new Map<string, HTMLButtonElement>())
  const statusRef = useRef<HTMLParagraphElement>(null)
  // After an editor closes, focus goes back to its Change button; if the reminder is gone, to the next one
  // (or the status line when the list is empty). Never left on <body> inside the open dialog.
  const focusAfter = useRef<{ testId: string; order: string[] } | null>(null)
  useEffect(() => {
    const f = focusAfter.current
    if (!f) return
    focusAfter.current = null
    const own = changeRefs.current.get(f.testId)
    if (own) return own.focus()
    const next = f.order.slice(f.order.indexOf(f.testId) + 1).concat(f.order.slice(0, f.order.indexOf(f.testId)).reverse())
    for (const id of next) {
      const b = changeRefs.current.get(id)
      if (b) return b.focus()
    }
    statusRef.current?.focus()
  })
  const closeEditor = (testId: string): void => {
    focusAfter.current = { testId, order: view.reminders.map((r) => r.testId) }
    setEditing(null)
  }
  return (
    <Dialog
      title="Retest reminders"
      onClose={onClose}
      size="wide"
      fallbackFocus={() => document.querySelector<HTMLElement>('.side .reminder-button') ?? document.querySelector<HTMLElement>('table.results tr[tabindex="0"]')}
    >
      {view.reminders.length === 0 ? (
        <p>No retest reminders. To add one, select a test on Latest, then choose Retest reminder beside it.</p>
      ) : (
        <ul className="reminder-list">
          {view.reminders.map((r) => (
            <li key={r.id} className={`reminder-item is-${r.state}`}>
              <div className="reminder-item-main">
                <TestIcon icon={r.icon} size={20} />
                <div className="stack">
                  <span className="reminder-item-name">{r.testName}</span>
                  <span className="caption">
                    {ruleWords(r.rule)}
                    {r.lastResultOn ? ` · latest result ${fmtDate(r.lastResultOn)}` : ' · no result yet'}
                  </span>
                  {r.note && <span className="caption reminder-note">{r.note}</span>}
                </div>
                <span className={`reminder-state is-${r.state}`}>
                  {isDue(r) && <Clock aria-hidden="true" size={15} strokeWidth={2.25} />}
                  {r.dueWords}
                </span>
                <button
                  ref={(el) => {
                    if (el) changeRefs.current.set(r.testId, el)
                    else changeRefs.current.delete(r.testId)
                  }}
                  type="button"
                  className="btn btn-secondary btn-small"
                  aria-expanded={editing === r.testId}
                  aria-label={`Change the reminder for ${r.testName}`}
                  onClick={() => {
                    setMessage(null)
                    setEditing((e) => (e === r.testId ? null : r.testId))
                  }}
                >
                  Change
                </button>
              </div>
              {editing === r.testId && (
                <ReminderEditor
                  profileId={profileId}
                  testId={r.testId}
                  testName={r.testName}
                  reminder={r}
                  today={view.today}
                  lastResultOn={r.lastResultOn}
                  onCancel={() => closeEditor(r.testId)}
                  onSaved={(v, text) => {
                    closeEditor(r.testId)
                    setView(v)
                    setMessage(text)
                    void onChanged()
                  }}
                />
              )}
            </li>
          ))}
        </ul>
      )}
      <p ref={statusRef} className="reminder-saved" role="status" tabIndex={-1}>
        {message}
      </p>
    </Dialog>
  )
}
