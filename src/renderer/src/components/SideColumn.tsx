import { useState } from 'react'
import { ChevronRight, FileText, Info } from 'lucide-react'
import type { HistoryPoint, LatestView, RefRange, ResultRow } from '../../../shared/types'
import { fmtDate, fmtNum, fmtValue, plural, rateBasis, sourceWords } from '../lib/format'
import { StatusPill } from './StatusPill'
import { TestIcon } from './TestIcon'
import { TrendChart } from './TrendChart'

function rangeShort(ref: RefRange): string {
  if (ref.low !== null && ref.high !== null) return `the lab range of ${fmtNum(ref.low)} to ${fmtNum(ref.high)}`
  if (ref.high !== null) return `the lab range (below ${fmtNum(ref.high)})`
  return `the lab range (above ${fmtNum(ref.low!)})`
}

/** One plain sentence about the change. Counts and comparisons only; every number shown was reported or calculated upstream. */
export function trendSentence(row: ResultRow, points: HistoryPoint[]): string {
  const parts: string[] = []
  const exact = points.filter((p) => !p.measure.comparator)
  if (points.length < 2) parts.push('First result for this test.')
  else if (exact.length === points.length && exact.length >= 3) {
    const v = exact.map((p) => p.measure.value)
    const falling = v.every((x, i) => i === 0 || x < v[i - 1])
    const rising = v.every((x, i) => i === 0 || x > v[i - 1])
    if (falling) parts.push('Lower at every test.')
    else if (rising) parts.push('Higher at every test.')
  }
  if (!parts.length && row.previous && row.change && row.measure) {
    const unit = row.measure.unit
    const prevDate = fmtDate(row.previous.collectedAt)
    if (row.change.abs === 0) parts.push(`Same as on ${prevDate}.`)
    else parts.push(`${row.change.abs > 0 ? 'Up' : 'Down'} from ${fmtValue(row.previous.measure)} ${unit} on ${prevDate}.`)
  }

  const ref = row.ref
  if (ref && (ref.low !== null || ref.high !== null)) {
    const out = row.status === 'high' || row.status === 'low'
    if (out) {
      let streak = 0
      for (let i = points.length - 1; i >= 0 && points[i].status === row.status; i--) streak++
      const where = row.status === 'high' ? 'Above' : 'Below'
      parts.push(streak >= 2 ? `${where} ${rangeShort(ref)} on ${streak} reports in a row.` : `${where} ${rangeShort(ref)}.`)
    } else if (row.status === 'normal') {
      const allIn = points.length > 1 && points.every((p) => p.status === 'normal')
      parts.push(`${allIn ? 'Still inside' : 'Inside'} ${rangeShort(ref)}.`)
    }
  }
  return parts.join(' ')
}

function SelectedTest({ row, onOpenHistory }: { row: ResultRow; onOpenHistory: () => void }) {
  const [span, setSpan] = useState<'5' | 'all'>('5')
  const points = span === '5' ? row.history.slice(-5) : row.history
  const unit = row.measure?.unit ?? ''
  const rateLine = `${rateBasis(row.rate)} · ${row.sameLabAndMethod ? 'same lab and method' : 'different labs or methods'}`
  return (
    <section className="side-section" aria-labelledby="side-test-name">
      <div className="side-test-head">
        <span className="side-test-icon">
          <TestIcon icon={row.test.icon} size={24} />
        </span>
        <div className="stack">
          <h2 id="side-test-name" className="side-title">
            {row.test.name}
          </h2>
          {row.test.description && <p className="caption">{row.test.description}</p>}
        </div>
      </div>

      <div className="value-box">
        <div className="value-box-main">
          {row.measure ? (
            <span className={row.status === 'high' || row.status === 'low' ? 'big-value is-out' : 'big-value'}>
              {fmtValue(row.measure)} <span className="big-unit">{row.measure.unit}</span>
            </span>
          ) : (
            <span className="big-value">{row.qualitative ?? '—'}</span>
          )}
          <StatusPill status={row.status} check labFlag={row.labFlag} />
        </div>
        <p className="caption">{row.ref ? `Lab range: ${row.ref.text} ${unit}` : 'The lab gave no range for this test.'}</p>
        {row.calculated && (
          <p className="caption">
            Calculated with {row.calculated.formula} from {row.calculated.source}.
          </p>
        )}
      </div>

      {row.measure && (
        <>
          <div className="trend-head">
            <div className="stack">
              <h3 className="section-title">Trend</h3>
              <span className="caption">{rateLine}</span>
            </div>
            <label className="select-wrap">
              <span className="sr-only">Results to show</span>
              <select value={span} onChange={(e) => setSpan(e.target.value as '5' | 'all')}>
                <option value="5">Last 5 results</option>
                <option value="all">All results ({row.history.length})</option>
              </select>
            </label>
          </div>
          <TrendChart points={points} refRange={row.ref} unit={unit} testName={row.test.name} />
          <p className="sentence">
            <Info aria-hidden="true" size={18} className="sentence-icon" />
            <span>{trendSentence(row, points)}</span>
          </p>
        </>
      )}

      <button type="button" className="row-button" onClick={onOpenHistory}>
        <FileText aria-hidden="true" size={18} />
        <span>Open full history</span>
        <ChevronRight aria-hidden="true" size={18} className="row-button-chevron" />
      </button>
    </section>
  )
}

