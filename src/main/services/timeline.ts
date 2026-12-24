// Stage 6 Timeline (direction B "Lanes"). Builds the view from confirmed lab reports, medicines, typed measurements,
// symptoms, illnesses and doctor's notes, and checks every change before it is stored. Dates are whole days.
import type {
  DocumentKind,
  Measurement,
  MeasurementInput,
  Medicine,
  MedicineInput,
  MedicineKind,
  TimelineEntry,
  TimelineEventInput,
  TimelineEventKind,
  TimelineReport,
  TimelineView
} from '../../shared/types'
import { outsideWords } from '../../core/format'
import { sampleLabel } from '../../core/sample'
import { addDays, dayOf, fmtDay, fmtDayRange, isDay, localToday, monthEnd, monthStart } from '../../core/days'
import { checkMeasurement, isMeasurementKind, MEASUREMENTS, measurementText } from '../../core/measurements'
import type { Store } from '../db/store'
import { reportedStatus, resultInterval } from './history'

/** Overridable for tests: HEALTHLINE_TODAY=yyyy-mm-dd. */
export function today(): string {
  const t = process.env.HEALTHLINE_TODAY
  return isDay(t) ? t : localToday()
}

// ---------- reading ----------

function reportsOf(store: Store, profileId: string): TimelineReport[] {
  const none = { results: 0, high: 0, low: 0, partlyHigh: 0, partlyLow: 0 }
  const byReport = new Map<string, typeof none>()
  for (const r of store.confirmedResults(profileId)) {
    const c = byReport.get(r.reportId) ?? { ...none }
    c.results++
    // The same status as every screen, results printed as a range ("4 - 6") included (audit A49).
    const s = reportedStatus(r)
    const partly = resultInterval(r)?.partly
    if (s === 'high') c.high++
    else if (s === 'low') c.low++
    else if (partly === 'above') c.partlyHigh++
    else if (partly === 'below') c.partlyLow++
    byReport.set(r.reportId, c)
  }
  return store
    .listReports(profileId, 'confirmed')
    .map((rep) => ({ reportId: rep.id, date: dayOf(rep.collectedAt), labName: rep.labName, samples: store.reportSamples(rep.id), ...(byReport.get(rep.id) ?? none) }))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
}

function alarmWords(r: TimelineReport): string | null {
  return outsideWords(r).join(', ') || null
}

function doseText(dose: string, frequency: string | null): string {
  return frequency ? `${dose} ${frequency}` : dose
}

// Same-day order in the list (newest first overall): reports, medicines, measurements, illnesses, symptoms, notes.
const KIND_ORDER: Record<TimelineEntry['kind'], number> = { lab_report: 0, medicine: 1, supplement: 2, measurement: 3, illness: 4, symptom: 5, note: 6, document: 7 }

const DOC_KIND_WORDS: Record<DocumentKind, string> = { blood_test: 'Lab test', prescription: 'Prescription', imaging: 'Imaging report', visit_note: 'Visit note', other: 'Document' }

