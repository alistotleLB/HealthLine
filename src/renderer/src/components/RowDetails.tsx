// The method and sample printed for one row on Review (audit A26): shown quietly under the test's name, and correctable,
// because they decide which results are compared. When neither was read, only the selected row offers to add them.
import { useState, type KeyboardEvent } from 'react'
import type { ReviewRow, ReviewView } from '../../../shared/types'
import { getApi } from '../api'
import { errorText } from '../lib/errors'

export function RowDetails({ row, selected, onChanged }: { row: ReviewRow; selected: boolean; onChanged: (v: ReviewView) => void }) {
  const [draft, setDraft] = useState<{ method: string; specimen: string } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const shown = [row.method && `Method: ${row.method}`, row.specimen && `Sample: ${row.specimen}`].filter(Boolean).join(' · ')
  if (!shown && !draft && !selected) return null

  const close = (): void => {
    setDraft(null)
    setError(null)
  }
  const save = async (): Promise<void> => {
    if (!draft || busy) return
    setBusy(true)
    try {
      const api = await getApi()
      let view: ReviewView | null = null
      for (const field of ['method', 'specimen'] as const)
        if (draft[field].trim() !== (row[field] ?? '')) view = await api.review.correct({ resultId: row.resultId, field, value: draft[field] })
      if (view) onChanged(view)
      close()
    } catch (err) {
      setError(errorText(err))
    } finally {
      setBusy(false)
    }
  }
  const onKey = (e: KeyboardEvent<HTMLInputElement>): void => {
    e.stopPropagation()
    if (e.key === 'Enter') void save()
    else if (e.key === 'Escape') close()
  }

  if (!draft)
    return (
      <button
        type="button"
        className={shown ? 'row-details caption' : 'row-details row-details-add caption'}
        tabIndex={-1}
        title={shown ? 'Change the method or sample' : 'Type the method or sample the report prints for this result'}
        onClick={(e) => {
          e.stopPropagation()
          setDraft({ method: row.method ?? '', specimen: row.specimen ?? '' })
        }}
      >
        {shown || 'Add method or sample'}
      </button>
    )
  return (
    <div className="field-editor" onClick={(e) => e.stopPropagation()}>
      {(['method', 'specimen'] as const).map((f, i) => (
        <label key={f} className="caption row-details-field">
          {f === 'method' ? 'Method' : 'Sample'}
          <input className="input" autoFocus={i === 0} value={draft[f]} maxLength={80} onChange={(e) => setDraft({ ...draft, [f]: e.target.value })} onKeyDown={onKey} autoComplete="off" spellCheck={false} />
        </label>
      ))}
      <span className="caption">Leave empty if the report doesn’t print it.</span>
      {error && (
        <span className="field-error" role="alert">
          {error}
        </span>
      )}
      <span className="field-editor-actions">
        <button type="button" className="btn btn-ink btn-small" onClick={() => void save()} disabled={busy}>
          {busy ? 'Saving…' : 'Save'}
        </button>
        <button type="button" className="btn btn-secondary btn-small" onClick={close}>
          Cancel
        </button>
      </span>
    </div>
  )
}
