// Import: batches of files with live progress (per file and per page), Retry for what failed, the window-wide
// drop target, and the small "create a profile" form shown when there is no profile to import into.
// All in the app's own dialogs. The import state lives in useImports so App only wires it up.
import { useCallback, useEffect, useRef, useState } from 'react'
import { CircleAlert, CircleCheck, Copy, FileText, FileX, LoaderCircle, RefreshCw, Upload } from 'lucide-react'
import type { BatchProgress, FileState, ImportFile, ImportOutcome, NewProfile, Sex } from '../../../shared/types'
import { getApi } from '../api'
import { errorText } from '../lib/errors'
import { plural } from '../lib/format'
import { Dialog } from './Dialog'

/** One batch as the dialog shows it: files from this session, or a batch left unfinished earlier. */
export interface ImportRun {
  key: string
  profileId: string
  fileNames: string[]
  /** Live state from the main process; null until the first progress event (or with no progress events at all). */
  batch: BatchProgress | null
  /** Outcomes by file index, as import.files / import.retry return them (they carry the result counts). */
  outcomes: Record<number, ImportOutcome>
  phase: 'queued' | 'running' | 'idle'
  /** Found unfinished when the app started. */
  earlier: boolean
}

/** One file row of a run. */
export interface FileRow {
  index: number
  fileName: string
  state: FileState
  pagesDone: number
  pageCount: number | null
  failedPages: number[]
  reportId: string | null
  message: string | null
  rows: number | null
  needsReview: number | null
  /** N-018: results added to the record automatically. */
  added?: number
  retryable: boolean
  /** From the main process (FileProgress.canRetry): exactly what Retry redoes. */
  serverRetry?: boolean
}

/** The finished file's one line: what was added to the record, or what waits for review. */
export function importedText(row: Pick<FileRow, 'rows' | 'needsReview' | 'added'>): string {
  if (row.rows === null) return 'Imported'
  const check = row.needsReview ? `, ${row.needsReview} to check` : ''
  if (row.added) return `Added: ${plural(row.added, 'result', 'results')}${check}`
  return `Imported: ${plural(row.rows, 'result', 'results')}${check}`
}

const OUTCOME_STATE: Record<ImportOutcome['kind'], FileState> = { imported: 'done', duplicate_file: 'duplicate', unsupported: 'unsupported', failed: 'failed' }
const FINAL = new Set<FileState>(['done', 'failed', 'duplicate', 'unsupported', 'interrupted'])

export function fileRows(run: ImportRun): FileRow[] {
  const blank = (index: number, fileName: string, state: FileState): FileRow => ({
    index, fileName, state, pagesDone: 0, pageCount: null, failedPages: [], reportId: null, message: null, rows: null, needsReview: null, retryable: false
  })
  const withOutcome = (row: FileRow, o: ImportOutcome | undefined): FileRow => {
    if (!o) return row
    if (o.kind === 'imported') return { ...row, rows: o.rows, needsReview: o.needsReview, added: o.added ?? 0, reportId: row.reportId ?? o.reportId }
    if (o.kind === 'failed') return { ...row, retryable: o.retryable }
    return row
  }
  if (run.batch) {
    return run.batch.files.map((f) => {
      // The main process says what Retry would redo; an outcome never overrides it.
      const { canRetry: serverRetry, ...rest } = f
      const row: FileRow = { ...blank(f.index, f.fileName, f.state), ...rest, rows: null, needsReview: null, retryable: f.state === 'failed' }
      const withO = withOutcome(row, run.outcomes[f.index])
      return serverRetry === undefined ? withO : { ...withO, retryable: serverRetry, serverRetry }
    })
  }
  // No progress events (yet): what the outcomes say, the first unfinished file reading, the rest waiting.
  let first = run.phase === 'running'
  return run.fileNames.map((name, i) => {
    const o = run.outcomes[i]
    if (o) {
      const row = blank(i, name, OUTCOME_STATE[o.kind])
      return withOutcome({ ...row, message: 'message' in o ? (o.message ?? null) : null, failedPages: o.kind === 'imported' ? (o.failedPages ?? []) : [] }, o)
    }
    const state: FileState = first ? 'reading' : 'waiting'
    first = false
    return blank(i, name, state)
  })
}

