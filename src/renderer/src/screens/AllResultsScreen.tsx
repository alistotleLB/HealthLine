// All results: every confirmed result as a cumulative sheet (Ali, N-022: docs/mockups/all-results-direction-a.png).
// Rows are tests grouped by category, columns are reports newest first. The first column and the header row stay put
// while the sheet scrolls inside its own box. Click or Up/Down selects a row; Enter or double-click opens its history.
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { CircleAlert, RefreshCw, Search, Upload, X } from 'lucide-react'
import type { AllResultsCell, AllResultsColumn, AllResultsRow, AllResultsView, Profile } from '../../../shared/types'
import { getApi } from '../api'
import { TestIcon } from '../components/TestIcon'
import { errorText } from '../lib/errors'
import { useTurns } from '../lib/turns'
import { fmtDate, fmtValue, statusWords, unitLabel } from '../lib/format'
import '../styles/all-results.css'

type Load = { kind: 'loading' } | { kind: 'failed'; message: string } | { kind: 'ready'; view: AllResultsView | null }

const ALL = 'All'

function Cell({ cell, rowUnit }: { cell: AllResultsCell | null; rowUnit: string | null }) {
  if (!cell)
    return (
      <td className="num ar-cell ar-empty">
        <span aria-hidden="true">—</span>
        <span className="sr-only">Not measured</span>
      </td>
    )
  const partly = cell.interval?.partly ?? null
  const high = cell.status === 'high' || partly === 'above'
  const out = high || cell.status === 'low' || partly === 'below'
  const text = cell.measure ? fmtValue(cell.measure) : (cell.qualitative ?? '')
  const ownUnit = cell.ownUnit && cell.measure && cell.measure.unit !== rowUnit ? unitLabel(cell.measure.unit) : null
  const tips = [cell.unusual?.text, cell.more > 0 ? `${cell.more} more ${cell.more === 1 ? 'result' : 'results'} of this test on the same report` : null]
  const title = tips.filter(Boolean).join('\n') || undefined
  return (
    <td className={`num ar-cell${out ? ' is-out' : ''}`} title={title} data-status={cell.status}>
      <span className="ar-value-line">
        {cell.unusual && (
          <span className="ar-unusual" data-unusual={cell.unusual.kind}>
            <CircleAlert aria-hidden="true" size={15} strokeWidth={2.25} />
            <span className="sr-only">Unusual: {cell.unusual.text}</span>
          </span>
        )}
        {out && (
          <span className="ar-arrow" aria-hidden="true">
            {high ? '▲' : '▼'}
          </span>
        )}
        <span className={cell.measure || cell.interval ? 'ar-value' : 'ar-value ar-qual'}>{text || '?'}</span>
        {out && <span className="sr-only"> {partly ? `partly ${high ? 'high' : 'low'}` : statusWords(cell.status)}</span>}
        {ownUnit && <span className="unit ar-own-unit">{ownUnit}</span>}
        {cell.more > 0 && (
          <span className="ar-more">
            <span aria-hidden="true">+{cell.more}</span>
            <span className="sr-only">
              , {cell.more} more {cell.more === 1 ? 'result' : 'results'} on this report
            </span>
          </span>
        )}
      </span>
    </td>
  )
}

function ColumnHead({ col }: { col: AllResultsColumn }) {
  return (
    <th scope="col" className="ar-col">
      <span className="ar-col-date">{fmtDate(col.collectedAt)}</span>
      <span className="ar-col-lab">{col.labName || 'Lab not named'}</span>
    </th>
  )
}

/** Scrolls the sheet box so the row shows below the sticky header, without moving it sideways. */
function revealRow(box: HTMLElement | null, row: HTMLElement | null): void {
  if (!box || !row) return
  const head = box.querySelector('thead')?.getBoundingClientRect().height ?? 0
  const b = box.getBoundingClientRect()
  const r = row.getBoundingClientRect()
  if (r.top < b.top + head) box.scrollTop -= b.top + head - r.top
  else if (r.bottom > b.bottom) box.scrollTop += r.bottom - b.bottom
  row.scrollIntoView({ block: 'nearest', inline: 'nearest' }) // keeps the box itself in the page view
}

