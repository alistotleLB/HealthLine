// Manual entry, direction C "Copy a paper report" (Ali, N-013): date, lab and fasting once at the top, then type down
// one column of values as on the paper. Every line is checked by the main process as you type (plausibility, unit,
// repeat of a saved result); a flagged line needs a fix or "It's right" before saving. Empty lines are left out and
// values are kept exactly as typed. One save makes ONE confirmed hand-entered report (manual.addReport).
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { ArrowLeft, Check, CircleAlert, Plus, Search, X } from 'lucide-react'
import { rangeStatus } from '../../../core'
import { readTypedNumber, readTypedRange } from '../../../core/parse'
import { unitChoices } from '../../../core/units'
import type { ManualLineCheck, ManualReportOutcome, Measure, Profile, RefRange, TestDef } from '../../../shared/types'
import { getApi } from '../api'
import { registerUnsavedWork } from '../lib/updates'
import { Dialog } from '../components/Dialog'
import { Ruler } from '../components/Ruler'
import { TestIcon } from '../components/TestIcon'
import { errorText } from '../lib/errors'
import { fmtDate, plural, unitLabel } from '../lib/format'
import '../styles/manual.css'

/** Panels as usually printed together; each adds the tests not already listed. */
const PANELS: { name: string; tests: string[] }[] = [
  { name: 'Lipids', tests: ['cholesterol-total', 'ldl', 'hdl', 'triglycerides'] },
  { name: 'Diabetes', tests: ['glucose-fasting', 'hba1c'] },
  { name: 'Kidney', tests: ['creatinine', 'urea'] },
  { name: 'Thyroid', tests: ['tsh', 'ft4'] }
]

/** Calculated by HealthLine, never typed. */
const NOT_TYPED = new Set(['egfr'])

interface Line {
  key: number
  test: TestDef
  value: string
  unit: string
  range: string
  /**
   * What the user said is right ("It's right"): the value, unit, range and date it was said for, and the concerns
   * shown then. Changing any of them clears the mark and asks again.
   */
  rightFor: { said: string; messages: string[] } | null
}

/** The value, unit, range and date a line's "It's right" was said for. */
const rightKey = (l: Pick<Line, 'value' | 'unit' | 'range'>, date: string): string => JSON.stringify([l.value.trim(), l.unit, l.range.trim(), date])

type SaveState = { kind: 'idle' } | { kind: 'saving' } | { kind: 'failed'; message: string }

const today = (): string => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function unitsFor(t: TestDef): string[] {
  if (!t.defaultUnit) return []
  const list = unitChoices(t.id, [t.defaultUnit])
  return list.length ? list : [t.defaultUnit]
}

/** The ruler while typing: read with the same src/core rules the main process uses. */
function liveReading(line: Line): { measure: Measure; ref: RefRange | null } | null {
  // Same typed readers as the save (main/services/manual.ts), so the preview never shows what the save refuses.
  const n = readTypedNumber(line.value, null)
  if (!n || 'error' in n) return null
  const r = readTypedRange(line.range, null)
  const ref = r && !('error' in r) ? r : null
  return { measure: { value: n.value, comparator: n.comparator, unit: line.unit, decimals: n.decimals }, ref }
}

function matches(t: TestDef, q: string): boolean {
  const s = q.trim().toLowerCase()
  if (!s) return false
  return t.name.toLowerCase().includes(s) || t.id.includes(s) || t.aliases.some((a) => a.text.toLowerCase().includes(s))
}

// ---------------------------------------------------------------------------
// Test search (a combobox): any catalogue test, by name or the lab's own wording
// ---------------------------------------------------------------------------