/** Something Retry can redo: an interrupted or retryable failed file, or pages that could not be read. */
export const canRetry = (r: FileRow): boolean =>
  r.serverRetry ?? (r.state === 'interrupted' || (r.state === 'failed' && r.retryable) || (r.state === 'done' && r.failedPages.length > 0))

export function importSummary(rows: FileRow[]): string {
  const finished = rows.filter((r) => FINAL.has(r.state)).length
  if (finished < rows.length) return `Importing ${finished + 1} of ${plural(rows.length, 'file', 'files')}`
  const count = (s: FileState): number => rows.filter((r) => r.state === s).length
  const partly = rows.filter((r) => r.state === 'done' && r.failedPages.length > 0).length
  const parts = [
    count('done') && `${count('done')} imported`,
    partly && `${partly} with pages missing`,
    count('duplicate') && `${count('duplicate')} already imported`,
    count('unsupported') && `${count('unsupported')} not supported`,
    count('failed') && `${count('failed')} couldn't be imported`,
    count('interrupted') && `${count('interrupted')} not finished`
  ].filter(Boolean)
  return parts.join(', ')
}

/** "Reading page 2 of 3" while a multi-page file is read. */
export function readingText(r: Pick<FileRow, 'pagesDone' | 'pageCount'>): string {
  if (!r.pageCount || r.pageCount < 2) return 'Reading…'
  return `Reading page ${Math.min(r.pagesDone + 1, r.pageCount)} of ${r.pageCount}…`
}

/** The imports of one person. */
export const runsOf = (runs: ImportRun[], profileId: string | null): ImportRun[] => runs.filter((r) => r.profileId === profileId)

const isActive = (run: ImportRun): boolean => run.phase !== 'idle'

