// Timeline, direction B "Lanes" (Ali 2026-12-12, docs/mockups/stage6-timeline-b.png).
// Top: the years as a time axis with one lane each for medicines, lab reports, a typed measurement, and symptoms and
// illnesses; a yellow cursor marks the selected entry's day. Bottom: the dated list, newest first, scrolling in its own
// box so the lanes stay in view. Selecting anywhere (a lane mark, the lane background, a list row, or Left/Right on the
// lanes and Up/Down on the list) moves the cursor and the list selection together, at once.
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent as ReactMouseEvent } from 'react'
import { Activity, FileText, FlaskConical, Paperclip, Pill, Plus, RefreshCw, Search, Stethoscope, Thermometer, X, type LucideIcon } from 'lucide-react'
import type { MeasurementKind, Profile, TimelineEntry, TimelineEntryKind, TimelineView } from '../../../shared/types'
import { daysBetween, fmtDay } from '../../../core/days'
import { MEASUREMENTS } from '../../../core/measurements'
import { getApi } from '../api'
import { AddEntryDialog, EntryDialog } from '../components/TimelineDialogs'
import { errorText } from '../lib/errors'
import { MeasurementScreen } from './MeasurementScreen'
import { plural } from '../lib/format'
import '../styles/timeline.css'

type Load = { kind: 'loading' } | { kind: 'failed'; message: string } | { kind: 'ready'; view: TimelineView }

export type KindFilter = 'all' | 'lab_report' | 'medicines' | 'measurement' | 'illnesses' | 'note' | 'document'

export const FILTERS: { key: KindFilter; label: string }[] = [
  { key: 'all', label: 'All kinds' },
  { key: 'lab_report', label: 'Lab reports' },
  { key: 'medicines', label: 'Medicines and supplements' },
  { key: 'measurement', label: 'Measurements' },
  { key: 'illnesses', label: 'Symptoms and illnesses' },
  { key: 'note', label: "Doctor's notes" },
  { key: 'document', label: 'Documents' }
]

export const KIND_LABEL: Record<TimelineEntryKind, string> = {
  lab_report: 'Lab report',
  medicine: 'Medicine',
  supplement: 'Supplement',
  measurement: 'Measurement',
  symptom: 'Symptom',
  illness: 'Illness',
  note: "Doctor's note",
  document: 'Document'
}

const KIND_ICON: Record<TimelineEntryKind, LucideIcon> = {
  lab_report: FlaskConical,
  medicine: Pill,
  supplement: Pill,
  measurement: Activity,
  symptom: Stethoscope,
  illness: Thermometer,
  note: FileText,
  document: Paperclip
}

export function matchesFilter(e: TimelineEntry, f: KindFilter): boolean {
  if (f === 'all') return true
  if (f === 'medicines') return e.kind === 'medicine' || e.kind === 'supplement'
  if (f === 'illnesses') return e.kind === 'symptom' || e.kind === 'illness'
  return e.kind === f
}

export function matchesSearch(e: TimelineEntry, q: string): boolean {
  const s = q.trim().toLowerCase()
  if (!s) return true
  return [e.title, e.detail ?? '', e.alarm ?? '', KIND_LABEL[e.kind], fmtDay(e.date)].some((t) => t.toLowerCase().includes(s))
}

/** The entry nearest to a day (ties: the newer one). */
export function nearestEntry(entries: TimelineEntry[], day: string): TimelineEntry | null {
  let best: TimelineEntry | null = null
  let bestD = Infinity
  for (const e of entries) {
    const d = Math.abs(daysBetween(e.date, day))
    if (d < bestD || (d === bestD && best && e.date > best.date)) {
      best = e
      bestD = d
    }
  }
  return best
}

/** Which measurement the lane draws: weight if recorded, else the kind with the most values. */
export function laneMeasurementKinds(view: TimelineView): MeasurementKind[] {
  const counts = new Map<MeasurementKind, number>()
  for (const m of view.measurements) counts.set(m.kind, (counts.get(m.kind) ?? 0) + 1)
  return [...counts.keys()].sort((a, b) => (a === 'weight' ? -1 : b === 'weight' ? 1 : (counts.get(b) ?? 0) - (counts.get(a) ?? 0)))
}

/** False once the item an entry points at has been removed. */
export function stillThere(ref: TimelineEntry['ref'], v: TimelineView): boolean {
  if (ref.type === 'report') return v.reports.some((r) => r.reportId === ref.reportId)
  if (ref.type === 'medicine') return v.medicines.some((m) => m.id === ref.medicineId)
  if (ref.type === 'measurement') return v.measurements.some((m) => m.id === ref.measurementId)
  if (ref.type === 'document') return v.documents.some((d) => d.id === ref.documentId)
  return v.events.some((e) => e.id === ref.eventId)
}

