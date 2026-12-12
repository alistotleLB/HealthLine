// One typed measurement over time (Stage 6, N-024): weight, blood pressure, pulse or temperature.
// A plain line chart in the trend-chart style (true time spacing, value labels, no animation) and the exact values
// newest first under it. These have no lab range: no reference band, and no value is ever coloured as a warning.
// Blood pressure draws two lines, top (systolic) solid with round points and bottom (diastolic) dashed with square
// points, each named in words at its end, so colour is never the only difference.
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { ArrowLeft, Plus, RefreshCw } from 'lucide-react'
import { chartScale } from '../../../core/chart'
import { MEASUREMENTS, measurementText } from '../../../core/measurements'
import type { Measurement, MeasurementKind, Profile } from '../../../shared/types'
import { getApi } from '../api'
import { errorText } from '../lib/errors'
import { fmtDate, fmtNum, isoParts, isoTime, monthShort } from '../lib/format'
import '../styles/measurement.css'

const H = 280
const M = { top: 30, right: 28, bottom: 46, left: 48 }
const M_PAIR_RIGHT = 132 // room for "Top (systolic)" / "Bottom (diastolic)" after the last point

function tickText(v: number, step: number): string {
  let dec = 0
  while (dec < 4 && Math.abs(step * 10 ** dec - Math.round(step * 10 ** dec)) > 1e-9) dec++
  return v.toFixed(dec).replace('-', '−')
}

/** A value as stored, with no more decimals than the kind allows. */
function valueText(kind: MeasurementKind, v: number): string {
  return fmtNum(Number(v.toFixed(MEASUREMENTS[kind].decimals)))
}

/** Oldest first by date; same-day values keep their stored order. */
export function measurementsOfKind(all: Measurement[], kind: MeasurementKind): Measurement[] {
  return all
    .map((m, i) => ({ m, i }))
    .filter(({ m }) => m.kind === kind && Number.isFinite(m.value))
    .sort((a, b) => isoTime(a.m.measuredOn) - isoTime(b.m.measuredOn) || a.i - b.i)
    .map(({ m }) => m)
}

/** The chart's accessible name in words. */
export function measurementChartLabel(kind: MeasurementKind, list: Measurement[]): string {
  const d = MEASUREMENTS[kind]
  if (!list.length) return `${d.label}: nothing recorded yet.`
  const latest = list[list.length - 1]
  const what = d.pair ? `${d.label} over time, top (systolic) and bottom (diastolic) numbers in ${d.unit}` : `${d.label} over time, in ${d.unit}`
  if (list.length === 1) return `${what}: one value, ${measurementText(latest)} on ${fmtDate(latest.measuredOn)}.`
  return `${what}: ${list.length} values from ${fmtDate(list[0].measuredOn)} to ${fmtDate(latest.measuredOn)}, latest ${measurementText(latest)}.`
}