export function AllResultsScreen({ profile, onOpenHistory, onImport }: { profile: Profile | null; onOpenHistory: (key: string) => void; onImport: () => void }) {
  const [state, setState] = useState<Load>({ kind: 'loading' })
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState(ALL)
  const [selected, setSelected] = useState<string | null>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const box = useRef<HTMLDivElement>(null)
  const rowRefs = useRef(new Map<string, HTMLTableRowElement>())
  const focusNext = useRef<string | null>(null)

  const loads = useTurns()
  const load = useCallback(async () => {
    if (!profile) {
      setState({ kind: 'ready', view: null })
      return
    }
    setState({ kind: 'loading' })
    await loads.run(
      async () => (await getApi()).allResults.get(profile.id),
      (view) => setState({ kind: 'ready', view }),
      (e) => setState({ kind: 'failed', message: errorText(e) })
    )
  }, [profile, loads])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    if (state.kind !== 'loading') heading.current?.focus()
  }, [state.kind])

  const view = state.kind === 'ready' ? state.view : null
  const categories = useMemo(() => (view ? view.groups.filter((g) => g.rows.length > 0).map((g) => g.category) : []), [view])
  const groups = useMemo(() => {
    if (!view) return []
    const q = query.trim().toLowerCase()
    return view.groups
      .filter((g) => category === ALL || g.category === category)
      .map((g) => ({ category: g.category, rows: q ? g.rows.filter((r) => r.test.name.toLowerCase().includes(q)) : g.rows }))
      .filter((g) => g.rows.length > 0)
  }, [view, query, category])
  const rows = useMemo(() => groups.flatMap((g) => g.rows), [groups])

  // The sheet box fills the window below its own top edge (header height changes with width and text size),
  // so the header row stays in view while the rows scroll; never shorter than a few rows.
  const hasSheet = rows.length > 0
  useEffect(() => {
    if (!hasSheet) return
    const fit = (): void => {
      const el = box.current
      if (!el) return
      const top = el.getBoundingClientRect().top + window.scrollY
      el.style.maxHeight = `${Math.max(320, window.innerHeight - top - 56)}px`
    }
    fit()
    window.addEventListener('resize', fit)
    const ro = new ResizeObserver(fit)
    ro.observe(document.body)
    return () => {
      window.removeEventListener('resize', fit)
      ro.disconnect()
    }
  }, [hasSheet])

  useEffect(() => {
    if (!focusNext.current || focusNext.current !== selected) return
    const el = rowRefs.current.get(selected)
    el?.focus({ preventScroll: true })
    revealRow(box.current, el ?? null)
    focusNext.current = null
  }, [selected])

  if (state.kind === 'failed')
    return (
      <div className="page-narrow">
        <div className="panel placeholder error-panel" role="alert">
          <h1 className="page-title" tabIndex={-1} ref={heading}>
            Couldn't load all results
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

  if (state.kind === 'loading')
    return (
      <div className="all-results" aria-busy="true">
        <p className="status-line" role="status">
          Loading all results…
        </p>
      </div>
    )

  if (!view)
    return (
      <div className="all-results">
        <h1 className="page-title" tabIndex={-1} ref={heading}>
          All results
        </h1>
        <div className="panel empty ar-none">
          <div className="empty-body">
            <p className="empty-lead">Import your lab reports first. Once a report is confirmed, every result appears here side by side.</p>
            <button type="button" className="btn btn-primary" onClick={onImport}>
              <Upload aria-hidden="true" size={18} />
              Import reports
            </button>
          </div>
        </div>
      </div>
    )

  const cols = view.columns
  const tabRow = rows.some((r) => r.key === selected) ? selected : (rows[0]?.key ?? null)

  const onKeyDown = (e: KeyboardEvent<HTMLTableSectionElement>): void => {
    if (!rows.length) return
    const i = Math.max(0, rows.findIndex((r) => r.key === selected))
    let next = -1
    if (e.key === 'ArrowDown') next = selected === null ? 0 : Math.min(rows.length - 1, i + 1)
    else if (e.key === 'ArrowUp') next = Math.max(0, i - 1)
    else if (e.key === 'Home') next = 0
    else if (e.key === 'End') next = rows.length - 1
    else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      const key = rows.some((r) => r.key === selected) ? selected : rows[0].key
      if (e.key === 'Enter' && key) onOpenHistory(key)
      else setSelected(key)
      return
    }
    if (next < 0) return
    e.preventDefault()
    const key = rows[next].key
    focusNext.current = key
    if (key === selected) {
      const el = rowRefs.current.get(key)
      el?.focus({ preventScroll: true })
      revealRow(box.current, el ?? null)
      focusNext.current = null
    } else setSelected(key)
  }

  const rowView = (row: AllResultsRow) => {
    const isSel = row.key === selected
    return (
      <tr
        key={row.key}
        ref={(el) => {
          if (el) rowRefs.current.set(row.key, el)
          else rowRefs.current.delete(row.key)
        }}
        className={isSel ? 'ar-row is-selected' : 'ar-row'}
        data-key={row.key}
        aria-selected={isSel}
        tabIndex={row.key === tabRow ? 0 : -1}
        onClick={() => setSelected(row.key)}
        onDoubleClick={() => onOpenHistory(row.key)}
      >
        <th scope="row" className="ar-test">
          <span className="ar-test-inner">
            <span className="test-icon">
              <TestIcon icon={row.test.icon} />
            </span>
            <span className="ar-test-text">
              <span className="test-name ar-test-name">{row.test.name}</span>
              {row.calculated && (
                <span className="caption ar-calc" title={row.calculated.formula}>
                  calculated
                  <span className="sr-only">: {row.calculated.formula}</span>
                </span>
              )}
            </span>
            <span className="unit ar-unit">{unitLabel(row.unit)}</span>
          </span>
        </th>
        {row.cells.map((c, i) => (
          <Cell key={cols[i]?.reportId ?? i} cell={c} rowUnit={row.unit} />
        ))}
      </tr>
    )
  }

  const reportWord = `${cols.length} ${cols.length === 1 ? 'report' : 'reports'}`

  return (
    <div className="all-results">
      <div className="ar-title-line">
        <h1 className="page-title" tabIndex={-1} ref={heading}>
          All results
        </h1>
        <p className="caption">{reportWord}, newest first</p>
      </div>
      <div className="ar-tools">
        <label className="ar-search">
          <Search aria-hidden="true" size={18} className="ar-search-icon" />
          <span className="sr-only">Search tests</span>
          <input
            className="input"
            type="search"
            placeholder="Search tests"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && query) {
                e.stopPropagation()
                setQuery('')
              }
            }}
          />
        </label>
        <div className="ar-chips" role="group" aria-label="Show category">
          {[ALL, ...categories].map((c) => (
            <button key={c} type="button" className={c === category ? 'ar-chip is-on' : 'ar-chip'} aria-pressed={c === category} onClick={() => setCategory(c)}>
              {c}
            </button>
          ))}
        </div>
      </div>

      {rows.length === 0 ? (
        <div className="panel ar-nomatch" role="status">
          <p>
            No tests match “{query.trim()}”{category !== ALL ? ` in ${category}` : ''}.
          </p>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => {
              setQuery('')
              setCategory(ALL)
            }}
          >
            <X aria-hidden="true" size={18} />
            Show all tests
          </button>
        </div>
      ) : (
        <div className="panel ar-panel">
          <div className="ar-scroll" ref={box}>
            <table className="ar-sheet" role="grid" aria-label={`All results, ${reportWord} newest first`} aria-readonly="true">
              <thead>
                <tr>
                  <th scope="col" className="ar-test ar-corner">
                    Test
                  </th>
                  {cols.map((c) => (
                    <ColumnHead key={c.reportId} col={c} />
                  ))}
                </tr>
              </thead>
              <tbody onKeyDown={onKeyDown}>
                {groups.map((g) => [
                  <tr key={`cat:${g.category}`} className="ar-cat">
                    <th scope="colgroup" colSpan={cols.length + 1}>
                      <span className="ar-cat-label">{g.category}</span>
                    </th>
                  </tr>,
                  ...g.rows.map(rowView)
                ])}
              </tbody>
            </table>
          </div>
        </div>
      )}
      {rows.length > 0 && <p className="caption ar-hint">Select a row, then press Enter or double-click to open its history.</p>}
    </div>
  )
}
