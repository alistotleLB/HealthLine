// Documents dialogs (Stage 6 part 2): add files with their details, edit details, link to a timeline entry, and show
// the text HealthLine read. Field errors show under their field on Add/Save; server errors stay in the dialog and
// nothing typed is lost.
import { useEffect, useId, useMemo, useState } from 'react'
import { Search } from 'lucide-react'
import type { DocumentInput, DocumentKind, DocumentLinkRef, DocumentsView, HealthDocument, ImportFile, TimelineEntryKind } from '../../../shared/types'
import { fmtDay } from '../../../core/days'
import { measurementText, MEASUREMENTS } from '../../../core/measurements'
import { getApi } from '../api'
import { errorText } from '../lib/errors'
import { plural } from '../lib/format'
import { SHELVES } from '../lib/documentKinds'
import { Dialog } from './Dialog'

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/

function localToday(): string {
  const d = new Date()
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

/** "rx_atorvastatin-20mg.pdf" -> "Rx atorvastatin 20mg". */
export function titleFromFileName(name: string): string {
  const t = name.replace(/\.[a-z0-9]{1,5}$/i, '').replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim()
  return (t.charAt(0).toUpperCase() + t.slice(1)).slice(0, 120) || 'Document'
}

interface Fields {
  title: string
  kind: DocumentKind | ''
  datedOn: string
  author: string
  note: string
}
type Errors = Partial<Record<keyof Fields, string>>

function check(f: Fields): Errors {
  const today = localToday()
  const e: Errors = {}
  if (!f.title.trim()) e.title = 'Type a title.'
  if (!f.kind) e.kind = 'Choose the kind.'
  if (!f.datedOn) e.datedOn = 'Choose the date on the document.'
  else if (!ISO_DAY.test(f.datedOn)) e.datedOn = 'Type the full date.'
  else if (f.datedOn > today) e.datedOn = 'The date can’t be after today.'
  return e
}

function toInput(f: Fields): DocumentInput {
  return { kind: f.kind as DocumentKind, title: f.title.trim(), datedOn: f.datedOn, author: f.author.trim() || null, note: f.note.trim() || null }
}

function DetailFields({ idp, f, set, errors, withNote, dateHint }: { idp: string; f: Fields; set: (p: Partial<Fields>) => void; errors: Errors; withNote: boolean; dateHint?: string | null }) {
  const err = (k: keyof Fields) =>
    errors[k] ? (
      <span id={`${idp}-${k}-err`} className="field-error">
        {errors[k]}
      </span>
    ) : null
  const aria = (k: keyof Fields) => ({ 'aria-invalid': errors[k] ? (true as const) : undefined, 'aria-describedby': errors[k] ? `${idp}-${k}-err` : undefined })
  return (
    <div className="doc-fields">
      <label className="field-label doc-field-title" htmlFor={`${idp}-title`}>
        Title
        <input id={`${idp}-title`} className="input" value={f.title} maxLength={120} onChange={(e) => set({ title: e.target.value })} {...aria('title')} />
        {err('title')}
      </label>
      <label className="field-label" htmlFor={`${idp}-kind`}>
        Kind
        <select id={`${idp}-kind`} className="input" value={f.kind} onChange={(e) => set({ kind: e.target.value as DocumentKind })} {...aria('kind')}>
          <option value="">Choose…</option>
          {SHELVES.map((s) => (
            <option key={s.kind} value={s.kind}>
              {s.one}
            </option>
          ))}
        </select>
        {err('kind')}
      </label>
      <label className="field-label" htmlFor={`${idp}-date`}>
        Date on the document
        <input
          id={`${idp}-date`}
          className="input"
          type="date"
          max={localToday()}
          min="1900-01-01"
          value={f.datedOn}
          onChange={(e) => set({ datedOn: e.target.value })}
          {...aria('datedOn')}
          aria-describedby={[errors.datedOn ? `${idp}-datedOn-err` : '', dateHint ? `${idp}-date-hint` : ''].filter(Boolean).join(' ') || undefined}
        />
        {err('datedOn')}
        {dateHint && !errors.datedOn && (
          <span id={`${idp}-date-hint`} className="caption" aria-live="polite">
            {dateHint}
          </span>
        )}
      </label>
      <label className="field-label" htmlFor={`${idp}-author`}>
        From <span className="muted">(optional)</span>
        <input id={`${idp}-author`} className="input" value={f.author} maxLength={120} placeholder="Doctor or clinic" onChange={(e) => set({ author: e.target.value })} />
      </label>
      {withNote && (
        <label className="field-label doc-field-title" htmlFor={`${idp}-note`}>
          Note <span className="muted">(optional)</span>
          <textarea id={`${idp}-note`} className="input doc-textarea" value={f.note} maxLength={2000} onChange={(e) => set({ note: e.target.value })} />
        </label>
      )}
    </div>
  )
}

// ---------- add ----------

/** The date suggestion for one file: still looking, found (filled in), or nothing found. Null once the person
 *  changes the date themselves. */
type DateSuggest = { state: 'looking' } | { state: 'found'; printed: string; page: number } | { state: 'none' } | null

interface Row {
  file: ImportFile
  f: Fields
  errors: Errors
  problem: string | null
  suggest: DateSuggest
}

function suggestText(s: DateSuggest, pages: boolean): string | null {
  if (!s) return null
  if (s.state === 'looking') return 'Looking for the date on the document…'
  if (s.state === 'none') return 'No date found on the document. Choose it.'
  return `Suggested from the document: “${s.printed}”${pages ? `, page ${s.page}` : ''}. Check it.`
}

export function AddDocumentsDialog({
  profileId,
  files,
  kind,
  onClose,
  onAdded,
  onView
}: {
  profileId: string
  files: ImportFile[]
  kind: DocumentKind | null
  onClose: () => void
  /** Every file was added (or was already there). */
  onAdded: (view: DocumentsView, added: number, firstId: string | null) => void
  /** Some files were added and others need another look: the library so far. */
  onView: (view: DocumentsView) => void
}) {
  const idp = 'ad' + useId().replace(/[^a-zA-Z0-9]/g, '')
  const [rows, setRows] = useState<Row[]>(() =>
    files.map((file) => ({ file, f: { title: titleFromFileName(file.name), kind: kind ?? '', datedOn: '', author: '', note: '' }, errors: {}, problem: null, suggest: { state: 'looking' } }))
  )
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [addedSoFar, setAddedSoFar] = useState<{ n: number; first: string | null }>({ n: 0, first: null })

  const set = (i: number, p: Partial<Fields>) =>
    setRows((rs) => rs.map((r, k) => (k === i ? { ...r, f: { ...r.f, ...p }, errors: {}, suggest: 'datedOn' in p ? null : r.suggest } : r)))

  // Ali, 2026-12-13: "Suggest a date". Each file is read once here (the reading is kept for adding); a date the
  // person has already chosen is never replaced.
  useEffect(() => {
    let live = true
    void (async () => {
      const api = await getApi()
      // One file at a time, and none once the dialog has closed (audit A43).
      for (const file of files) {
        if (!live) return
        let s: Awaited<ReturnType<typeof api.documents.suggestDate>> = null
        try {
          s = await api.documents.suggestDate(file)
        } catch {
          s = null
        }
        if (!live) return
        setRows((rs) =>
          rs.map((r) => {
            if (r.file !== file || !r.suggest || r.suggest.state !== 'looking') return r
            if (!s || r.f.datedOn) return { ...r, suggest: r.f.datedOn ? null : { state: 'none' } }
            return { ...r, f: { ...r.f, datedOn: s.day }, suggest: { state: 'found', printed: s.printed, page: s.page } }
          })
        )
      }
    })()
    return () => {
      live = false
    }
  }, [files])

  const submit = async () => {
    const checked = rows.map((r) => ({ ...r, errors: check(r.f) }))
    setRows(checked)
    if (checked.some((r) => Object.keys(r.errors).length)) {
      requestAnimationFrame(() => document.querySelector<HTMLElement>(`[id^="${idp}"][aria-invalid="true"]`)?.focus())
      return
    }
    setBusy(true)
    setProblem(null)
    try {
      const { outcomes, view } = await (await getApi()).documents.add(
        profileId,
        checked.map((r) => ({ ...toInput(r.f), file: r.file }))
      )
      let n = addedSoFar.n
      let first = addedSoFar.first
      const left: Row[] = []
      outcomes.forEach((o, i) => {
        if (o.kind === 'added') {
          n++
          first = first ?? o.documentId
        } else if (o.kind === 'duplicate') first = first ?? o.documentId
        else left.push({ ...checked[i], problem: o.message })
      })
      setBusy(false)
      if (!left.length) {
        const dups = outcomes.filter((o) => o.kind === 'duplicate')
        if (dups.length && n === 0) {
          setRows(checked.map((r, i) => ({ ...r, problem: outcomes[i].kind === 'duplicate' ? (outcomes[i] as { message: string }).message : null })))
          onView(view)
          setProblem('Nothing new to add.')
          return
        }
        onAdded(view, n, first)
        return
      }
      setAddedSoFar({ n, first })
      setRows(left)
      onView(view)
      setProblem(n ? `${plural(n, 'document', 'documents')} added. ${plural(left.length, 'file needs', 'files need')} another look.` : null)
    } catch (e) {
      setBusy(false)
      setProblem(errorText(e))
    }
  }

  return (
    <Dialog
      title={rows.length === 1 ? 'Add a document' : `Add ${rows.length} documents`}
      size="wide"
      onClose={onClose}
      actions={
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            {addedSoFar.n ? 'Close' : 'Cancel'}
          </button>
          <button type="button" className="btn btn-primary" onClick={() => void submit()} disabled={busy}>
            {busy ? 'Adding…' : rows.length === 1 ? 'Add document' : `Add ${rows.length} documents`}
          </button>
        </>
      }
    >
      <p className="caption">HealthLine keeps each file exactly as it is and reads its words for search. Nothing is turned into results.</p>
      {problem && (
        <p className="field-error" role="alert">
          {problem}
        </p>
      )}
      <ol className="doc-add-list">
        {rows.map((r, i) => (
          <li key={`${r.file.name}-${i}`} className="doc-add-item">
            <p className="doc-add-file">{r.file.name}</p>
            {r.problem && (
              <p className="field-error" role="alert">
                {r.problem}
              </p>
            )}
            <DetailFields idp={`${idp}-${i}`} f={r.f} set={(p) => set(i, p)} errors={r.errors} withNote={false} dateHint={suggestText(r.suggest, r.file.name.toLowerCase().endsWith('.pdf'))} />
            {r.f.kind === 'blood_test' && <p className="caption">This keeps the paper only. To add its results to your charts, use Import reports instead.</p>}
          </li>
        ))}
      </ol>
    </Dialog>
  )
}

// ---------- edit ----------

export function EditDocumentDialog({ doc, onClose, onSave }: { doc: HealthDocument; onClose: () => void; onSave: (input: DocumentInput) => Promise<void> }) {
  const idp = 'ed' + useId().replace(/[^a-zA-Z0-9]/g, '')
  const [f, setF] = useState<Fields>({ title: doc.title, kind: doc.kind, datedOn: doc.datedOn, author: doc.author ?? '', note: doc.note ?? '' })
  const [errors, setErrors] = useState<Errors>({})
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const save = async () => {
    const e = check(f)
    setErrors(e)
    if (Object.keys(e).length) return
    setBusy(true)
    setProblem(null)
    try {
      await onSave(toInput(f))
    } catch (err) {
      setProblem(errorText(err))
      setBusy(false)
    }
  }
  return (
    <Dialog
      title="Edit details"
      onClose={onClose}
      actions={
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn btn-primary" onClick={() => void save()} disabled={busy}>
            {busy ? 'Saving…' : 'Save details'}
          </button>
        </>
      }
    >
      <p className="caption">{doc.fileName}. The file itself never changes.</p>
      {problem && (
        <p className="field-error" role="alert">
          {problem}
        </p>
      )}
      <DetailFields idp={idp} f={f} set={(p) => setF((x) => ({ ...x, ...p }))} errors={errors} withNote />
    </Dialog>
  )
}

// ---------- link ----------

interface Target {
  ref: DocumentLinkRef
  kind: TimelineEntryKind
  title: string
  detail: string
  date: string
}

const KIND_WORD: Partial<Record<TimelineEntryKind, string>> = {
  lab_report: 'Lab report',
  medicine: 'Medicine',
  supplement: 'Supplement',
  measurement: 'Measurement',
  symptom: 'Symptom',
  illness: 'Illness',
  note: 'Doctor’s note'
}

export function LinkDialog({ profileId, doc, onClose, onLinked }: { profileId: string; doc: HealthDocument; onClose: () => void; onLinked: (view: DocumentsView, label: string) => void }) {
  const [targets, setTargets] = useState<Target[] | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    void getApi()
      .then((api) => api.timeline.get(profileId))
      .then(
        (v) => {
          if (!alive) return
          const list: Target[] = [
            ...v.reports.map((r) => ({ ref: { type: 'report' as const, id: r.reportId }, kind: 'lab_report' as const, title: r.labName, detail: plural(r.results, 'result', 'results'), date: r.date })),
            ...v.medicines.map((m) => {
              const last = m.spans[m.spans.length - 1]
              const dose = [last.dose, last.frequency].filter(Boolean).join(' ')
              return { ref: { type: 'medicine' as const, id: m.id }, kind: m.kind, title: m.name, detail: m.current ? `${dose}, still taking` : `${dose}, stopped`, date: m.spans[0].startsOn }
            }),
            ...v.measurements.map((x) => ({ ref: { type: 'measurement' as const, id: x.id }, kind: 'measurement' as const, title: MEASUREMENTS[x.kind].label, detail: measurementText(x), date: x.measuredOn })),
            ...v.events.map((e) => ({ ref: { type: 'event' as const, id: e.id }, kind: e.kind, title: e.title, detail: e.details ?? '', date: e.startsOn }))
          ]
          // Closest to the document's own date first: a prescription sits next to the medicine it started.
          const at = Date.parse(doc.datedOn)
          list.sort((a, b) => Math.abs(Date.parse(a.date) - at) - Math.abs(Date.parse(b.date) - at) || (a.date < b.date ? 1 : -1))
          setTargets(list)
        },
        (e) => alive && setLoadError(errorText(e))
      )
    return () => {
      alive = false
    }
  }, [profileId, doc.datedOn])

  const linked = new Set(doc.links.map((l) => `${l.type}:${l.id}`))
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!targets) return []
    return q ? targets.filter((t) => [t.title, t.detail, KIND_WORD[t.kind] ?? '', fmtDay(t.date)].some((s) => s.toLowerCase().includes(q))) : targets
  }, [targets, query])

  const link = async (t: Target) => {
    if (busy) return
    setBusy(true)
    setProblem(null)
    try {
      const view = await (await getApi()).documents.link(doc.id, t.ref)
      onLinked(view, `${t.title} (${(KIND_WORD[t.kind] ?? '').toLowerCase()})`)
    } catch (e) {
      setProblem(errorText(e))
      setBusy(false)
    }
  }

  return (
    <Dialog title={`Link “${doc.title}” to your timeline`} size="wide" onClose={onClose} closeLabel="Cancel">
      <p className="caption">Choose the entry this document belongs to, such as the medicine a prescription is for. Closest to {fmtDay(doc.datedOn)} first.</p>
      {problem && (
        <p className="field-error" role="alert">
          {problem}
        </p>
      )}
      {loadError ? (
        <p className="field-error" role="alert">
          Couldn’t load your timeline: {loadError}
        </p>
      ) : !targets ? (
        <p className="caption">Loading your timeline…</p>
      ) : targets.length === 0 ? (
        <p>Your timeline is empty. Add a medicine, symptom or note on the Timeline first, then link this document to it.</p>
      ) : (
        <>
          <div className="tl-search doc-link-search">
            <Search className="tl-search-icon" aria-hidden="true" size={18} />
            <input className="input" type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find an entry" aria-label="Find a timeline entry" autoFocus />
          </div>
          <ul className="doc-target-list">
            {shown.map((t) => {
              const on = linked.has(`${t.ref.type}:${t.ref.id}`)
              return (
                <li key={`${t.ref.type}:${t.ref.id}`}>
                  <button type="button" className="doc-target" disabled={on || busy} onClick={() => void link(t)}>
                    <span className="doc-target-date tnum">{fmtDay(t.date)}</span>
                    <span className="doc-target-kind">{KIND_WORD[t.kind]}</span>
                    <span className="doc-target-title">
                      {t.title}
                      {t.detail && <span className="muted"> · {t.detail}</span>}
                    </span>
                    <span className="doc-target-state">{on ? 'Linked' : 'Link'}</span>
                  </button>
                </li>
              )
            })}
            {shown.length === 0 && <li className="caption">No entry matches “{query.trim()}”.</li>}
          </ul>
        </>
      )}
    </Dialog>
  )
}