function MeasurementChart({ kind, list }: { kind: MeasurementKind; list: Measurement[] }) {
  const box = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(720)
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const update = (): void => setWidth(Math.max(300, Math.floor(el.getBoundingClientRect().width)))
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const d = MEASUREMENTS[kind]
  const pair = d.pair && list.some((m) => m.value2 !== null)
  const right = pair ? M_PAIR_RIGHT : M.right
  const values = list.flatMap((m) => (pair && m.value2 !== null ? [m.value, m.value2] : [m.value]))
  const { y0, y1, step, ticks } = chartScale(values)
  const iw = width - M.left - right
  const ih = H - M.top - M.bottom
  const times = list.map((m) => isoTime(m.measuredOn))
  const t0 = Math.min(...times)
  const t1 = Math.max(...times)
  const px = (t: number): number => (t1 === t0 ? M.left + iw / 2 : M.left + ((t - t0) / (t1 - t0)) * iw)
  const py = (v: number): number => M.top + (1 - (v - y0) / (y1 - y0)) * ih
  const xs = times.map(px)

  const pathOf = (get: (m: Measurement) => number | null): string =>
    list
      .map((m, i) => ({ v: get(m), x: xs[i] }))
      .filter((p): p is { v: number; x: number } => p.v !== null)
      .map((p, k) => `${k ? 'L' : 'M'}${p.x.toFixed(1)} ${py(p.v).toFixed(1)}`)
      .join(' ')
  const topLine = pathOf((m) => m.value)
  const bottomLine = pair ? pathOf((m) => m.value2) : ''

  const dateShown = new Set<number>()
  let lastX = -Infinity
  xs.forEach((xv, i) => {
    if (xv - lastX >= 64) {
      dateShown.add(i)
      lastX = xv
    }
  })
  const last = list.length - 1
  if (!dateShown.has(last)) {
    const kept = Math.max(...dateShown)
    if (xs[last] - xs[kept] < 64) dateShown.delete(kept)
    dateShown.add(last)
  }
  const labelAll = list.length <= 14
  const lastM = list[last]

  return (
    <div ref={box} className="trend-box">
      <svg className="trend measure-chart" width={width} height={H} role="img" aria-label={measurementChartLabel(kind, list)}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={M.left} x2={M.left + iw} y1={py(t)} y2={py(t)} stroke="var(--rule)" strokeWidth={1} />
            <text x={M.left - 8} y={py(t)} dy="0.35em" textAnchor="end" className="trend-tick">
              {tickText(t, step)}
            </text>
          </g>
        ))}
        <line x1={M.left} x2={M.left} y1={M.top} y2={M.top + ih} stroke="var(--rule-strong)" strokeWidth={1} />
        {list.length > 1 && <path d={topLine} fill="none" stroke={pair ? 'var(--ink)' : 'var(--signal-edge)'} strokeWidth={2.5} strokeLinejoin="round" strokeLinecap="round" />}
        {list.length > 1 && bottomLine && <path d={bottomLine} fill="none" stroke="var(--muted)" strokeWidth={2} strokeDasharray="6 4" strokeLinejoin="round" strokeLinecap="round" />}
        {list.map((m, i) => {
          const x = xs[i]
          const yTop = py(m.value)
          const isLast = i === last
          const showLabel = labelAll || isLast
          return (
            <g key={m.id} aria-hidden="true">
              {showLabel && (
                <text x={x} y={yTop - 12} textAnchor="middle" className={isLast ? 'trend-label trend-label-last' : 'trend-label'}>
                  {valueText(kind, m.value)}
                </text>
              )}
              <circle cx={x} cy={yTop} r={4.5} fill="var(--panel)" stroke={pair ? 'var(--ink)' : 'var(--signal-ink)'} strokeWidth={2} />
              {pair && m.value2 !== null && (
                <>
                  <rect x={x - 4} y={py(m.value2) - 4} width={8} height={8} fill="var(--panel)" stroke="var(--muted)" strokeWidth={2} />
                  {showLabel && (
                    <text x={x} y={py(m.value2) + 20} textAnchor="middle" className="trend-label">
                      {valueText(kind, m.value2)}
                    </text>
                  )}
                </>
              )}
              {dateShown.has(i) && (
                <text x={Math.min(Math.max(x, 28), width - 28)} y={M.top + ih + 18} textAnchor="middle" className="trend-date">
                  <tspan x={Math.min(Math.max(x, 28), width - 28)}>{`${isoParts(m.measuredOn).d} ${monthShort(m.measuredOn)}`}</tspan>
                  <tspan x={Math.min(Math.max(x, 28), width - 28)} dy="1.25em">
                    {isoParts(m.measuredOn).y}
                  </tspan>
                </text>
              )}
            </g>
          )
        })}
        {pair && lastM && (
          <g aria-hidden="true">
            <text x={xs[last] + 12} y={py(lastM.value)} dy="0.35em" className="measure-series">
              Top (systolic)
            </text>
            {lastM.value2 !== null && (
              <text x={xs[last] + 12} y={py(lastM.value2)} dy="0.35em" className="measure-series measure-series-bottom">
                Bottom (diastolic)
              </text>
            )}
          </g>
        )}
      </svg>
    </div>
  )
}