function actionWords(e: TimelineEntry): string {
  if (e.ref.type === 'report') return 'Open report'
  if (e.ref.type === 'measurement') return 'See chart'
  if (e.ref.type === 'document') return 'Open document'
  return 'View details'
}

// ---------- lanes ----------

const AXIS_H = 52
const PAD_X = 16
const BAR_H = 20
const BAR_GAP = 6

interface LaneGeom {
  key: 'medicines' | 'reports' | 'measurement' | 'illnesses' | 'documents'
  label: string
  Icon: LucideIcon
  top: number
  height: number
}

function useWidth(ref: React.RefObject<HTMLElement | null>): number {
  const [w, setW] = useState(900)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(() => setW(el.clientWidth))
    ro.observe(el)
    setW(el.clientWidth)
    return () => ro.disconnect()
  }, [ref])
  return w
}

function dayNumber(day: string): number {
  return Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10))) / 86_400_000
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

function Lanes({
  view,
  laneKind,
  onLaneKind,
  selected,
  filter,
  onSelect,
  onDay,
  onStep
}: {
  view: TimelineView
  laneKind: MeasurementKind | null
  onLaneKind: (k: MeasurementKind) => void
  selected: TimelineEntry | null
  filter: KindFilter
  onSelect: (key: string) => void
  onDay: (day: string) => void
  onStep: (by: -1 | 1 | 'first' | 'last') => void
}) {
  const box = useRef<HTMLDivElement>(null)
  const width = Math.max(320, useWidth(box))
  const range = view.range!
  const d0 = dayNumber(range.from)
  const d1 = dayNumber(range.to) + 1
  const plotW = width - PAD_X * 2
  const x = (day: string): number => PAD_X + ((dayNumber(day) - d0) / (d1 - d0)) * plotW
  const xEnd = (day: string): number => PAD_X + ((dayNumber(day) + 1 - d0) / (d1 - d0)) * plotW
  const dayAt = (px: number): string => {
    const n = Math.floor(d0 + ((px - PAD_X) / plotW) * (d1 - d0))
    const t = new Date(Math.min(Math.max(n, d0), d1 - 1) * 86_400_000)
    return t.toISOString().slice(0, 10)
  }

  const meds = view.medicines
  const illnesses = view.events.filter((e) => e.kind !== 'note')
  // Lanes: illnesses stack into rows only when they overlap.
  const illRows: number[] = []
  const rowEnds: number[] = []
  for (const e of illnesses) {
    const a = x(e.startsOn)
    const b = Math.max(xEnd(e.endsOn ?? view.today), a + 10)
    let r = rowEnds.findIndex((end) => end + 6 < a)
    if (r < 0) {
      r = rowEnds.length
      rowEnds.push(b)
    } else rowEnds[r] = b
    illRows.push(r)
  }
  const lanes: LaneGeom[] = []
  let top = AXIS_H
  const add = (key: LaneGeom['key'], label: string, Icon: LucideIcon, h: number): void => {
    lanes.push({ key, label, Icon, top, height: h })
    top += h
  }
  add('medicines', 'Medicines', Pill, Math.max(1, meds.length) * (BAR_H + BAR_GAP) + 22)
  add('reports', 'Lab reports', FlaskConical, 64)
  add('measurement', 'Measurements', Activity, 76)
  add('illnesses', 'Symptoms and illnesses', Stethoscope, Math.max(1, rowEnds.length) * (BAR_H + BAR_GAP) + 22)
  if (view.documents.length) add('documents', 'Documents', Paperclip, 44)
  const height = top + 4
  const laneOf = (k: LaneGeom['key']): LaneGeom => lanes.find((l) => l.key === k)!
  const dim = (k: LaneGeom['key']): boolean =>
    filter !== 'all' &&
    !((k === 'medicines' && filter === 'medicines') || (k === 'reports' && filter === 'lab_report') || (k === 'measurement' && filter === 'measurement') || (k === 'illnesses' && filter === 'illnesses') || (k === 'documents' && filter === 'document'))

  // Axis ticks: years always; months every 1, 3 or 6 depending on room.
  const months: { day: string; label: string; year: boolean }[] = []
  {
    let y = Number(range.from.slice(0, 4))
    let m = Number(range.from.slice(5, 7))
    const spanMonths = Math.max(1, Math.round((d1 - d0) / 30.44))
    const perTick = plotW / spanMonths
    const step = perTick > 46 ? 1 : perTick > 16 ? 3 : 6
    while (`${y}-${String(m).padStart(2, '0')}-01` <= range.to) {
      const day = `${y}-${String(m).padStart(2, '0')}-01`
      if ((m - 1) % step === 0 || m === 1) months.push({ day, label: MONTHS[m - 1], year: m === 1 || months.length === 0 })
      m++
      if (m > 12) {
        m = 1
        y++
      }
    }
  }

  // Report date labels: placed left to right, skipped when they would overlap the previous one.
  let lastLabelEnd = -Infinity
  const reportLabels = view.reports.map((r) => {
    const cx = x(r.date) + (xEnd(r.date) - x(r.date)) / 2
    const w = 80
    const show = cx - w / 2 > lastLabelEnd + 4
    if (show) lastLabelEnd = cx + w / 2
    return show
  })

  // Measurement line for the chosen kind.
  const series = laneKind ? view.measurements.filter((m) => m.kind === laneKind) : []
  const mLane = laneOf('measurement')
  const vals = series.map((m) => m.value)
  const lo = Math.min(...vals)
  const hi = Math.max(...vals)
  const pad = hi === lo ? 1 : (hi - lo) * 0.25
  const my = (v: number): number => mLane.top + 22 + (1 - (v - (lo - pad)) / (hi - lo + 2 * pad)) * (mLane.height - 36)

  const cursorX = selected ? x(selected.date) + (xEnd(selected.date) - x(selected.date)) / 2 : null
  const isSel = (key: string): boolean => selected?.key === key

  const onBackground = (e: ReactMouseEvent<SVGRectElement>): void => {
    const svg = e.currentTarget.ownerSVGElement!
    const r = svg.getBoundingClientRect()
    onDay(dayAt(((e.clientX - r.left) / r.width) * width))
  }

  const onKey = (e: KeyboardEvent<HTMLDivElement>): void => {
    const map: Record<string, -1 | 1 | 'first' | 'last'> = { ArrowLeft: 1, ArrowRight: -1, Home: 'last', End: 'first' }
    const by = map[e.key]
    if (by === undefined) return
    e.preventDefault()
    onStep(by)
  }

  const kinds = laneMeasurementKinds(view)
  const medEntryKey = (spanId: string, i: number): string => `med:${spanId}:${i === 0 ? 'start' : 'dose'}`
  const flagW = 108

  return (
    <div className="tl-lanes-wrap">
      <div className="tl-lane-labels" style={{ height }} aria-hidden="true">
        <div className="tl-lane-label tl-kind-head" style={{ top: 0, height: AXIS_H }}>
          Kind
        </div>
        {lanes.map((l) => (
          <div key={l.key} className={`tl-lane-label${dim(l.key) ? ' is-dim' : ''}`} style={{ top: l.top, height: l.height }}>
            <l.Icon size={20} strokeWidth={1.75} />
            <span>{l.label}</span>
          </div>
        ))}
      </div>
      <div
        className="tl-plot"
        ref={box}
        tabIndex={0}
        role="group"
        aria-label={`Timeline lanes from ${fmtDay(range.from)} to ${fmtDay(range.to)}. ${selected ? `Selected: ${KIND_LABEL[selected.kind]}, ${selected.title}, ${fmtDay(selected.date)}.` : ''} Left and right arrows move to the previous or next entry.`}
        onKeyDown={onKey}
      >
        <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} className="tl-svg" aria-hidden="true">
          {/* background: click anywhere to jump to the nearest entry */}
          <rect x={0} y={0} width={width} height={height} className="tl-hit" onClick={onBackground} />
          {/* axis */}
          {months.map((m) => (
            <g key={m.day} className="tl-tick">
              <line x1={x(m.day)} x2={x(m.day)} y1={m.year ? 6 : AXIS_H - 14} y2={height} className={m.year ? 'tl-year-rule' : 'tl-month-rule'} />
              {m.year && (
                <text x={x(m.day) + 6} y={20} className="tl-year">
                  {m.day.slice(0, 4)}
                </text>
              )}
              <text x={x(m.day) + 6} y={AXIS_H - 12} className="tl-month">
                {m.label}
              </text>
            </g>
          ))}
          {lanes.map((l) => (
            <line key={l.key} x1={0} x2={width} y1={l.top} y2={l.top} className="tl-lane-rule" />
          ))}

          {/* medicines */}
          <g className={dim('medicines') ? 'is-dim' : undefined}>
            {meds.length === 0 && (
              <text x={PAD_X} y={laneOf('medicines').top + 30} className="tl-none">
                None recorded
              </text>
            )}
            {meds.map((m, row) => {
              const y = laneOf('medicines').top + 12 + row * (BAR_H + BAR_GAP)
              const charW = 7.4
              const first = x(m.spans[0].startsOn)
              const lastEnd = Math.max(xEnd(m.spans[m.spans.length - 1].endsOn ?? view.today), first + 6)
              const spanLabel = (s: (typeof m.spans)[number]): string => `${s.dose}${s.frequency ? ' ' + s.frequency : ''}`
              // Inside each bar: name and dose on the first, dose on later ones, when they fit. The name always shows:
              // inside the first bar, else after the medicine's last day, else before its first day.
              const inside = m.spans.map((s, i) => {
                const w = Math.max(xEnd(s.endsOn ?? view.today), x(s.startsOn) + 6) - x(s.startsOn)
                const full = i === 0 ? `${m.name} ${spanLabel(s)}` : spanLabel(s)
                if (full.length * charW + 16 < w) return full
                if (i === 0 && m.name.length * charW + 16 < w) return m.name
                return null
              })
              const nameInside = inside[0] !== null
              const outsideText = nameInside ? null : `${m.name} ${spanLabel(m.spans[m.spans.length - 1])}`
              const outsideAfter = outsideText !== null && lastEnd + 8 + outsideText.length * charW < width
              return (
                <g key={m.id} className={`tl-med tl-med-${m.kind}`}>
                  {m.spans.map((s, i) => {
                    const a = x(s.startsOn)
                    const b = Math.max(xEnd(s.endsOn ?? view.today), a + 6)
                    const key = medEntryKey(s.id, i)
                    return (
                      <g key={s.id} className={`tl-bar${isSel(key) || isSel(`med:${s.id}:stop`) ? ' is-selected' : ''}`} onClick={() => onSelect(key)}>
                        <title>{`${m.name} ${spanLabel(s)}: ${fmtDay(s.startsOn)} to ${s.endsOn ? fmtDay(s.endsOn) : 'still taking'}`}</title>
                        <rect x={a} y={y} width={b - a} height={BAR_H} rx={BAR_H / 2} />
                        {i > 0 && <line x1={a} x2={a} y1={y - 3} y2={y + BAR_H + 3} className="tl-step" />}
                        {inside[i] && (
                          <text x={a + 10} y={y + 14.5} className="tl-bar-text">
                            {inside[i]}
                          </text>
                        )}
                      </g>
                    )
                  })}
                  {outsideText && (
                    <text
                      x={outsideAfter ? lastEnd + 6 : first - 6}
                      y={y + 14.5}
                      textAnchor={outsideAfter ? 'start' : 'end'}
                      className="tl-bar-text"
                    >
                      {outsideText}
                    </text>
                  )}
                </g>
              )
            })}
          </g>

          {/* lab reports */}
          <g className={dim('reports') ? 'is-dim' : undefined}>
            {view.reports.length === 0 && (
              <text x={PAD_X} y={laneOf('reports').top + 36} className="tl-none">
                No lab reports yet
              </text>
            )}
            {view.reports.map((r, i) => {
              const l = laneOf('reports')
              const cx = x(r.date) + (xEnd(r.date) - x(r.date)) / 2
              const key = `report:${r.reportId}`
              const out = r.high + r.low > 0
              return (
                <g key={r.reportId} className={`tl-report${out ? ' is-out' : ''}${isSel(key) ? ' is-selected' : ''}`} onClick={() => onSelect(key)}>
                  <title>{`Lab report, ${fmtDay(r.date)}, ${r.labName}: ${plural(r.results, 'result', 'results')}${out ? `, ${[r.high ? `${r.high} high` : '', r.low ? `${r.low} low` : ''].filter(Boolean).join(', ')}` : ''}`}</title>
                  <rect x={cx - 8} y={l.top + 8} width={16} height={34} className="tl-target" />
                  <rect x={cx - 2} y={l.top + 14} width={4} height={18} rx={1} className="tl-tickmark" />
                  {out && (
                    <text x={cx + 5} y={l.top + 22} className="tl-out-mark">
                      {`${r.high ? '▲' : ''}${r.low ? '▼' : ''}`}
                    </text>
                  )}
                  {reportLabels[i] && (
                    <text
                      x={cx + 44 > width ? width - 4 : cx - 44 < 0 ? 4 : cx}
                      y={l.top + 50}
                      textAnchor={cx + 44 > width ? 'end' : cx - 44 < 0 ? 'start' : 'middle'}
                      className="tl-report-date"
                    >
                      {fmtDay(r.date)}
                    </text>
                  )}
                </g>
              )
            })}
          </g>

          {/* documents */}
          {view.documents.length > 0 && (
            <g className={dim('documents') ? 'is-dim' : undefined}>
              {view.documents.map((d) => {
                const l = laneOf('documents')
                const cx = x(d.datedOn) + (xEnd(d.datedOn) - x(d.datedOn)) / 2
                const key = `doc:${d.id}`
                return (
                  <g key={d.id} className={`tl-doc${isSel(key) ? ' is-selected' : ''}`} onClick={() => onSelect(key)}>
                    <title>{`Document, ${fmtDay(d.datedOn)}: ${d.title}`}</title>
                    <rect x={cx - 8} y={l.top + 6} width={16} height={32} className="tl-target" />
                    <path d={`M${cx - 5} ${l.top + 14}h7l3 3v12h-10z`} className="tl-docmark" />
                  </g>
                )
              })}
            </g>
          )}

          {/* measurement line */}
          <g className={dim('measurement') ? 'is-dim' : undefined}>
            {series.length === 0 && (
              <text x={PAD_X} y={mLane.top + 42} className="tl-none">
                None recorded
              </text>
            )}
            {series.length > 1 && (
              <polyline
                points={series.map((m) => `${x(m.measuredOn) + (xEnd(m.measuredOn) - x(m.measuredOn)) / 2},${my(m.value)}`).join(' ')}
                className="tl-mline"
              />
            )}
            {series.map((m, i) => {
              const cx = x(m.measuredOn) + (xEnd(m.measuredOn) - x(m.measuredOn)) / 2
              const key = `measure:${m.id}`
              const text = MEASUREMENTS[m.kind].pair ? `${m.value}/${m.value2}` : String(m.value)
              const edge = i === 0 || i === series.length - 1
              return (
                <g key={m.id} className={`tl-mpoint${isSel(key) ? ' is-selected' : ''}`} onClick={() => onSelect(key)}>
                  <title>{`${MEASUREMENTS[m.kind].label} ${text} ${m.unit}, ${fmtDay(m.measuredOn)}`}</title>
                  <circle cx={cx} cy={my(m.value)} r={10} className="tl-target" />
                  <circle cx={cx} cy={my(m.value)} r={4.5} className="tl-dot" />
                  {(edge || isSel(key)) && (
                    <text x={cx} y={my(m.value) - 9} textAnchor={i === 0 ? 'start' : i === series.length - 1 ? 'end' : 'middle'} className="tl-mlabel">
                      {`${text} ${m.unit}`}
                    </text>
                  )}
                </g>
              )
            })}
          </g>

          {/* symptoms and illnesses */}
          <g className={dim('illnesses') ? 'is-dim' : undefined}>
            {illnesses.length === 0 && (
              <text x={PAD_X} y={laneOf('illnesses').top + 30} className="tl-none">
                None recorded
              </text>
            )}
            {illnesses.map((e, i) => {
              const a = x(e.startsOn)
              const b = Math.max(xEnd(e.endsOn ?? view.today), a + 10)
              const y = laneOf('illnesses').top + 12 + illRows[i] * (BAR_H + BAR_GAP)
              const key = `event:${e.id}`
              const fits = e.title.length * 7.4 + 16 < b - a
              const after = b + 6 + e.title.length * 7.4 < width
              return (
                <g key={e.id} className={`tl-ill tl-ill-${e.kind}${isSel(key) ? ' is-selected' : ''}`} onClick={() => onSelect(key)}>
                  <title>{`${KIND_LABEL[e.kind]}: ${e.title}, ${fmtDay(e.startsOn)}${e.endsOn ? ` to ${fmtDay(e.endsOn)}` : ', ongoing'}`}</title>
                  <rect x={a} y={y} width={b - a} height={BAR_H} rx={BAR_H / 2} />
                  <text x={fits ? (a + b) / 2 : after ? b + 6 : a - 6} y={y + 14.5} textAnchor={fits ? 'middle' : after ? 'start' : 'end'} className="tl-bar-text">
                    {e.title}
                  </text>
                </g>
              )
            })}
          </g>

          {/* the yellow cursor on the selected day */}
          {cursorX !== null && selected && (
            <g className="tl-cursor" pointerEvents="none">
              <line x1={cursorX} x2={cursorX} y1={AXIS_H - 4} y2={height} />
              <rect x={Math.min(Math.max(cursorX - flagW / 2, 0), width - flagW)} y={AXIS_H - 24} width={flagW} height={24} rx={6} />
              <text x={Math.min(Math.max(cursorX, flagW / 2), width - flagW / 2)} y={AXIS_H - 7} textAnchor="middle">
                {fmtDay(selected.date).toUpperCase()}
              </text>
            </g>
          )}
        </svg>
      </div>
        {kinds.length > 1 && laneKind && (
          <label className="tl-mkind" style={{ top: mLane.top + 40 }}>
            <span className="sr-only">Measurement drawn in the lane</span>
            <select className="tl-mkind-select" value={laneKind} onChange={(e) => onLaneKind(e.target.value as MeasurementKind)}>
              {kinds.map((k) => (
                <option key={k} value={k}>
                  {MEASUREMENTS[k].label}, {MEASUREMENTS[k].unit}
                </option>
              ))}
            </select>
          </label>
        )}
        {kinds.length === 1 && laneKind && (
          <span className="tl-mkind tl-mkind-text" style={{ top: mLane.top + 40 }}>
            {MEASUREMENTS[laneKind].label}, {MEASUREMENTS[laneKind].unit}
          </span>
        )}
    </div>
  )
}