// ---------- text ----------

export function TextDialog({ doc, onClose }: { doc: HealthDocument; onClose: () => void }) {
  const [pages, setPages] = useState<{ page: number; source: 'text' | 'ocr'; text: string }[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    let alive = true
    void getApi()
      .then((api) => api.documents.text(doc.id))
      .then(
        (p) => alive && setPages(p),
        (e) => alive && setError(errorText(e))
      )
    return () => {
      alive = false
    }
  }, [doc.id])
  const ocr = pages?.some((p) => p.source === 'ocr')
  return (
    <Dialog title={`Text read from “${doc.title}”`} size="wide" onClose={onClose}>
      <p className="caption">
        Used for search only.{ocr ? ' Pages that are pictures were read by HealthLine’s text recognition and may contain mistakes; the original is always the record.' : ''}
      </p>
      {error ? (
        <p className="field-error" role="alert">
          Couldn’t load the text: {error}
        </p>
      ) : !pages ? (
        <p className="caption">Loading…</p>
      ) : pages.length === 0 ? (
        <p>No text was found.</p>
      ) : (
        <div className="doc-text-pages">
          {pages.map((p) => (
            <section key={p.page}>
              <h3 className="section-title-sm">Page {p.page}</h3>
              <p className="doc-text">{p.text}</p>
            </section>
          ))}
        </div>
      )}
    </Dialog>
  )
}
