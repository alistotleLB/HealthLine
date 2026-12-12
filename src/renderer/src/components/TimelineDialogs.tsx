// Timeline dialogs (Stage 6, direction B "Lanes"): add an entry, and see or change the item a timeline entry points at.
// Every call returns the whole TimelineView, which goes straight back to the screen with a short past-tense message.
// Field errors show on Save, under their field; server errors stay inside the dialog and nothing typed is lost.
import { useId, useRef, useState, type ReactNode, type RefObject } from 'react'
import type {
  MeasurementInput,
  MeasurementKind,
  Medicine,
  MedicineKind,
  MedicineSpan,
  Measurement,
  TimelineEntry,
  TimelineEvent,
  TimelineEventInput,
  TimelineEventKind,
  TimelineReport,
  TimelineView
} from '../../../shared/types'
import type { HealthlineApi } from '../../../shared/api'
import { MEASUREMENTS, MEASUREMENT_KINDS, checkMeasurement, measurementText } from '../../../core/measurements'
import { getApi } from '../api'
import { errorText } from '../lib/errors'
import { fmtDate, plural } from '../lib/format'
import { Dialog } from './Dialog'
import '../styles/timeline-dialogs.css'

export type AddEntryKind = MedicineKind | 'measurement' | TimelineEventKind

type Errors = Partial<Record<string, string>>

const KIND_CHOICES: { kind: AddEntryKind; label: string }[] = [
  { kind: 'medicine', label: 'Medicine' },
  { kind: 'supplement', label: 'Supplement' },
  { kind: 'measurement', label: 'Measurement' },
  { kind: 'symptom', label: 'Symptom' },
  { kind: 'illness', label: 'Illness' },
  { kind: 'note', label: "Doctor's note" }
]

const EVENT_WORD: Record<TimelineEventKind, string> = { symptom: 'symptom', illness: 'illness', note: 'note' }
const EVENT_LABEL: Record<TimelineEventKind, string> = { symptom: 'Symptom', illness: 'Illness', note: "Doctor's note" }

// ---------- Small helpers ----------

/** Today in the person's own calendar, yyyy-mm-dd. */
function localToday(): string {
  const d = new Date()
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/

function dateError(value: string, what: string, today: string, required = true): string | undefined {
  if (!value) return required ? `Choose the ${what}.` : undefined
  if (!ISO_DAY.test(value)) return `Type the full ${what}.`
  if (value > today) return `The ${what} can't be after today.`
  return undefined
}

function isDay(v: string): boolean {
  return ISO_DAY.test(v)
}

function clean(s: string): string | null {
  return s.trim() || null
}

function hasErrors(e: Errors): boolean {
  return Object.values(e).some(Boolean)
}

function focusFirstInvalid(root: HTMLElement | null) {
  requestAnimationFrame(() => root?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus())
}

function capitalise(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1)
}

/** One call at a time; the server's message stays in the dialog. */
function useCall() {
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  async function run(fn: (api: HealthlineApi) => Promise<TimelineView>, done: (view: TimelineView) => void) {
    if (busy) return
    setBusy(true)
    setProblem(null)
    try {
      const view = await fn(await getApi())
      setBusy(false)
      done(view)
    } catch (e) {
      setProblem(errorText(e))
      setBusy(false)
    }
  }
  return { busy, problem, setProblem, run }
}

// ---------- Fields ----------

function FieldError({ id, error }: { id: string; error?: string }) {
  return error ? (
    <span id={id} className="field-error">
      {error}
    </span>
  ) : null
}

function describedBy(...ids: (string | false | undefined)[]): string | undefined {
  const list = ids.filter(Boolean).join(' ')
  return list || undefined
}

function TextField({
  id,
  label,
  value,
  onChange,
  error,
  placeholder,
  hint,
  autoFocus,
  maxLength = 200
}: {
  id: string
  label: string
  value: string
  onChange: (v: string) => void
  error?: string
  placeholder?: string
  hint?: string
  autoFocus?: boolean
  maxLength?: number
}) {
  return (
    <div className="tld-field">
      <label className="field-label" htmlFor={id}>
        {label}
      </label>
      {hint && (
        <span id={`${id}-hint`} className="tld-hint">
          {hint}
        </span>
      )}
      <input
        id={id}
        className="input"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        autoComplete="off"
        maxLength={maxLength}
        autoFocus={autoFocus}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(hint && `${id}-hint`, error && `${id}-err`)}
      />
      <FieldError id={`${id}-err`} error={error} />
    </div>
  )
}