export function MeasurementScreen({
  profile,
  kind,
  onBack,
  onAdd,
  onOpenEntry,
  reloadKey
}: {
  profile: Profile | null
  kind: MeasurementKind
  onBack: () => void
  onAdd: (kind: MeasurementKind) => void
  onOpenEntry: (measurementId: string) => void
  reloadKey: number
}) {
  const d = MEASUREMENTS[kind]
  const [list, setList] = useState<Measurement[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '')

  const load = useCallback(async () => {
    if (!profile) return
    setError(null)
    try {
      const api = await getApi()
      const view = await api.timeline.get(profile.id)
      setList(measurementsOfKind(view.measurements, kind))
    } catch (e) {
      setError(errorText(e))
    }
  }, [profile, kind])

  useEffect(() => {
    void load()
  }, [load, reloadKey])

  useEffect(() => {
    if (list) heading.current?.focus()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [list === null])

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && !document.querySelector('dialog[open]')) onBack()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onBack])

  const back = (
    <button type="button" className="btn btn-secondary" onClick={onBack}>
      <ArrowLeft aria-hidden="true" size={18} />
      Back to timeline
    </button>
  )
  const add = (
    <button type="button" className="btn btn-primary" onClick={() => onAdd(kind)}>
      <Plus aria-hidden="true" size={18} />
      Add measurement
    </button>
  )

  if (!profile || error)
    return (
      <div className="page-narrow">
        <div className="panel placeholder error-panel" role="alert">
          <h1 className="page-title">Couldn't load your measurements.</h1>
          <p className="caption error-detail">{error ?? 'No profile is open.'}</p>
          <div className="empty-actions">
            {profile && (
              <button type="button" className="btn btn-primary" onClick={() => void load()}>
                <RefreshCw aria-hidden="true" size={18} />
                Retry
              </button>
            )}
            {back}
          </div>
        </div>
      </div>
    )
  if (!list)
    return (
      <div className="measure-page" aria-busy="true">
        <p className="status-line" role="status">
          Loading your measurements…
        </p>
      </div>
    )

  const newestFirst = [...list].reverse()

  return (
    <div className="measure-page">
      <div className="measure-head">
        {back}
        <h1 className="page-title measure-title" tabIndex={-1} ref={heading}>
          {d.label} <span className="measure-unit">{d.unit}</span>
        </h1>
        {list.length > 0 && add}
      </div>

      {list.length === 0 ? (
        <div className="panel placeholder">
          <p className="empty-lead">No {d.label.toLowerCase()} recorded yet. Add one to start its chart.</p>
          {add}
        </div>
      ) : (
        <>
          <div className="panel measure-chart-panel">
            <MeasurementChart kind={kind} list={list} />
            {list.length === 1 && <p className="caption measure-note">Add another to see a trend.</p>}
            {d.pair && list.length > 0 && (
              <p className="caption measure-note">The solid line with round points is the top number (systolic); the dashed line with square points is the bottom number (diastolic).</p>
            )}
          </div>

          <div className="panel table-panel">
            <div className="table-scroll">
              <table className="results measure-table" aria-label={`Every ${d.label.toLowerCase()} value, newest first`} aria-describedby={`${uid}-hint`}>
                <thead>
                  <tr>
                    <th scope="col">Date</th>
                    <th scope="col" className="num">
                      Value
                    </th>
                    <th scope="col">Note</th>
                  </tr>
                </thead>
                <tbody>
                  {newestFirst.map((m) => (
                    <tr
                      key={m.id}
                      className="row"
                      tabIndex={0}
                      data-measurement-id={m.id}
                      onClick={() => onOpenEntry(m.id)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault()
                          onOpenEntry(m.id)
                        } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                          const next = (e.key === 'ArrowDown' ? e.currentTarget.nextElementSibling : e.currentTarget.previousElementSibling) as HTMLElement | null
                          if (next) {
                            e.preventDefault()
                            next.focus()
                          }
                        }
                      }}
                    >
                      <th scope="row" className="measure-date">
                        {fmtDate(m.measuredOn)}
                      </th>
                      <td className="num tnum measure-value">{measurementText(m)}</td>
                      <td className="measure-note-cell">{m.note ?? <span className="muted">—</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p id={`${uid}-hint`} className="caption measure-hint">
              Select a row to change or remove that value.
            </p>
          </div>
        </>
      )}
    </div>
  )
}
