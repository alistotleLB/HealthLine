// Review: the original page on the left, the extracted rows on the right in the results-table language.
// Selecting a row or field outlines where it came from (jumping to its page; scans show the straightened image).
// Uncertain fields carry a word and an alarm-red underline (never a fill); the field in focus takes the yellow
// selection. Where OCR and the AI read a field differently both readings sit side by side with a one-key choice.
// Keyboard: up/down rows, left/right fields, Tab through uncertain fields, Enter edits, A accepts the row,
// 1 / 2 keep one reading. Confirming is the one main (yellow) action. Printed lines HealthLine did not read
// (N-014) are outlined on the page with a number and listed under the rows, each to add or dismiss.
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { ArrowLeft, CalendarDays, Check, CircleAlert, CircleCheck, Copy, FileWarning, History, Loader2, Plus, RefreshCw, ScanEye, Trash2, UserRound, X } from 'lucide-react'
import { RowDetails } from '../components/RowDetails'
import type { Profile, ReviewField, ReviewRow, ReviewView, SourceBox, UnreadLine } from '../../../shared/types'
import { getApi } from '../api'
import { Dialog } from '../components/Dialog'
import { LabNameEditor, LabQuestion } from '../components/LabName'
import { SourcePage, forgetPageImages } from '../components/SourcePage'
import { StatusPill } from '../components/StatusPill'
import { errorText } from '../lib/errors'
import { fmtDate, fmtValue, isoParts, plural, rangeText, unitLabel } from '../lib/format'
import { leftOut } from '../../../core/review-rules'
import { sampleLabel } from '../../../core/sample'
import { forgetSourcePdf } from '../lib/pdf'
import {
  FIELD_LABEL,
  ISSUE_WORD,
  READER_NAME,
  READ_ONCE_HELP,
  aiCheckSentence,
  canAnswerLine,
  clearRowIds,
  fieldIssue,
  isUncertain,
  pageOfRow,
  printedText,
  readingChoiceOpen,
  readingLine,
  readingsOf,
  reviewCountLine,
  stepIndex,
  uncertainFields
} from '../lib/review'
import '../styles/review-stage2.css'

/** Today in local time, as yyyy-mm-dd: the latest date the date box offers. */
function localDay(): string {
  const d = new Date()
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

type Editing = { resultId: string; field: ReviewField; draft: string; error: string | null; busy: boolean }
type Modal = 'date' | 'patient' | 'discard' | 'delete' | 'remove' | null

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
      // A range printed as levels with none chosen yet: the levels are listed under it.
      if (levelsPrinted(row) && (!row.ref || (row.ref.low === null && row.ref.high === null))) return 'Not chosen'
      return row.ref ? rangeText(row.ref) : (row.printedRef ?? 'None given')
    case 'labFlag': {
      const f = row.resultId in flagEcho ? flagEcho[row.resultId] : row.printedFlag
      return f ? f : 'None'
    }
  }
}

