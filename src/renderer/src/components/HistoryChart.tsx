// Test-history chart in the side-column chart language, full width: true time spacing by collection date,
// range zones that step where the lab's range changed (each step drawn for the dates it applied to),
// bounded values as brackets never joined by the line, out-of-range labels with arrow and word.
// Every point is a keyboard stop (roving: Tab reaches the selected point, arrow keys move along the line).
import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { bracketPath, chartScale, lineRuns, trendMarkerKind, trendZoneStops } from '../../../core/chart'
import { concernEdges, type ZoneTone } from '../../../core/concern'
import type { HistoryPointDetail, Measure, RefRange } from '../../../shared/types'
import { fmtDate, fmtValue, isoParts, isoTime, monthShort, statusWords } from '../lib/format'

const CHART_TONE: Record<ZoneTone, string> = { ok: 'var(--chart-ok)', near: 'var(--chart-near)', out: 'var(--chart-out)' }
const H = 300
const M = { top: 34, right: 28, bottom: 46, left: 48 }

type Plotted = HistoryPointDetail & { measure: Measure }

function tickText(v: number, step: number): string {
  const dec = step >= 1 ? 0 : Math.min(4, Math.ceil(-Math.log10(step)))
  return v.toFixed(dec).replace('-', '−')
}

const refKey = (r: RefRange | null): string => (r ? `${r.low}|${r.high}` : 'none')

/** Consecutive runs of points that share one lab range: [first index, last index]. */
export function rangeRuns(refs: (RefRange | null)[]): [number, number][] {
  const runs: [number, number][] = []
  refs.forEach((r, i) => {
    const last = runs[runs.length - 1]
    if (last && refKey(refs[last[1]]) === refKey(r)) last[1] = i
    else runs.push([i, i])
  })
  return runs
}

export function pointLabel(p: Plotted, unit: string): string {
  const out = p.status === 'high' || p.status === 'low'
  return `${fmtValue(p.measure)} ${unit}, ${fmtDate(p.collectedAt)}, ${p.labName}${out ? `, ${statusWords(p.status)}` : ''}`
}