function AreaField({
  id,
  label,
  value,
  onChange,
  error,
  placeholder,
  autoFocus
}: {
  id: string
  label: string
  value: string
  onChange: (v: string) => void
  error?: string
  placeholder?: string
  autoFocus?: boolean
}) {
  return (
    <div className="tld-field">
      <label className="field-label" htmlFor={id}>
        {label}
      </label>
      <textarea
        id={id}
        className="input tld-textarea"
        rows={3}
        maxLength={4000}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        autoFocus={autoFocus}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-err` : undefined}
      />
      <FieldError id={`${id}-err`} error={error} />
    </div>
  )
}

function DateField({
  id,
  label,
  value,
  onChange,
  error,
  max,
  min,
  hint
}: {
  id: string
  label: string
  value: string
  onChange: (v: string) => void
  error?: string
  max: string
  min?: string
  hint?: string
}) {
  return (
    <div className="tld-field">
      <label className="field-label" htmlFor={id}>
        {label}
      </label>
      {hint && (
        <span id={`${id}-hint`} className="tld-hint">
          {hint}
        </span>
      )}
      <input
        id={id}
        className="input"
        type="date"
        value={value}
        max={max}
        min={min}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(hint && `${id}-hint`, error && `${id}-err`)}
      />
      <FieldError id={`${id}-err`} error={error} />
    </div>
  )
}

function CheckField({ id, label, checked, onChange }: { id: string; label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="radio" htmlFor={id}>
      <input id={id} type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} /> {label}
    </label>
  )
}

/** A form inside the app's own dialog: Cancel and one yellow verb + object button, disabled while the call runs. */
function FormDialog({
  title,
  size,
  busy,
  problem,
  failText,
  primary,
  busyLabel,
  onSave,
  onCancel,
  formRef,
  children
}: {
  title: string
  size?: 'normal' | 'wide'
  busy: boolean
  problem: string | null
  failText: string
  primary: string
  busyLabel: string
  onSave: () => void
  onCancel: () => void
  formRef: RefObject<HTMLFormElement | null>
  children: ReactNode
}) {
  return (
    <Dialog
      title={title}
      size={size}
      onClose={onCancel}
      actions={
        <>
          <button type="button" className="btn btn-secondary" onClick={onCancel} disabled={busy}>
            Cancel
          </button>
          <button type="button" className="btn btn-primary" onClick={onSave} disabled={busy}>
            {busy ? busyLabel : primary}
          </button>
        </>
      }
    >
      <form
        ref={formRef}
        className="form tld-form"
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          onSave()
        }}
      >
        {children}
        {problem && (
          <p className="field-error tld-problem" role="alert">
            {failText} {problem}
          </p>
        )}
        <button type="submit" hidden />
      </form>
    </Dialog>
  )
}

/** Are-you-sure for losses: question title, one consequence sentence, Cancel focused, red verb. */
function ConfirmDialog({
  title,
  consequence,
  verb,
  busy,
  problem,
  onConfirm,
  onCancel
}: {
  title: string
  consequence: string
  verb: string
  busy: boolean
  problem: string | null
  onConfirm: () => void
  onCancel: () => void
}) {
  return (
    <Dialog
      title={title}
      alert
      onClose={onCancel}
      actions={
        <>
          <button type="button" className="btn btn-secondary" onClick={onCancel} autoFocus>
            Cancel
          </button>
          <button type="button" className="btn btn-danger" onClick={onConfirm} disabled={busy}>
            {verb}
          </button>
        </>
      }
    >
      <p>{consequence}</p>
      {problem && (
        <p className="field-error tld-problem" role="alert">
          Couldn't finish. {problem}
        </p>
      )}
    </Dialog>
  )
}

// ---------- Measurement fields ----------

interface MeasureDraft {
  kind: MeasurementKind
  value: string
  value2: string
  date: string
  note: string
}

function measureErrors(d: MeasureDraft, today: string): Errors {
  const e: Errors = {}
  const pair = MEASUREMENTS[d.kind].pair
  const check = checkMeasurement(d.kind, d.value, pair ? d.value2 : null)
  if (!check.ok) e[check.field] = check.message
  e.date = dateError(d.date, 'date', today)
  return e
}

function measureInput(d: MeasureDraft): MeasurementInput {
  const pair = MEASUREMENTS[d.kind].pair
  return { kind: d.kind, value: d.value.trim(), value2: pair ? d.value2.trim() : null, measuredOn: d.date, note: clean(d.note) }
}

function ValueField({
  id,
  label,
  unit,
  value,
  onChange,
  error,
  autoFocus
}: {
  id: string
  label: string
  unit: string
  value: string
  onChange: (v: string) => void
  error?: string
  autoFocus?: boolean
}) {
  return (
    <div className="tld-field">
      <label className="field-label" htmlFor={id}>
        {label}
      </label>
      <span className="tld-value-row">
        <input
          id={id}
          className="input tnum"
          inputMode="decimal"
          autoComplete="off"
          maxLength={12}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          autoFocus={autoFocus}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy(`${id}-unit`, error && `${id}-err`)}
        />
        <span id={`${id}-unit`} className="unit">
          {unit}
        </span>
      </span>
      <FieldError id={`${id}-err`} error={error} />
    </div>
  )
}

function MeasureFields({
  idp,
  draft,
  set,
  errors,
  today
}: {
  idp: string
  draft: MeasureDraft
  set: (patch: Partial<MeasureDraft>) => void
  errors: Errors
  today: string
}) {
  const def = MEASUREMENTS[draft.kind]
  return (
    <>
      <div className="tld-field">
        <label className="field-label" htmlFor={`${idp}-mkind`}>
          Measurement
        </label>
        <select id={`${idp}-mkind`} className="input" value={draft.kind} onChange={(e) => set({ kind: e.target.value as MeasurementKind })}>
          {MEASUREMENT_KINDS.map((k) => (
            <option key={k} value={k}>
              {MEASUREMENTS[k].label}
            </option>
          ))}
        </select>
      </div>
      {def.pair ? (
        <div className="tld-pair">
          <ValueField id={`${idp}-v1`} label="Top (systolic)" unit={def.unit} value={draft.value} onChange={(v) => set({ value: v })} error={errors.value} />
          <ValueField id={`${idp}-v2`} label="Bottom (diastolic)" unit={def.unit} value={draft.value2} onChange={(v) => set({ value2: v })} error={errors.value2} />
        </div>
      ) : (
        <ValueField id={`${idp}-v1`} label={def.label} unit={def.unit} value={draft.value} onChange={(v) => set({ value: v })} error={errors.value} />
      )}
      <DateField id={`${idp}-mdate`} label="Date" value={draft.date} max={today} onChange={(v) => set({ date: v })} error={errors.date} />
      <TextField id={`${idp}-mnote`} label="Note (optional)" value={draft.note} onChange={(v) => set({ note: v })} placeholder="e.g. Before breakfast" />
    </>
  )
}

// ---------- Event fields (symptom, illness, doctor's note) ----------

interface EventDraft {
  kind: TimelineEventKind
  title: string
  startsOn: string
  endsOn: string
  details: string
}

function eventErrors(d: EventDraft, today: string): Errors {
  const e: Errors = {}
  if (d.kind === 'note') {
    if (!d.title.trim()) e.title = 'Type who wrote or said it.'
    e.startsOn = dateError(d.startsOn, 'date', today)
    if (!d.details.trim()) e.details = 'Type the note.'
    return e
  }
  if (!d.title.trim()) e.title = `Type the name of the ${EVENT_WORD[d.kind]}.`
  e.startsOn = dateError(d.startsOn, 'start date', today)
  e.endsOn = dateError(d.endsOn, 'end date', today, false)
  if (!e.startsOn && !e.endsOn && d.endsOn && d.endsOn < d.startsOn) e.endsOn = "The end date can't be before the start date."
  return e
}

function eventInput(d: EventDraft): TimelineEventInput {
  const note = d.kind === 'note'
  return { kind: d.kind, title: d.title.trim(), startsOn: d.startsOn, endsOn: note ? null : d.endsOn || null, details: clean(d.details) }
}

function eventName(d: { kind: TimelineEventKind; title: string }): string {
  return d.kind === 'note' ? `Note from ${d.title.trim()}` : d.title.trim()
}

function EventFields({
  idp,
  draft,
  set,
  errors,
  today
}: {
  idp: string
  draft: EventDraft
  set: (patch: Partial<EventDraft>) => void
  errors: Errors
  today: string
}) {
  if (draft.kind === 'note')
    return (
      <>
        <div className="tld-pair">
          <TextField id={`${idp}-who`} label="Who" value={draft.title} onChange={(v) => set({ title: v })} error={errors.title} placeholder="e.g. Dr Saliba" />
          <DateField id={`${idp}-ndate`} label="Date" value={draft.startsOn} max={today} onChange={(v) => set({ startsOn: v })} error={errors.startsOn} />
        </div>
        <AreaField id={`${idp}-text`} label="Note" value={draft.details} onChange={(v) => set({ details: v })} error={errors.details} placeholder="e.g. Keep the statin at 20 mg and recheck LDL in 3 months." />
      </>
    )
  return (
    <>
      <TextField
        id={`${idp}-name`}
        label="Name"
        value={draft.title}
        onChange={(v) => set({ title: v })}
        error={errors.title}
        placeholder={draft.kind === 'illness' ? 'e.g. Flu' : 'e.g. Tiredness'}
      />
      <div className="tld-pair">
        <DateField id={`${idp}-start`} label="Started" value={draft.startsOn} max={today} onChange={(v) => set({ startsOn: v })} error={errors.startsOn} />
        <DateField
          id={`${idp}-end`}
          label="Ended (optional)"
          hint="Leave empty if it hasn't ended."
          value={draft.endsOn}
          max={today}
          min={isDay(draft.startsOn) ? draft.startsOn : undefined}
          onChange={(v) => set({ endsOn: v })}
          error={errors.endsOn}
        />
      </div>
      <AreaField id={`${idp}-details`} label="Details (optional)" value={draft.details} onChange={(v) => set({ details: v })} />
    </>
  )
}

// ---------- Add entry ----------

interface MedicineDraft {
  name: string
  dose: string
  frequency: string
  startsOn: string
  still: boolean
  endsOn: string
  note: string
}

function medicineErrors(kind: MedicineKind, d: MedicineDraft, today: string): Errors {
  const e: Errors = {}
  if (!d.name.trim()) e.name = `Type the name of the ${kind}.`
  if (!d.dose.trim()) e.dose = 'Type the dose, for example 20 mg.'
  e.startsOn = dateError(d.startsOn, 'start date', today)
  if (!d.still) {
    e.endsOn = dateError(d.endsOn, 'last day taken', today)
    if (!e.startsOn && !e.endsOn && d.endsOn < d.startsOn) e.endsOn = "The last day taken can't be before the start date."
  }
  return e
}

export function AddEntryDialog({
  profileId,
  initialKind,
  initialMeasurementKind,
  onSaved,
  onClose
}: {
  profileId: string
  initialKind?: AddEntryKind
  /** The measurement chosen when the dialog opens on a measurement (e.g. from that measurement's chart). */
  initialMeasurementKind?: MeasurementKind
  onSaved: (view: TimelineView, message: string) => void
  onClose: () => void
}) {
  const idp = 'add' + useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const today = localToday()
  const formRef = useRef<HTMLFormElement>(null)
  const { busy, problem, setProblem, run } = useCall()
  const [kind, setKind] = useState<AddEntryKind>(initialKind ?? 'medicine')
  const [tried, setTried] = useState(false)
  const [med, setMed] = useState<MedicineDraft>({ name: '', dose: '', frequency: '', startsOn: today, still: true, endsOn: today, note: '' })
  const [measure, setMeasure] = useState<MeasureDraft>({ kind: initialMeasurementKind ?? 'weight', value: '', value2: '', date: today, note: '' })
  const [event, setEvent] = useState<Omit<EventDraft, 'kind'>>({ title: '', startsOn: today, endsOn: '', details: '' })
  const [note, setNote] = useState<Omit<EventDraft, 'kind'>>({ title: '', startsOn: today, endsOn: '', details: '' })

  const isMedicine = kind === 'medicine' || kind === 'supplement'
  const eventDraft: EventDraft | null = kind === 'note' ? { kind, ...note } : kind === 'symptom' || kind === 'illness' ? { kind, ...event } : null

  function validate(): Errors {
    if (kind === 'medicine' || kind === 'supplement') return medicineErrors(kind, med, today)
    if (kind === 'measurement') return measureErrors(measure, today)
    return eventErrors(eventDraft!, today)
  }
  const errors: Errors = tried ? validate() : {}

  function choose(k: AddEntryKind) {
    setKind(k)
    setTried(false)
    setProblem(null)
  }

  function save() {
    const e = validate()
    setTried(true)
    if (hasErrors(e)) {
      focusFirstInvalid(formRef.current)
      return
    }
    if (kind === 'medicine' || kind === 'supplement') {
      const name = med.name.trim()
      void run(
        (api) =>
          api.timeline.addMedicine(profileId, {
            kind,
            name,
            dose: med.dose.trim(),
            frequency: clean(med.frequency),
            startsOn: med.startsOn,
            endsOn: med.still ? null : med.endsOn,
            note: clean(med.note)
          }),
        (view) => onSaved(view, `${name} added`)
      )
    } else if (kind === 'measurement') {
      void run(
        (api) => api.timeline.addMeasurement(profileId, measureInput(measure)),
        (view) => onSaved(view, `${MEASUREMENTS[measure.kind].label} added`)
      )
    } else {
      const d = eventDraft!
      void run(
        (api) => api.timeline.addEvent(profileId, eventInput(d)),
        (view) => onSaved(view, `${eventName(d)} added`)
      )
    }
  }

  const noun = kind === 'note' ? 'note' : kind
  const medWord = kind === 'supplement' ? 'supplement' : 'medicine'

  return (
    <FormDialog
      title="Add to your timeline"
      size="wide"
      busy={busy}
      problem={problem}
      failText={`Couldn't add the ${noun}.`}
      primary={`Add ${noun}`}
      busyLabel="Adding…"
      onSave={save}
      onCancel={onClose}
      formRef={formRef}
    >
      <fieldset className="tld-kinds">
        <legend>What are you adding?</legend>
        {KIND_CHOICES.map((c) => (
          <label key={c.kind} className="tld-kind">
            <input type="radio" name={`${idp}-kind`} value={c.kind} checked={kind === c.kind} onChange={() => choose(c.kind)} autoFocus={kind === c.kind} />
            {c.label}
          </label>
        ))}
      </fieldset>

      {isMedicine && (
        <>
          <TextField
            id={`${idp}-name`}
            label="Name"
            value={med.name}
            onChange={(v) => setMed({ ...med, name: v })}
            error={errors.name}
            placeholder={kind === 'supplement' ? 'e.g. Vitamin D' : 'e.g. Atorvastatin'}
          />
          <div className="tld-pair">
            <TextField id={`${idp}-dose`} label="Dose" value={med.dose} onChange={(v) => setMed({ ...med, dose: v })} error={errors.dose} placeholder="e.g. 20 mg" maxLength={80} />
            <TextField id={`${idp}-freq`} label="How often (optional)" value={med.frequency} onChange={(v) => setMed({ ...med, frequency: v })} placeholder="e.g. daily" maxLength={80} />
          </div>
          <DateField id={`${idp}-start`} label="Started" value={med.startsOn} max={today} onChange={(v) => setMed({ ...med, startsOn: v })} error={errors.startsOn} />
          <CheckField id={`${idp}-still`} label="Still taking" checked={med.still} onChange={(v) => setMed({ ...med, still: v })} />
          {!med.still && (
            <DateField
              id={`${idp}-stop`}
              label="Stopped"
              hint={`The last day the ${medWord} was taken.`}
              value={med.endsOn}
              max={today}
              min={isDay(med.startsOn) ? med.startsOn : undefined}
              onChange={(v) => setMed({ ...med, endsOn: v })}
              error={errors.endsOn}
            />
          )}
          <TextField id={`${idp}-note`} label="Note (optional)" value={med.note} onChange={(v) => setMed({ ...med, note: v })} placeholder="e.g. Taken with dinner" />
        </>
      )}

      {kind === 'measurement' && <MeasureFields idp={idp} draft={measure} set={(p) => setMeasure({ ...measure, ...p })} errors={errors} today={today} />}

      {eventDraft && (
        <EventFields
          idp={idp}
          draft={eventDraft}
          set={(p) => {
            const { kind: _k, ...rest } = p
            if (kind === 'note') setNote({ ...note, ...rest })
            else setEvent({ ...event, ...rest })
          }}
          errors={errors}
          today={today}
        />
      )}
    </FormDialog>
  )
}

