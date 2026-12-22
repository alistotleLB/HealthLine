import { Check } from 'lucide-react'
import type { RangeStatus } from '../../../shared/types'
import { statusWords } from '../lib/format'

/** What a printed lab flag means: "H", "HH", "High", "↑" are high; "L", "Low", "↓" are low; "N" or blank is normal. */
function flagMeaning(flag: string): RangeStatus | null {
  const f = flag.trim().toLowerCase()
  if (!f || f === 'n' || f === 'normal') return 'normal'
  if (/^(h+|high|haut|élevé|eleve|↑+|\+)$/.test(f)) return 'high'
  if (/^(l+|low|bas|↓+|-)$/.test(f)) return 'low'
  return null
}

function Pill({ status, check, partly }: { status: RangeStatus; check: boolean; partly?: 'above' | 'below' | null }) {
  // A range of counts that crosses a range edge ("2 - 4" against "0 - 3"): partly outside, never "In range".
  if (partly) {
    return (
      <span className="pill pill-alarm">
        <span aria-hidden="true" className="pill-arrow">
          {partly === 'above' ? '▲' : '▼'}
        </span>
        {partly === 'above' ? 'Partly high' : 'Partly low'}
      </span>
    )
  }
  if (status === 'high' || status === 'low') {
    return (
      <span className="pill pill-alarm">
        <span aria-hidden="true" className="pill-arrow">
          {status === 'high' ? '▲' : '▼'}
        </span>
        {statusWords(status)}
      </span>
    )
  }
  if (status === 'normal') {
    return (
      <span className="pill pill-ok">
        {check && <Check aria-hidden="true" size={16} strokeWidth={2.5} />}
        In range
      </span>
    )
  }
  return <span className="pill pill-quiet">No lab range</span>
}

/**
 * "In range", "▲ High", "▼ Low": red always comes with a word and an arrow.
 * The pill compares the result with the lab's printed range. When the flag the lab printed says something
 * different (or cannot be read), it is shown as visible text beside the pill, never only in a tooltip.
 */
export function StatusPill({
  status,
  check = false,
  labFlag,
  partly = null
}: {
  status: RangeStatus
  check?: boolean
  labFlag?: string | null
  /** A range of counts crossing an edge of the lab range. */
  partly?: 'above' | 'below' | null
}) {
  const printed = labFlag?.trim() ?? ''
  const meaning = printed !== '' ? flagMeaning(printed) : null
  const differs = printed !== '' && (partly ? meaning !== (partly === 'above' ? 'high' : 'low') : meaning !== status)
  if (!differs) return <Pill status={status} check={check} partly={partly} />
  return (
    <span className="pill-with-flag">
      <Pill status={status} check={check} partly={partly} />
      <span className="caption lab-printed">Lab printed “{printed}”</span>
    </span>
  )
}
