// Side-column trend chart. Hand-written SVG: true time spacing by collection date, the lab range as background zones
// (N-010: pale red beyond each concerning edge, a gradual pale amber next to it inside the range, pale green mid-range,
// a dashed red line on each edge),
// every point labelled with its value, the latest point highlighted. No library, no animation.
// A bounded value ("<0.01") is an open bracket facing the possible values and is never joined by the line.
// Scale, gridlines, line runs and bracket shapes come from src/core/chart.ts.
import { useId, useLayoutEffect, useRef, useState } from 'react'
import { bracketPath, chartScale, lineRuns, trendMarkerKind, trendZoneStops } from '../../../core/chart'
import { concernEdges, type ZoneTone } from '../../../core/concern'
import { drawnValue, EDGE_NUDGE } from '../../../core/ruler'
import type { HistoryPoint, RefRange } from '../../../shared/types'
import { fmtDate, fmtValue, isoParts, isoTime, monthShort } from '../lib/format'

const CHART_TONE: Record<ZoneTone, string> = { ok: 'var(--chart-ok)', near: 'var(--chart-near)', out: 'var(--chart-out)' }

const H = 196
const M = { top: 30, right: 22, bottom: 42, left: 40 }

function tickText(v: number, step: number): string {
  const dec = step >= 1 ? 0 : Math.min(4, Math.ceil(-Math.log10(step)))
  return v.toFixed(dec).replace('-', '−')
}

