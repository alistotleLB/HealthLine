// Test-history chart in the side-column chart language, full width: true time spacing by collection date,
// range zones that step where the lab's range changed (each step drawn for the dates it applied to),
// bounded values as brackets never joined by the line, out-of-range labels with arrow and word.
// Every point is a keyboard stop (roving: Tab reaches the selected point, arrow keys move along the line).
// Stage 4: the line joins only consecutive points of one comparability segment; a personal target range is drawn
// as its own dashed band ("Your target"); a possibly unusual value gets a dashed ring and its text.
import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { bracketPath, chartScale, lineRuns, trendMarkerKind, trendZoneStops } from '../../../core/chart'
import { concernEdges, type ZoneTone } from '../../../core/concern'
import { drawnValue, EDGE_NUDGE } from '../../../core/ruler'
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
  const unusual = p.unusual ? `. Unusual value: ${p.unusual.text}` : ''
  return `${fmtValue(p.measure)} ${unit}, ${fmtDate(p.collectedAt)}, ${p.labName}${out ? `, ${statusWords(p.status)}` : ''}${unusual}`
}

/** Splits line runs where the comparability segment changes, so different methods or sample types stay apart. */
export function segmentRuns(runs: number[][], segments: (number | undefined)[]): number[][] {
  const out: number[][] = []
  for (const run of runs) {
    let cur: number[] = []
    for (const i of run) {
      if (cur.length && segments[cur[cur.length - 1]] !== segments[i]) {
        if (cur.length > 1) out.push(cur)
        cur = []
      }
      cur.push(i)
    }
    if (cur.length > 1) out.push(cur)
  }
  return out
}

/** A dated event drawn over the chart (Stage 6): a medicine start, dose change or stop, an illness or a symptom. */
export interface ChartEvent {
  key: string
  date: string // yyyy-mm-dd
  label: string // e.g. "Atorvastatin 20 mg", "Flu"
  kind: 'medicine' | 'illness' | 'symptom'
  /** Last day, for an illness or symptom that lasted several days; drawn as a pale hatched band. */
  endDate?: string | null
}

const EV_ROW = 18 // height of one row of event labels
const EV_CHAR = 9.5 // rough width of one capital at 13 px with letter-spacing
const EV_GAP = 10
const EV_MAX = 220

/** "4 to 9 Jan 2026", "28 Dec 2025 to 3 Jan 2026". */
export function spanWords(from: string, to: string): string {
  const a = isoParts(from)
  const b = isoParts(to)
  if (a.y === b.y && a.m === b.m) return `${a.d} to ${fmtDate(to)}`
  if (a.y === b.y) return `${a.d} ${monthShort(from)} to ${fmtDate(to)}`
  return `${fmtDate(from)} to ${fmtDate(to)}`
}

/** One event in words for the chart's accessible description and tooltip. */
export function eventWords(e: ChartEvent): string {
  if (e.kind === 'medicine') return / stopped$/.test(e.label) ? `${e.label} ${fmtDate(e.date)}` : `${e.label} started ${fmtDate(e.date)}`
  if (e.endDate && e.endDate !== e.date) return `${e.label} ${spanWords(e.date, e.endDate)}`
  return `${e.label} on ${fmtDate(e.date)}`
}

export interface EventLabelLayout {
  row: 0 | 1
  anchor: 'start' | 'end'
  x: number
  text: string
  truncated: boolean
}

/**
 * Places event labels at the top of the chart: each starts just right of its rule (or ends just left of it near the
 * right edge), on the first of two rows where it fits; when neither row has room, the row with more room is used and
 * labels are cut with "…" so they never overlap.
 */
