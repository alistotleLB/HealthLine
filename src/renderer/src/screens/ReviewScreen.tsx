// Review: the original page on the left, the extracted rows on the right in the results-table language.
// Selecting a row or field outlines where it came from. Uncertain fields carry a word and an alarm-red underline
// (never a fill); the field in focus takes the yellow selection. Keyboard: up/down rows, Tab through uncertain
// fields, Enter edits, A accepts the row. Confirming is the one main (yellow) action.
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { ArrowLeft, CalendarDays, Check, CircleAlert, RefreshCw, Trash2, UserRound } from 'lucide-react'
import type { Profile, ReviewField, ReviewRow, ReviewView, SourceBox } from '../../../shared/types'
import { getApi } from '../api'
import { Dialog } from '../components/Dialog'
import { SourcePage } from '../components/SourcePage'
import { StatusPill } from '../components/StatusPill'
import { errorText } from '../lib/errors'
import { fmtDate, fmtValue, isoParts, plural, rangeText, unitLabel } from '../lib/format'
import { forgetSourcePdf } from '../lib/pdf'
import { FIELD_LABEL, ISSUE_WORD, clearRowIds, fieldIssue, printedText, reviewCountLine, stepIndex, uncertainFields } from '../lib/review'

type Editing = { resultId: string; field: ReviewField; draft: string; error: string | null; busy: boolean }
type Modal = 'date' | 'patient' | 'discard' | null

const COLUMNS: ReviewField[] = ['test', 'value', 'unit', 'ref', 'labFlag']

function shownText(row: ReviewRow, field: ReviewField, flagEcho: Record<string, string>): string {
  switch (field) {
    case 'test':
      return row.testName ?? 'No test chosen'
    case 'value':
      return row.measure ? fmtValue(row.measure) : (row.qualitative ?? row.reportedText)
    case 'unit':
      return row.measure?.unit ? unitLabel(row.measure.unit) : (row.printedUnit ?? '—')
    case 'ref':
      return row.ref ? rangeText(row.ref) : (row.printedRef ?? 'None given')
    case 'labFlag': {
      const f = row.resultId in flagEcho ? flagEcho[row.resultId] : row.printedFlag
      return f ? f : 'None'
    }
  }
}

/** "day first" / "month first" for one reading of a printed date like 04/05/2025. */
function readingWord(printed: string, iso: string): string | null {
  const parts = printed.split(/[/.-]/).map(Number)
  const { m, d } = isoParts(iso)
  if (parts.length < 2) return null
  if (parts[0] === d && parts[1] === m) return 'day first'
  if (parts[0] === m && parts[1] === d) return 'month first'
  return null
}

