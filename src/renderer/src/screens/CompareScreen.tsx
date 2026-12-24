// Compare two reports, side by side (Ali, N-022: docs/mockups/compare-direction-c.png).
// Two report panels face each other like two paper reports, each test on the same line across both, with a change
// gutter between them. One table underneath, so rows stay aligned and selection, arrows and Enter work across both.
// Every figure comes from the main process (buildCompare); the renderer only formats it.
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { ArrowLeft, ArrowLeftRight, Columns2, FileSearch, History, RefreshCw } from 'lucide-react'
import { changeQuality } from '../../../core/concern'
import type { CompareRow, CompareSide, CompareView, HistoryPointDetail, Profile, ReportSummary } from '../../../shared/types'
import { getApi } from '../api'
import { changeWords } from '../components/ResultsTable'
import { Ruler } from '../components/Ruler'
import { StatusPill } from '../components/StatusPill'
import { TestIcon } from '../components/TestIcon'
import { errorText } from '../lib/errors'
import { useTurns } from '../lib/turns'
import { fmtDate, fmtPct, fmtShortDate, fmtSigned, fmtValue, measureDecimals, plural, unitLabel } from '../lib/format'
import { PageViewerDialog } from './HistoryScreen'
import '../styles/compare.css'

type Layout = 'wide' | 'mid' | 'narrow'
type Side = 'left' | 'right'

// The screen remounts when another pair is picked; this puts keyboard focus back on the control that was used.
let focusAfterPick: 'left' | 'right' | 'swap' | null = null

// A dimensionless UCUM annotation such as {ratio} is not a unit people read; show nothing for it.
const shownUnit = (u: string | null | undefined): string => (u && /^\{[^}]*\}$/.test(u.trim()) ? '' : unitLabel(u))

const reportLabel = (r: ReportSummary): string => `${fmtDate(r.collectedAt)} — ${r.labName}`