export function layoutEventLabels(xs: number[], labels: string[], width: number): EventLabelLayout[] {
  const order = xs.map((_, i) => i).sort((a, b) => xs[a] - xs[b])
  const rowOf: (0 | 1)[] = new Array(xs.length).fill(0)
  const lastEnd = [-Infinity, -Infinity]
  for (const i of order) {
    const w = Math.min(EV_MAX, labels[i].length * EV_CHAR)
    const left = xs[i] + 4
    const free = ([0, 1] as const).find((r) => lastEnd[r] + EV_GAP <= left)
    const row = free ?? (lastEnd[0] <= lastEnd[1] ? 0 : 1)
    rowOf[i] = row
    lastEnd[row] = Math.max(lastEnd[row], left + w)
  }
  // Every rule runs from its own label row down, so a row-1 label is crossed by any later rule; a row-0 label only by
  // later row-0 rules. Each label is cut to end before the next rule that would cross it.
  const out: EventLabelLayout[] = new Array(xs.length)
  for (const row of [0, 1] as const) {
    let prevEnd = -Infinity
    order.forEach((i, k) => {
      if (rowOf[i] !== row) return
      const later = order.slice(k + 1).filter((j) => row === 1 || rowOf[j] === 0)
      const nextX = later.length ? xs[later[0]] : Infinity
      const full = labels[i].length * EV_CHAR
      const right = Math.min(nextX - EV_GAP, width - 2) - (xs[i] + 4)
      const leftRoom = xs[i] - 4 - Math.max(prevEnd + EV_GAP, 2)
      const useEnd = right < Math.min(full, EV_MAX) && leftRoom > right
      const room = Math.min(EV_MAX, Math.max(0, useEnd ? leftRoom : right))
      const fits = Math.floor(room / EV_CHAR)
      const truncated = fits < labels[i].length
      const text = truncated ? `${labels[i].slice(0, Math.max(1, fits - 1)).trimEnd()}…` : labels[i]
      const shownW = Math.min(full, room)
      out[i] = { row, anchor: useEnd ? 'end' : 'start', x: useEnd ? xs[i] - 4 : xs[i] + 4, text, truncated }
      prevEnd = useEnd ? xs[i] : xs[i] + 4 + shownW
    })
  }
  return out
}