export function TrendChart({
  points: allPoints,
  refRange,
  unit,
  testName
}: {
  points: HistoryPoint[]
  refRange: RefRange | null
  unit: string
  testName: string
}) {
  const box = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(320)
  const gradId = 'tz' + useId().replace(/[^a-zA-Z0-9_-]/g, '')

  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const update = (): void => setWidth(Math.max(240, Math.floor(el.getBoundingClientRect().width)))
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const points = allPoints.filter((p) => Number.isFinite(p.measure.value))
  if (!points.length) return <p className="muted">No results to chart yet.</p>

  const { y0, y1, step, ticks } = chartScale(
    points.map((p) => p.measure.value),
    refRange?.low ?? null,
    refRange?.high ?? null
  )

  const iw = width - M.left - M.right
  const ih = H - M.top - M.bottom
  const times = points.map((p) => isoTime(p.collectedAt))
  const t0 = Math.min(...times)
  const t1 = Math.max(...times)
  const px = (t: number): number => (t1 === t0 ? M.left + iw / 2 : M.left + ((t - t0) / (t1 - t0)) * iw)
  const py = (v: number): number => M.top + (1 - (v - y0) / (y1 - y0)) * ih
  // A point measured against the drawn range sits on the side its status says, even where rounding puts it on an edge.
  const sameRange = (r: RefRange | null): boolean => !!r && !!refRange && r.low === refRange.low && r.high === refRange.high
  const dv = points.map((p) => (sameRange(p.ref) ? drawnValue(p.measure.value, p.status, p.ref, (y1 - y0) * EDGE_NUDGE) : p.measure.value))

  const zones = trendZoneStops(
    refRange,
    points.filter((p) => p.measure.comparator === null).map((p) => p.measure.value),
    y0,
    y1
  )
  const edges = concernEdges(refRange)
  const edgeLines = [edges.low, edges.high].filter((e): e is number => e !== null && e >= y0 && e <= y1)

  const last = points.length - 1
  const labelAll = points.length <= 8
  // Date labels: keep each one at least 56 px from the last kept one; the latest date always shows.
  const xs = times.map(px)
  const dateShown = new Set<number>()
  let lastX = -Infinity
  xs.forEach((xv, i) => {
    if (xv - lastX >= 56) {
      dateShown.add(i)
      lastX = xv
    }
  })
  if (!dateShown.has(last)) {
    const kept = Math.max(...dateShown)
    if (xs[last] - xs[kept] < 56) dateShown.delete(kept)
    dateShown.add(last)
  }

  const line = lineRuns(points.map((p) => p.measure))
    .map((run) => run.map((i, k) => `${k ? 'L' : 'M'}${px(times[i]).toFixed(1)} ${py(dv[i]).toFixed(1)}`).join(' '))
    .join(' ')
  const description =
    `${testName}, ${points.length} ${points.length === 1 ? 'result' : 'results'}: ` +
    points.map((p) => `${fmtValue(p.measure)} ${unit} on ${fmtDate(p.collectedAt)}`).join('; ') +
    (refRange ? `. Lab range ${refRange.text} ${unit}.` : '.')

  return (
    <div ref={box} className="trend-box">
      <svg className="trend" width={width} height={H} role="img" aria-label={description}>
        {zones && (
          <>
            <defs>
              <linearGradient id={gradId} gradientUnits="userSpaceOnUse" x1={0} x2={0} y1={M.top + ih} y2={M.top}>
                {zones.map((z, i) => (
                  <stop key={i} offset={z.at} style={{ stopColor: CHART_TONE[z.tone] }} data-tone={z.tone} />
                ))}
              </linearGradient>
            </defs>
            <rect className="trend-zones" x={M.left} y={M.top} width={iw} height={ih} fill={`url(#${gradId})`} />
          </>
        )}
        {ticks.map((t) => (
          <g key={t}>
            <line x1={M.left} x2={M.left + iw} y1={py(t)} y2={py(t)} stroke="var(--rule)" strokeWidth={1} />
            <text x={M.left - 8} y={py(t)} dy="0.35em" textAnchor="end" className="trend-tick">
              {tickText(t, step)}
            </text>
          </g>
        ))}
        {edgeLines.map((e) => (
          <line key={`edge-${e}`} className="trend-edge" x1={M.left} x2={M.left + iw} y1={py(e)} y2={py(e)} stroke="var(--alarm)" strokeWidth={1} strokeDasharray="4 3" />
        ))}
        <line x1={M.left} x2={M.left} y1={M.top} y2={M.top + ih} stroke="var(--rule-strong)" strokeWidth={1} />
        {line && <path d={line} fill="none" stroke="var(--signal-edge)" strokeWidth={2.5} strokeLinejoin="round" strokeLinecap="round" />}
        {points.map((p, i) => {
          const cx = px(times[i])
          const cy = py(dv[i])
          const out = p.status === 'high' || p.status === 'low'
          const isLast = i === last
          const marker = trendMarkerKind(p.measure.comparator)
          const showDate = dateShown.has(i)
          // Red is always paired with an arrow and a word, so an out-of-range point's label says so.
          const text = !isLast && out ? `${fmtValue(p.measure)} ${p.status === 'high' ? '▲ High' : '▼ Low'}` : fmtValue(p.measure)
          const parts = isoParts(p.collectedAt)
          const labelW = text.length * 8.4 + 14
          const dateX = Math.min(Math.max(cx, 24), width - 24)
          const anchorX = Math.min(Math.max(cx, M.left + labelW / 2), M.left + iw + M.right - labelW / 2 - 2)
          return (
            <g key={p.resultId}>
              {isLast ? (
                <>
                  <rect x={anchorX - labelW / 2} y={cy - 32} width={labelW} height={22} rx={6} fill="var(--signal)" />
                  <text x={anchorX} y={cy - 21} dy="0.35em" textAnchor="middle" className="trend-label trend-label-last">
                    {text}
                  </text>
                  {marker === 'point' ? (
                    <circle cx={cx} cy={cy} r={5.5} fill="var(--signal)" stroke="var(--ink)" strokeWidth={2.25} />
                  ) : (
                    <path className="trend-bracket" d={bracketPath(marker, cx, cy)} fill="none" stroke="var(--ink)" strokeWidth={2.25} strokeLinejoin="round" strokeLinecap="round" />
                  )}
                </>
              ) : (
                <>
                  {labelAll && (
                    <text x={anchorX} y={cy - 13} textAnchor="middle" className={out ? 'trend-label trend-label-out' : 'trend-label'}>
                      {text}
                    </text>
                  )}
                  {marker === 'point' ? (
                    <circle cx={cx} cy={cy} r={4.5} fill="#fff" stroke={out && labelAll ? 'var(--alarm)' : 'var(--signal-ink)'} strokeWidth={2} />
                  ) : (
                    <path
                      className="trend-bracket"
                      d={bracketPath(marker, cx, cy)}
                      fill="none"
                      stroke={out && labelAll ? 'var(--alarm)' : 'var(--signal-ink)'}
                      strokeWidth={2}
                      strokeLinejoin="round"
                      strokeLinecap="round"
                    />
                  )}
                </>
              )}
              {showDate && (
                <text x={dateX} y={M.top + ih + 18} textAnchor="middle" className="trend-date">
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