export function CompareScreen({
  profile,
  reportA,
  reportB,
  onPick,
  onOpenHistory,
  onBack
}: {
  profile: Profile | null
  reportA: string | null
  reportB: string | null
  onPick: (a: string, b: string) => void
  onOpenHistory: (key: string) => void
  onBack: () => void
}) {
  const [view, setView] = useState<CompareView | null | undefined>(undefined) // undefined = loading
  const [error, setError] = useState<string | null>(null)
  const [selectedKey, setSelectedKey] = useState<string | null>(null)
  const [viewer, setViewer] = useState<HistoryPointDetail | null>(null)
  const [sourceNote, setSourceNote] = useState<{ side: Side; text: string } | null>(null)
  const [sourceBusy, setSourceBusy] = useState<Side | null>(null)
  const [layout, setLayout] = useState<Layout>('wide')
  const wrapRef = useRef<HTMLDivElement>(null)
  const rowRefs = useRef(new Map<string, HTMLTableRowElement>())
  const focusNext = useRef<string | null>(null)
  const leftSelect = useRef<HTMLSelectElement>(null)
  const rightSelect = useRef<HTMLSelectElement>(null)
  const swapBtn = useRef<HTMLButtonElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)

  const loads = useTurns()
  const load = useCallback(async () => {
    if (!profile) return
    setError(null)
    setView(undefined)
    await loads.run(
      async () => (await getApi()).compare.get(profile.id, reportA, reportB),
      (v) => {
        setView(v)
        setSelectedKey((k) => k ?? v?.rows[0]?.key ?? null)
      },
      (e) => setError(errorText(e))
    )
  }, [profile, reportA, reportB, loads])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    if (!view) return
    const target = focusAfterPick === 'left' ? leftSelect : focusAfterPick === 'right' ? rightSelect : focusAfterPick === 'swap' ? swapBtn : heading
    focusAfterPick = null
    target.current?.focus()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view === undefined || view === null])

  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent): void => {
      if (e.key === 'Escape' && !document.querySelector('dialog[open]')) onBack()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onBack])

  // Column set by the room available (window width and text zoom alike), so nothing clips.
  useLayoutEffect(() => {
    const el = wrapRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const check = (): void => {
      const em = parseFloat(getComputedStyle(el).fontSize) || 15
      const w = el.clientWidth / em // in text widths, so 200% text zoom counts like a narrower window
      setLayout(w >= 78 ? 'wide' : w >= 60 ? 'mid' : 'narrow')
    }
    check()
    const ro = new ResizeObserver(check)
    ro.observe(el)
    return () => ro.disconnect()
  }, [view])

  useEffect(() => {
    if (focusNext.current && focusNext.current === selectedKey) {
      const el = rowRefs.current.get(selectedKey)
      el?.focus()
      el?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
      focusNext.current = null
    }
  }, [selectedKey])

  useEffect(() => setSourceNote(null), [selectedKey])

  const back = (
    <button type="button" className="btn btn-secondary" onClick={onBack}>
      <ArrowLeft aria-hidden="true" size={18} />
      Back to latest
    </button>
  )

  if (!profile || error)
    return (
      <div className="page-narrow">
        <div className="panel placeholder error-panel" role="alert">
          <h1 className="page-title">Couldn't load the comparison</h1>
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
  if (view === undefined)
    return (
      <div className="page-wide" aria-busy="true">
        <p className="status-line" role="status">
          Loading the comparison…
        </p>
      </div>
    )
  if (view === null)
    return (
      <div className="page-narrow">
        <div className="panel placeholder">
          <h1 className="page-title" tabIndex={-1} ref={heading}>
            Compare two reports
          </h1>
          <p>Comparing needs at least two confirmed reports in this profile; add or confirm another report first.</p>
          <div className="empty-actions">{back}</div>
        </div>
      </div>
    )

  // The route keeps the order the pickers were used in; the change always reads from the earlier report (A) to the later (B).
  const flipped = reportA !== null && reportA === view.b.id
  const left = flipped ? view.b : view.a
  const right = flipped ? view.a : view.b
  // Grouped by category in first-appearance order; the flat list follows the order shown, for the arrow keys.
  const byCat = new Map<string, CompareRow[]>()
  for (const r of view.rows) byCat.set(r.category, [...(byCat.get(r.category) ?? []), r])
  const groups = [...byCat].map(([category, rows]) => ({ category, rows }))
  const rows = groups.flatMap((g) => g.rows)
  const selected = rows.find((r) => r.key === selectedKey) ?? null
  const withTestB = layout === 'wide'
  const withRuler = layout !== 'narrow'
  // Wide and mid: result, ruler, status. Narrow: one cell with the status pill under the value.
  const sideCols = withRuler ? 3 : 1
  const leftCols = 1 + sideCols
  const rightCols = (withTestB ? 1 : 0) + sideCols
  const sideOf = (row: CompareRow, s: Side): CompareSide | null => ((s === 'left') !== flipped ? row.a : row.b)
  const reportOf = (s: Side): ReportSummary => (s === 'left' ? left : right)

  const pick = (s: Side, id: string): void => {
    focusAfterPick = s
    if (s === 'left') onPick(id, right.id)
    else onPick(left.id, id)
  }

  const openSource = async (s: Side): Promise<void> => {
    if (!selected) return
    const side = sideOf(selected, s)
    if (!side) return
    if (selected.calculated) {
      setSourceNote({ side: s, text: 'A calculated value is worked out by HealthLine, so it has no page of its own.' })
      return
    }
    setSourceBusy(s)
    setSourceNote(null)
    try {
      const api = await getApi()
      const h = await api.history.test(profile.id, selected.key)
      const point = h.points.find((p) => p.resultId === side.resultId)
      if (point?.sourceFileId) setViewer(point)
      else setSourceNote({ side: s, text: "This result's source page wasn't kept, so there is nothing to show." })
    } catch (e) {
      setSourceNote({ side: s, text: `Couldn't open the source page. ${errorText(e)}` })
    } finally {
      setSourceBusy(null)
    }
  }

  const onKeyDown = (e: KeyboardEvent<HTMLTableSectionElement>): void => {
    if (!rows.length) return
    const i = Math.max(0, rows.findIndex((r) => r.key === selectedKey))
    let next = -1
    if (e.key === 'ArrowDown') next = Math.min(rows.length - 1, i + 1)
    else if (e.key === 'ArrowUp') next = Math.max(0, i - 1)
    else if (e.key === 'Home') next = 0
    else if (e.key === 'End') next = rows.length - 1
    else if (e.key === 'Enter' && selectedKey) {
      e.preventDefault()
      onOpenHistory(selectedKey)
      return
    }
    if (next < 0) return
    e.preventDefault()
    const key = rows[next].key
    if (key === selectedKey) return
    focusNext.current = key
    setSelectedKey(key)
  }

  const c = view.counts
  const changeHead = `Change from ${fmtShortDate(view.a.collectedAt, view.b.collectedAt)} to ${fmtShortDate(view.b.collectedAt)}`

  const panelHead = (s: Side, cols: number): ReactNode => {
    const r = reportOf(s)
    return (
      <th scope="colgroup" colSpan={cols} className={`cmp-panel-head side-${s} edge-l edge-r`}>
        <span className="cmp-date">{fmtDate(r.collectedAt)}</span>
        <span className="cmp-lab">
          {r.labName}
          {r.labLocation ? `, ${r.labLocation}` : ''}
        </span>
        <span className="sr-only">{r.id === view.a.id ? ' (earlier report)' : ' (later report)'}</span>
      </th>
    )
  }

  const footer = (s: Side, cols: number): ReactNode => {
    const side = selected ? sideOf(selected, s) : null
    const note = sourceNote?.side === s ? sourceNote.text : null
    return (
      <td colSpan={cols} className={`cmp-foot side-${s} edge-l edge-r`}>
        <div className="cmp-foot-actions">
          <button
            type="button"
            className="btn btn-secondary"
            disabled={!side || sourceBusy !== null}
            aria-describedby={!side && selected ? `cmp-nosrc-${s}` : undefined}
            onClick={() => void openSource(s)}
          >
            <FileSearch aria-hidden="true" size={18} />
            {sourceBusy === s ? 'Opening…' : 'Open source page'}
          </button>
          <button type="button" className="btn btn-secondary" disabled={!selected} onClick={() => selected && onOpenHistory(selected.key)}>
            <History aria-hidden="true" size={18} />
            Open history (Enter)
          </button>
        </div>
        {!side && selected && (
          <p className="caption" id={`cmp-nosrc-${s}`}>
            {selected.test.name} was not measured on this report.
          </p>
        )}
        {note && (
          <p className="caption cmp-foot-note" role="status">
            {note}
          </p>
        )}
      </td>
    )
  }

  return (
    <div className="cmp" ref={wrapRef}>
      <div className="cmp-top">
        {back}
        <span className="cmp-title-icon" aria-hidden="true">
          <Columns2 size={22} />
        </span>
        <h1 className="page-title" tabIndex={-1} ref={heading}>
          Compare two reports
        </h1>
      </div>
      <div className="cmp-pickers">
        <label className="cmp-picker">
          <span className="sr-only">Report on the left</span>
          <select ref={leftSelect} value={left.id} onChange={(e) => pick('left', e.target.value)}>
            {view.reports.map((r) => (
              <option key={r.id} value={r.id} disabled={r.id === right.id}>
                {reportLabel(r)}
              </option>
            ))}
          </select>
        </label>
        <button
          ref={swapBtn}
          type="button"
          className="btn btn-secondary cmp-swap"
          title="Swap sides"
          aria-label="Swap the two reports"
          onClick={() => {
            focusAfterPick = 'swap'
            onPick(right.id, left.id)
          }}
        >
          <ArrowLeftRight aria-hidden="true" size={18} />
        </button>
        <label className="cmp-picker">
          <span className="sr-only">Report on the right</span>
          <select ref={rightSelect} value={right.id} onChange={(e) => pick('right', e.target.value)}>
            {view.reports.map((r) => (
              <option key={r.id} value={r.id} disabled={r.id === left.id}>
                {reportLabel(r)}
              </option>
            ))}
          </select>
        </label>
      </div>

      <ul className="chips cmp-counts" aria-label="These two reports">
        <li className="chip">{plural(c.both, 'test on both reports', 'tests on both reports')}</li>
        {c.onlyA > 0 && <li className="chip">{plural(c.onlyA, 'test', 'tests')} only on {fmtDate(view.a.collectedAt)}</li>}
        {c.onlyB > 0 && <li className="chip">{plural(c.onlyB, 'test', 'tests')} new on {fmtDate(view.b.collectedAt)}</li>}
        {c.nowOutside > 0 ? (
          <li className="chip chip-alarm">
            <span aria-hidden="true">▲</span>
            {c.nowOutside} now outside the lab range
          </li>
        ) : (
          <li className="chip">None newly outside the lab range</li>
        )}
      </ul>

      <div className="cmp-scroll">
        <table className={`cmp-table is-${layout}`} role="grid" aria-readonly="true" aria-label={`${fmtDate(left.collectedAt)} and ${fmtDate(right.collectedAt)}, test by test`}>
          <thead>
            <tr className="cmp-heads">
              {panelHead('left', leftCols)}
              <td className="gutter" />
              {panelHead('right', rightCols)}
            </tr>
            <tr className="cmp-cols">
              <th scope="col" className="side-left edge-l">
                Test
              </th>
              <th scope="col" className={withRuler ? 'side-left' : 'side-left edge-r'}>
                Result
              </th>
              {withRuler && (
                <th scope="col" className="side-left">
                  <span className="sr-only">Position in range</span>
                </th>
              )}
              {withRuler && (
                <th scope="col" className="side-left edge-r">
                  <span className="sr-only">Status</span>
                </th>
              )}
              <th scope="col" className="gutter cmp-change-head">
                Change
                <span className="sr-only">, {changeHead}</span>
              </th>
              {withTestB && (
                <th scope="col" className="side-right edge-l">
                  Test
                </th>
              )}
              <th scope="col" className={`side-right${withTestB ? '' : ' edge-l'}${withRuler ? '' : ' edge-r'}`}>
                Result
              </th>
              {withRuler && (
                <th scope="col" className="side-right">
                  <span className="sr-only">Position in range</span>
                </th>
              )}
              {withRuler && (
                <th scope="col" className="side-right edge-r">
                  <span className="sr-only">Status</span>
                </th>
              )}
            </tr>
          </thead>
          <tbody onKeyDown={onKeyDown}>
            {groups.map((g) => (
              <Group key={g.category} category={g.category} leftCols={leftCols} rightCols={rightCols}>
                {g.rows.map((row) => {
                  const sel = row.key === selectedKey
                  return (
                    <tr
                      key={row.key}
                      ref={(el) => {
                        if (el) rowRefs.current.set(row.key, el)
                        else rowRefs.current.delete(row.key)
                      }}
                      className={sel ? 'cmp-row is-selected' : 'cmp-row'}
                      aria-selected={sel}
                      tabIndex={sel || (selectedKey === null && row === rows[0]) ? 0 : -1}
                      data-key={row.key}
                      onClick={() => setSelectedKey(row.key)}
                    >
                      <th scope="row" className="side-left edge-l c-test">
                        <TestName row={row} />
                      </th>
                      <SideCells side={sideOf(row, 'left')} row={row} withRuler={withRuler} cls="side-left" />
                      <td className="gutter">
                        <ChangeCell row={row} flipped={flipped} newSide={flipped ? 'left' : 'right'} laterDate={fmtDate(view.b.collectedAt)} />
                      </td>
                      {withTestB && (
                        <td className="side-right edge-l c-test">
                          <TestName row={row} />
                        </td>
                      )}
                      <SideCells side={sideOf(row, 'right')} row={row} withRuler={withRuler} cls="side-right" first={!withTestB} />
                    </tr>
                  )
                })}
              </Group>
            ))}
          </tbody>
          <tfoot>
            <tr>
              {footer('left', leftCols)}
              <td className="gutter" />
              {footer('right', rightCols)}
            </tr>
          </tfoot>
        </table>
      </div>

      {viewer && <PageViewerDialog point={viewer} onClose={() => setViewer(null)} />}
    </div>
  )
}