// ---------- See or change an entry ----------

export function EntryDialog({
  entryRef,
  view,
  onChanged,
  onClose,
  onOpenReport,
  onOpenMeasurement
}: {
  entryRef: TimelineEntry['ref']
  view: TimelineView
  onChanged: (view: TimelineView, message: string) => void
  onClose: () => void
  onOpenReport: (reportId: string) => void
  onOpenMeasurement: (kind: MeasurementKind) => void
}) {
  switch (entryRef.type) {
    case 'report': {
      const report = view.reports.find((r) => r.reportId === entryRef.reportId)
      return report ? <ReportDialog report={report} onClose={onClose} onOpenReport={onOpenReport} /> : <GoneDialog onClose={onClose} />
    }
    case 'medicine': {
      const med = view.medicines.find((m) => m.id === entryRef.medicineId)
      return med ? <MedicineDialog key={med.id} med={med} entrySpanId={entryRef.spanId} onChanged={onChanged} onClose={onClose} /> : <GoneDialog onClose={onClose} />
    }
    case 'measurement': {
      const m = view.measurements.find((x) => x.id === entryRef.measurementId)
      return m ? <MeasurementDialog key={m.id} m={m} onChanged={onChanged} onClose={onClose} onOpenMeasurement={onOpenMeasurement} /> : <GoneDialog onClose={onClose} />
    }
    case 'event': {
      const ev = view.events.find((x) => x.id === entryRef.eventId)
      return ev ? <EventDialog key={ev.id} ev={ev} onChanged={onChanged} onClose={onClose} /> : <GoneDialog onClose={onClose} />
    }
  }
}