export function buildTimeline(store: Store, profileId: string, day: string = today()): TimelineView {
  const profile = store.getProfile(profileId)
  if (!profile) throw new Error('That profile does not exist.')
  const reports = reportsOf(store, profileId)
  const medicines = store.listMedicines(profileId)
  const measurements = store.listMeasurements(profileId)
  const events = store.listTimelineEvents(profileId)
  const docs = store.listDocuments(profileId)
  const entries: Omit<TimelineEntry, 'docs'>[] = []

  for (const r of reports)
    entries.push({
      key: `report:${r.reportId}`,
      kind: 'lab_report',
      date: r.date,
      title: r.labName,
      detail: [sampleLabel(r.samples), `${r.results} ${r.results === 1 ? 'result' : 'results'}`].filter(Boolean).join(' · '),
      alarm: alarmWords(r),
      ref: { type: 'report', reportId: r.reportId }
    })

  for (const m of medicines) {
    let courseStart = m.spans[0].startsOn
    const stop = (s: (typeof m.spans)[number]): void => {
      entries.push({
        key: `med:${s.id}:stop`,
        kind: m.kind,
        date: s.endsOn!,
        title: m.name,
        detail: `Stopped (last day taken): was ${doseText(s.dose, s.frequency)}, taken since ${fmtDay(courseStart)}`,
        alarm: null,
        ref: { type: 'medicine', medicineId: m.id, spanId: s.id, change: 'stop' }
      })
    }
    m.spans.forEach((s, i) => {
      const prev = i > 0 ? m.spans[i - 1] : null
      // A gap between two spans (dates corrected by hand) is a stop and a new start, not a dose change.
      const contiguous = prev !== null && prev.endsOn !== null && addDays(prev.endsOn, 1) === s.startsOn
      if (prev && !contiguous) {
        stop(prev)
        courseStart = s.startsOn
      }
      entries.push({
        key: `med:${s.id}:${contiguous ? 'dose' : 'start'}`,
        kind: m.kind,
        date: s.startsOn,
        title: m.name,
        detail: contiguous
          ? `Dose changed: ${doseText(prev!.dose, prev!.frequency)} → ${doseText(s.dose, s.frequency)}`
          : `${prev ? 'Started again' : 'Started'}: ${doseText(s.dose, s.frequency)}`,
        alarm: null,
        ref: { type: 'medicine', medicineId: m.id, spanId: s.id, change: contiguous ? 'dose' : 'start' }
      })
    })
    const last = m.spans[m.spans.length - 1]
    if (last.endsOn) stop(last)
  }

  for (const x of measurements)
    entries.push({
      key: `measure:${x.id}`,
      kind: 'measurement',
      date: x.measuredOn,
      title: MEASUREMENTS[x.kind].label,
      detail: x.note ? `${measurementText(x)} · ${x.note}` : measurementText(x),
      alarm: null,
      ref: { type: 'measurement', measurementId: x.id, measurementKind: x.kind }
    })

  for (const e of events) {
    const span = e.kind === 'note' ? null : e.endsOn ? fmtDayRange(e.startsOn, e.endsOn) : 'Ongoing'
    const detail = [span, e.details].filter(Boolean).join(' · ') || null
    entries.push({ key: `event:${e.id}`, kind: e.kind, date: e.startsOn, title: e.title, detail, alarm: null, ref: { type: 'event', eventId: e.id } })
  }

  for (const d of docs) {
    const kind = (d.kind in DOC_KIND_WORDS ? d.kind : 'other') as DocumentKind
    entries.push({
      key: `doc:${d.id}`,
      kind: 'document',
      date: d.datedOn,
      title: d.title,
      detail: [DOC_KIND_WORDS[kind], d.author].filter(Boolean).join(' · '),
      alarm: null,
      ref: { type: 'document', documentId: d.id }
    })
  }

  entries.sort((a, b) => (a.date !== b.date ? (a.date < b.date ? 1 : -1) : KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || (a.key < b.key ? -1 : 1)))

  // Linked documents show on the entry they were linked to; for a medicine, on its row nearest the document's date.
  const docOn = new Map<string, { id: string; title: string }[]>()
  const docById = new Map(docs.map((d) => [d.id, d]))
  for (const l of store.listDocumentLinks(profileId)) {
    const d = docById.get(l.documentId)
    if (!d) continue
    let key: string | null = null
    if (l.type === 'report') key = `report:${l.id}`
    else if (l.type === 'measurement') key = `measure:${l.id}`
    else if (l.type === 'event') key = `event:${l.id}`
    else {
      let best: { key: string; gap: number } | null = null
      for (const e of entries) {
        if (e.ref.type !== 'medicine' || e.ref.medicineId !== l.id) continue
        const gap = Math.abs(Date.parse(e.date) - Date.parse(d.datedOn))
        if (!best || gap < best.gap) best = { key: e.key, gap }
      }
      key = best?.key ?? null
    }
    if (!key) continue
    const list = docOn.get(key) ?? []
    list.push({ id: d.id, title: d.title })
    docOn.set(key, list)
  }
  const withDocs: TimelineEntry[] = entries.map((e) => ({ ...e, docs: docOn.get(e.key) ?? [] }))

  const days: string[] = [...withDocs.map((e) => e.date), ...events.flatMap((e) => (e.endsOn ? [e.endsOn] : []))]
  const range = days.length
    ? { from: monthStart(days.reduce((a, b) => (a < b ? a : b))), to: monthEnd([day, ...days].reduce((a, b) => (a > b ? a : b))) }
    : null

  const documents = docs
    .map((d) => ({ id: d.id, kind: (d.kind in DOC_KIND_WORDS ? d.kind : 'other') as DocumentKind, title: d.title, datedOn: d.datedOn }))
    .sort((a, b) => (a.datedOn < b.datedOn ? -1 : a.datedOn > b.datedOn ? 1 : 0))
  return { profileId, today: day, range, entries: withDocs, medicines, reports, measurements, events, documents }
}

