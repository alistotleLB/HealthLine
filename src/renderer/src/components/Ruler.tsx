// The "position in range" ruler, drawn like the approved mockup from rulerGeometry() output, with Ali's notes N-009/N-010:
// the track is green in the middle of the lab range, turns gradually through amber to red approaching each concerning edge,
// and is solid red beyond it, on every row. A thin white tick marks each edge. Open circle for today's value;
// a bounded value (<0.01) is an open bracket facing the possible values; a printed range of counts ("0 - 2" /HPF)
// is a bracket spanning both ends.
// Positions and colour stops are never computed here; they all come from src/core/ruler.ts.
import { useId } from 'react'
import { intervalRulerGeometry, rulerGeometry, type RulerGeometry } from '../../../core/ruler'
import type { ZoneTone } from '../../../core/concern'
import type { Measure, RangeStatus, RefRange, ResultInterval } from '../../../shared/types'

const W = 148
const H = 22
const PAD = 8 // room for the marker at either end
const TRACK_H = 8
const MID = H / 2

const x = (f: number): number => PAD + f * (W - PAD * 2)

/** Track colour for each zone tone. Shared with the trend chart's paler background. */
export const RULER_TONE: Record<ZoneTone, string> = { ok: 'var(--band)', near: 'var(--zone-near)', out: 'var(--zone)' }

export function RulerSvg({ geometry, width = 132 }: { geometry: RulerGeometry; width?: number }) {
  const { stops, edges, marker } = geometry
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const clipId = 'rc' + uid
  const gradId = 'rg' + uid
  const top = MID - TRACK_H / 2
  const mx = x(marker.pos)
  return (
    <svg
      className="ruler"
      role="img"
      aria-label={geometry.label}
      viewBox={`0 0 ${W} ${H}`}
      width={width}
      height={(H * width) / W}
      data-concern-edges={edges.length}
    >
      <defs>
        <clipPath id={clipId}>
          <rect x={PAD} y={top} width={W - PAD * 2} height={TRACK_H} rx={TRACK_H / 2} />
        </clipPath>
        {stops && (
          <linearGradient id={gradId} gradientUnits="userSpaceOnUse" x1={x(0)} x2={x(1)} y1={0} y2={0}>
            {stops.map((s, i) => (
              <stop key={i} offset={s.at} style={{ stopColor: RULER_TONE[s.tone] }} data-tone={s.tone} />
            ))}
          </linearGradient>
        )}
      </defs>
      <rect
        className="ruler-track"
        x={PAD}
        y={top}
        width={W - PAD * 2}
        height={TRACK_H}
        rx={TRACK_H / 2}
        fill={stops ? `url(#${gradId})` : 'var(--track)'}
      />
      {edges.map((e, i) => (
        <line key={i} className="ruler-edge" x1={x(e)} x2={x(e)} y1={top} y2={top + TRACK_H} stroke="#fff" strokeWidth={1.5} clipPath={`url(#${clipId})`} />
      ))}
      {marker.kind === 'point' && <circle cx={mx} cy={MID} r={5.25} fill="#fff" stroke="var(--ink)" strokeWidth={2.25} />}
      {marker.kind === 'bracket-left' && (
        <path d={`M${mx - 5} ${MID - 7} H${mx} V${MID + 7} H${mx - 5}`} fill="none" stroke="var(--ink)" strokeWidth={2.25} strokeLinejoin="round" strokeLinecap="round" />
      )}
      {marker.kind === 'span' && (
        // A printed range of counts: a bracket from one end to the other.
        <path
          d={`M${mx} ${MID - 6} V${MID + 6} M${mx} ${MID} H${x(marker.end ?? marker.pos)} M${x(marker.end ?? marker.pos)} ${MID - 6} V${MID + 6}`}
          fill="none"
          stroke="var(--ink)"
          strokeWidth={2.5}
          strokeLinecap="round"
          data-marker="span"
        />
      )}
      {marker.kind === 'bracket-right' && (
        <path d={`M${mx + 5} ${MID - 7} H${mx} V${MID + 7} H${mx + 5}`} fill="none" stroke="var(--ink)" strokeWidth={2.25} strokeLinejoin="round" strokeLinecap="round" />
      )}
    </svg>
  )
}

export function Ruler({
  measure,
  refRange,
  status,
  width,
  interval
}: {
  measure: Measure | null
  refRange: RefRange | null
  status: RangeStatus
  width?: number
  /** A result printed as a range of counts ("0 - 2" /HPF): drawn as a bracket from one end to the other. */
  interval?: ResultInterval | null
}) {
  if (!measure && interval) {
    return <RulerSvg geometry={intervalRulerGeometry({ low: interval.low, high: interval.high, unit: interval.unit ?? '', ref: refRange, status, partly: interval.partly })} width={width} />
  }
  if (!measure) return <span className="muted">No scale</span>
  const geometry = rulerGeometry({ value: measure.value, comparator: measure.comparator, unit: measure.unit, ref: refRange, status })
  return <RulerSvg geometry={geometry} width={width} />
}