/** The import state for App: start a batch, live progress, Retry and Clear, and batches left unfinished earlier. */
export function useImports(opts: { profileId: string | null; onChanged: () => Promise<void> | void; onOpen: () => void }) {
  const [runs, setRuns] = useState<ImportRun[]>([])
  const queue = useRef<Promise<void>>(Promise.resolve())
  const seq = useRef(0)
  const { onChanged, onOpen } = opts
  const optsRef = useRef({ onChanged, onOpen })
  optsRef.current = { onChanged, onOpen }

  const patch = useCallback((key: string, fn: (r: ImportRun) => ImportRun) => setRuns((list) => list.map((r) => (r.key === key ? fn(r) : r))), [])

  // Live progress: update the run that owns the batch, or bind it to the run that is waiting for its first event.
  useEffect(() => {
    let off: (() => void) | null = null
    let gone = false
    void getApi().then((api) => {
      if (gone) return
      off = api.import.onProgress((b) =>
        setRuns((list) => {
          let i = list.findIndex((r) => r.batch?.batchId === b.batchId)
          if (i < 0) i = list.findIndex((r) => r.phase === 'running' && !r.batch && r.profileId === b.profileId && r.fileNames.length === b.files.length)
          if (i < 0) return list
          return list.map((r, k) => (k === i ? { ...r, batch: b } : r))
        })
      )
    })
    return () => {
      gone = true
      off?.()
    }
  }, [])

  // Batches a previous run of the app left with failed or interrupted files.
  useEffect(() => {
    const profileId = opts.profileId
    if (!profileId) return
    let gone = false
    void getApi()
      .then((api) => api.import.unfinished(profileId))
      .then((batches) => {
        if (gone) return
        setRuns((list) => {
          const known = new Set(list.map((r) => r.batch?.batchId))
          const fresh = batches
            .filter((b) => !known.has(b.batchId))
            .map((b): ImportRun => ({ key: `b${b.batchId}`, profileId, fileNames: b.files.map((f) => f.fileName), batch: b, outcomes: {}, phase: 'idle', earlier: true }))
          return fresh.length ? [...list.filter((r) => r.profileId === profileId || isActive(r)), ...fresh] : list
        })
        if (batches.length) optsRef.current.onOpen()
      })
      .catch(() => {
        // Not being able to list old batches never blocks the app; new imports still work.
      })
    return () => {
      gone = true
    }
  }, [opts.profileId])

  const enqueue = useCallback((key: string, work: () => Promise<void>) => {
    queue.current = queue.current.then(async () => {
      patch(key, (r) => ({ ...r, phase: 'running' }))
      try {
        await work()
      } finally {
        patch(key, (r) => ({ ...r, phase: 'idle' }))
        await optsRef.current.onChanged()
      }
    })
  }, [patch])

  const start = useCallback(
    (files: ImportFile[], profileId: string) => {
      if (!files.length) return
      const key = `r${++seq.current}`
      const run: ImportRun = { key, profileId, fileNames: files.map((f) => f.name), batch: null, outcomes: {}, phase: 'queued', earlier: false }
      // Keep running batches and anything still to retry; finished clean batches make way.
      setRuns((list) => [...list.filter((r) => isActive(r) || fileRows(r).some(canRetry)), run])
      optsRef.current.onOpen()
      enqueue(key, async () => {
        let outcomes: ImportOutcome[]
        try {
          outcomes = await (await getApi()).import.files(profileId, files)
        } catch (e) {
          outcomes = files.map((f) => ({ kind: 'failed', fileName: f.name, message: errorText(e), retryable: false }))
        }
        patch(key, (r) => ({ ...r, outcomes: Object.fromEntries(outcomes.map((o, i) => [i, o])) }))
      })
    },
    [enqueue, patch]
  )

  const retry = useCallback(
    (key: string) => {
      const run = runs.find((r) => r.key === key)
      const batchId = run?.batch?.batchId
      if (!run || !batchId || isActive(run)) return
      const redo = fileRows(run).filter(canRetry).map((r) => r.index)
      patch(key, (r) => ({ ...r, phase: 'queued' }))
      enqueue(key, async () => {
        try {
          const outcomes = await (await getApi()).import.retry(batchId)
          patch(key, (r) => {
            const next = { ...r.outcomes }
            for (const o of outcomes) next[o.index] = o.outcome
            return { ...r, outcomes: next }
          })
        } catch (e) {
          patch(key, (r) => ({
            ...r,
            batch: r.batch && { ...r.batch, files: r.batch.files.map((f) => (redo.includes(f.index) ? { ...f, state: 'failed', message: errorText(e) } : f)) }
          }))
        }
      })
    },
    [runs, enqueue, patch]
  )

  const dismiss = useCallback(
    async (key: string) => {
      const run = runs.find((r) => r.key === key)
      if (!run || isActive(run)) return
      if (run.batch) await (await getApi()).import.dismiss(run.batch.batchId)
      setRuns((list) => list.filter((r) => r.key !== key))
    },
    [runs]
  )

  // The list shows the person on screen; another person's import goes on and is only counted (audit A41).
  const shown = runsOf(runs, opts.profileId)
  const waitingFiles = runs.filter(isActive).reduce((n, r) => n + fileRows(r).filter((f) => !FINAL.has(f.state)).length, 0)
  return { runs: shown, start, retry, dismiss, running: runs.some(isActive), waitingFiles }
}