// ---------- checks ----------

/** AI outputs whose input holds the timeline: Ask my records answers. Must match ASK_KIND in ai/stage5.ts (tested). */
export const AI_KINDS_USING_TIMELINE = ['ask'] as const

/** After any change: answers that used the timeline are outdated; returns the new view. */
function changed(store: Store, profileId: string): TimelineView {
  store.markAiOutdated(profileId, AI_KINDS_USING_TIMELINE)
  return buildTimeline(store, profileId)
}

function text(v: unknown, what: string, max: number, required: true): string
function text(v: unknown, what: string, max: number, required: false): string | null
function text(v: unknown, what: string, max: number, required: boolean): string | null {
  const s = typeof v === 'string' ? v.replace(/[ \t]+/g, ' ').trim() : ''
  if (!s) {
    if (required) throw new Error(`Type the ${what}.`)
    return null
  }
  if (s.length > max) throw new Error(`Keep the ${what} under ${max} characters.`)
  return s
}

function pastDay(v: unknown, what: string): string {
  if (!isDay(v)) throw new Error(`Choose the ${what}.`)
  if (v > today()) throw new Error(`The ${what} can't be in the future.`)
  if (v < '1900-01-01') throw new Error(`Check the ${what}: ${fmtDay(v)} is too long ago.`)
  return v
}

function endDay(v: unknown, start: string, what: string): string | null {
  if (v === null || v === undefined || v === '') return null
  if (typeof v !== 'string') throw new Error(`Choose the ${what}.`)
  const d = pastDay(v, what)
  if (d < start) throw new Error(`The ${what} can't be before the start (${fmtDay(start)}).`)
  return d
}

function medicineKind(v: unknown): MedicineKind {
  if (v !== 'medicine' && v !== 'supplement') throw new Error('Choose medicine or supplement.')
  return v
}

function eventKind(v: unknown): TimelineEventKind {
  if (v !== 'symptom' && v !== 'illness' && v !== 'note') throw new Error('Choose symptom, illness or note.')
  return v
}

function obj(v: unknown): Record<string, unknown> {
  if (!v || typeof v !== 'object') throw new Error('Nothing to save.')
  return v as Record<string, unknown>
}

function profileExists(store: Store, profileId: string): void {
  if (!store.getProfile(profileId)) throw new Error('That profile does not exist.')
}

function medicineOf(store: Store, id: unknown): Medicine & { profileId: string } {
  const m = typeof id === 'string' ? store.getMedicine(id) : null
  if (!m) throw new Error('That medicine is no longer on your timeline.')
  return m
}

// ---------- medicines ----------

export function addMedicine(store: Store, profileId: string, input: unknown): TimelineView {
  profileExists(store, profileId)
  const i = obj(input) as Partial<MedicineInput>
  const kind = medicineKind(i.kind)
  const name = text(i.name, 'name', 120, true)
  const dose = text(i.dose, 'dose', 60, true)
  const frequency = text(i.frequency, 'how often', 60, false)
  const startsOn = pastDay(i.startsOn, 'start date')
  const endsOn = endDay(i.endsOn, startsOn, 'stop date')
  store.addMedicine(profileId, { kind, name, note: text(i.note, 'note', 1000, false) }, { dose, frequency, startsOn, endsOn })
  return changed(store, profileId)
}