/** The lab printed the range as levels, one per line ("Desirable: < 200" / "Borderline: 200 - 239"). */
function levelsPrinted(row: ReviewRow): boolean {
  return !!row.printedRef?.includes('\n')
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

/** A printed date: a calendar date (yyyy-mm-dd) is shown the app's way; anything else exactly as printed. */
function printedDate(d: string): string {
  return /^\d{4}-\d{2}-\d{2}$/.test(d) ? fmtDate(d) : d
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
  onConfirmed: (count: number, addedRows?: boolean) => void
  /** deleted: a confirmed report was deleted (A27) rather than a pending one discarded. */
  onDiscarded: (deleted?: boolean) => void
}) {
  const [view, setView] = useState<ReviewView | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [field, setField] = useState<ReviewField | null>(null)
  const [editing, setEditing] = useState<Editing | null>(null)
  const [flagEcho, setFlagEcho] = useState<Record<string, string>>({})
  const [modal, setModal] = useState<Modal>(null)
  /** The row "Remove" was pressed on, while its dialog is open. */
  const [removing, setRemoving] = useState<ReviewRow | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [typedDate, setTypedDate] = useState('')
  const [busy, setBusy] = useState(false)
  const [aiBusy, setAiBusy] = useState(false)
  /** The "Not read" line in focus: its box takes the page outline instead of the selected row's. */
  const [selectedUnread, setSelectedUnread] = useState<string | null>(null)
  const unreadRefs = useRef(new Map<string, HTMLButtonElement>())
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

  // While the AI check or a Retry runs (started at import or here), look again every 2 seconds until it settles.
  const aiRunning = view?.aiCheck.state === 'running' || view?.stillReading === true
  useEffect(() => {
    if (!aiRunning) return
    const t = window.setInterval(() => {
      void getApi()
        .then((api) => api.review.get(reportId))
        .then(setView)
        .catch(() => undefined)
    }, 2000)
    return () => window.clearInterval(t)
  }, [aiRunning, reportId])

  const rows = useMemo(() => view?.rows ?? [], [view])
  const row = rows.find((r) => r.resultId === selectedId) ?? null
  const rowPage = row ? pageOfRow(row) : null
  const unread = useMemo(() => view?.unreadLines ?? [], [view])
  const unreadLine = unread.find((l) => l.id === selectedUnread) ?? null
  const highlight: SourceBox | null = unreadLine
    ? unreadLine.box
    : row
      ? (field && row.fieldBoxes[field]) || row.box || (rowPage ? { page: rowPage, x: 0, y: 0, w: 0, h: 0 } : null)
      : null
  const marks = useMemo(() => unread.map((l, i) => ({ id: l.id, n: i + 1, box: l.box, answer: l.answer })).filter((m) => m.answer === null), [unread])
  // Rows left out as a duplicate ask nothing more: not counted, stepped through or offered to accept (audit A35).
  const leftOutIds = useMemo(() => leftOut(view?.duplicates ?? []), [view])
  const live = useMemo(() => rows.filter((x) => !leftOutIds.has(x.resultId)), [rows, leftOutIds])
  const uncertain = useMemo(() => uncertainFields(live), [live])
  const clearIds = useMemo(() => clearRowIds(live), [live])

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

  /** Reads the missing pages again. The view shows "Reading again…" and looks every 2 seconds until it has ended. */
  const retryPages = async (batchId: string): Promise<void> => {
    setActionError(null)
    const api = await getApi()
    const done = api.import.retry(batchId)
    // Shown once the main process has marked the pages as being read.
    void api.review.get(reportId).then(setView).catch(() => undefined)
    try {
      await done
    } catch (e) {
      setActionError(errorText(e))
    }
    await api.review.get(reportId).then(setView).catch(() => undefined)
  }

  const accept = async (ids: string[]): Promise<void> => {
    if (!ids.length) return
    const api = await getApi()
    await run(() => api.review.accept(reportId, ids))
  }

  const checkWithAi = async (): Promise<void> => {
    setAiBusy(true)
    const api = await getApi()
    await run(() => api.review.checkWithAi(reportId))
    setAiBusy(false)
  }

  /** Keeps one of the two readings of a field: 'shown' (the reading in the list) or 'other'. */
  const chooseReading = async (r: ReviewRow, f: ReviewField, which: 'shown' | 'other'): Promise<void> => {
    const readings = readingsOf(r, f)
    if (!readings || !readingChoiceOpen(r, f)) return
    const api = await getApi()
    focusAfter.current = { resultId: r.resultId, field: f }
    const kept = readings[which].text
    const ok = await run(() => api.review.correct({ resultId: r.resultId, field: f, value: kept, reason: `Kept the ${READER_NAME[readings[which].reader]} reading` }))
    // The row has no corrected-flag field: show the flag just kept, as a typed flag correction does.
    if (ok && f === 'labFlag') setFlagEcho((m) => ({ ...m, [r.resultId]: kept.trim() }))
  }

  /** Adds a printed line as a pending row (then selected, its value ready to type) or marks it as not a result. */
  const answerUnread = async (line: UnreadLine, answer: 'dismissed' | 'add'): Promise<void> => {
    const api = await getApi()
    let added: string | null = null
    const ok = await run(async () => {
      const v = await api.review.answerUnread(reportId, line.id, answer)
      added = v.unreadLines.find((l) => l.id === line.id)?.resultId ?? null
      return v
    })
    if (!ok) return
    if (answer === 'add' && added) {
      setSelectedUnread(null)
      setSelectedId(added)
      setField('value')
      focusAfter.current = { resultId: added, field: 'value' }
    } else {
      // Focus moves on to the next line still to answer, or stays on this one.
      const at = unread.findIndex((l) => l.id === line.id)
      const next = [...unread.slice(at + 1), ...unread.slice(0, at)].find((l) => l.answer === null)
      const target = next ?? line
      setSelectedUnread(target.id)
      window.requestAnimationFrame(() => unreadRefs.current.get(target.id)?.focus())
    }
  }

  const answerDuplicate = async (resultId: string, answer: 'keep_both' | 'skip_new'): Promise<void> => {
    const api = await getApi()
    await run(() => api.review.answerDuplicate(reportId, resultId, answer))
  }

  const answerAmendment = async (same: boolean): Promise<void> => {
    const api = await getApi()
    await run(() => api.review.answerAmendment(reportId, same))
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
    } else if ((e.key === 'a' || e.key === 'A') && !e.ctrlKey && !e.metaKey && !e.altKey && row && !row.accepted && !leftOutIds.has(row.resultId)) {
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
    } else if ((e.key === '1' || e.key === '2') && row && !e.ctrlKey && !e.metaKey && !e.altKey) {
      // One-key choice between the two readings of the focused field (or the row's first open one).
      const focused = target.dataset.field as ReviewField | undefined
      const f = focused && readingChoiceOpen(row, focused) ? focused : COLUMNS.find((c) => readingChoiceOpen(row, c))
      if (!f) return
      e.preventDefault()
      void chooseReading(row, f, e.key === '1' ? 'shown' : 'other')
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
      onConfirmed(res.confirmed, view.report.status === 'confirmed')
    } catch (e) {
      setModal(null)
      setActionError(errorText(e))
      setBusy(false)
    }
  }

  const removeRow = async (row: ReviewRow): Promise<void> => {
    const api = await getApi()
    const ok = await run(() => api.review.removeRow(reportId, row.resultId))
    if (ok) {
      setModal(null)
      setRemoving(null)
    }
  }

  const discard = async (deleted = false): Promise<void> => {
    setBusy(true)
    try {
      const api = await getApi()
      await (deleted ? api.review.deleteReport(reportId) : api.review.discard(reportId))
      if (view?.sourceFileId) forgetSourcePdf(view.sourceFileId)
      forgetPageImages((view?.pages ?? []).map((p) => p.imageId).filter((id): id is string => !!id))
      setModal(null)
      onDiscarded(deleted)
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
  const aiSentence = aiCheckSentence(aiBusy ? 'running' : view.aiCheck.state, view.aiCheck.message)
  const canCheckWithAi = !aiBusy && r.status === 'pending_review' && (view.aiCheck.state === 'not_run' || view.aiCheck.state === 'failed')
  const failedPages = view.pages.filter((p) => p.failed)
  const unreadOpen = unread.filter((l) => l.answer === null).length
  const readOnceCount = rows.filter((x) => x.readOnce).length
  const q = view.dateQuestions.find((d) => !d.answer) ?? view.dateQuestions[0] ?? null
  const qOpen = q && !q.answer
  const disputedQ = !!q?.options.some((o) => o.printed)
  // Two readings of one printed date (day or month first); otherwise the date is typed, with any found date offered.
  const twoWaysQ = !!q && !disputedQ && q.options.length > 1
  const qWhat = q?.field === 'reportDate' ? 'report' : 'collection'
  const canConfirm = view.blockers.length === 0
  // N-018: a report already added (automatically) whose remaining rows wait here; none left = nothing to confirm.
  const isAdded = r.status === 'confirmed'
  const addedCount = rows.filter((x) => x.added).length
  const waitingCount = live.length - addedCount
  const nothingLeft = isAdded && waitingCount === 0 && view.blockers.length === 0
  const removable = r.status === 'pending_review' || r.status === 'confirmed'
  const cq = view.dateQuestions.find((d) => d.field === 'collectedAt')
  const meta = [
    sampleLabel(r.samples),
    cq && !cq.answer ? (cq.printed ? `Collected ${cq.printed} (date to choose)` : 'Collection date to choose') : `Collected ${fmtDate(r.collectedAt)}`,
    r.printedLabName ? `Lab printed as “${r.printedLabName}”` : null,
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
          <LabNameEditor report={r} onChanged={load}>
            <h1 className="page-title" tabIndex={-1} ref={heading}>
              Review: {r.labName}
              {r.labLocation ? `, ${r.labLocation}` : ''}
            </h1>
          </LabNameEditor>
          <p className="caption">{meta.join(' · ')}</p>
        </div>
      </div>

      <div className="review-grid">
        <section className="panel review-source" aria-label="Original page">
          <SourcePage
            sourceFileId={view.sourceFileId}
            pages={view.pages}
            highlight={highlight}
            label={`Original report from ${r.labName}`}
            marks={marks}
            onMark={(id) => {
              setSelectedUnread(id)
              unreadRefs.current.get(id)?.focus()
            }}
          />
        </section>

        <section className="review-work" aria-label="Extracted results">
          <LabQuestion report={r} onChanged={load} />
          {q && (
            <div className={qOpen ? 'notice notice-ask' : 'notice'}>
              <CalendarDays aria-hidden="true" size={20} className="notice-icon" />
              <p>
                {qOpen ? (
                  <>
                    {disputedQ ? (
                      <>Two readings of the page give different {qWhat} dates: <strong>{q.printed}</strong>.</>
                    ) : twoWaysQ ? (
                      <>The {qWhat} date is printed as <strong>{q.printed}</strong>, which can be read two ways.</>
                    ) : q.printed ? (
                      <>The {qWhat} date is printed as <strong>{q.printed}</strong>, which HealthLine can't use: it is after today or not a real date.</>
                    ) : (
                      <>HealthLine found no {qWhat} date on this report.</>
                    )}
                  </>
                ) : (
                  <>
                    {q.field === 'reportDate' ? 'Report' : 'Collection'} date: <strong>{fmtDate(q.answer!)}</strong>
                    {q.printed ? ` (printed ${q.printed})` : ''}.
                  </>
                )}
              </p>
              <button
                type="button"
                className={qOpen ? 'btn btn-ink' : 'btn btn-secondary'}
                onClick={() => {
                  setTypedDate('')
                  setActionError(null)
                  setModal('date')
                }}
              >
                {qOpen ? (q.options.length ? 'Choose the date' : 'Enter the date') : 'Change'}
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
          {view.linesUnchecked && (
            <div className="notice notice-ask">
              <FileWarning aria-hidden="true" size={20} className="notice-icon" />
              <p>HealthLine couldn't check this report for lines it missed. Compare the rows with the page before you confirm.</p>
            </div>
          )}

          {view.amendQuestion && (
            <div className="notice notice-ask" role="group" aria-label="Same report?">
              <History aria-hidden="true" size={20} className="notice-icon" />
              <p>
                {view.amendQuestion.thisIsAmended
                  ? 'This is an amended report. Does it replace the report'
                  : 'An amended report with the same number is already in HealthLine. Is this the earlier version of the report'}{' '}
                from <strong>{view.amendQuestion.labName}</strong>, {fmtDate(view.amendQuestion.collectedAt)}?{' '}
                <span className="caption">Both have the number {view.amendQuestion.accession}, but the lab or the collection date doesn't settle it.</span>
              </p>
              <div className="notice-actions">
                <button type="button" className="btn btn-secondary btn-small" onClick={() => void answerAmendment(true)}>
                  Same report
                </button>
                <button type="button" className="btn btn-secondary btn-small" onClick={() => void answerAmendment(false)}>
                  Different reports
                </button>
              </div>
            </div>
          )}
          {view.supersedes && (
            <div className="notice notice-ask notice-stack">
              <History aria-hidden="true" size={20} className="notice-icon" />
              <div className="stack">
                <p>
                  This is an amended report. Confirming it replaces the report from {view.supersedes.labName}, {fmtDate(view.supersedes.collectedAt)}.
                </p>
                {view.supersedes.changes.length > 0 ? (
                  <ul className="amend-changes">
                    {view.supersedes.changes.map((c, k) => (
                      <li key={k}>
                        <strong>{c.testName}</strong>{' '}
                        {c.kind === 'changed' ? (
                          <>
                            changed from {c.before} to {c.after}
                          </>
                        ) : c.kind === 'added' ? (
                          <>added: {c.after}</>
                        ) : (
                          <>no longer listed (was {c.before})</>
                        )}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="caption">No results changed.</p>
                )}
              </div>
            </div>
          )}
          {view.duplicates.map((d) => {
            const dupRow = rows.find((x) => x.resultId === d.resultId)
            return (
              <div key={d.resultId} className={d.answer ? 'notice' : 'notice notice-ask'}>
                <Copy aria-hidden="true" size={20} className="notice-icon" />
                <p>
                  <strong>{dupRow?.testName ?? dupRow?.reportedName ?? 'A result'}</strong> may already be in your records: {d.existing.text}
                  {d.existing.unit ? ` ${unitLabel(d.existing.unit)}` : ''} from {d.existing.labName}, {fmtDate(d.existing.collectedAt)}. {d.reason}
                  {d.answer && <span className="caption"> {d.answer === 'keep_both' ? (dupRow?.added ? 'Both are in your records.' : 'Both will be kept.') : isAdded ? 'The new one is left out.' : 'The new one will be left out.'}</span>}
                </p>
                {!dupRow?.added && (
                <div className="notice-actions">
                  <button type="button" className="btn btn-secondary btn-small" aria-pressed={d.answer === 'keep_both'} onClick={() => void answerDuplicate(d.resultId, 'keep_both')}>
                    Keep both
                  </button>
                  <button type="button" className="btn btn-secondary btn-small" aria-pressed={d.answer === 'skip_new'} onClick={() => void answerDuplicate(d.resultId, 'skip_new')}>
                    Leave out the new one
                  </button>
                </div>
                )}
              </div>
            )
          })}
          {failedPages.length > 0 && (
            <div className="notice notice-ask">
              <FileWarning aria-hidden="true" size={20} className="notice-icon" />
              <p>
                {failedPages.length === 1 ? `Page ${failedPages[0].page} couldn't be read` : `Pages ${failedPages.map((p) => p.page).join(', ')} couldn't be read`}, so{' '}
                {failedPages.length === 1 ? 'its' : 'their'} results are missing below.{' '}
                {view.stillReading ? 'Reading again…' : view.retryBatchId ? 'Read them again, or add them by hand.' : 'Add them by hand.'}
              </p>
              {view.retryBatchId && !view.stillReading && (
                <button type="button" className="btn btn-secondary" onClick={() => void retryPages(view.retryBatchId!)}>
                  <RefreshCw aria-hidden="true" size={16} />
                  Retry
                </button>
              )}
            </div>
          )}
          {isAdded && (
            <div className="notice" role="status">
              <CircleCheck aria-hidden="true" size={20} className="notice-icon" />
              <p>
                {view.autoAdded ? 'Added automatically: ' : 'Added: '}
                {plural(addedCount, 'result from this report is', 'results from this report are')} in {profile ? `${profile.name}'s` : 'your'} records.
                {waitingCount > 0
                  ? ` ${plural(waitingCount, 'row waits', 'rows wait')} for you to check below.`
                  : ' You can still correct or remove any of them here.'}
              </p>
            </div>
          )}
          {aiSentence && (
            <div className={canCheckWithAi ? 'notice notice-ask' : 'notice'} role={aiBusy || view.aiCheck.state === 'running' ? 'status' : undefined}>
              <ScanEye aria-hidden="true" size={20} className="notice-icon" />
              <p>
                {aiSentence}
                {readOnceCount > 0 && !aiBusy && view.aiCheck.state !== 'running' && (
                  <span className="caption"> {plural(readOnceCount, 'row is', 'rows are')} marked “Read once”.</span>
                )}
              </p>
              {(canCheckWithAi || aiBusy || view.aiCheck.state === 'running') && (
                <button type="button" className="btn btn-ink" onClick={() => void checkWithAi()} disabled={!canCheckWithAi}>
                  {aiBusy || view.aiCheck.state === 'running' ? (
                    <>
                      <Loader2 aria-hidden="true" size={18} className="spin" />
                      Checking…
                    </>
                  ) : (
                    <>
                      <ScanEye aria-hidden="true" size={18} />
                      Check with AI
                    </>
                  )}
                </button>
              )}
            </div>
          )}

          <div className="panel table-panel">
            <div className="review-tools">
              <p className="caption">
                {reviewCountLine(live)}
                {leftOutIds.size > 0 && ` · ${leftOutIds.size} left out`} · <kbd>↑</kbd> <kbd>↓</kbd> rows, <kbd>←</kbd> <kbd>→</kbd> fields, <kbd>Tab</kbd> next to check, <kbd>Enter</kbd> edit,{' '}
                <kbd>A</kbd> accept
                {rows.some((x) => COLUMNS.some((c) => readingChoiceOpen(x, c))) && (
                  <>
                    , <kbd>1</kbd> <kbd>2</kbd> keep a reading
                  </>
                )}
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
                <tbody onKeyDown={onTableKey} onFocusCapture={() => setSelectedUnread(null)} onClickCapture={() => setSelectedUnread(null)}>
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
                          const unsure = isUncertain(x, f) && !x.accepted
                          const both = readingLine(x, f)
                          const choice = readingChoiceOpen(x, f) ? readingsOf(x, f) : null
                          const isEditing = editing?.resultId === x.resultId && editing.field === f
                          const current = selected && field === f
                          const corrected = x.corrected.includes(f)
                          const printed = printedText(x, f)
                          const Cell = f === 'test' ? 'th' : 'td'
                          return (
                            <Cell key={f} scope={f === 'test' ? 'row' : undefined} className={`rv-${f}${f === 'value' ? ' num' : ''}`}>
                              {isEditing ? (
                                <FieldEditor row={x} tests={view.tests} editing={editing} onChange={(draft) => setEditing({ ...editing, draft })} onSave={() => void saveEdit()} onCancel={cancelEdit} />
                              ) : (
                                <button
                                  type="button"
                                  data-field={f}
                                  className={['field-btn', unsure && 'is-uncertain', current && 'is-current'].filter(Boolean).join(' ')}
                                  tabIndex={unsure ? 0 : -1}
                                  aria-label={`${FIELD_LABEL[f]}: ${shownText(x, f, flagEcho)}${issue && !x.accepted ? `. ${issueWord(x, issue)} ${issue.message}` : unsure ? '. Readings differ' : ''}${both ? `. ${both}` : ''}${corrected ? `. Printed ${printed ?? 'nothing'}, corrected` : ''}. ${choice ? 'Press 1 or 2 to keep a reading, ' : 'Press '}Enter to edit.`}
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
                                  {issue && !x.accepted ? (
                                    <span className="field-word">{issueWord(x, issue)}</span>
                                  ) : (
                                    unsure && <span className="field-word">{ISSUE_WORD.readers_disagree}</span>
                                  )}
                                  {both && !choice && <span className="caption reading-line">{both}</span>}
                                  {corrected && (
                                    <span className="caption field-printed">
                                      printed {printed ? `“${printed}”` : 'nothing'} · corrected
                                    </span>
                                  )}
                                  {f === 'test' && !corrected && x.reportedName !== x.testName && <span className="caption">printed “{x.reportedName}”</span>}
                                  {f === 'test' && x.ownTest && <span className="caption">Not in HealthLine's list: kept as its own test</span>}
                                  {f === 'ref' && !corrected && levelsPrinted(x) && (
                                    // A range printed as levels: the whole list as printed, under the level used.
                                    // Each level wraps only between its name and its range, never inside "70 - 110".
                                    <span className="caption field-levels">
                                      {x.printedRef!.split('\n').map((line, i) => {
                                        const m = /^(.*?:)\s*(.*)$/.exec(line)
                                        return (
                                          <span key={i} className="level-line">
                                            {m ? (
                                              <>
                                                {m[1]} <span className="level-range">{m[2]}</span>
                                              </>
                                            ) : (
                                              line
                                            )}
                                          </span>
                                        )
                                      })}
                                    </span>
                                  )}
                                </button>
                              )}
                              {!isEditing && choice && (
                                <span className="reading-choice" role="group" aria-label={`${FIELD_LABEL[f]}: the two readings`}>
                                  <button
                                    type="button"
                                    className="reading-opt"
                                    tabIndex={-1}
                                    onClick={(e) => {
                                      e.stopPropagation()
                                      void chooseReading(x, f, 'shown')
                                    }}
                                    aria-label={`Keep the ${READER_NAME[choice.shown.reader]} reading, ${choice.shown.text || 'nothing'}`}
                                  >
                                    <kbd>1</kbd>
                                    <span className="reading-who">{READER_NAME[choice.shown.reader]}</span>
                                    <span className="reading-text">{choice.shown.text || '—'}</span>
                                  </button>
                                  <button
                                    type="button"
                                    className="reading-opt"
                                    tabIndex={-1}
                                    onClick={(e) => {
                                      e.stopPropagation()
                                      void chooseReading(x, f, 'other')
                                    }}
                                    aria-label={`Use the ${READER_NAME[choice.other.reader]} reading, ${choice.other.text || 'nothing'}`}
                                  >
                                    <kbd>2</kbd>
                                    <span className="reading-who">{READER_NAME[choice.other.reader]}</span>
                                    <span className="reading-text">{choice.other.text || '—'}</span>
                                  </button>
                                </span>
                              )}
                              {f === 'test' && !isEditing && <RowDetails row={x} selected={selected && view.report.status !== 'superseded'} onChanged={setView} />}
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
                            {(x.measure || x.interval) && <StatusPill status={x.status} partly={x.interval?.partly ?? null} />}
                            {x.readOnce && (
                              <span className="read-once" title={READ_ONCE_HELP}>
                                Read once
                                <span className="sr-only">. {READ_ONCE_HELP}</span>
                              </span>
                            )}
                            {leftOutIds.has(x.resultId) ? (
                              <span className="caption">Left out</span>
                            ) : x.added && x.accepted ? (
                              <span className="accepted">
                                <CircleCheck aria-hidden="true" size={16} strokeWidth={2.5} />
                                Added
                              </span>
                            ) : x.accepted ? (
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
                                aria-label={`Accept ${x.testName ?? (x.reportedName || 'this row')}`}
                              >
                                Accept
                              </button>
                            )}
                            {selected && removable && (
                              <button
                                type="button"
                                className="btn btn-secondary btn-small"
                                onClick={(e) => {
                                  e.stopPropagation()
                                  setRemoving(x)
                                  setModal('remove')
                                }}
                                aria-label={`Remove ${x.testName ?? (x.reportedName || 'this row')}`}
                              >
                                <Trash2 aria-hidden="true" size={14} />
                                Remove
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

          {unread.length > 0 && (
            <section className="panel unread-panel" aria-labelledby="unread-title">
              <div className="unread-head">
                <h2 id="unread-title" className="section-title section-title-sm">
                  Not read{unreadOpen > 0 ? ` (${unreadOpen} to answer)` : ' (all answered)'}
                </h2>
                <p className="caption">
                  These printed lines hold a number, but HealthLine didn't read them into a row. Check each one on the page, then add it as a result or mark it as not a result.
                </p>
              </div>
              <ol className="unread-list">
                {unread.map((l, i) => {
                  const selected = l.id === selectedUnread
                  return (
                    <li key={l.id} className={['unread-item', selected && 'is-selected', l.answer && 'is-answered'].filter(Boolean).join(' ')}>
                      <button
                        type="button"
                        className="unread-line"
                        ref={(el) => {
                          if (el) unreadRefs.current.set(l.id, el)
                          else unreadRefs.current.delete(l.id)
                        }}
                        aria-pressed={selected}
                        aria-label={`Line ${i + 1}, page ${l.page}: ${l.text}. ${l.answer === 'added' ? 'Added as a row.' : l.answer === 'dismissed' ? 'Marked not a result.' : 'Not answered yet.'} Show it on the page.`}
                        onFocus={() => setSelectedUnread(l.id)}
                        onClick={() => setSelectedUnread(l.id)}
                      >
                        <span className={l.answer === null ? 'unread-n' : 'unread-n is-answered'}>{i + 1}</span>
                        <span className="unread-text">{l.text}</span>
                        <span className="caption unread-page">Page {l.page}</span>
                      </button>
                      <div className="unread-actions">
                        {l.answer === 'added' ? (
                          <>
                            <span className="unread-state">
                              <Check aria-hidden="true" size={16} strokeWidth={2.5} />
                              Added as a row
                            </span>
                            {l.resultId && rows.some((x) => x.resultId === l.resultId) && (
                              <button
                                type="button"
                                className="btn btn-secondary btn-small"
                                onClick={() => {
                                  setSelectedUnread(null)
                                  setSelectedId(l.resultId)
                                  setField(null)
                                  focusAfter.current = { resultId: l.resultId!, field: null }
                                }}
                              >
                                Show the row
                              </button>
                            )}
                          </>
                        ) : (
                          <>
                            {l.answer === 'dismissed' && <span className="unread-state">Not a result</span>}
                            <button type="button" className="btn btn-secondary btn-small" onClick={() => void answerUnread(l, 'add')} disabled={!canAnswerLine(r.status, l.answer)}>
                              <Plus aria-hidden="true" size={16} />
                              Add as a result
                            </button>
                            {l.answer === null && (
                              <button type="button" className="btn btn-secondary btn-small" onClick={() => void answerUnread(l, 'dismissed')} disabled={!canAnswerLine(r.status, l.answer)}>
                                <X aria-hidden="true" size={16} />
                                Not a result
                              </button>
                            )}
                          </>
                        )}
                      </div>
                    </li>
                  )
                })}
              </ol>
            </section>
          )}

          <div className="confirm-bar panel">
            <div className="confirm-state" aria-live="polite">
              {actionError && (
                <p className="field-error" role="alert">
                  {actionError}
                </p>
              )}
              {nothingLeft ? (
                <p>Every result from this report is in {profile ? `${profile.name}'s` : 'your'} records.</p>
              ) : canConfirm ? (
                <p>
                  Ready: {plural(isAdded ? waitingCount : live.length, 'result', 'results')} will be added to {profile ? `${profile.name}'s` : 'your'} records.
                </p>
              ) : (
                <>
                  <p className="confirm-blocked">{isAdded ? "Can't add yet:" : "Can't confirm yet:"}</p>
                  <ul className="blockers">
                    {view.blockers.map((b) => (
                      <li key={b}>{b}</li>
                    ))}
                  </ul>
                </>
              )}
            </div>
            <div className="confirm-actions">
              {/* A27: a report already in the records (added by mistake, perhaps automatically) can be deleted. */}
              <button type="button" className="btn btn-secondary" onClick={() => setModal(isAdded ? 'delete' : 'discard')} disabled={busy}>
                <Trash2 aria-hidden="true" size={18} />
                {isAdded ? 'Delete report' : 'Discard report'}
              </button>
              {nothingLeft ? (
                <button type="button" className="btn btn-primary btn-large" onClick={onBack}>
                  Done
                </button>
              ) : (
                <button
                  type="button"
                  className="btn btn-primary btn-large"
                  onClick={() => void confirm(false)}
                  disabled={!canConfirm || busy}
                  aria-describedby={canConfirm ? undefined : 'confirm-why'}
                >
                  <Check aria-hidden="true" size={18} />
                  {isAdded ? (busy ? 'Adding…' : 'Add checked rows') : busy ? 'Confirming…' : 'Confirm report'}
                </button>
              )}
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
          title={
            disputedQ
              ? `Which ${qWhat} date is on the report?`
              : twoWaysQ
                ? `Which date is ${q.printed}?`
                : q.printed
                  ? `Check the ${qWhat} date`
                  : q.field === 'reportDate'
                    ? 'What is the report date?'
                    : 'When was the sample collected?'
          }
          onClose={() => setModal(null)}
          actions={
            <button type="button" className="btn btn-secondary" onClick={() => setModal(null)} autoFocus>
              Cancel
            </button>
          }
        >
          <p>
            {disputedQ ? (
              'Two readings of the page give different dates. Look at the page and choose the one printed, or type it.'
            ) : twoWaysQ ? (
              "This lab's date can be read day first or month first. Choose the one on the report, or type it."
            ) : q.printed ? (
              <>
                The {qWhat} date is printed as <strong>{q.printed}</strong>, which HealthLine can't use: it is after today or not a real date. The year
                may have been misread. Look at the page and type the date.
              </>
            ) : q.options.length ? (
              `HealthLine found no ${qWhat} date on this report. Choose the report date if the sample was taken that day, or type the date.`
            ) : (
              `HealthLine found no ${qWhat} date on this report. Type the date printed on it.`
            )}
          </p>
          {q.options.length > 0 && (
            <div className="choice-list">
              {q.options.map((o) => {
                const w = q.printed ? readingWord(o.printed ?? q.printed, o.iso) : null
                const word = o.printed ? `as ${o.printed}${w ? `, ${w}` : ''}` : w
                const reportDay = !q.printed && q.field === 'collectedAt' && o.iso.slice(0, 10) === r.reportDate?.slice(0, 10)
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
                    {reportDay && <span className="caption">The report date</span>}
                  </button>
                )
              })}
            </div>
          )}
          <form
            className="date-type"
            noValidate
            onSubmit={(e) => {
              e.preventDefault()
              if (typedDate) void answerDate(typedDate)
            }}
          >
            <label className="field-label">
              {q.options.length ? 'Or type the date' : q.field === 'reportDate' ? 'Report date' : 'Collection date'}
              <input
                className="input"
                type="date"
                min="1900-01-01"
                max={localDay()}
                value={typedDate}
                onChange={(e) => setTypedDate(e.target.value)}
                aria-invalid={actionError ? true : undefined}
              />
            </label>
            <button type="submit" className="btn btn-primary" disabled={!typedDate}>
              Use this date
            </button>
          </form>
          {actionError && <p className="field-error">{actionError}</p>}
        </Dialog>
      )}

      {modal === 'patient' && (
        <Dialog
          title={view.otherPatients?.length ? `Are all these results ${profile ? `${profile.name.split(' ')[0]}'s` : 'yours'}?` : 'Is this report yours?'}
          alert
          onClose={() => setModal(null)}
          actions={
            <>
              <button type="button" className="btn btn-secondary" onClick={() => setModal(null)} autoFocus>
                Cancel
              </button>
              <button type="button" className="btn btn-primary" onClick={() => void confirm(true)} disabled={busy}>
                {view.otherPatients?.length ? 'Yes, all of them' : `Yes, it's ${profile ? `${profile.name.split(' ')[0]}'s` : 'mine'}`}: confirm report
              </button>
            </>
          }
        >
          <p>{view.patientWarning}</p>
          <dl className="compare">
            <dt>On the report</dt>
            <dd>
              {[view.printedPatient.name ?? 'No name printed', view.printedPatient.dateOfBirth ? `born ${printedDate(view.printedPatient.dateOfBirth)}` : null]
                .filter(Boolean)
                .join(', ')}
            </dd>
            {view.otherPatients?.map((o) => (
              <Fragment key={o.page}>
                <dt>On page {o.page}</dt>
                <dd>{[o.name ?? 'No name printed', o.dateOfBirth ? `born ${printedDate(o.dateOfBirth)}` : null].filter(Boolean).join(', ')}</dd>
              </Fragment>
            ))}
            <dt>This profile</dt>
            <dd>{profile ? `${profile.name}, born ${fmtDate(profile.dateOfBirth)}` : 'No profile'}</dd>
          </dl>
        </Dialog>
      )}

      {modal === 'remove' && removing && (
        <Dialog
          title="Remove this result?"
          alert
          onClose={() => {
            setModal(null)
            setRemoving(null)
          }}
          actions={
            <>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => {
                  setModal(null)
                  setRemoving(null)
                }}
                autoFocus
              >
                Cancel
              </button>
              <button type="button" className="btn btn-danger" onClick={() => void removeRow(removing)}>
                Remove result
              </button>
            </>
          }
        >
          <p>
            {removing.testName ?? removing.reportedName} {removing.reportedText}
            {removing.added ? ' will be taken out of your records.' : ' will not be added.'} The report and its page stay. This can't be undone.
          </p>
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

      {modal === 'delete' && (
        <Dialog
          title="Delete this report?"
          alert
          onClose={() => setModal(null)}
          actions={
            <>
              <button type="button" className="btn btn-secondary" onClick={() => setModal(null)} autoFocus>
                Cancel
              </button>
              <button type="button" className="btn btn-danger" onClick={() => void discard(true)} disabled={busy}>
                Delete report
              </button>
            </>
          }
        >
          <p>
            {andList([
              `${plural(rows.length, 'result', 'results')} from this report`,
              view.pages.some((p) => p.imageId) ? 'its page pictures' : null,
              r.fileName ? `the stored file ${r.fileName}` : null
            ])}{' '}
            will be deleted from {profile ? `${profile.name}'s` : 'your'} records. You can import the file again afterwards. This can't be undone.
          </p>
        </Dialog>
      )}
    </div>
  )
}

/** "a, b and c" from the parts given (empty ones left out). */
function andList(parts: (string | null)[]): string {
  const p = parts.filter((x): x is string => !!x)
  return p.length < 2 ? (p[0] ?? '') : `${p.slice(0, -1).join(', ')} and ${p[p.length - 1]}`
}

/** The word beside a field: an AI-suggested test says so (N-020). */
function issueWord(row: ReviewRow, issue: { kind: keyof typeof ISSUE_WORD }): string {
  return issue.kind === 'unknown_test' && row.aiSuggested && row.testId === row.aiSuggested ? 'AI suggestion' : ISSUE_WORD[issue.kind]
}

/** The value that keeps a row as the lab's own test (services/review.ts OWN_TEST). */
const OWN_TEST = '__own__'

function groupByCategory<T extends { category: string }>(list: T[]): [string, T[]][] {
  const out = new Map<string, T[]>()
  for (const t of list) out.set(t.category, [...(out.get(t.category) ?? []), t])
  return [...out]
}

function FieldEditor({
  row,
  tests,
  editing,
  onChange,
  onSave,
  onCancel
}: {
  row: ReviewRow
  tests: ReviewView['tests']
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
              {c.testId === row.aiSuggested ? `${c.name} (suggested by AI)` : c.name}
            </option>
          ))}
          {!row.ownTest && <option value={OWN_TEST}>Keep as its own test, “{row.reportedName}”</option>}
          {groupByCategory(tests.filter((t) => t.testId !== row.testId && !row.candidates.some((c) => c.testId === t.testId))).map(([category, list]) => (
            <optgroup key={category} label={category}>
              {list.map((t) => (
                <option key={t.testId} value={t.testId}>
                  {t.name}
                </option>
              ))}
            </optgroup>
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