export function HistoryChart({
  points: all,
  unit,
  testName,
  selectedId,
  onSelect,
  onOpen
}: {
  points: HistoryPointDetail[]
  unit: string
  testName: string
  selectedId: string | null
  onSelect: (resultId: string) => void
  onOpen: (resultId: string) => void
}) {
  const box = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(720)
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const refs = useRef(new Map<string, SVGGElement>())

  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const update = (): void => setWidth(Math.max(300, Math.floor(el.getBoundingClientRect().width)))
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const points = all.filter((p): p is Plotted => p.measure !== null && Number.isFinite(p.measure.value))
  if (!points.length) return <p className="muted">No results to chart in this unit.</p>

  const lows = points.map((p) => p.ref?.low).filter((v): v is number => v != null)
  const highs = points.map((p) => p.ref?.high).filter((v): v is number => v != null)
  const { y0, y1, step, ticks } = chartScale(
    points.map((p) => p.measure.value),
    lows.length ? Math.min(...lows) : null,
    highs.length ? Math.max(...highs) : null
  )
  const iw = width - M.left - M.right
  const ih = H - M.top - M.bottom
  const times = points.map((p) => isoTime(p.collectedAt))
  const t0 = Math.min(...times)
  const t1 = Math.max(...times)
  const px = (t: number): number => (t1 === t0 ? M.left + iw / 2 : M.left + ((t - t0) / (t1 - t0)) * iw)
  const py = (v: number): number => M.top + (1 - (v - y0) / (y1 - y0)) * ih
  const xs = times.map(px)

  // Range steps: each run of one range spans from halfway after the previous run to halfway before the next.
  const runs = rangeRuns(points.map((p) => p.ref))
  const segments = runs.map(([a, b], k) => {
    const left = k === 0 ? M.left : (xs[runs[k - 1][1]] + xs[a]) / 2
    const right = k === runs.length - 1 ? M.left + iw : (xs[b] + xs[runs[k + 1][0]]) / 2
    const ref = points[a].ref
    const values = points.slice(a, b + 1).filter((p) => p.measure.comparator === null).map((p) => p.measure.value)
    return { left, right, ref, zones: trendZoneStops(ref, values, y0, y1), edges: concernEdges(ref) }
  })

  const dateShown = new Set<number>()
  let lastX = -Infinity
  xs.forEach((xv, i) => {
    if (xv - lastX >= 64) {
      dateShown.add(i)
      lastX = xv
    }
  })
  const last = points.length - 1
  if (!dateShown.has(last)) {
    const kept = Math.max(...dateShown)
    if (xs[last] - xs[kept] < 64) dateShown.delete(kept)
    dateShown.add(last)
  }
  const labelAll = points.length <= 14

  const line = lineRuns(points.map((p) => p.measure))
    .map((run) => run.map((i, k) => `${k ? 'L' : 'M'}${xs[i].toFixed(1)} ${py(points[i].measure.value).toFixed(1)}`).join(' '))
    .join(' ')

  const selIndex = Math.max(0, points.findIndex((p) => p.resultId === selectedId))
  const onKey = (e: KeyboardEvent<SVGGElement>, i: number): void => {
    let next = -1
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') next = Math.min(last, i + 1)
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') next = Math.max(0, i - 1)
    else if (e.key === 'Home') next = 0
    else if (e.key === 'End') next = last
    else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      if (points[i].resultId === selectedId) onOpen(points[i].resultId)
      else onSelect(points[i].resultId)
      return
    }
    if (next < 0) return
    e.preventDefault()
    onSelect(points[next].resultId)
    refs.current.get(points[next].resultId)?.focus()
  }

  return (
    <div ref={box} className="trend-box">
      <svg className="trend history-chart" width={width} height={H} role="group" aria-label={`${testName} results over time, in ${unit}. Use the arrow keys to move between results.`}>
        <defs>
          {segments.map((s, k) =>
            s.zones ? (
              <linearGradient key={k} id={`${uid}z${k}`} gradientUnits="userSpaceOnUse" x1={0} x2={0} y1={M.top + ih} y2={M.top}>
                {s.zones.map((z, j) => (
                  <stop key={j} offset={z.at} style={{ stopColor: CHART_TONE[z.tone] }} data-tone={z.tone} />
                ))}
              </linearGradient>
            ) : null
          )}
        </defs>
        {segments.map((s, k) =>
          s.zones ? <rect key={k} className="trend-zones" x={s.left} y={M.top} width={Math.max(1, s.right - s.left)} height={ih} fill={`url(#${uid}z${k})`} data-range={s.ref?.text} /> : null
        )}
        {ticks.map((t) => (
          <g key={t}>
            <line x1={M.left} x2={M.left + iw} y1={py(t)} y2={py(t)} stroke="var(--rule)" strokeWidth={1} />
            <text x={M.left - 8} y={py(t)} dy="0.35em" textAnchor="end" className="trend-tick">
              {tickText(t, step)}
            </text>
          </g>
        ))}
        {segments.flatMap((s, k) =>
          [s.edges.low, s.edges.high]
            .filter((e): e is number => e !== null && e >= y0 && e <= y1)
            .map((e) => (
              <line key={`${k}-${e}`} className="trend-edge" x1={s.left} x2={s.right} y1={py(e)} y2={py(e)} stroke="var(--alarm)" strokeWidth={1} strokeDasharray="4 3" />
            ))
        )}
        {segments.slice(1).map((s, k) => (
          <line key={`step-${k}`} x1={s.left} x2={s.left} y1={M.top} y2={M.top + ih} stroke="var(--rule-strong)" strokeWidth={1} strokeDasharray="2 3" />
        ))}
        <line x1={M.left} x2={M.left} y1={M.top} y2={M.top + ih} stroke="var(--rule-strong)" strokeWidth={1} />
        {line && <path d={line} fill="none" stroke="var(--signal-edge)" strokeWidth={2.5} strokeLinejoin="round" strokeLinecap="round" />}
        {points.map((p, i) => {
          const cx = xs[i]
          const cy = py(p.measure.value)
          const out = p.status === 'high' || p.status === 'low'
          const sel = i === selIndex && selectedId !== null
          const marker = trendMarkerKind(p.measure.comparator)
          const text = out ? `${fmtValue(p.measure)} ${p.status === 'high' ? '▲ High' : '▼ Low'}` : fmtValue(p.measure)
          const labelW = text.length * 8.4 + 14
          const anchorX = Math.min(Math.max(cx, M.left + labelW / 2), M.left + iw + M.right - labelW / 2 - 2)
          const parts = isoParts(p.collectedAt)
          const dateX = Math.min(Math.max(cx, 28), width - 28)
          const stroke = out ? 'var(--alarm)' : 'var(--signal-ink)'
          return (
            <g
              key={p.resultId}
              ref={(el) => {
                if (el) refs.current.set(p.resultId, el)
                else refs.current.delete(p.resultId)
              }}
              className={sel ? 'hp is-selected' : 'hp'}
              role="button"
              tabIndex={i === selIndex ? 0 : -1}
              aria-pressed={sel}
              aria-label={pointLabel(p, unit)}
              onClick={() => onSelect(p.resultId)}
              onDoubleClick={() => onOpen(p.resultId)}
              onKeyDown={(e) => onKey(e, i)}
              data-result-id={p.resultId}
            >
              <circle cx={cx} cy={cy} r={16} fill="transparent" />
              {sel && <rect x={anchorX - labelW / 2} y={cy - 34} width={labelW} height={22} rx={6} fill="var(--signal)" />}
              {(labelAll || sel) && (
                <text x={anchorX} y={sel ? cy - 23 : cy - 14} dy={sel ? '0.35em' : undefined} textAnchor="middle" className={out && !sel ? 'trend-label trend-label-out' : sel ? 'trend-label trend-label-last' : 'trend-label'}>
                  {text}
                </text>
              )}
              {marker === 'point' ? (
                <circle cx={cx} cy={cy} r={sel ? 6 : 4.5} fill={sel ? 'var(--signal)' : '#fff'} stroke={sel ? 'var(--ink)' : stroke} strokeWidth={sel ? 2.25 : 2} />
              ) : (
                <path className="trend-bracket" d={bracketPath(marker, cx, cy)} fill="none" stroke={sel ? 'var(--ink)' : stroke} strokeWidth={sel ? 2.5 : 2} strokeLinejoin="round" strokeLinecap="round" />
              )}
              {dateShown.has(i) && (
                <text x={dateX} y={M.top + ih + 18} textAnchor="middle" className="trend-date" aria-hidden="true">
                  <tspan x={dateX}>{`${parts.d} ${monthShort(p.collectedAt)}`}</tspan>
                  <tspan x={dateX} dy="1.25em">
                    {parts.y}
                  </tspan>
                </text>
              )}
            </g>
          )
        })}
      </svg>
    </div>
  )
}