export function updateMedicine(store: Store, id: unknown, input: unknown): TimelineView {
  const m = medicineOf(store, id)
  const i = obj(input)
  store.updateMedicine(m.id, { kind: medicineKind(i.kind), name: text(i.name, 'name', 120, true), note: text(i.note, 'note', 1000, false) })
  return changed(store, m.profileId)
}

export function changeDose(store: Store, medicineId: unknown, input: unknown): TimelineView {
  const m = medicineOf(store, medicineId)
  const i = obj(input)
  const last = m.spans[m.spans.length - 1]
  if (!m.current) throw new Error(`${m.name} is marked as stopped. To record taking it again, add it as a new entry.`)
  const dose = text(i.dose, 'new dose', 60, true)
  const frequency = text(i.frequency, 'how often', 60, false)
  const on = pastDay(i.on, 'date of the change')
  if (on <= last.startsOn) throw new Error(`The change must come after the current dose started (${fmtDay(last.startsOn)}).`)
  if (dose === last.dose && frequency === last.frequency) throw new Error(`${m.name} is already recorded at ${doseText(dose, frequency)}.`)
  store.transaction(() => {
    store.updateSpan(last.id, { dose: last.dose, frequency: last.frequency, startsOn: last.startsOn, endsOn: addDays(on, -1) })
    store.addSpan(m.id, { dose, frequency, startsOn: on, endsOn: null })
  })
  return changed(store, m.profileId)
}

export function stopMedicine(store: Store, medicineId: unknown, on: unknown): TimelineView {
  const m = medicineOf(store, medicineId)
  if (!m.current) throw new Error(`${m.name} is already marked as stopped.`)
  const last = m.spans[m.spans.length - 1]
  const day = pastDay(on, 'last day taken')
  if (day < last.startsOn) throw new Error(`The last day taken can't be before the current dose started (${fmtDay(last.startsOn)}).`)
  store.updateSpan(last.id, { dose: last.dose, frequency: last.frequency, startsOn: last.startsOn, endsOn: day })
  return changed(store, m.profileId)
}

export function updateSpan(store: Store, spanId: unknown, input: unknown): TimelineView {
  const medicineId = typeof spanId === 'string' ? store.spanMedicineId(spanId) : null
  const m = medicineOf(store, medicineId)
  const idx = m.spans.findIndex((s) => s.id === spanId)
  const i = obj(input)
  const dose = text(i.dose, 'dose', 60, true)
  const frequency = text(i.frequency, 'how often', 60, false)
  const startsOn = pastDay(i.startsOn, 'start date')
  if (!('endsOn' in i)) throw new Error('Say whether this dose has ended.')
  const endsOn = endDay(i.endsOn, startsOn, 'end date')
  const prev = idx > 0 ? m.spans[idx - 1] : null
  const next = idx < m.spans.length - 1 ? m.spans[idx + 1] : null
  if (prev && prev.endsOn && startsOn <= prev.endsOn) throw new Error(`This dose must start after the one before it ended (${fmtDay(prev.endsOn)}).`)
  if (next && endsOn === null) throw new Error(`This dose needs an end date: the next dose starts on ${fmtDay(next.startsOn)}.`)
  if (next && endsOn !== null && endsOn >= next.startsOn) throw new Error(`This dose must end before the next one starts (${fmtDay(next.startsOn)}).`)
  store.updateSpan(spanId as string, { dose, frequency, startsOn, endsOn })
  return changed(store, m.profileId)
}

