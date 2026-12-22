import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { TriangleAlert } from 'lucide-react'
import { changeQuality, rateConcern, type ChangeQuality } from '../../../core/concern'
import type { RangeStatus, Reminder, RemindersView, ResultRow } from '../../../shared/types'
import { measureDecimals, fmtPct, fmtRate, fmtShortDate, fmtSigned, rateBasis, fmtValue, unitLabel, rangeText } from '../lib/format'
import { DueTag } from './Reminders'
import { Ruler } from './Ruler'
import { StatusPill } from './StatusPill'
import { TestIcon } from './TestIcon'

export type ForcedState = 'hover' | 'focus'

function valueDecimals(row: ResultRow): number {
  const all = row.history.map((h) => measureDecimals(h.measure))
  if (row.measure) all.push(measureDecimals(row.measure))
  return all.length ? Math.max(...all) : 0
}

/** Words for a change's direction against the lab range (N-007). Red or green is never the only signal. */
export function changeWords(quality: ChangeQuality, status: RangeStatus): string | null {
  const outside = status === 'high' || status === 'low'
  if (quality === 'better') return outside ? 'Moving back toward the lab range' : 'Moving away from the edges of the lab range'
  if (quality === 'worse') return outside ? 'Moving further outside the lab range' : 'Moving toward the edge of the lab range'
  return null
}

export function ChangeCell({ row }: { row: ResultRow }) {
  if (!row.previous) return <span className="muted">First result</span>
  if (!row.change || !row.measure) return <span className="muted">Not comparable</span>
  const dec = Math.max(measureDecimals(row.measure), measureDecimals(row.previous.measure))
  const abs = Number(row.change.abs.toFixed(dec))
  if (abs === 0) return <span>No change</span>
  const pct = fmtPct(row.change.pct)
  const quality = changeQuality(row.previous.measure, row.measure, row.ref)
  const words = changeWords(quality, row.status)
  return (
    <span className="change" title={words ?? undefined} data-quality={quality}>
      <span aria-hidden="true" className={`change-arrow is-${quality}`}>
        {/* N-007: better (green) and worse (red) are solid, neutral is outlined; the words go in the tooltip and reader text. */}
        {quality !== 'neutral' ? (abs > 0 ? '▲' : '▼') : abs > 0 ? '△' : '▽'}
      </span>
      {fmtSigned(row.change.abs, dec)}
      {pct && <span className="change-pct"> ({pct})</span>}
      {words && <span className="sr-only">. {words}</span>}
    </span>
  )
}

export function RateCell({ row }: { row: ResultRow }) {
  const rate = row.rate
  const concern = rateConcern(rate, row.measure, row.ref)
  return (
    <div className="stack">
      {rate.status === 'ok' ? (
        concern.concerning ? (
          <span className="rate rate-concern" title={concern.reason} data-concern="true">
            <span aria-hidden="true" className="rate-arrow">
              {rate.perYear > 0 ? '▲' : '▼'}
            </span>
            {fmtRate(rate.perYear, valueDecimals(row))} <span className="unit">/ yr</span>
            <span className="sr-only">. Concerning rate. {concern.reason}</span>
          </span>
        ) : (
          <span className="rate" data-concern="false">
            {fmtRate(rate.perYear, valueDecimals(row))} <span className="unit">/ yr</span>
          </span>
        )
      ) : (
        <span>Too few results</span>
      )}
      <span className="caption">{rateBasis(rate)}</span>
    </div>
  )
}

export function ResultRowView({
  row,
  reportDate,
  selected,
  focusable,
  forced,
  onSelect,
  rowRef,
  reminder
}: {
  row: ResultRow
  reportDate: string
  selected: boolean
  focusable: boolean
  forced?: ForcedState
  onSelect?: () => void
  rowRef?: (el: HTMLTableRowElement | null) => void
  /** Stage 6 part 6: the test's retest reminder; an overdue or due-soon one is tagged under the name, never in the flag column. */
  reminder?: Reminder | null
}) {
  const out = row.status === 'high' || row.status === 'low'
  const cls = ['row', selected && 'is-selected', out && 'is-out', forced === 'hover' && 'force-hover', forced === 'focus' && 'force-focus']
    .filter(Boolean)
    .join(' ')
  return (
    <tr
      ref={rowRef}
      className={cls}
      aria-selected={selected}
      tabIndex={focusable ? 0 : -1}
      onClick={onSelect}
      data-row-id={row.rowId}
    >
      <th scope="row" className="c-test">
        <span className="test-cell">
          <TestIcon icon={row.test.icon} />
          <span className="stack">
            <span className="test-name">{row.test.name}</span>
            {row.calculated && (
              // As in the mockup the table only says it is calculated; the side column gives the formula and source.
              <span className="caption" title={row.calculated.formula}>
                Calculated
              </span>
            )}
            {reminder && !row.calculated && <DueTag reminder={reminder} />}
          </span>
        </span>
      </th>
      {row.measure ? (
        <>
          <td className="c-result num">
            <span className="value">{fmtValue(row.measure)}</span>
            {row.unusual && (
              <span className="unusual-mark" title={row.unusual.text}>
                <TriangleAlert aria-hidden="true" size={14} />
                <span aria-hidden="true">Check</span>
                <span className="sr-only">Unusual value: {row.unusual.text}</span>
              </span>
            )}
          </td>
          <td className="c-unit">
            <span className="unit">{unitLabel(row.measure.unit)}</span>
          </td>
        </>
      ) : row.interval ? (
        // A range of counts ("0 - 2" /HPF): both printed ends, with the unit in its own column.
        <>
          <td className="c-result num">
            <span className="value">{row.qualitative}</span>
          </td>
          <td className="c-unit">
            <span className="unit">{unitLabel(row.interval.unit)}</span>
          </td>
        </>
      ) : (
        <td className="c-result c-qual" colSpan={2}>
          <span className="value qualitative">{row.qualitative ?? '—'}</span>
        </td>
      )}
      <td className="c-range num">{row.ref ? rangeText(row.ref) : <span className="muted">None given</span>}</td>
      <td className="c-prev num">
        {row.previous ? (
          <div className="stack">
            <span>{fmtValue(row.previous.measure)}</span>
            <span className="caption">{fmtShortDate(row.previous.collectedAt, reportDate)}</span>
          </div>
        ) : (
          <span className="muted">{'—'}</span>
        )}
      </td>
      <td className="c-ruler">
        <Ruler measure={row.measure} refRange={row.ref} status={row.status} interval={row.interval} />
      </td>
      <td className="c-change num">
        <ChangeCell row={row} />
      </td>
      <td className="c-rate num">
        <RateCell row={row} />
      </td>
      <td className="c-flag">
        {row.calculated && !row.ref ? (
          // A calculated value has no lab range and no lab flag.
          <span className="muted" aria-label="No lab flag for a calculated value">
            {'—'}
          </span>
        ) : (
          <StatusPill status={row.status} labFlag={row.labFlag} partly={row.interval?.partly ?? null} />
        )}
      </td>
    </tr>
  )
}