function TestSearch({ tests, exclude, onPick, autoFocus }: { tests: TestDef[]; exclude: Set<string>; onPick: (t: TestDef) => void; autoFocus?: boolean }) {
  const [q, setQ] = useState('')
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const hits = useMemo(() => tests.filter((t) => !exclude.has(t.id) && matches(t, q)).slice(0, 8), [tests, exclude, q])
  const listId = 'manual-test-options'
  const pick = (t: TestDef): void => {
    onPick(t)
    setQ('')
    setOpen(false)
    setActive(0)
  }
  const onKey = (e: KeyboardEvent<HTMLInputElement>): void => {
    if (e.key === 'ArrowDown' && hits.length) {
      e.preventDefault()
      setOpen(true)
      setActive((a) => (a + 1) % hits.length)
    } else if (e.key === 'ArrowUp' && hits.length) {
      e.preventDefault()
      setActive((a) => (a - 1 + hits.length) % hits.length)
    } else if (e.key === 'Enter' && open && hits[active]) {
      e.preventDefault()
      pick(hits[active])
    } else if (e.key === 'Escape') setOpen(false)
  }
  const showList = open && q.trim().length > 0
  return (
    <div className="mn-search">
      <Search aria-hidden="true" size={16} className="mn-search-icon" />
      <input
        className="input"
        value={q}
        placeholder="Add a test, e.g. ferritin"
        aria-label="Add a test"
        role="combobox"
        aria-expanded={showList}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={showList && hits[active] ? `${listId}-${hits[active].id}` : undefined}
        autoFocus={autoFocus}
        onChange={(e) => {
          setQ(e.target.value)
          setOpen(true)
          setActive(0)
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => window.setTimeout(() => setOpen(false), 150)}
        onKeyDown={onKey}
      />
      {showList && (
        <ul className="mn-options" role="listbox" id={listId} aria-label="Matching tests">
          {hits.length === 0 && <li className="mn-options-none">No test matches "{q.trim()}".</li>}
          {hits.map((t, i) => (
            <li
              key={t.id}
              id={`${listId}-${t.id}`}
              role="option"
              aria-selected={i === active}
              className={i === active ? 'is-active' : undefined}
              onMouseDown={(e) => e.preventDefault()}
              onMouseEnter={() => setActive(i)}
              onClick={() => pick(t)}
            >
              <TestIcon icon={t.icon} size={18} />
              <span className="mn-option-name">{t.name}</span>
              {t.description && <span className="caption">{t.description}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// The screen
// ---------------------------------------------------------------------------

export function ManualEntryScreen({ profile, onBack, onSaved }: { profile: Profile | null; onBack: () => void; onSaved: (count: number, collectedAt: string) => void }) {
  const [tests, setTests] = useState<TestDef[] | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [date, setDate] = useState('')
  const [lab, setLab] = useState('')
  const [fasting, setFasting] = useState<boolean | null>(null)
  const [lines, setLines] = useState<Line[]>([])
  const [focusKey, setFocusKey] = useState<number | null>(null)
  const [currentKey, setCurrentKey] = useState<number | null>(null)
  // The last check from the main process, with the line values it was made for (so a stale flag is never shown).
  const [checked, setChecked] = useState<{ sent: string[]; lineKeys: number[]; outcome: ManualReportOutcome } | null>(null)
  const [save, setSave] = useState<SaveState>({ kind: 'idle' })
  const [leaving, setLeaving] = useState(false)
  const nextKey = useRef(1)
  const seq = useRef(0)
  const heading = useRef<HTMLHeadingElement>(null)

  const loadTests = useCallback(() => {
    setLoadError(null)
    getApi()
      .then((api) => api.tests.catalogue())
      .then((list) => setTests(list.filter((t) => !NOT_TYPED.has(t.id))))
      .catch((e) => setLoadError(errorText(e)))
  }, [])
  useEffect(() => {
    loadTests()
    heading.current?.focus()
  }, [loadTests])

  const listed = useMemo(() => new Set(lines.map((l) => l.test.id)), [lines])

  const addTests = (ts: TestDef[]): void => {
    const fresh = ts.filter((t) => !listed.has(t.id))
    if (!fresh.length) return
    const made = fresh.map((t): Line => ({ key: nextKey.current++, test: t, value: '', unit: unitsFor(t)[0] ?? '', range: '', rightFor: null }))
    setLines((ls) => [...ls, ...made])
    setFocusKey(made[0].key)
  }
  const addPanel = (ids: string[]): void => {
    if (!tests) return
    addTests(ids.map((id) => tests.find((t) => t.id === id)).filter((t): t is TestDef => Boolean(t)))
  }
  const setLine = (key: number, patch: Partial<Line>): void => {
    // A changed value, unit or range clears "It's right": the line is checked again.
    const clears = !('rightFor' in patch) && ('value' in patch || 'unit' in patch || 'range' in patch)
    setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch, ...(clears ? { rightFor: null } : {}) } : l)))
    if (save.kind === 'failed') setSave({ kind: 'idle' })
  }

  // Focus a newly added line's value box.
  useEffect(() => {
    if (focusKey === null) return
    document.querySelector<HTMLInputElement>(`[data-line="${focusKey}"] .mn-value`)?.focus()
    setFocusKey(null)
  }, [focusKey, lines])

  const input = useCallback(
    () => ({
      profileId: profile?.id ?? '',
      collectedAt: date,
      labName: lab.trim() || null,
      fasting,
      lines: lines.map((l) => ({
        testId: l.test.id,
        valueText: l.value,
        unit: l.unit || null,
        refText: l.range.trim() || null,
        markedRight: l.rightFor !== null && l.rightFor.said === rightKey(l, date),
        approvedMessages: l.rightFor !== null && l.rightFor.said === rightKey(l, date) ? l.rightFor.messages : null
      }))
    }),
    [profile, date, lab, fasting, lines]
  )

  // Live check: every change is checked by the main process (nothing saved), a moment after typing stops.
  const typedCount = lines.filter((l) => l.value.trim()).length
  useEffect(() => {
    if (!profile || !date || typedCount === 0) {
      setChecked(null)
      return
    }
    const mine = ++seq.current
    const req = input()
    const sent = lines.map((l) => l.value)
    const lineKeys = lines.map((l) => l.key)
    const timer = window.setTimeout(() => {
      getApi()
        .then((api) => api.manual.addReport(req, false))
        .then((outcome) => {
          if (mine === seq.current) setChecked({ sent, lineKeys, outcome })
        })
        .catch(() => undefined) // a failed check only delays the flags; saving checks again
    }, 250)
    return () => window.clearTimeout(timer)
  }, [profile, date, typedCount, input, lines])

  const fresh =
    checked !== null &&
    checked.lineKeys.length === lines.length &&
    lines.every((l, i) => checked.lineKeys[i] === l.key && checked.sent[i] === l.value)
  const checkFor = (l: Line): ManualLineCheck | null => {
    if (!checked || checked.outcome.kind !== 'checked') return null
    const at = checked.lineKeys.indexOf(l.key)
    if (at < 0 || checked.sent[at] !== l.value) return null
    return checked.outcome.lines[at] ?? null
  }
  const isRight = (l: Line, c: ManualLineCheck | null = checkFor(l)): boolean =>
    l.rightFor !== null && l.rightFor.said === rightKey(l, date) && (!c || c.messages.every((m) => l.rightFor!.messages.includes(m)))
  const flagged = (l: Line, c: ManualLineCheck | null): boolean => Boolean(c && (c.state === 'invalid' || (c.state === 'check' && !isRight(l, c))))

  const toCheck = lines.filter((l) => flagged(l, checkFor(l))).length
  const reportProblem = checked?.outcome.kind === 'invalid' ? checked.outcome.message : null
  const ready = fresh && checked?.outcome.kind === 'checked' && checked.outcome.ready
  const checking = Boolean(date && typedCount > 0 && !fresh)

  let todo: string | null = null
  if (!lines.length) todo = 'Add a panel or a test to begin.'
  else if (!date) todo = 'Enter the collection date printed on the paper.'
  else if (!typedCount) todo = 'Type at least one value.'

  const doSave = async (): Promise<void> => {
    if (!profile) return
    setSave({ kind: 'saving' })
    try {
      const api = await getApi()
      const req = input()
      const outcome = await api.manual.addReport(req, true)
      if (outcome.kind === 'saved') {
        onSaved(outcome.resultIds.length, req.collectedAt)
        return
      }
      setChecked({ sent: lines.map((l) => l.value), lineKeys: lines.map((l) => l.key), outcome })
      setSave({ kind: 'failed', message: outcome.kind === 'invalid' ? outcome.message : 'A line needs checking first. Nothing was saved.' })
    } catch (e) {
      setSave({ kind: 'failed', message: `${errorText(e)} What you typed is kept; try again.` })
    }
  }

  // "Restart to update" asks first while anything typed here is unsaved.
  const unsaved = useRef(false)
  unsaved.current = typedCount > 0 || !!lab.trim() || !!date
  useEffect(() => registerUnsavedWork(() => unsaved.current), [])

  const back = (): void => {
    if (typedCount > 0 || lab.trim() || date) setLeaving(true)
    else onBack()
  }

  const focusNext = (from: HTMLInputElement): void => {
    const li = from.closest('li')
    const next = (li?.nextElementSibling as HTMLElement | null)?.querySelector<HTMLInputElement>('.mn-value')
    if (next) next.focus()
    else document.querySelector<HTMLInputElement>('.mn-search input')?.focus()
  }

  if (!profile) {
    return (
      <div className="page-narrow">
        <div className="panel placeholder">
          <h1 className="page-title" tabIndex={-1} ref={heading}>
            Add results by hand
          </h1>
          <p>Choose or create a profile first, from the profile menu at the top.</p>
          <button type="button" className="btn btn-secondary" onClick={onBack}>
            <ArrowLeft aria-hidden="true" size={18} />
            Back to latest results
          </button>
        </div>
      </div>
    )
  }

  const saveCount = lines.filter((l) => l.value.trim()).length
  return (
    <div className="mn">
      <div className="mn-bar">
        <button type="button" className="btn btn-secondary" onClick={back}>
          <ArrowLeft aria-hidden="true" size={18} />
          Latest results
        </button>
        <h1 className="mn-title" tabIndex={-1} ref={heading}>
          Add results by hand
        </h1>
        <p className="caption mn-sub">Copy a paper report for {profile.name}: the details once, then each value as printed.</p>
      </div>

      <section className="panel mn-head" aria-label="The paper report">
        <div className="mn-when">
          <label className="mn-head-label" htmlFor="mn-date">
            Collected
          </label>
          <input
            id="mn-date"
            className="input mn-date"
            type="date"
            max={today()}
            value={date}
            onChange={(e) => setDate(e.target.value)}
            aria-invalid={reportProblem ? true : undefined}
            aria-describedby={[date ? 'mn-date-words' : '', reportProblem ? 'mn-report-problem' : ''].filter(Boolean).join(' ') || undefined}
          />
          {/* The picker's numbers follow the computer's settings; the day in words removes any doubt (4 May vs 5 April). */}
          <span className="mn-date-words" id="mn-date-words">
            {date ? fmtDate(date) : 'Day, month, year'}
          </span>
        </div>
        <label className="mn-when mn-when-lab">
          <span className="mn-head-label">Lab</span>
          <input className="input" value={lab} maxLength={120} onChange={(e) => setLab(e.target.value)} placeholder="Lab name as printed" />
        </label>
        <div className="mn-when">
          <span className="mn-head-label" id="mn-fasting-label">
            Fasting
          </span>
          <div className="mn-seg" role="group" aria-labelledby="mn-fasting-label">
            {(
              [
                [true, 'Yes'],
                [false, 'No'],
                [null, 'Not printed']
              ] as const
            ).map(([v, label]) => (
              <button key={label} type="button" className={fasting === v ? 'is-current' : undefined} aria-pressed={fasting === v} onClick={() => setFasting(v)}>
                {label}
              </button>
            ))}
          </div>
        </div>
        {reportProblem && (
          <p className="mn-head-problem" id="mn-report-problem" role="alert">
            <CircleAlert aria-hidden="true" size={16} />
            {reportProblem}
          </p>
        )}
      </section>

      <div className="mn-grid">
        <section className="panel mn-sheet" aria-label="Results to copy">
          <div className="mn-tools">
            <span className="caption">Add a panel:</span>
            {PANELS.map((p) => {
              const missing = p.tests.filter((id) => !listed.has(id))
              return (
                <button key={p.name} type="button" className="btn btn-secondary btn-small" disabled={!tests || missing.length === 0} onClick={() => addPanel(p.tests)}>
                  <Plus aria-hidden="true" size={14} />
                  {p.name}
                </button>
              )
            })}
            {tests && <TestSearch tests={tests} exclude={listed} onPick={(t) => addTests([t])} />}
          </div>

          {loadError ? (
            <div className="mn-empty" role="alert">
              <p>
                <strong>Couldn't load the list of tests.</strong> {loadError}
              </p>
              <button type="button" className="btn btn-secondary" onClick={loadTests}>
                Try again
              </button>
            </div>
          ) : lines.length === 0 ? (
            <div className="mn-empty">
              <p>
                <strong>No tests yet.</strong> Add the panel printed on the paper, such as Lipids, or search for a test above. Then type each value as printed,
                top to bottom.
              </p>
            </div>
          ) : (
            <>
              <div className="mn-line mn-line-head" aria-hidden="true">
                <span>Test</span>
                <span className="mn-num-head">Result</span>
                <span>Unit</span>
                <span>Lab range</span>
                <span>Position in range</span>
                <span />
              </div>
              <ol className="mn-lines">
                {lines.map((l) => {
                  const c = checkFor(l)
                  const isFlagged = flagged(l, c)
                  const right = c?.state === 'check' && isRight(l, c)
                  const live = liveReading(l)
                  const units = unitsFor(l.test)
                  const msgId = `mn-msg-${l.key}`
                  return (
                    <li
                      key={l.key}
                      data-line={l.key}
                      className={['mn-line', l.key === currentKey && 'is-current', isFlagged && 'is-flagged'].filter(Boolean).join(' ')}
                    >
                      <span className="mn-name">
                        <TestIcon icon={l.test.icon} size={20} />
                        <span className="test-name">{l.test.name}</span>
                      </span>
                      <input
                        className="input mn-value"
                        value={l.value}
                        inputMode="decimal"
                        maxLength={40}
                        aria-label={`${l.test.name} result`}
                        aria-invalid={isFlagged ? true : undefined}
                        aria-describedby={c && c.messages.length ? msgId : undefined}
                        onFocus={() => setCurrentKey(l.key)}
                        onChange={(e) => setLine(l.key, { value: e.target.value })}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault()
                            focusNext(e.currentTarget)
                          }
                        }}
                      />
                      {units.length > 0 ? (
                        <select className="input mn-unit" value={l.unit} onChange={(e) => setLine(l.key, { unit: e.target.value })} aria-label={`${l.test.name} unit`}>
                          {units.map((u) => (
                            <option key={u} value={u}>
                              {unitLabel(u)}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <span className="caption mn-nounit">No unit</span>
                      )}
                      <input
                        className="input mn-range"
                        value={l.range}
                        maxLength={80}
                        placeholder="As printed"
                        onFocus={() => setCurrentKey(l.key)}
                        onChange={(e) => setLine(l.key, { range: e.target.value })}
                        aria-label={`${l.test.name} lab range`}
                      />
                      <span className="mn-ruler">
                        {live ? (
                          <Ruler measure={live.measure} refRange={live.ref} status={rangeStatus(live.measure.value, live.measure.comparator, live.ref)} width={110} />
                        ) : (
                          <span className="caption" aria-hidden="true">
                            —
                          </span>
                        )}
                      </span>
                      <button
                        type="button"
                        className="icon-btn"
                        aria-label={`Remove ${l.test.name}`}
                        onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}
                      >
                        <X aria-hidden="true" size={16} />
                      </button>
                      {c && c.messages.length > 0 && (c.state === 'invalid' || c.state === 'check') && (
                        <div className={right ? 'mn-flag is-right' : 'mn-flag'} id={msgId}>
                          {right ? <Check aria-hidden="true" size={16} /> : <CircleAlert aria-hidden="true" size={16} />}
                          <span className="mn-flag-text">
                            {right && <strong>Marked right. </strong>}
                            {c.messages.join(' ')}
                          </span>
                          {c.state === 'check' && !right && (
                            <button type="button" className="btn btn-secondary btn-small" onClick={() => setLine(l.key, { rightFor: { said: rightKey(l, date), messages: c.messages } })}>
                              It's right
                            </button>
                          )}
                          {right && (
                            <button type="button" className="link-button" onClick={() => setLine(l.key, { rightFor: null })}>
                              Undo
                            </button>
                          )}
                        </div>
                      )}
                    </li>
                  )
                })}
              </ol>
            </>
          )}
        </section>

        <aside className="panel mn-summary" aria-label="Summary">
          <p className="mn-count">
            <span className="mn-big tnum">{typedCount}</span> of {plural(lines.length, 'line', 'lines')} typed
          </p>
          <div aria-live="polite">
            {toCheck > 0 ? (
              <p className="mn-tocheck">
                <CircleAlert aria-hidden="true" size={16} /> {toCheck} to check before saving
              </p>
            ) : (
              <p className="caption">{todo ?? (checking ? 'Checking…' : 'Nothing to check.')}</p>
            )}
          </div>
          <p className="caption">Empty lines are left out. Values are kept exactly as you type them.</p>
          {save.kind === 'failed' && (
            <p className="mn-failed" role="alert">
              <CircleAlert aria-hidden="true" size={18} />
              <span>
                <strong>Couldn't save.</strong> {save.message}
              </span>
            </p>
          )}
          <button
            type="button"
            className="btn btn-primary btn-large"
            disabled={!ready || save.kind === 'saving' || toCheck > 0}
            onClick={() => void doSave()}
          >
            <Check aria-hidden="true" size={18} />
            {save.kind === 'saving' ? 'Saving…' : saveCount ? `Save ${plural(saveCount, 'result', 'results')}` : 'Save results'}
          </button>
          {toCheck > 0 && <p className="caption">Saving waits until each flagged line is fixed or marked right.</p>}
        </aside>
      </div>

      {leaving && (
        <Dialog
          title="Leave without saving?"
          onClose={() => setLeaving(false)}
          actions={
            <>
              <button type="button" className="btn btn-secondary" autoFocus onClick={() => setLeaving(false)}>
                Keep typing
              </button>
              <button type="button" className="btn btn-ink" onClick={onBack}>
                Leave and discard
              </button>
            </>
          }
        >
          <p>What you typed on this page has not been saved and will be lost.</p>
        </Dialog>
      )}
    </div>
  )
}