function RowStatus({ row, onReview }: { row: FileRow; onReview: (reportId: string) => void }) {
  switch (row.state) {
    case 'waiting':
      return <span className="caption">Waiting</span>
    case 'reading':
    case 'checking':
      return (
        <span className="import-state">
          <LoaderCircle aria-hidden="true" size={16} className="spin" />
          {row.state === 'checking' ? 'Reading the results with AI…' : readingText(row)}
        </span>
      )
    case 'done':
      return (
        <>
          <span className="import-state">
            <CircleCheck aria-hidden="true" size={16} className="ok-icon" />
            {importedText(row)}
          </span>
          {row.reportId && (
            <button type="button" className="btn btn-ink" onClick={() => onReview(row.reportId!)} aria-label={`Review ${row.fileName}`}>
              Review
            </button>
          )}
          {row.failedPages.length > 0 && row.message && (
            <span className="import-state import-failed import-note">
              <CircleAlert aria-hidden="true" size={16} />
              {row.message}
            </span>
          )}
        </>
      )
    case 'duplicate':
      return (
        <span className="import-state">
          <Copy aria-hidden="true" size={16} />
          {row.message ?? 'Already imported into this profile. Nothing added.'}
        </span>
      )
    case 'unsupported':
      return (
        <span className="import-state">
          <FileX aria-hidden="true" size={16} />
          Not supported. {row.message}
        </span>
      )
    case 'failed':
      return (
        <span className="import-state import-failed">
          <CircleAlert aria-hidden="true" size={16} />
          Not imported. {row.message}
        </span>
      )
    case 'interrupted':
      return (
        <span className="import-state import-failed">
          <CircleAlert aria-hidden="true" size={16} />
          Not finished. {row.message}
        </span>
      )
  }
}

/** The state word e2e tests and styles key on (Stage 1 names kept for imported and duplicate files). */
const DATA_STATE: Record<FileState, string> = {
  waiting: 'waiting', reading: 'reading', checking: 'checking', done: 'imported', failed: 'failed', duplicate: 'duplicate_file', unsupported: 'unsupported', interrupted: 'interrupted'
}