function Group({ category, leftCols, rightCols, children }: { category: string; leftCols: number; rightCols: number; children: ReactNode }) {
  return (
    <>
      <tr className="cmp-cat">
        <th scope="colgroup" colSpan={leftCols} className="side-left edge-l edge-r">
          {category}
        </th>
        <td className="gutter" />
        <td colSpan={rightCols} className="side-right edge-l edge-r" aria-hidden="true">
          {category}
        </td>
      </tr>
      {children}
    </>
  )
}

function TestName({ row }: { row: CompareRow }) {
  return (
    <span className="test-cell">
      <TestIcon icon={row.test.icon} />
      <span className="stack">
        <span className="test-name">{row.test.name}</span>
        {row.calculated && (
          <span className="caption cmp-calc" title={row.calculated.formula}>
            calculated
            <span className="sr-only">: {row.calculated.formula}</span>
          </span>
        )}
      </span>
    </span>
  )
}

function SideCells({ side, row, withRuler, cls, first }: { side: CompareSide | null; row: CompareRow; withRuler: boolean; cls: string; first?: boolean }) {
  const edgeL = first ? ' edge-l' : ''
  if (!side)
    return (
      <td colSpan={withRuler ? 3 : 1} className={`${cls}${edgeL} edge-r cmp-missing`}>
        <span className="muted">not measured on this report</span>
      </td>
    )
  const partly = side.interval?.partly ?? null
  const out = side.status === 'high' || side.status === 'low' || partly !== null
  const pill =
    row.calculated && !side.ref ? (
      <span className="muted" aria-label="No lab flag for a calculated value">
        {'—'}
      </span>
    ) : (
      <StatusPill status={side.status} partly={partly} />
    )
  return (
    <>
      <td className={`${cls}${edgeL}${withRuler ? '' : ' edge-r'} c-result${out ? ' is-out' : ''}`}>
        <span className="stack">
          <span className="cmp-value-line">
            {side.measure ? (
              <>
                <span className="value">{fmtValue(side.measure)}</span> <span className="unit">{shownUnit(side.measure.unit)}</span>
              </>
            ) : side.interval ? (
              <>
                <span className="value">{side.qualitative}</span> <span className="unit">{shownUnit(side.interval.unit ?? '')}</span>
              </>
            ) : (
              <span className="value qualitative">{side.qualitative ?? '—'}</span>
            )}
          </span>
          {side.convertedFrom && <span className="caption">{side.convertedFrom}</span>}
          {!withRuler && <span className="cmp-pill-under">{pill}</span>}
        </span>
      </td>
      {withRuler && (
        <td className={`${cls} c-ruler`}>
          <Ruler measure={side.measure} refRange={side.ref} status={side.status} interval={side.interval} width={104} />
        </td>
      )}
      {withRuler && <td className={`${cls} edge-r c-flag`}>{pill}</td>}
    </>
  )
}

