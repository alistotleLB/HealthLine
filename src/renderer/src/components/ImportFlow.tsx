// Import: the per-file progress dialog, the window-wide drop target, and the small "create a profile"
// form shown when there is no profile to import into. All in the app's own dialogs.
import { useState } from 'react'
import { CircleAlert, CircleCheck, Copy, FileText, FileX, LoaderCircle, RefreshCw, Upload } from 'lucide-react'
import type { ImportFile, ImportOutcome, NewProfile, Sex } from '../../../shared/types'
import { plural } from '../lib/format'
import { Dialog } from './Dialog'

export interface ImportItem {
  key: string
  file: ImportFile
  /** The profile that was open when the file was dropped; the import always goes there, even if the user switches profile meanwhile. */
  profileId: string
  state: 'waiting' | 'reading' | 'done'
  outcome: ImportOutcome | null
}

function ItemStatus({ item, onRetry, onReview }: { item: ImportItem; onRetry: () => void; onReview: (reportId: string) => void }) {
  const o = item.outcome
  if (item.state === 'waiting') return <span className="caption">Waiting</span>
  if (item.state === 'reading' || !o)
    return (
      <span className="import-state">
        <LoaderCircle aria-hidden="true" size={16} className="spin" />
        Reading…
      </span>
    )
  switch (o.kind) {
    case 'imported':
      return (
        <>
          <span className="import-state">
            <CircleCheck aria-hidden="true" size={16} className="ok-icon" />
            Imported: {plural(o.rows, 'result', 'results')}
            {o.needsReview > 0 ? `, ${o.needsReview} to check` : ''}
          </span>
          <button type="button" className="btn btn-ink" onClick={() => onReview(o.reportId)} aria-label={`Review ${o.fileName}`}>
            Review
          </button>
        </>
      )
    case 'duplicate_file':
      return (
        <span className="import-state">
          <Copy aria-hidden="true" size={16} />
          Already imported into this profile. Nothing added.
        </span>
      )
    case 'unsupported':
      return (
        <span className="import-state">
          <FileX aria-hidden="true" size={16} />
          Not supported yet. {o.message}
        </span>
      )
    case 'failed':
      return (
        <>
          <span className="import-state import-failed">
            <CircleAlert aria-hidden="true" size={16} />
            Not imported. {o.message}
          </span>
          {o.retryable && (
            <button type="button" className="btn btn-secondary" onClick={onRetry} aria-label={`Retry ${o.fileName}`}>
              <RefreshCw aria-hidden="true" size={16} />
              Retry
            </button>
          )}
        </>
      )
  }
}

export function importSummary(items: ImportItem[]): string {
  const done = items.filter((i) => i.state === 'done')
  if (done.length < items.length) return `Importing ${done.length + 1} of ${plural(items.length, 'file', 'files')}`
  const count = (k: ImportOutcome['kind']): number => done.filter((i) => i.outcome?.kind === k).length
  const parts = [
    count('imported') && `${count('imported')} imported`,
    count('duplicate_file') && `${count('duplicate_file')} already imported`,
    count('unsupported') && `${count('unsupported')} not supported yet`,
    count('failed') && `${count('failed')} couldn't be imported`
  ].filter(Boolean)
  return parts.join(', ')
}

export function ImportDialog({
  items,
  onRetry,
  onReview,
  onClose
}: {
  items: ImportItem[]
  onRetry: (key: string) => void
  onReview: (reportId: string) => void
  onClose: () => void
}) {
  const running = items.some((i) => i.state !== 'done')
  return (
    <Dialog
      title={running ? 'Importing reports' : 'Import finished'}
      onClose={onClose}
      size="wide"
      actions={
        <button type="button" className="btn btn-primary" onClick={onClose} autoFocus>
          {running ? 'Hide' : 'Close'}
        </button>
      }
    >
      <p className="import-summary" role="status">
        {importSummary(items)}
      </p>
      {running && <p className="caption">You can hide this window; importing goes on.</p>}
      <ul className="import-list" aria-label="Files">
        {items.map((item) => (
          <li key={item.key} className="import-item" data-state={item.outcome?.kind ?? item.state}>
            <FileText aria-hidden="true" size={18} className="review-icon" />
            <span className="import-name" title={item.file.name}>
              {item.file.name}
            </span>
            <span className="import-status">
              <ItemStatus item={item} onRetry={() => onRetry(item.key)} onReview={onReview} />
            </span>
          </li>
        ))}
      </ul>
      {!running && items.some((i) => i.outcome?.kind === 'imported') && (
        <p className="caption">Imported reports wait for your review. Nothing appears in your results until you confirm it.</p>
      )}
    </Dialog>
  )
}

export function DropOverlay() {
  return (
    <div className="drop-overlay" aria-hidden="true">
      <div className="drop-card">
        <Upload size={28} />
        <p className="drop-title">Drop to import</p>
        <p className="caption">PDF lab reports. Scans and phone photos can be imported in a later version.</p>
      </div>
    </div>
  )
}

export function NewProfileDialog({ onCreate, onClose }: { onCreate: (input: NewProfile) => Promise<void>; onClose: () => void }) {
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
      title="Create a profile first"
      onClose={onClose}
      actions={
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose} autoFocus>
            Cancel
          </button>
          <button type="button" className="btn btn-primary" onClick={() => void submit()} disabled={busy}>
            {busy ? 'Creating…' : 'Create profile'}
          </button>
        </>
      }
    >
      <p>Reports are imported into a person's profile. Age and sex are used for lab ranges and calculations.</p>
      <form
        className="form"
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
      >
        <label className="field-label">
          Name
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" />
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
