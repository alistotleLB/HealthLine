// N-020: the lab a report is filed under, corrected in place, and the one-time "same lab?" question.
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { Building2, Pencil } from 'lucide-react'
import type { ReportSummary } from '../../../shared/types'
import { getApi } from '../api'
import { errorText } from '../lib/errors'

/**
 * The lab name with an Edit button. Editing renames the lab for every report filed under it; typing another known
 * lab's name files this lab under it. `children` is the heading text shown when not editing.
 */
export function LabNameEditor({ report, onChanged, children }: { report: ReportSummary; onChanged: () => Promise<void>; children: ReactNode }) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(report.labName)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const editButton = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (editing) input.current?.select()
  }, [editing])

  const close = (): void => {
    setEditing(false)
    setError(null)
    requestAnimationFrame(() => editButton.current?.focus())
  }
  const save = async (): Promise<void> => {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      const api = await getApi()
      await api.labs.rename(report.id, draft)
      await onChanged()
      close()
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  const onKey = (e: KeyboardEvent<HTMLInputElement>): void => {
    if (e.key === 'Enter') {
      e.preventDefault()
      void save()
    } else if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      close()
    }
  }

  if (!editing)
    return (
      <div className="lab-line">
        {children}
        <button
          type="button"
          ref={editButton}
          className="btn btn-secondary btn-small lab-edit"
          aria-label={`Edit lab name, ${report.labName}`}
          title="Edit lab name"
          onClick={() => {
            setDraft(report.labName === 'Unknown lab' ? '' : report.labName)
            setEditing(true)
          }}
        >
          <Pencil aria-hidden="true" size={15} />
          Edit
        </button>
      </div>
    )
  return (
    <div className="lab-edit-form">
      <label htmlFor={`lab-${report.id}`} className="caption">
        Lab name{report.printedLabName ? ` (printed “${report.printedLabName}”)` : ''}
      </label>
      <div className="lab-edit-row">
        <input
          id={`lab-${report.id}`}
          ref={input}
          className="input"
          value={draft}
          maxLength={120}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={onKey}
          aria-invalid={error ? true : undefined}
          aria-describedby={`lab-${report.id}-help`}
          autoComplete="off"
          spellCheck={false}
        />
        <button type="button" className="btn btn-ink" onClick={() => void save()} disabled={busy}>
          Save
        </button>
        <button type="button" className="btn btn-secondary" onClick={close} disabled={busy}>
          Cancel
        </button>
      </div>
      <p id={`lab-${report.id}-help`} className={error ? 'caption field-error' : 'caption'} role={error ? 'alert' : undefined}>
        {error ?? 'Every report from this lab will show the new name.'}
      </p>
    </div>
  )
}

/** "Is this the same lab as …?" asked once for a report whose lab name looks like a known lab. */
export function LabQuestion({ report, onChanged }: { report: ReportSummary; onChanged: () => Promise<void> }) {
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const q = report.labQuestion
  if (!q) return null
  const answer = async (same: boolean): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      const api = await getApi()
      await api.labs.answer(report.id, same)
      await onChanged()
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="notice notice-ask lab-question" role="group" aria-label="Same lab?">
      <Building2 aria-hidden="true" size={20} className="notice-icon" />
      <p>
        Is <strong>{report.labName}</strong> the same lab as <strong>{q.sameAs}</strong>?
        {error && (
          <span className="caption field-error" role="alert">
            {' '}
            {error}
          </span>
        )}
      </p>
      <div className="row-actions">
        <button type="button" className="btn btn-ink" onClick={() => void answer(true)} disabled={busy}>
          Same lab
        </button>
        <button type="button" className="btn btn-secondary" onClick={() => void answer(false)} disabled={busy}>
          Different labs
        </button>
      </div>
    </div>
  )
}