function ChangeCell({ row, flipped, newSide, laterDate }: { row: CompareRow; flipped: boolean; newSide: Side; laterDate: string }) {
  if (!row.a && row.b)
    return (
      <span className="cmp-new">
        {flipped ? '← ' : ''}New on this report
        <span className="sr-only"> ({laterDate}, on the {newSide})</span>
      </span>
    )
  if (row.a && !row.b)
    return (
      <span className="muted" aria-label={`Not measured on ${laterDate}`}>
        {'—'}
      </span>
    )
  if (row.notComparable) return <span className="caption cmp-reason">{row.notComparable}</span>
  const a = row.a?.measure
  const b = row.b?.measure
  if (!row.change || !a || !b)
    return (
      <span className="muted" title="One of the two results is not an exact number, so no change is worked out.">
        Not compared
      </span>
    )
  const dec = Math.max(measureDecimals(a), measureDecimals(b))
  const abs = Number(row.change.abs.toFixed(dec))
  const verdict = row.verdict ? (
    <span className={row.verdict.beyond ? 'caption cmp-verdict is-beyond' : 'caption cmp-verdict'} title={row.verdict.basis}>
      {row.verdict.beyond ? 'Beyond usual variation' : 'Within usual variation'}
      <span className="sr-only">
        . {row.verdict.text} {row.verdict.basis}
      </span>
    </span>
  ) : null
  if (abs === 0)
    return (
      <span className="stack">
        <span>No change</span>
        {verdict}
      </span>
    )
  const quality = changeQuality(a, b, row.b?.ref ?? row.a?.ref ?? null)
  const words = changeWords(quality, row.b?.status ?? 'unknown')
  const up = abs > 0
  // Same rule as Latest's change column (N-007): green = better, red = worse, judged by the concern edges.
  // Same arrows as Latest: better and worse are solid (colour plus the words in the tooltip and the reader text),
  // a neutral change is outlined.
  const arrow = quality !== 'neutral' ? (up ? '▲' : '▼') : up ? '△' : '▽'
  const pct = fmtPct(row.change.pct)
  const unit = shownUnit(row.unit ?? b.unit)
  return (
    <span className="stack">
      <span className="change cmp-change" title={words ?? undefined} data-quality={quality}>
        <span className="cmp-abs">
          <span aria-hidden="true" className={`change-arrow is-${quality}`}>
            {arrow}
          </span>
          {fmtSigned(row.change.abs, dec)}
          {unit && <span className="unit"> {unit}</span>}
        </span>
        {pct && <span className="cmp-pct">· {pct}</span>}
        {words && <span className="sr-only">. {words}</span>}
      </span>
      {verdict}
    </span>
  )
}