function GoneDialog({ onClose }: { onClose: () => void }) {
  return (
    <Dialog title="Entry not found" onClose={onClose}>
      <p>This entry no longer exists.</p>
    </Dialog>
  )
}

function ReportDialog({ report, onClose, onOpenReport }: { report: TimelineReport; onClose: () => void; onOpenReport: (reportId: string) => void }) {
  const out = report.high > 0 || report.low > 0
  return (
    <Dialog
      title={report.labName || 'Lab report'}
      onClose={onClose}
      actions={
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Close
          </button>
          <button type="button" className="btn btn-primary" onClick={() => onOpenReport(report.reportId)} autoFocus>
            Open report
          </button>
        </>
      }
    >
      <p className="tld-sub">Lab report</p>
      <dl className="facts">
        <dt>Date</dt>
        <dd>{fmtDate(report.date)}</dd>
        <dt>Lab</dt>
        <dd>{report.labName || 'Not given'}</dd>
        <dt>Results</dt>
        <dd className="tnum">{plural(report.results, 'result', 'results')}</dd>
        <dt>Outside the lab range</dt>
        <dd>
          {out ? (
            <>
              {report.high > 0 && (
                <span className="tld-alarm">
                  <span aria-hidden="true">↑ </span>
                  {report.high} high
                </span>
              )}
              {report.low > 0 && (
                <span className="tld-alarm">
                  <span aria-hidden="true">↓ </span>
                  {report.low} low
                </span>
              )}
            </>
          ) : (
            'None'
          )}
        </dd>
      </dl>
    </Dialog>
  )
}