export function SideColumn({
  view,
  row,
  onOpenHistory,
  onReview,
  onSelectRow
}: {
  view: LatestView
  row: ResultRow | null
  onOpenHistory: () => void
  onReview: () => void
  onSelectRow: (rowId: string) => void
}) {
  const ai = view.aiSummary
  // Evidence cites result ids; map each (latest or earlier result) to the table row that shows its test.
  const rowFor = new Map<string, string>()
  for (const r of view.rows) {
    for (const h of r.history) rowFor.set(h.resultId, r.rowId)
    rowFor.set(r.rowId, r.rowId)
  }
  return (
    <aside className="side panel" aria-label="Selected test and notes">
      {row ? <SelectedTest key={row.rowId} row={row} onOpenHistory={onOpenHistory} /> : <p className="muted">Select a test to see its trend.</p>}

      <section className="side-section side-divided" aria-labelledby="review-title">
        <h2 id="review-title" className="section-title section-title-sm">
          Items waiting for your review ({view.pending.length})
        </h2>
        {view.pending.length === 0 ? (
          <p className="caption">Nothing is waiting for review.</p>
        ) : (
          <ul className="review-list">
            {view.pending.map((r) => (
              <li key={r.id} className="review-item">
                <FileText aria-hidden="true" size={18} className="review-icon" />
                <div className="stack">
                  <span className="review-name">Report of {fmtDate(r.collectedAt)}</span>
                  <span className="caption">
                    {sourceWords(r.sourceKind)}, {plural(r.pages, 'page', 'pages')}
                    {r.pendingNote ? ` · ${r.pendingNote}` : ''}
                  </span>
                </div>
                <button type="button" className="btn btn-ink" onClick={onReview} aria-label={`Review the report of ${fmtDate(r.collectedAt)}`}>
                  Review
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="ai-box" aria-labelledby="ai-title">
        <div className="ai-head">
          <h2 id="ai-title" className="section-title ai-title">
            AI summary
          </h2>
          <span className="caption ai-tag">AI-generated</span>
        </div>
        {ai ? (
          <>
            {ai.outdated && <p className="ai-outdated">Outdated: results changed after this summary was written.</p>}
            <p className="ai-text">{ai.text}</p>
            {ai.evidence.length > 0 && (
              <div className="ai-evidence">
                <span className="caption">Based on:</span>
                {ai.evidence.map((ev) => {
                  const target = ev.resultIds.map((id) => rowFor.get(id)).find(Boolean)
                  return target ? (
                    <button key={ev.label} type="button" className="link-button" onClick={() => onSelectRow(target)}>
                      {ev.label}
                    </button>
                  ) : (
                    <span key={ev.label} className="caption">
                      {ev.label}
                    </span>
                  )
                })}
              </div>
            )}
            <p className="caption">
              {ai.model}, {fmtDate(ai.createdAt)}. It explains your confirmed results and does not diagnose.
            </p>
          </>
        ) : (
          <p className="ai-text">No AI summary for this report yet.</p>
        )}
      </section>

      {view.nextRetest && (
        <p className="caption retest">
          Next retest: <strong>{view.nextRetest.testName}</strong>, due {fmtDate(view.nextRetest.dueDate)}
        </p>
      )}
    </aside>
  )
}