export function ReviewScreen({
  reportId,
  profile,
  onBack,
  onConfirmed,
  onDiscarded
}: {
  reportId: string
  profile: Profile | null
  onBack: () => void
  onConfirmed: (count: number) => void
  onDiscarded: () => void
}) {
  const [view, setView] = useState<ReviewView | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [field, setField] = useState<ReviewField | null>(null)
  const [editing, setEditing] = useState<Editing | null>(null)
  const [flagEcho, setFlagEcho] = useState<Record<string, string>>({})
  const [modal, setModal] = useState<Modal>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const heading = useRef<HTMLHeadingElement>(null)
  const rowRefs = useRef(new Map<string, HTMLTableRowElement>())
  const focusAfter = useRef<{ resultId: string; field: ReviewField | null } | null>(null)

  const load = useCallback(async () => {
    setLoadError(null)
    try {
      const api = await getApi()
      const v = await api.review.get(reportId)
      setView(v)
      setSelectedId((prev) => (prev && v.rows.some((r) => r.resultId === prev) ? prev : (v.rows[0]?.resultId ?? null)))
    } catch (e) {
      setLoadError(errorText(e))
    }
  }, [reportId])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    if (view) heading.current?.focus()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view === null])

  // Move keyboard focus after a selection change made from the keyboard.
  useEffect(() => {
    const want = focusAfter.current
    if (!want) return
    focusAfter.current = null
    const tr = rowRefs.current.get(want.resultId)
    const el = want.field ? tr?.querySelector<HTMLElement>(`[data-field="${want.field}"]`) : tr
    el?.focus()
    el?.scrollIntoView({ block: 'nearest' })
  })

  const rows = useMemo(() => view?.rows ?? [], [view])
  const row = rows.find((r) => r.resultId === selectedId) ?? null
  const highlight: SourceBox | null = row ? ((field && row.fieldBoxes[field]) || row.box) : null
  const uncertain = useMemo(() => uncertainFields(rows), [rows])
  const clearIds = useMemo(() => clearRowIds(rows), [rows])

  const run = async (fn: () => Promise<ReviewView>): Promise<boolean> => {
    setActionError(null)
    try {
      setView(await fn())
      return true
    } catch (e) {
      setActionError(errorText(e))
      return false
    }
  }

  const accept = async (ids: string[]): Promise<void> => {
    if (!ids.length) return
    const api = await getApi()
    await run(() => api.review.accept(reportId, ids))
  }

  const startEdit = (r: ReviewRow, f: ReviewField): void => {
    setSelectedId(r.resultId)
    setField(f)
    const draft = f === 'test' ? (r.testId ?? r.candidates[0]?.testId ?? '') : f === 'labFlag' ? (flagEcho[r.resultId] ?? r.printedFlag ?? '') : f === 'ref' && r.ref ? r.ref.text : shownText(r, f, flagEcho)
    setEditing({ resultId: r.resultId, field: f, draft: f === 'ref' && !r.ref && !r.printedRef ? '' : draft, error: null, busy: false })
  }

  const saveEdit = async (): Promise<void> => {
    if (!editing) return
    const e = editing
    setEditing({ ...e, busy: true, error: null })
    try {
      const api = await getApi()
      const v = await api.review.correct({ resultId: e.resultId, field: e.field, value: e.field === 'value' ? e.draft.replace('≤', '<=').replace('≥', '>=') : e.draft })
      if (e.field === 'labFlag') setFlagEcho((m) => ({ ...m, [e.resultId]: e.draft.trim() }))
      setView(v)
      setEditing(null)
      focusAfter.current = { resultId: e.resultId, field: e.field }
    } catch (err) {
      setEditing({ ...e, busy: false, error: errorText(err) })
    }
  }

  const cancelEdit = (): void => {
    if (editing) focusAfter.current = { resultId: editing.resultId, field: editing.field }
    setEditing(null)
  }

  const onTableKey = (e: KeyboardEvent<HTMLTableSectionElement>): void => {
    const target = e.target as HTMLElement
    if (target.closest('input, select, textarea') || editing) return
    const i = rows.findIndex((r) => r.resultId === selectedId)
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      const next = rows[stepIndex(rows.length, i, e.key === 'ArrowDown' ? 1 : -1)]
      if (!next) return
      setSelectedId(next.resultId)
      setField(null)
      focusAfter.current = { resultId: next.resultId, field: null }
    } else if ((e.key === 'a' || e.key === 'A') && !e.ctrlKey && !e.metaKey && !e.altKey && row && !row.accepted) {
      e.preventDefault()
      focusAfter.current = { resultId: row.resultId, field: null }
      void accept([row.resultId])
    } else if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && row) {
      // Roving focus across the selected row's fields, so every field (not only flagged ones) is reachable.
      e.preventDefault()
      const at = COLUMNS.indexOf(target.dataset.field as ReviewField)
      const next = at < 0 ? (e.key === 'ArrowRight' ? 0 : COLUMNS.length - 1) : Math.min(COLUMNS.length - 1, Math.max(0, at + (e.key === 'ArrowRight' ? 1 : -1)))
      const el = rowRefs.current.get(row.resultId)?.querySelector<HTMLElement>(`[data-field="${COLUMNS[next]}"]`)
      el?.focus()
      el?.scrollIntoView({ block: 'nearest' })
    } else if (e.key === 'Enter' && row && !target.closest('.btn')) {
      e.preventDefault()
      const f = (target.dataset.field as ReviewField | undefined) ?? uncertain.find((u) => u.resultId === row.resultId)?.field ?? 'value'
      startEdit(row, f)
    }
  }

  const answerDate = async (iso: string): Promise<void> => {
    const q = view?.dateQuestions.find((d) => !d.answer) ?? view?.dateQuestions[0]
    if (!q) return
    const api = await getApi()
    if (await run(() => api.review.answerDate(reportId, q.field, iso))) setModal(null)
  }

  const confirm = async (patientConfirmed: boolean): Promise<void> => {
    if (!view) return
    if (view.patientWarning && !patientConfirmed) {
      setModal('patient')
      return
    }
    setBusy(true)
    setActionError(null)
    try {
      const api = await getApi()
      const res = await api.review.confirm(reportId, { patientConfirmed })
      setModal(null)
      onConfirmed(res.confirmed)
    } catch (e) {
      setModal(null)
      setActionError(errorText(e))
      setBusy(false)
    }
  }

  const discard = async (): Promise<void> => {
    setBusy(true)
    try {
      const api = await getApi()
      await api.review.discard(reportId)
      if (view?.sourceFileId) forgetSourcePdf(view.sourceFileId)
      setModal(null)
      onDiscarded()
    } catch (e) {
      setModal(null)
      setActionError(errorText(e))
      setBusy(false)
    }
  }

  if (loadError)
    return (
      <div className="page-narrow">
        <div className="panel placeholder error-panel" role="alert">
          <h1 className="page-title">Couldn't open this report for review</h1>
          <p className="caption error-detail">{loadError}</p>
          <div className="empty-actions">
            <button type="button" className="btn btn-primary" onClick={() => void load()}>
              <RefreshCw aria-hidden="true" size={18} />
              Try again
            </button>
            <button type="button" className="btn btn-secondary" onClick={onBack}>
              <ArrowLeft aria-hidden="true" size={18} />
              Back to latest results
            </button>
          </div>
        </div>
      </div>
    )
  if (!view)
    return (
      <div className="page-wide" aria-busy="true">
        <p className="status-line" role="status">
          Opening the report…
        </p>
      </div>
    )

  const r = view.report
  const q = view.dateQuestions.find((d) => !d.answer) ?? view.dateQuestions[0] ?? null
  const qOpen = q && !q.answer
  const canConfirm = view.blockers.length === 0
  const cq = view.dateQuestions.find((d) => d.field === 'collectedAt')
  const meta = [
    cq && !cq.answer ? `Collected ${cq.printed} (date to choose)` : `Collected ${fmtDate(r.collectedAt)}`,
    r.fileName,
    r.accession ? `Accession ${r.accession}` : null
  ].filter(Boolean) as string[]

  return (
    <div className="review">
      <div className="review-head">
        <button type="button" className="btn btn-secondary" onClick={onBack}>
          <ArrowLeft aria-hidden="true" size={18} />
          Latest results
        </button>
        <div className="stack review-title">
          <h1 className="page-title" tabIndex={-1} ref={heading}>
            Review: {r.labName}
            {r.labLocation ? `, ${r.labLocation}` : ''}
          </h1>
          <p className="caption">{meta.join(' · ')}</p>
        </div>
      </div>

      <div className="review-grid">
        <section className="panel review-source" aria-label="Original page">
          <SourcePage sourceFileId={view.sourceFileId} highlight={highlight} label={`Original report from ${r.labName}`} />
        </section>

        <section className="review-work" aria-label="Extracted results">
          {q && (
            <div className={qOpen ? 'notice notice-ask' : 'notice'}>
              <CalendarDays aria-hidden="true" size={20} className="notice-icon" />
              <p>
                {qOpen ? (
                  <>
                    The {q.field === 'reportDate' ? 'report' : 'collection'} date is printed as <strong>{q.printed}</strong>, which can be read two ways.
                  </>
                ) : (
                  <>
                    {q.field === 'reportDate' ? 'Report' : 'Collection'} date: <strong>{fmtDate(q.answer!)}</strong> (printed {q.printed}).
                  </>
                )}
              </p>
              <button type="button" className={qOpen ? 'btn btn-ink' : 'btn btn-secondary'} onClick={() => setModal('date')}>
                {qOpen ? 'Choose the date' : 'Change'}
              </button>
            </div>
          )}
          {view.patientWarning && (
            <div className="notice notice-ask">
              <UserRound aria-hidden="true" size={20} className="notice-icon" />
              <p>
                {view.patientWarning} <span className="caption">You'll be asked before anything is added.</span>
              </p>
            </div>
          )}

          <div className="panel table-panel">
            <div className="review-tools">
              <p className="caption">
                {reviewCountLine(rows)} · <kbd>↑</kbd> <kbd>↓</kbd> rows, <kbd>←</kbd> <kbd>→</kbd> fields, <kbd>Enter</kbd> edit,{' '}
                <kbd>A</kbd> accept
              </p>
              <button type="button" className="btn btn-secondary" onClick={() => void accept(clearIds)} disabled={!clearIds.length}>
                <Check aria-hidden="true" size={18} />
                Accept all clear rows{clearIds.length ? ` (${clearIds.length})` : ''}
              </button>
            </div>
            <div className="table-scroll">
              <table className="results review-table" role="grid" aria-label={`Extracted results from ${r.labName}`}>
                <thead>
                  <tr>
                    <th scope="col">Test</th>
                    <th scope="col" className="num">
                      Result
                    </th>
                    <th scope="col">Unit</th>
                    <th scope="col">Lab range</th>
                    <th scope="col">Lab flag</th>
                    <th scope="col">Check</th>
                  </tr>
                </thead>
                <tbody onKeyDown={onTableKey}>
                  {rows.map((x, idx) => {
                    const selected = x.resultId === selectedId
                    const out = x.status === 'high' || x.status === 'low'
                    return (
                      <tr
                        key={x.resultId}
                        ref={(el) => {
                          if (el) rowRefs.current.set(x.resultId, el)
                          else rowRefs.current.delete(x.resultId)
                        }}
                        className={['row', selected && 'is-selected', out && 'is-out', x.accepted && 'is-accepted'].filter(Boolean).join(' ')}
                        aria-selected={selected}
                        tabIndex={selected || (!selectedId && idx === 0) ? 0 : -1}
                        onClick={() => {
                          setSelectedId(x.resultId)
                          if ((document.activeElement as HTMLElement | null)?.closest('tr') !== rowRefs.current.get(x.resultId)) setField(null)
                        }}
                        data-result-id={x.resultId}
                      >
                        {COLUMNS.map((f) => {
                          const issue = fieldIssue(x, f)
                          const isEditing = editing?.resultId === x.resultId && editing.field === f
                          const current = selected && field === f
                          const corrected = x.corrected.includes(f)
                          const printed = printedText(x, f)
                          const Cell = f === 'test' ? 'th' : 'td'
                          return (
                            <Cell key={f} scope={f === 'test' ? 'row' : undefined} className={`rv-${f}${f === 'value' ? ' num' : ''}`}>
                              {isEditing ? (
                                <FieldEditor row={x} editing={editing} onChange={(draft) => setEditing({ ...editing, draft })} onSave={() => void saveEdit()} onCancel={cancelEdit} />
                              ) : (
                                <button
                                  type="button"
                                  data-field={f}
                                  className={['field-btn', issue && !x.accepted && 'is-uncertain', current && 'is-current'].filter(Boolean).join(' ')}
                                  tabIndex={issue && !x.accepted ? 0 : -1}
                                  aria-label={`${FIELD_LABEL[f]}: ${shownText(x, f, flagEcho)}${issue && !x.accepted ? `. ${ISSUE_WORD[issue.kind]} ${issue.message}` : ''}${corrected ? `. Printed ${printed ?? 'nothing'}, corrected` : ''}. Press Enter to edit.`}
                                  onFocus={() => {
                                    setSelectedId(x.resultId)
                                    setField(f)
                                  }}
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    setSelectedId(x.resultId)
                                    setField(f)
                                  }}
                                  onDoubleClick={() => startEdit(x, f)}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter' || e.key === 'F2') {
                                      e.preventDefault()
                                      e.stopPropagation()
                                      startEdit(x, f)
                                    }
                                  }}
                                >
                                  <span className={f === 'test' ? 'field-value test-name' : f === 'value' ? 'field-value value' : 'field-value'}>{shownText(x, f, flagEcho)}</span>
                                  {issue && !x.accepted && <span className="field-word">{ISSUE_WORD[issue.kind]}</span>}
                                  {corrected && (
                                    <span className="caption field-printed">
                                      printed {printed ? `“${printed}”` : 'nothing'} · corrected
                                    </span>
                                  )}
                                  {f === 'test' && !corrected && x.reportedName !== x.testName && <span className="caption">printed “{x.reportedName}”</span>}
                                </button>
                              )}
                              {f === 'test' && x.issues.length > 0 && !x.accepted && (
                                <ul className="issue-list">
                                  {x.issues.map((iss, k) => (
                                    <li key={k} className={iss.severity === 'meaning' ? 'issue is-meaning' : 'issue'}>
                                      {iss.severity === 'meaning' && <CircleAlert aria-hidden="true" size={14} />}
                                      {iss.message}
                                    </li>
                                  ))}
                                </ul>
                              )}
                            </Cell>
                          )
                        })}
                        <td className="rv-check">
                          <div className="stack rv-check-inner">
                            {x.measure && <StatusPill status={x.status} />}
                            {x.accepted ? (
                              <span className="accepted">
                                <Check aria-hidden="true" size={16} strokeWidth={2.5} />
                                Accepted
                              </span>
                            ) : (
                              <button
                                type="button"
                                className="btn btn-secondary btn-small"
                                tabIndex={selected ? 0 : -1}
                                onClick={(e) => {
                                  e.stopPropagation()
                                  // The button disappears once accepted: keep keyboard focus on the row.
                                  focusAfter.current = { resultId: x.resultId, field: null }
                                  void accept([x.resultId])
                                }}
                                aria-label={`Accept ${x.testName ?? x.reportedName}`}
                              >
                                Accept
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </div>

          <div className="confirm-bar panel">
            <div className="confirm-state" aria-live="polite">
              {actionError && (
                <p className="field-error" role="alert">
                  {actionError}
                </p>
              )}
              {canConfirm ? (
                <p>
                  Ready: {plural(rows.length, 'result', 'results')} will be added to {profile ? `${profile.name}'s` : 'your'} records.
                </p>
              ) : (
                <>
                  <p className="confirm-blocked">Can't confirm yet:</p>
                  <ul className="blockers">
                    {view.blockers.map((b) => (
                      <li key={b}>{b}</li>
                    ))}
                  </ul>
                </>
              )}
            </div>
            <div className="confirm-actions">
              <button type="button" className="btn btn-secondary" onClick={() => setModal('discard')} disabled={busy}>
                <Trash2 aria-hidden="true" size={18} />
                Discard report
              </button>
              <button
                type="button"
                className="btn btn-primary btn-large"
                onClick={() => void confirm(false)}
                disabled={!canConfirm || busy}
                aria-describedby={canConfirm ? undefined : 'confirm-why'}
              >
                <Check aria-hidden="true" size={18} />
                {busy ? 'Confirming…' : 'Confirm report'}
              </button>
              {!canConfirm && (
                <span id="confirm-why" className="sr-only">
                  {view.blockers.join(' ')}
                </span>
              )}
            </div>
          </div>
        </section>
      </div>

      {modal === 'date' && q && (
        <Dialog
          title={`Which date is ${q.printed}?`}
          onClose={() => setModal(null)}
          actions={
            <button type="button" className="btn btn-secondary" onClick={() => setModal(null)} autoFocus>
              Cancel
            </button>
          }
        >
          <p>This lab's date can be read day first or month first. Choose the one on the report.</p>
          <div className="choice-list">
            {q.options.map((o) => {
              const word = readingWord(q.printed, o.iso)
              return (
                <button
                  key={o.iso}
                  type="button"
                  className={q.answer === o.iso ? 'choice is-current' : 'choice'}
                  aria-pressed={q.answer === o.iso}
                  onClick={() => void answerDate(o.iso)}
                >
                  <span className="choice-main">{o.label}</span>
                  {word && <span className="caption">Read {word}</span>}
                </button>
              )
            })}
          </div>
          {actionError && <p className="field-error">{actionError}</p>}
        </Dialog>
      )}

      {modal === 'patient' && (
        <Dialog
          title="Is this report yours?"
          alert
          onClose={() => setModal(null)}
          actions={
            <>
              <button type="button" className="btn btn-secondary" onClick={() => setModal(null)} autoFocus>
                Cancel
              </button>
              <button type="button" className="btn btn-primary" onClick={() => void confirm(true)} disabled={busy}>
                Yes, it's {profile ? `${profile.name.split(' ')[0]}'s` : 'mine'}: confirm report
              </button>
            </>
          }
        >
          <p>{view.patientWarning}</p>
          <dl className="compare">
            <dt>On the report</dt>
            <dd>
              {[view.printedPatient.name ?? 'No name printed', view.printedPatient.dateOfBirth ? `born ${fmtDate(view.printedPatient.dateOfBirth)}` : null]
                .filter(Boolean)
                .join(', ')}
            </dd>
            <dt>This profile</dt>
            <dd>{profile ? `${profile.name}, born ${fmtDate(profile.dateOfBirth)}` : 'No profile'}</dd>
          </dl>
        </Dialog>
      )}

      {modal === 'discard' && (
        <Dialog
          title="Discard this report?"
          alert
          onClose={() => setModal(null)}
          actions={
            <>
              <button type="button" className="btn btn-secondary" onClick={() => setModal(null)} autoFocus>
                Cancel
              </button>
              <button type="button" className="btn btn-danger" onClick={() => void discard()} disabled={busy}>
                Discard report
              </button>
            </>
          }
        >
          <p>
            Its {plural(rows.length, 'extracted result', 'extracted results')}
            {r.fileName ? ` and the stored file ${r.fileName}` : ''} will be removed. This can't be undone.
          </p>
        </Dialog>
      )}
    </div>
  )
}

function FieldEditor({
  row,
  editing,
  onChange,
  onSave,
  onCancel
}: {
  row: ReviewRow
  editing: Editing
  onChange: (draft: string) => void
  onSave: () => void
  onCancel: () => void
}) {
  const ref = useRef<HTMLInputElement & HTMLSelectElement>(null)
  useEffect(() => {
    ref.current?.focus()
    if (ref.current && 'select' in ref.current && ref.current.tagName === 'INPUT') ref.current.select()
  }, [])
  const id = `edit-${row.resultId}-${editing.field}`
  const onKey = (e: KeyboardEvent<HTMLElement>): void => {
    if (e.key === 'Enter') {
      e.preventDefault()
      onSave()
    } else if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      onCancel()
    }
  }
  const printed = printedText(row, editing.field)
  const hint: Record<ReviewField, string> = {
    test: '',
    value: 'A number, with < or > if printed, e.g. 0.8 or <0.01',
    unit: 'e.g. mg/dL',
    ref: 'e.g. 3.5 - 5.0, < 200 or > 40',
    labFlag: 'e.g. H or L; leave empty for none'
  }
  return (
    <div className="field-editor">
      <label htmlFor={id} className="sr-only">
        {FIELD_LABEL[editing.field]}, corrected
      </label>
      {editing.field === 'test' ? (
        <select id={id} ref={ref} className="input" value={editing.draft} onChange={(e) => onChange(e.target.value)} onKeyDown={onKey} aria-describedby={`${id}-p`}>
          {!editing.draft && <option value="">Choose a test</option>}
          {row.testId && !row.candidates.some((c) => c.testId === row.testId) && <option value={row.testId}>{row.testName ?? row.testId}</option>}
          {row.candidates.map((c) => (
            <option key={c.testId} value={c.testId}>
              {c.name}
            </option>
          ))}
        </select>
      ) : (
        <input
          id={id}
          ref={ref}
          className="input"
          value={editing.draft}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={onKey}
          aria-describedby={`${id}-p`}
          aria-invalid={editing.error ? true : undefined}
          autoComplete="off"
          spellCheck={false}
        />
      )}
      <span id={`${id}-p`} className="caption">
        Printed {printed ? `“${printed}”` : 'nothing'}
        {hint[editing.field] ? ` · ${hint[editing.field]}` : ''}
      </span>
      {editing.error && (
        <span className="field-error" role="alert">
          {editing.error}
        </span>
      )}
      <span className="field-editor-actions">
        <button type="button" className="btn btn-ink btn-small" onClick={onSave} disabled={editing.busy || (editing.field === 'test' && !editing.draft)}>
          {editing.busy ? 'Saving…' : 'Save'}
        </button>
        <button type="button" className="btn btn-secondary btn-small" onClick={onCancel}>
          Cancel
        </button>
      </span>
    </div>
  )
}