// ---------- Medicine ----------

type MedMode = { m: 'view' } | { m: 'dose' } | { m: 'stop' } | { m: 'span'; spanId: string } | { m: 'name' } | { m: 'remove' } | { m: 'undo' }

function MedicineDialog({
  med,
  entrySpanId,
  onChanged,
  onClose
}: {
  med: Medicine
  entrySpanId: string
  onChanged: (view: TimelineView, message: string) => void
  onClose: () => void
}) {
  const [mode, setMode] = useState<MedMode>({ m: 'view' })
  const call = useCall()
  const back = () => {
    call.setProblem(null)
    setMode({ m: 'view' })
  }
  const done = (message: string) => (view: TimelineView) => {
    setMode({ m: 'view' })
    onChanged(view, message)
  }
  const last = med.spans[med.spans.length - 1]
  const kindWord = med.kind === 'supplement' ? 'Supplement' : 'Medicine'

  if (mode.m === 'dose' && last) return <DoseForm key="dose" med={med} open={last} onCancel={back} onDone={(v, msg) => done(msg)(v)} />
  if (mode.m === 'stop' && last) return <StopForm key="stop" med={med} open={last} onCancel={back} onDone={(v, msg) => done(msg)(v)} />
  if (mode.m === 'span') {
    const span = med.spans.find((s) => s.id === mode.spanId)
    if (span) return <SpanForm key={`span-${span.id}`} med={med} span={span} onCancel={back} onDone={(v, msg) => done(msg)(v)} />
  }
  if (mode.m === 'name') return <MedicineNameForm key="name" med={med} onCancel={back} onDone={(v, msg) => done(msg)(v)} />
  if (mode.m === 'remove') {
    const n = med.spans.length
    return (
      <ConfirmDialog
        key="remove"
        title={n > 1 ? `Remove ${med.name} and its ${n} doses?` : `Remove ${med.name}?`}
        consequence="This can't be undone."
        verb={`Remove ${med.kind}`}
        busy={call.busy}
        problem={call.problem}
        onCancel={back}
        onConfirm={() => void call.run((api) => api.timeline.removeMedicine(med.id), done(`${med.name} removed`))}
      />
    )
  }
  if (mode.m === 'undo' && med.spans.length > 1 && last) {
    const prev = med.spans[med.spans.length - 2]
    return (
      <ConfirmDialog
        key="undo"
        title="Undo the last dose change?"
        consequence={`The ${last.dose} dose from ${fmtDate(last.startsOn)} is removed and ${prev.dose} carries on in its place.`}
        verb="Undo dose change"
        busy={call.busy}
        problem={call.problem}
        onCancel={back}
        onConfirm={() => void call.run((api) => api.timeline.removeLastSpan(med.id), done('Last dose change undone'))}
      />
    )
  }

  const status = med.current ? 'Still taking' : last?.endsOn ? `Stopped after ${fmtDate(last.endsOn)}` : 'Stopped'
  return (
    <Dialog key="view" title={med.name} size="wide" onClose={onClose}>
      <p className="tld-sub">
        {kindWord} · {status}
      </p>
      {med.note && (
        <dl className="facts">
          <dt>Note</dt>
          <dd>{med.note}</dd>
        </dl>
      )}
      <table className="tld-spans">
        <caption className="sr-only">Doses of {med.name}, oldest first</caption>
        <thead>
          <tr>
            <th scope="col">Dose</th>
            <th scope="col">How often</th>
            <th scope="col">From</th>
            <th scope="col">To</th>
            <th scope="col">
              <span className="sr-only">Change</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {med.spans.map((s) => (
            <tr key={s.id} className={s.id === entrySpanId ? 'is-entry' : undefined} aria-current={s.id === entrySpanId ? 'true' : undefined}>
              <td>{s.dose}</td>
              <td>{s.frequency ?? <span className="muted">Not given</span>}</td>
              <td>{fmtDate(s.startsOn)}</td>
              <td>{s.endsOn ? fmtDate(s.endsOn) : 'Still taking'}</td>
              <td className="tld-span-edit">
                <button
                  type="button"
                  className="btn btn-secondary btn-small"
                  aria-label={`Edit the ${s.dose} dose from ${fmtDate(s.startsOn)}`}
                  onClick={() => setMode({ m: 'span', spanId: s.id })}
                >
                  Edit
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="tld-actions">
        {med.current && (
          <button type="button" className="btn btn-secondary btn-small" onClick={() => setMode({ m: 'dose' })}>
            Change dose…
          </button>
        )}
        {med.current && (
          <button type="button" className="btn btn-secondary btn-small" onClick={() => setMode({ m: 'stop' })}>
            Mark stopped…
          </button>
        )}
        {med.spans.length > 1 && (
          <button type="button" className="btn btn-secondary btn-small" onClick={() => setMode({ m: 'undo' })}>
            Undo last dose change
          </button>
        )}
        <button type="button" className="btn btn-secondary btn-small" onClick={() => setMode({ m: 'name' })}>
          Edit name…
        </button>
        <button type="button" className="btn btn-secondary btn-small" onClick={() => setMode({ m: 'remove' })}>
          Remove {med.kind}
        </button>
      </div>
    </Dialog>
  )
}

type Done = (view: TimelineView, message: string) => void

function DoseForm({ med, open, onCancel, onDone }: { med: Medicine; open: MedicineSpan; onCancel: () => void; onDone: Done }) {
  const idp = 'dose' + useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const today = localToday()
  const formRef = useRef<HTMLFormElement>(null)
  const { busy, problem, run } = useCall()
  const [tried, setTried] = useState(false)
  const [dose, setDose] = useState('')
  const [frequency, setFrequency] = useState(open.frequency ?? '')
  const [on, setOn] = useState(today)

  function validate(): Errors {
    const e: Errors = {}
    if (!dose.trim()) e.dose = 'Type the new dose, for example 40 mg.'
    e.on = dateError(on, 'date of the change', today)
    if (!e.on && on <= open.startsOn) e.on = `The new dose has to start after ${fmtDate(open.startsOn)}, when the ${open.dose} dose started.`
    return e
  }
  const errors = tried ? validate() : {}
  function save() {
    const e = validate()
    setTried(true)
    if (hasErrors(e)) return focusFirstInvalid(formRef.current)
    const d = dose.trim()
    void run((api) => api.timeline.changeDose(med.id, { dose: d, frequency: clean(frequency), on }), (v) => onDone(v, `${med.name} changed to ${d}`))
  }
  return (
    <FormDialog
      title={`Change the ${med.name} dose`}
      busy={busy}
      problem={problem}
      failText="Couldn't change the dose."
      primary="Change dose"
      busyLabel="Changing…"
      onSave={save}
      onCancel={onCancel}
      formRef={formRef}
    >
      <p className="tld-hint">
        Now {open.dose}
        {open.frequency ? `, ${open.frequency}` : ''}. That dose ends the day before the new one starts.
      </p>
      <div className="tld-pair">
        <TextField id={`${idp}-dose`} label="New dose" value={dose} onChange={setDose} error={errors.dose} placeholder="e.g. 40 mg" maxLength={80} autoFocus />
        <TextField id={`${idp}-freq`} label="How often (optional)" value={frequency} onChange={setFrequency} placeholder="e.g. daily" maxLength={80} />
      </div>
      <DateField id={`${idp}-on`} label="From" value={on} max={today} onChange={setOn} error={errors.on} />
    </FormDialog>
  )
}

function StopForm({ med, open, onCancel, onDone }: { med: Medicine; open: MedicineSpan; onCancel: () => void; onDone: Done }) {
  const idp = 'stop' + useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const today = localToday()
  const formRef = useRef<HTMLFormElement>(null)
  const { busy, problem, run } = useCall()
  const [tried, setTried] = useState(false)
  const [on, setOn] = useState(today)

  function validate(): Errors {
    const e: Errors = {}
    e.on = dateError(on, 'last day taken', today)
    if (!e.on && on < open.startsOn) e.on = `The last day can't be before ${fmtDate(open.startsOn)}, when the ${open.dose} dose started.`
    return e
  }
  const errors = tried ? validate() : {}
  function save() {
    const e = validate()
    setTried(true)
    if (hasErrors(e)) return focusFirstInvalid(formRef.current)
    void run((api) => api.timeline.stopMedicine(med.id, on), (v) => onDone(v, `${med.name} marked stopped`))
  }
  return (
    <FormDialog
      title={`Mark ${med.name} stopped`}
      busy={busy}
      problem={problem}
      failText="Couldn't mark it stopped."
      primary="Mark stopped"
      busyLabel="Saving…"
      onSave={save}
      onCancel={onCancel}
      formRef={formRef}
    >
      <DateField id={`${idp}-on`} label="Last day taken" value={on} max={today} min={open.startsOn} onChange={setOn} error={errors.on} />
    </FormDialog>
  )
}

function SpanForm({ med, span, onCancel, onDone }: { med: Medicine; span: MedicineSpan; onCancel: () => void; onDone: Done }) {
  const idp = 'span' + useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const today = localToday()
  const formRef = useRef<HTMLFormElement>(null)
  const { busy, problem, run } = useCall()
  const isLast = med.spans[med.spans.length - 1]?.id === span.id
  const [tried, setTried] = useState(false)
  const [dose, setDose] = useState(span.dose)
  const [frequency, setFrequency] = useState(span.frequency ?? '')
  const [startsOn, setStartsOn] = useState(span.startsOn)
  const [still, setStill] = useState(span.endsOn === null)
  const [endsOn, setEndsOn] = useState(span.endsOn ?? today)
  const open = isLast && still

  function validate(): Errors {
    const e: Errors = {}
    if (!dose.trim()) e.dose = 'Type the dose, for example 20 mg.'
    e.startsOn = dateError(startsOn, 'start date', today)
    if (!open) {
      e.endsOn = dateError(endsOn, 'last day at this dose', today)
      if (!e.startsOn && !e.endsOn && endsOn < startsOn) e.endsOn = "The last day can't be before the start date."
    }
    return e
  }
  const errors = tried ? validate() : {}
  function save() {
    const e = validate()
    setTried(true)
    if (hasErrors(e)) return focusFirstInvalid(formRef.current)
    void run(
      (api) => api.timeline.updateSpan(span.id, { dose: dose.trim(), frequency: clean(frequency), startsOn, endsOn: open ? null : endsOn }),
      (v) => onDone(v, `${med.name} dose updated`)
    )
  }
  return (
    <FormDialog
      title={`Edit the ${span.dose} dose`}
      busy={busy}
      problem={problem}
      failText="Couldn't save the dose."
      primary="Save dose"
      busyLabel="Saving…"
      onSave={save}
      onCancel={onCancel}
      formRef={formRef}
    >
      <div className="tld-pair">
        <TextField id={`${idp}-dose`} label="Dose" value={dose} onChange={setDose} error={errors.dose} placeholder="e.g. 20 mg" maxLength={80} autoFocus />
        <TextField id={`${idp}-freq`} label="How often (optional)" value={frequency} onChange={setFrequency} placeholder="e.g. daily" maxLength={80} />
      </div>
      <DateField id={`${idp}-start`} label="From" value={startsOn} max={today} onChange={setStartsOn} error={errors.startsOn} />
      {isLast && <CheckField id={`${idp}-still`} label="Still taking" checked={still} onChange={setStill} />}
      {!open && (
        <DateField
          id={`${idp}-end`}
          label="To"
          hint="The last day taken at this dose."
          value={endsOn}
          max={today}
          min={isDay(startsOn) ? startsOn : undefined}
          onChange={setEndsOn}
          error={errors.endsOn}
        />
      )}
    </FormDialog>
  )
}

function MedicineNameForm({ med, onCancel, onDone }: { med: Medicine; onCancel: () => void; onDone: Done }) {
  const idp = 'mname' + useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const formRef = useRef<HTMLFormElement>(null)
  const { busy, problem, run } = useCall()
  const [tried, setTried] = useState(false)
  const [kind, setKind] = useState<MedicineKind>(med.kind)
  const [name, setName] = useState(med.name)
  const [note, setNote] = useState(med.note ?? '')

  function validate(): Errors {
    return name.trim() ? {} : { name: `Type the name of the ${kind}.` }
  }
  const errors = tried ? validate() : {}
  function save() {
    const e = validate()
    setTried(true)
    if (hasErrors(e)) return focusFirstInvalid(formRef.current)
    const n = name.trim()
    void run((api) => api.timeline.updateMedicine(med.id, { kind, name: n, note: clean(note) }), (v) => onDone(v, `${n} updated`))
  }
  return (
    <FormDialog
      title={`Edit ${med.name}`}
      busy={busy}
      problem={problem}
      failText={`Couldn't save the ${kind}.`}
      primary={`Save ${kind}`}
      busyLabel="Saving…"
      onSave={save}
      onCancel={onCancel}
      formRef={formRef}
    >
      <fieldset className="tld-kinds">
        <legend>Kind</legend>
        {(['medicine', 'supplement'] as const).map((k) => (
          <label key={k} className="tld-kind">
            <input type="radio" name={`${idp}-kind`} value={k} checked={kind === k} onChange={() => setKind(k)} />
            {capitalise(k)}
          </label>
        ))}
      </fieldset>
      <TextField id={`${idp}-name`} label="Name" value={name} onChange={setName} error={errors.name} autoFocus />
      <TextField id={`${idp}-note`} label="Note (optional)" value={note} onChange={setNote} placeholder="e.g. Taken with dinner" />
    </FormDialog>
  )
}

// ---------- Measurement ----------

function MeasurementDialog({
  m,
  onChanged,
  onClose,
  onOpenMeasurement
}: {
  m: Measurement
  onChanged: (view: TimelineView, message: string) => void
  onClose: () => void
  onOpenMeasurement: (kind: MeasurementKind) => void
}) {
  const [mode, setMode] = useState<'view' | 'edit' | 'remove'>('view')
  const call = useCall()
  const label = MEASUREMENTS[m.kind].label
  const back = () => {
    call.setProblem(null)
    setMode('view')
  }
  if (mode === 'edit')
    return (
      <MeasurementEditForm
        key="edit"
        m={m}
        onCancel={back}
        onDone={(v, msg) => {
          setMode('view')
          onChanged(v, msg)
        }}
      />
    )
  if (mode === 'remove')
    return (
      <ConfirmDialog
        key="remove"
        title={`Remove the ${measurementText(m)} ${label.toLowerCase()} from ${fmtDate(m.measuredOn)}?`}
        consequence="This can't be undone."
        verb="Remove measurement"
        busy={call.busy}
        problem={call.problem}
        onCancel={back}
        onConfirm={() =>
          void call.run(
            (api) => api.timeline.removeMeasurement(m.id),
            (v) => {
              setMode('view')
              onChanged(v, `${label} removed`)
            }
          )
        }
      />
    )
  return (
    <Dialog key="view" title={label} onClose={onClose}>
      <dl className="facts">
        <dt>Value</dt>
        <dd className="tnum">{measurementText(m)}</dd>
        <dt>Date</dt>
        <dd>{fmtDate(m.measuredOn)}</dd>
        {m.note && (
          <>
            <dt>Note</dt>
            <dd>{m.note}</dd>
          </>
        )}
      </dl>
      <div className="tld-actions">
        <button type="button" className="btn btn-secondary btn-small" onClick={() => onOpenMeasurement(m.kind)}>
          See chart
        </button>
        <button type="button" className="btn btn-secondary btn-small" onClick={() => setMode('edit')}>
          Edit measurement…
        </button>
        <button type="button" className="btn btn-secondary btn-small" onClick={() => setMode('remove')}>
          Remove measurement
        </button>
      </div>
    </Dialog>
  )
}

function MeasurementEditForm({ m, onCancel, onDone }: { m: Measurement; onCancel: () => void; onDone: Done }) {
  const idp = 'medit' + useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const today = localToday()
  const formRef = useRef<HTMLFormElement>(null)
  const { busy, problem, run } = useCall()
  const [tried, setTried] = useState(false)
  const [draft, setDraft] = useState<MeasureDraft>({
    kind: m.kind,
    value: String(m.value),
    value2: m.value2 === null ? '' : String(m.value2),
    date: m.measuredOn,
    note: m.note ?? ''
  })
  const errors = tried ? measureErrors(draft, today) : {}
  function save() {
    const e = measureErrors(draft, today)
    setTried(true)
    if (hasErrors(e)) return focusFirstInvalid(formRef.current)
    void run((api) => api.timeline.updateMeasurement(m.id, measureInput(draft)), (v) => onDone(v, `${MEASUREMENTS[draft.kind].label} updated`))
  }
  return (
    <FormDialog
      title="Edit measurement"
      busy={busy}
      problem={problem}
      failText="Couldn't save the measurement."
      primary="Save measurement"
      busyLabel="Saving…"
      onSave={save}
      onCancel={onCancel}
      formRef={formRef}
    >
      <MeasureFields idp={idp} draft={draft} set={(p) => setDraft({ ...draft, ...p })} errors={errors} today={today} />
    </FormDialog>
  )
}

// ---------- Symptom, illness, doctor's note ----------

function EventDialog({ ev, onChanged, onClose }: { ev: TimelineEvent; onChanged: (view: TimelineView, message: string) => void; onClose: () => void }) {
  const [mode, setMode] = useState<'view' | 'edit' | 'remove'>('view')
  const call = useCall()
  const word = EVENT_WORD[ev.kind]
  const name = eventName(ev)
  const back = () => {
    call.setProblem(null)
    setMode('view')
  }
  if (mode === 'edit')
    return (
      <EventEditForm
        key="edit"
        ev={ev}
        onCancel={back}
        onDone={(v, msg) => {
          setMode('view')
          onChanged(v, msg)
        }}
      />
    )
  if (mode === 'remove')
    return (
      <ConfirmDialog
        key="remove"
        title={ev.kind === 'note' ? `Remove the note from ${ev.title} on ${fmtDate(ev.startsOn)}?` : `Remove ${ev.title}?`}
        consequence="This can't be undone."
        verb={`Remove ${word}`}
        busy={call.busy}
        problem={call.problem}
        onCancel={back}
        onConfirm={() =>
          void call.run(
            (api) => api.timeline.removeEvent(ev.id),
            (v) => {
              setMode('view')
              onChanged(v, `${name} removed`)
            }
          )
        }
      />
    )
  return (
    <Dialog key="view" title={name} onClose={onClose}>
      <p className="tld-sub">{EVENT_LABEL[ev.kind]}</p>
      <dl className="facts">
        {ev.kind === 'note' ? (
          <>
            <dt>Date</dt>
            <dd>{fmtDate(ev.startsOn)}</dd>
          </>
        ) : (
          <>
            <dt>Started</dt>
            <dd>{fmtDate(ev.startsOn)}</dd>
            <dt>Ended</dt>
            <dd>{ev.endsOn ? fmtDate(ev.endsOn) : 'Not yet'}</dd>
          </>
        )}
        {ev.details && (
          <>
            <dt>{ev.kind === 'note' ? 'Note' : 'Details'}</dt>
            <dd className="tld-details">{ev.details}</dd>
          </>
        )}
      </dl>
      <div className="tld-actions">
        <button type="button" className="btn btn-secondary btn-small" onClick={() => setMode('edit')}>
          Edit {word}…
        </button>
        <button type="button" className="btn btn-secondary btn-small" onClick={() => setMode('remove')}>
          Remove {word}
        </button>
      </div>
    </Dialog>
  )
}

function EventEditForm({ ev, onCancel, onDone }: { ev: TimelineEvent; onCancel: () => void; onDone: Done }) {
  const idp = 'eedit' + useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const today = localToday()
  const formRef = useRef<HTMLFormElement>(null)
  const { busy, problem, run } = useCall()
  const [tried, setTried] = useState(false)
  const [draft, setDraft] = useState<EventDraft>({
    kind: ev.kind,
    title: ev.title,
    startsOn: ev.startsOn,
    endsOn: ev.endsOn ?? '',
    details: ev.details ?? ''
  })
  const word = EVENT_WORD[ev.kind]
  const errors = tried ? eventErrors(draft, today) : {}
  function save() {
    const e = eventErrors(draft, today)
    setTried(true)
    if (hasErrors(e)) return focusFirstInvalid(formRef.current)
    void run((api) => api.timeline.updateEvent(ev.id, eventInput(draft)), (v) => onDone(v, `${eventName(draft)} updated`))
  }
  return (
    <FormDialog
      title={`Edit ${word}`}
      busy={busy}
      problem={problem}
      failText={`Couldn't save the ${word}.`}
      primary={`Save ${word}`}
      busyLabel="Saving…"
      onSave={save}
      onCancel={onCancel}
      formRef={formRef}
    >
      <EventFields idp={idp} draft={draft} set={(p) => setDraft({ ...draft, ...p })} errors={errors} today={today} />
    </FormDialog>
  )
}