export function removeLastSpan(store: Store, medicineId: unknown): TimelineView {
  const m = medicineOf(store, medicineId)
  if (m.spans.length < 2) throw new Error(`${m.name} has only one dose recorded. Remove the medicine instead.`)
  const last = m.spans[m.spans.length - 1]
  const prev = m.spans[m.spans.length - 2]
  // Undoing a dose change gives the earlier dose its end back. After a gap (a stop, then a restart), the earlier
  // span already ended on its own day and keeps it: only the restart goes.
  const contiguous = prev.endsOn !== null && addDays(prev.endsOn, 1) === last.startsOn
  store.transaction(() => {
    store.deleteSpan(last.id)
    if (contiguous) store.updateSpan(prev.id, { dose: prev.dose, frequency: prev.frequency, startsOn: prev.startsOn, endsOn: last.endsOn })
  })
  return changed(store, m.profileId)
}

export function removeMedicine(store: Store, id: unknown): TimelineView {
  const m = medicineOf(store, id)
  store.deleteMedicine(m.id)
  return changed(store, m.profileId)
}

// ---------- measurements ----------

function measurementFrom(input: unknown): Omit<Measurement, 'id'> {
  const i = obj(input) as Partial<MeasurementInput>
  if (!isMeasurementKind(i.kind)) throw new Error('Choose what you measured.')
  const check = checkMeasurement(i.kind, typeof i.value === 'string' ? i.value : null, typeof i.value2 === 'string' ? i.value2 : null)
  if (!check.ok) throw new Error(check.message)
  return {
    kind: i.kind,
    value: check.value,
    value2: check.value2,
    unit: MEASUREMENTS[i.kind].unit,
    measuredOn: pastDay(i.measuredOn, 'date'),
    note: text(i.note, 'note', 1000, false)
  }
}

export function addMeasurement(store: Store, profileId: string, input: unknown): TimelineView {
  profileExists(store, profileId)
  store.addMeasurement(profileId, measurementFrom(input))
  return changed(store, profileId)
}

function measurementProfile(store: Store, id: unknown): string {
  const p = typeof id === 'string' ? store.measurementProfile(id) : null
  if (!p) throw new Error('That measurement is no longer on your timeline.')
  return p
}

export function updateMeasurement(store: Store, id: unknown, input: unknown): TimelineView {
  const p = measurementProfile(store, id)
  store.updateMeasurement(id as string, measurementFrom(input))
  return changed(store, p)
}

export function removeMeasurement(store: Store, id: unknown): TimelineView {
  const p = measurementProfile(store, id)
  store.deleteMeasurement(id as string)
  return changed(store, p)
}

// ---------- symptoms, illnesses and notes ----------

function eventFrom(input: unknown): Omit<import('../../shared/types').TimelineEvent, 'id'> {
  const i = obj(input) as Partial<TimelineEventInput>
  const kind = eventKind(i.kind)
  const note = kind === 'note'
  const title = text(i.title, note ? 'name of who wrote the note' : kind === 'symptom' ? 'symptom' : 'illness', 120, true)
  const startsOn = pastDay(i.startsOn, note ? 'date' : 'start date')
  const endsOn = note ? null : endDay(i.endsOn, startsOn, 'end date')
  const details = note ? text(i.details, 'note', 2000, true) : text(i.details, 'details', 2000, false)
  return { kind, title, startsOn, endsOn, details }
}

export function addEvent(store: Store, profileId: string, input: unknown): TimelineView {
  profileExists(store, profileId)
  const e = eventFrom(input)
  store.addTimelineEvent({ profileId, kind: e.kind, title: e.title, startsAt: e.startsOn, endsAt: e.endsOn, details: e.details })
  return changed(store, profileId)
}

function eventProfile(store: Store, id: unknown): string {
  const p = typeof id === 'string' ? store.timelineEventProfile(id) : null
  if (!p) throw new Error('That entry is no longer on your timeline.')
  return p
}

export function updateEvent(store: Store, id: unknown, input: unknown): TimelineView {
  const p = eventProfile(store, id)
  store.updateTimelineEvent(id as string, eventFrom(input))
  return changed(store, p)
}

export function removeEvent(store: Store, id: unknown): TimelineView {
  const p = eventProfile(store, id)
  store.deleteTimelineEvent(id as string)
  return changed(store, p)
}