// ---------- screen ----------

export function TimelineScreen({
  profile,
  focusKey = null,
  onOpenReport,
  onOpenMeasurement,
  onOpenDocument,
  onImport
}: {
  profile: Profile | null
  /** Opened from Search: this entry is selected, scrolled into view and focused. */
  focusKey?: string | null
  onOpenReport: (reportId: string) => void
  onOpenDocument: (documentId: string) => void
  onOpenMeasurement: (kind: MeasurementKind) => void
  onImport: () => void
}) {
  const [state, setState] = useState<Load>({ kind: 'loading' })
  const [selectedKey, setSelectedKey] = useState<string | null>(focusKey)
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<KindFilter>('all')
  const [laneKind, setLaneKind] = useState<MeasurementKind | null>(null)
  const [adding, setAdding] = useState(false)
  const [open, setOpen] = useState<TimelineEntry['ref'] | null>(null)
  const [flash, setFlash] = useState<string | null>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const listBox = useRef<HTMLDivElement>(null)
  const rowRefs = useRef(new Map<string, HTMLTableRowElement>())
  const focusRow = useRef(focusKey !== null)

  const load = useCallback(async () => {
    if (!profile) return
    setState({ kind: 'loading' })
    try {
      const api = await getApi()
      setState({ kind: 'ready', view: await api.timeline.get(profile.id) })
    } catch (e) {
      setState({ kind: 'failed', message: errorText(e) })
    }
  }, [profile])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    if (state.kind !== 'loading') heading.current?.focus()
  }, [state.kind])

  const view = state.kind === 'ready' ? state.view : null
  const shown = useMemo(() => (view ? view.entries.filter((e) => matchesFilter(e, filter) && matchesSearch(e, query)) : []), [view, filter, query])
  const selected = shown.find((e) => e.key === selectedKey) ?? shown[0] ?? null

  // Opened from Search for an entry that has since gone: say so, and don't pass another entry off as it.
  const checkedFocus = useRef(false)
  useEffect(() => {
    if (!view || !focusKey || checkedFocus.current) return
    checkedFocus.current = true
    if (!view.entries.some((e) => e.key === focusKey)) {
      focusRow.current = false
      setFlash('That entry is no longer on your timeline.')
    }
  }, [view, focusKey])

  useEffect(() => {
    if (!view) return
    const kinds = laneMeasurementKinds(view)
    setLaneKind((k) => (k && kinds.includes(k) ? k : (kinds[0] ?? null)))
  }, [view])

  // Keep the selected row in view inside the list box, without scrolling the page.
  useEffect(() => {
    if (!selected) return
    const row = rowRefs.current.get(selected.key)
    const box = listBox.current
    if (!row || !box) return
    const head = box.querySelector('thead')?.getBoundingClientRect().height ?? 0
    const b = box.getBoundingClientRect()
    const r = row.getBoundingClientRect()
    if (r.top < b.top + head) box.scrollTop -= b.top + head - r.top
    else if (r.bottom > b.bottom) box.scrollTop += r.bottom - b.bottom
    if (focusRow.current) {
      row.focus({ preventScroll: true })
      focusRow.current = false
    }
  }, [selected])

  const changed = (v: TimelineView, message: string): void => {
    setState({ kind: 'ready', view: v })
    setFlash(message)
  }

  const step = (by: -1 | 1 | 'first' | 'last'): void => {
    if (!shown.length) return
    const i = selected ? shown.indexOf(selected) : 0
    const j = by === 'first' ? 0 : by === 'last' ? shown.length - 1 : Math.min(Math.max(i + by, 0), shown.length - 1)
    setSelectedKey(shown[j].key)
  }

  const openEntry = (e: TimelineEntry): void => {
    if (e.ref.type === 'report') onOpenReport(e.ref.reportId)
    else if (e.ref.type === 'measurement') onOpenMeasurement(e.ref.measurementKind)
    else if (e.ref.type === 'document') onOpenDocument(e.ref.documentId)
    else setOpen(e.ref)
  }

  const onListKey = (ev: KeyboardEvent<HTMLTableRowElement>, e: TimelineEntry): void => {
    if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
      ev.preventDefault()
      focusRow.current = true
      step(ev.key === 'ArrowDown' ? 1 : -1)
    } else if (ev.key === 'Enter') {
      ev.preventDefault()
      openEntry(e)
    }
  }

  if (!profile)
    return (
      <div className="page-narrow">
        <div className="panel placeholder">
          <h1 className="page-title" tabIndex={-1} ref={heading}>
            Timeline
          </h1>
          <p>Choose or create a profile first, from the button at the top right.</p>
        </div>
      </div>
    )

  if (state.kind === 'failed')
    return (
      <div className="page-narrow">
        <div className="panel placeholder error-panel" role="alert">
          <h1 className="page-title" tabIndex={-1} ref={heading}>
            Couldn't load your timeline
          </h1>
          <p className="caption error-detail">{state.message}</p>
          <div className="empty-actions">
            <button type="button" className="btn btn-primary" onClick={() => void load()}>
              <RefreshCw aria-hidden="true" size={18} />
              Retry
            </button>
          </div>
        </div>
      </div>
    )

  if (state.kind === 'loading' || !view)
    return (
      <div className="timeline" aria-busy="true">
        <p className="status-line" role="status">
          Loading your timeline…
        </p>
      </div>
    )

  const dialogs = (
    <>
      {adding && (
        <AddEntryDialog
          profileId={profile.id}
          onSaved={(v, message) => {
            setAdding(false)
            changed(v, message)
          }}
          onClose={() => setAdding(false)}
        />
      )}
      {open && (
        <EntryDialog
          entryRef={open}
          view={view}
          onChanged={(v, message) => {
            changed(v, message)
            if (!stillThere(open, v)) setOpen(null)
          }}
          onClose={() => setOpen(null)}
          onOpenReport={(id) => {
            setOpen(null)
            onOpenReport(id)
          }}
          onOpenMeasurement={(k) => {
            setOpen(null)
            onOpenMeasurement(k)
          }}
        />
      )}
    </>
  )

  const addButton = (
    <button type="button" className="btn btn-secondary" onClick={() => setAdding(true)}>
      <Plus aria-hidden="true" size={18} />
      Add entry
    </button>
  )

  if (!view.range)
    return (
      <div className="timeline">
        <h1 className="page-title" tabIndex={-1} ref={heading}>
          Timeline
        </h1>
        <div className="panel empty">
          <div className="empty-body">
            <p className="empty-lead">Nothing on your timeline yet. Add a medicine, symptom or measurement, or import a lab report.</p>
            <div className="empty-actions">
              <button type="button" className="btn btn-primary" onClick={() => setAdding(true)}>
                <Plus aria-hidden="true" size={18} />
                Add entry
              </button>
              <button type="button" className="btn btn-secondary" onClick={onImport}>
                Import reports
              </button>
            </div>
          </div>
        </div>
        {dialogs}
      </div>
    )

  const span = `${fmtDay(view.range.from).replace(/^\d+ /, '')} – ${fmtDay(view.entries[0]?.date ?? view.today).replace(/^\d+ /, '')}`

  return (
    <div className="timeline">
      <div className="panel tl-top">
        <div className="tl-head">
          <div className="tl-title">
            <h1 className="page-title" tabIndex={-1} ref={heading}>
              Timeline
            </h1>
            <p className="caption">{span}</p>
          </div>
          <div className="tl-tools">
            <div className="tl-search">
              <Search className="tl-search-icon" aria-hidden="true" size={18} />
              <input
                className="input"
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search timeline"
                aria-label="Search timeline"
              />
            </div>
            <label className="tl-filter">
              <span>Show</span>
              <span className="select-wrap">
                <select value={filter} onChange={(e) => setFilter(e.target.value as KindFilter)} aria-label="Show kind of entry">
                  {FILTERS.map((f) => (
                    <option key={f.key} value={f.key}>
                      {f.label}
                    </option>
                  ))}
                </select>
              </span>
            </label>
            {addButton}
          </div>
        </div>
        <Lanes
          view={view}
          laneKind={laneKind}
          onLaneKind={setLaneKind}
          selected={selected}
          filter={filter}
          onSelect={(key) => {
            setFilter((f) => {
              const e = view.entries.find((x) => x.key === key)
              return e && !matchesFilter(e, f) ? 'all' : f
            })
            if (query && !shown.some((e) => e.key === key)) setQuery('')
            setSelectedKey(key)
          }}
          onDay={(day) => {
            const e = nearestEntry(shown, day)
            if (e) setSelectedKey(e.key)
          }}
          onStep={step}
        />
      </div>

      <section className="panel tl-list" aria-labelledby="tl-list-title">
        <div className="tl-list-head">
          <h2 id="tl-list-title" className="tl-list-title">
            {selected ? `Entries around ${fmtDay(selected.date)}` : 'Entries'}
          </h2>
          <p className="caption" role="status">
            {flash ?? `${plural(shown.length, 'entry', 'entries')}${filter !== 'all' || query ? ` of ${view.entries.length}` : ''}`}
          </p>
        </div>
        {shown.length === 0 ? (
          <div className="tl-nothing">
            <p>{query ? `Nothing matches “${query}”${filter !== 'all' ? ` in ${FILTERS.find((f) => f.key === filter)!.label.toLowerCase()}` : ''}.` : `No ${FILTERS.find((f) => f.key === filter)!.label.toLowerCase()} yet.`}</p>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => {
                setQuery('')
                setFilter('all')
              }}
            >
              <X aria-hidden="true" size={18} />
              Show everything
            </button>
          </div>
        ) : (
          <div className="tl-scroll" ref={listBox}>
            <table className="tl-table">
              <thead>
                <tr>
                  <th scope="col">Date</th>
                  <th scope="col">Kind</th>
                  <th scope="col">Entry</th>
                  <th scope="col">Details</th>
                  <th scope="col">
                    <span className="sr-only">Open</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {shown.map((e) => {
                  const Icon = KIND_ICON[e.kind]
                  const sel = selected?.key === e.key
                  return (
                    <tr
                      key={e.key}
                      ref={(el) => {
                        if (el) rowRefs.current.set(e.key, el)
                        else rowRefs.current.delete(e.key)
                      }}
                      className={sel ? 'is-selected' : undefined}
                      aria-selected={sel}
                      tabIndex={sel ? 0 : -1}
                      onClick={() => setSelectedKey(e.key)}
                      onDoubleClick={() => openEntry(e)}
                      onKeyDown={(ev) => onListKey(ev, e)}
                      data-kind={e.kind}
                    >
                      <td className="tl-date">{fmtDay(e.date).toUpperCase()}</td>
                      <td className="tl-kind">
                        <Icon aria-hidden="true" size={18} strokeWidth={1.75} className={`tl-icon tl-icon-${e.kind}`} />
                        {KIND_LABEL[e.kind]}
                      </td>
                      <td className="tl-entry">{e.title}</td>
                      <td className="tl-detail">
                        {e.detail}
                        {e.alarm && (
                          <>
                            {e.detail ? ' · ' : ''}
                            {e.alarm.split(', ').map((part, i) => (
                              <span key={part} className="tl-alarm">
                                {i > 0 ? ', ' : ''}
                                <span aria-hidden="true">{part.endsWith('low') ? '▼ ' : '▲ '}</span>
                                {part}
                              </span>
                            ))}
                          </>
                        )}
                        {e.docs.length > 0 && (
                          <span className="tl-docs">
                            {e.docs.map((d) => (
                              <button
                                key={d.id}
                                type="button"
                                className="link-button tl-doc-link"
                                tabIndex={-1}
                                onClick={(ev) => {
                                  ev.stopPropagation()
                                  onOpenDocument(d.id)
                                }}
                              >
                                <Paperclip aria-hidden="true" size={14} />
                                {d.title}
                                <span className="sr-only"> (linked document)</span>
                              </button>
                            ))}
                          </span>
                        )}
                      </td>
                      <td className="tl-open">
                        <button
                          type="button"
                          className="link-button"
                          tabIndex={-1}
                          onClick={(ev) => {
                            ev.stopPropagation()
                            setSelectedKey(e.key)
                            openEntry(e)
                          }}
                        >
                          {actionWords(e)}
                          <span className="sr-only">
                            : {e.title}, {fmtDay(e.date)}
                          </span>
                        </button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
      {dialogs}
    </div>
  )
}

// ---------- one measurement's own chart (N-024), with the same add / edit dialogs ----------

export function MeasurementPage({ profile, kind, onBack }: { profile: Profile | null; kind: MeasurementKind; onBack: () => void }) {
  const [reloadKey, setReloadKey] = useState(0)
  const [adding, setAdding] = useState(false)
  const [open, setOpen] = useState<{ id: string; view: TimelineView } | null>(null)
  const [failed, setFailed] = useState<string | null>(null)

  const openEntry = async (id: string): Promise<void> => {
    if (!profile) return
    try {
      const api = await getApi()
      setFailed(null)
      setOpen({ id, view: await api.timeline.get(profile.id) })
    } catch (e) {
      setFailed(errorText(e))
    }
  }

  return (
    <>
      {failed && (
        <p className="status-line" role="alert">
          Couldn't open that measurement. {failed}
        </p>
      )}
      <MeasurementScreen profile={profile} kind={kind} onBack={onBack} onAdd={() => setAdding(true)} onOpenEntry={(id) => void openEntry(id)} reloadKey={reloadKey} />
      {adding && profile && (
        <AddEntryDialog
          profileId={profile.id}
          initialKind="measurement"
          initialMeasurementKind={kind}
          onSaved={() => {
            setAdding(false)
            setReloadKey((k) => k + 1)
          }}
          onClose={() => setAdding(false)}
        />
      )}
      {open && (
        <EntryDialog
          entryRef={{ type: 'measurement', measurementId: open.id, measurementKind: kind }}
          view={open.view}
          onChanged={(v) => {
            setReloadKey((k) => k + 1)
            setOpen(v.measurements.some((m) => m.id === open.id && m.kind === kind) ? { id: open.id, view: v } : null)
          }}
          onClose={() => setOpen(null)}
          onOpenReport={() => setOpen(null)}
          onOpenMeasurement={() => setOpen(null)}
        />
      )}
    </>
  )
}