export function HistoryChart({
  points: all,
  unit,
  testName,
  selectedId,
  onSelect,
  onOpen,
  target = null,
  events = []
}: {
  points: HistoryPointDetail[]
  unit: string
  testName: string
  /** Stage 6: events drawn as thin vertical rules (or pale bands) with small-capital labels. Never change the scale. */
  events?: ChartEvent[]
  /** Personal target range in the chart's unit; drawn as its own dashed band. */
  target?: { low: number | null; high: number | null } | null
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
  const targetValues = target ? [target.low, target.high].filter((v): v is number => v !== null && Number.isFinite(v)) : []
  const { y0, y1, step, ticks } = chartScale(
    [...points.map((p) => p.measure.value), ...targetValues],
    lows.length ? Math.min(...lows) : null,
    highs.length ? Math.max(...highs) : null
  )
  const iw = width - M.left - M.right
  const ih = H - M.top - M.bottom
  const times = points.map((p) => isoTime(p.collectedAt))
  const t0 = Math.min(...times)
  const t1 = Math.max(...times)
  // Events inside the chart's dates (a band may start before or end after them). They add a label strip above the plot.
  const shown = events
    .map((e) => ({ e, a: isoTime(e.date), b: e.endDate ? Math.max(isoTime(e.date), isoTime(e.endDate)) : isoTime(e.date) }))
    .filter(({ a, b }) => Number.isFinite(a) && b >= t0 && a <= t1)
    .sort((p, q) => p.a - q.a)
  const evH = shown.length ? EV_ROW * 2 + 8 : 0
  const T = M.top + evH
  const px = (t: number): number => (t1 === t0 ? M.left + iw / 2 : M.left + ((t - t0) / (t1 - t0)) * iw)
  const py = (v: number): number => T + (1 - (v - y0) / (y1 - y0)) * ih
  // Each point sits on the side of its own range that its status says, even where rounding puts it on an edge.
  const dv = points.map((p) => drawnValue(p.measure.value, p.status, p.ref, (y1 - y0) * EDGE_NUDGE))
  const xs = times.map(px)
  const evX = shown.map(({ a }) => Math.round(px(Math.max(a, t0))) + 0.5)
  const evLayout = layoutEventLabels(evX, shown.map(({ e }) => e.label), width)
  const evDesc = shown.length ? `Events: ${shown.map(({ e }) => eventWords(e)).join('; ')}.` : ''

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

  const line = segmentRuns(
    lineRuns(points.map((p) => p.measure)),
    points.map((p) => p.segment)
  )
    .map((run) => run.map((i, k) => `${k ? 'L' : 'M'}${xs[i].toFixed(1)} ${py(dv[i]).toFixed(1)}`).join(' '))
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
      <svg
        className="trend history-chart"
        width={width}
        height={H + evH}
        role="group"
        aria-label={`${testName} results over time, in ${unit}. Use the arrow keys to move between results.`}
        aria-describedby={evDesc ? `${uid}ev` : undefined}
      >
        {evDesc && <desc id={`${uid}ev`}>{evDesc}</desc>}
        <defs>
          {shown.length > 0 && (
            <pattern id={`${uid}hatch`} patternUnits="userSpaceOnUse" width={6} height={6} patternTransform="rotate(45)">
              <rect width={6} height={6} fill="var(--ink)" fillOpacity={0.03} />
              <line x1={0} y1={0} x2={0} y2={6} stroke="var(--ink)" strokeOpacity={0.14} strokeWidth={1.5} />
            </pattern>
          )}
          {segments.map((s, k) =>
            s.zones ? (
              <linearGradient key={k} id={`${uid}z${k}`} gradientUnits="userSpaceOnUse" x1={0} x2={0} y1={T + ih} y2={T}>
                {s.zones.map((z, j) => (
                  <stop key={j} offset={z.at} style={{ stopColor: CHART_TONE[z.tone] }} data-tone={z.tone} />
                ))}
              </linearGradient>
            ) : null
          )}
        </defs>
        {segments.map((s, k) =>
          s.zones ? <rect key={k} className="trend-zones" x={s.left} y={T} width={Math.max(1, s.right - s.left)} height={ih} fill={`url(#${uid}z${k})`} data-range={s.ref?.text} /> : null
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
          <line key={`step-${k}`} x1={s.left} x2={s.left} y1={T} y2={T + ih} stroke="var(--rule-strong)" strokeWidth={1} strokeDasharray="2 3" />
        ))}
        <line x1={M.left} x2={M.left} y1={T} y2={T + ih} stroke="var(--rule-strong)" strokeWidth={1} />
        {shown.map(({ e, a, b }, k) => {
          const x = evX[k]
          const l = evLayout[k]
          const x2 = e.kind !== 'medicine' && b > a ? Math.round(px(Math.min(b, t1))) + 0.5 : x
          return (
            <g key={e.key} className="chart-event" data-event-kind={e.kind}>
              {x2 - x >= 1 && <rect x={x} y={T} width={x2 - x} height={ih} fill={`url(#${uid}hatch)`} pointerEvents="none" />}
              <line x1={x} x2={x} y1={l.row * EV_ROW + 4} y2={T + ih} stroke="var(--muted)" strokeWidth={1} pointerEvents="none" />
              <text
                x={l.x}
                y={l.row * EV_ROW + 15}
                textAnchor={l.anchor}
                style={{ fontSize: 'var(--fs-caption)', fontWeight: 600, letterSpacing: '0.06em', textTransform: 'uppercase', fill: 'var(--ink)' }}
                aria-hidden="true"
              >
                {l.text}
                <title>{eventWords(e)}</title>
              </text>
            </g>
          )
        })}
        {target && targetValues.length > 0 && (() => {
          const top = target.high !== null ? Math.max(T, py(target.high)) : T
          const bottom = target.low !== null ? Math.min(T + ih, py(target.low)) : T + ih
          return (
            <g className="target-band" aria-hidden="true">
              <rect x={M.left + 1} y={top} width={iw - 1} height={Math.max(2, bottom - top)} fill="var(--ink)" fillOpacity={0.05} stroke="var(--ink)" strokeWidth={1.5} strokeDasharray="6 4" />
              <text x={M.left + 8} y={bottom - 5} textAnchor="start" className="target-label">
                Your target
              </text>
            </g>
          )
        })()}
        {line && <path d={line} fill="none" stroke="var(--signal-edge)" strokeWidth={2.5} strokeLinejoin="round" strokeLinecap="round" />}
        {points.map((p, i) => {
          const cx = xs[i]
          const cy = py(dv[i])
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
              {p.unusual && <circle className="unusual-ring" cx={cx} cy={cy} r={10} fill="none" stroke="var(--ink)" strokeWidth={1.5} strokeDasharray="3 2" />}
              {p.unusual && <title>{`Unusual value: ${p.unusual.text}`}</title>}
              {marker === 'point' ? (
                <circle cx={cx} cy={cy} r={sel ? 6 : 4.5} fill={sel ? 'var(--signal)' : '#fff'} stroke={sel ? 'var(--ink)' : stroke} strokeWidth={sel ? 2.25 : 2} />
              ) : (
                <path className="trend-bracket" d={bracketPath(marker, cx, cy)} fill="none" stroke={sel ? 'var(--ink)' : stroke} strokeWidth={sel ? 2.5 : 2} strokeLinejoin="round" strokeLinecap="round" />
              )}
              {dateShown.has(i) && (
                <text x={dateX} y={T + ih + 18} textAnchor="middle" className="trend-date" aria-hidden="true">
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