export function ImportDialog({
  runs,
  onRetry,
  onDismiss,
  onReview,
  onClose
}: {
  runs: ImportRun[]
  onRetry: (key: string) => void
  onDismiss: (key: string) => void
  onReview: (reportId: string) => void
  onClose: () => void
}) {
  const running = runs.some(isActive)
  const all = runs.flatMap(fileRows)
  const onlyEarlier = runs.every((r) => r.earlier)
  return (
    <Dialog
      title={running ? 'Importing reports' : onlyEarlier ? "Imports that didn't finish" : 'Import finished'}
      onClose={onClose}
      size="wide"
      actions={
        <button type="button" className="btn btn-primary" onClick={onClose} autoFocus>
          {running ? 'Hide' : 'Close'}
        </button>
      }
    >
      <p className="import-summary" role="status">
        {importSummary(all)}
      </p>
      {running && <p className="caption">You can hide this window; importing goes on.</p>}
      {runs.map((run) => {
        const rows = fileRows(run)
        const retryable = rows.filter(canRetry)
        return (
          <section key={run.key} className="import-batch" aria-label={run.earlier ? 'Earlier import' : 'Import'}>
            {run.earlier && <p className="caption">From an earlier import that didn't finish.</p>}
            <ul className="import-list" aria-label="Files">
              {rows.map((row) => (
                <li key={row.index} className="import-item" data-state={DATA_STATE[row.state]}>
                  <FileText aria-hidden="true" size={18} className="review-icon" />
                  <span className="import-name" title={row.fileName}>
                    {row.fileName}
                  </span>
                  <span className="import-status">
                    <RowStatus row={row} onReview={onReview} />
                  </span>
                </li>
              ))}
            </ul>
            {!isActive(run) && run.batch && retryable.length > 0 && (
              <div className="import-batch-actions">
                <button type="button" className="btn btn-secondary" onClick={() => onRetry(run.key)}>
                  <RefreshCw aria-hidden="true" size={16} />
                  {retryable.length === 1 ? 'Retry' : `Retry ${retryable.length} files`}
                </button>
                <button type="button" className="link-button" onClick={() => onDismiss(run.key)}>
                  Clear from list
                </button>
              </div>
            )}
          </section>
        )
      })}
      {!running && all.some((r) => r.state === 'done') && (
        <p className="caption">
          {all.some((r) => r.state === 'done' && r.added)
            ? 'Results with nothing to check are already in your records. Anything HealthLine is unsure of waits for your review.'
            : 'Imported reports wait for your review. Nothing appears in your results until you confirm it.'}
        </p>
      )}
    </Dialog>
  )
}

export function DropOverlay({ documents = false }: { documents?: boolean }) {
  return (
    <div className={documents ? 'drop-overlay drop-overlay-docs' : 'drop-overlay'} aria-hidden="true">
      <div className="drop-card">
        <Upload size={28} />
        <p className="drop-title">{documents ? 'Drop to add documents' : 'Drop to import'}</p>
        <p className="caption">
          {documents ? 'Drop on a shelf to file them there. PDFs or photos (JPG, PNG or HEIC).' : 'Lab reports as PDF files, scans or phone photos (JPG, PNG or HEIC).'}
        </p>
      </div>
    </div>
  )
}

/** Why the profile form is open: an import or hand entry with no profile yet, the welcome step (no profile at all at
 *  start-up), or "New profile…" in the profile menu. Same form, own title and words. */
export type ProfileFormMode = 'import' | 'welcome' | 'new'

const PROFILE_FORM: Record<ProfileFormMode, { title: string; lead: string; cancel: string }> = {
  import: { title: 'Create a profile first', lead: "Reports are imported into a person's profile. Age and sex are used for lab ranges and calculations.", cancel: 'Cancel' },
  welcome: {
    title: 'Welcome to HealthLine',
    lead: "Start with the person whose results you'll keep here. Age and sex are used for lab ranges and calculations. You can add more people later from the profile menu.",
    cancel: 'Not now'
  },
  new: { title: 'New profile', lead: 'Add another person, such as a family member. Age and sex are used for lab ranges and calculations.', cancel: 'Cancel' }
}

export function NewProfileDialog({ mode = 'import', onCreate, onClose }: { mode?: ProfileFormMode; onCreate: (input: NewProfile) => Promise<void>; onClose: () => void }) {
  const words = PROFILE_FORM[mode]
  const [name, setName] = useState('')
  const [dob, setDob] = useState('')
  const [sex, setSex] = useState<Sex | ''>('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const submit = async (): Promise<void> => {
    if (!name.trim()) return setError('Add a name.')
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dob)) return setError('Add a date of birth.')
    if (!sex) return setError('Choose female or male. Lab ranges and kidney calculations depend on it.')
    setBusy(true)
    setError(null)
    try {
      await onCreate({ name: name.trim(), dateOfBirth: dob, sex })
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setBusy(false)
    }
  }
  return (
    <Dialog
      title={words.title}
      onClose={onClose}
      actions={
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose} autoFocus={mode === 'import'}>
            {words.cancel}
          </button>
          <button type="button" className="btn btn-primary" onClick={() => void submit()} disabled={busy}>
            {busy ? 'Creating…' : 'Create profile'}
          </button>
        </>
      }
    >
      <p>{words.lead}</p>
      <form
        className="form"
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
      >
        <label className="field-label">
          Name
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" autoFocus={mode !== 'import'} />
        </label>
        <label className="field-label">
          Date of birth
          <input className="input" type="date" value={dob} onChange={(e) => setDob(e.target.value)} />
        </label>
        <fieldset className="field-set">
          <legend className="field-label">Sex</legend>
          <label className="radio">
            <input type="radio" name="sex" checked={sex === 'female'} onChange={() => setSex('female')} /> Female
          </label>
          <label className="radio">
            <input type="radio" name="sex" checked={sex === 'male'} onChange={() => setSex('male')} /> Male
          </label>
        </fieldset>
        {error && (
          <p className="field-error" role="alert">
            {error}
          </p>
        )}
        <button type="submit" hidden />
      </form>
    </Dialog>
  )
}