export function TableHead() {
  return (
    <thead>
      <tr>
        <th scope="col" className="c-test">
          Test
        </th>
        <th scope="col" className="c-result num">
          Result
        </th>
        <th scope="col" className="c-unit">
          <span className="sr-only">Unit</span>
        </th>
        <th scope="col" className="c-range num">
          Lab range
        </th>
        <th scope="col" className="c-prev num">
          vs previous
        </th>
        <th scope="col" className="c-ruler">
          Position in range
        </th>
        <th scope="col" className="c-change num">
          Change
        </th>
        <th scope="col" className="c-rate num">
          Rate per year
        </th>
        <th scope="col" className="c-flag">
          Lab flag
        </th>
      </tr>
    </thead>
  )
}

export function ResultsTable({
  rows,
  reportDate,
  selectedId,
  onSelect,
  onOpen,
  label,
  focusOnMount,
  onFocused,
  reminders
}: {
  reminders?: RemindersView
  rows: ResultRow[]
  reportDate: string
  selectedId: string | null
  onSelect: (rowId: string) => void
  onOpen: (rowId: string) => void
  label: string
  focusOnMount?: boolean
  onFocused?: () => void
}) {
  const refs = useRef(new Map<string, HTMLTableRowElement>())
  const scrollRef = useRef<HTMLDivElement>(null)
  const [overflowing, setOverflowing] = useState(false)

  // In narrow windows or at 200% the table scrolls sideways; the flag column stays pinned at the right edge
  // and a shadow shows that more columns sit underneath.
  useEffect(() => {
    const el = scrollRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const check = (): void => setOverflowing(el.scrollWidth > el.clientWidth + 1)
    check()
    const ro = new ResizeObserver(check)
    ro.observe(el)
    if (el.firstElementChild) ro.observe(el.firstElementChild)
    return () => ro.disconnect()
  }, [])
  const focusNext = useRef<string | null>(null)
  const reminderOf = new Map((reminders?.reminders ?? []).map((r) => [r.testId, r]))

  useEffect(() => {
    if (focusNext.current && focusNext.current === selectedId) {
      const el = refs.current.get(selectedId)
      el?.focus()
      el?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
      focusNext.current = null
    }
  }, [selectedId])

  useEffect(() => {
    // Coming back from a test's history: put keyboard focus back on the row the user left from.
    if (!focusOnMount || !selectedId) return
    const el = refs.current.get(selectedId)
    el?.focus()
    el?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    onFocused?.()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusOnMount])

  const onKeyDown = (e: KeyboardEvent<HTMLTableSectionElement>): void => {
    if (!rows.length) return
    const i = Math.max(0, rows.findIndex((r) => r.rowId === selectedId))
    let next = -1
    if (e.key === 'ArrowDown') next = Math.min(rows.length - 1, i + 1)
    else if (e.key === 'ArrowUp') next = Math.max(0, i - 1)
    else if (e.key === 'Home') next = 0
    else if (e.key === 'End') next = rows.length - 1
    else if (e.key === 'Enter' && selectedId) {
      e.preventDefault()
      onOpen(selectedId)
      return
    }
    if (next < 0) return
    e.preventDefault()
    const id = rows[next].rowId
    if (id === selectedId) return
    focusNext.current = id
    onSelect(id)
  }

  return (
    <div ref={scrollRef} className={overflowing ? 'table-scroll is-overflowing' : 'table-scroll'}>
      <table className="results" role="grid" aria-label={label} aria-readonly="true">
        <TableHead />
        <tbody onKeyDown={onKeyDown}>
          {rows.map((row, idx) => {
            const selected = row.rowId === selectedId
            return (
              <ResultRowView
                key={row.rowId}
                row={row}
                reportDate={reportDate}
                selected={selected}
                reminder={reminderOf.get(row.test.id) ?? null}
                focusable={selected || (selectedId === null && idx === 0)}
                onSelect={() => onSelect(row.rowId)}
                rowRef={(el) => {
                  if (el) refs.current.set(row.rowId, el)
                  else refs.current.delete(row.rowId)
                }}
              />
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
