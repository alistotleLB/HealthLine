import { useEffect, useState } from 'react'
import { ChevronRight, FileText, Info, TriangleAlert } from 'lucide-react'
import type { HistoryPoint, LatestView, RefRange, RemindersView, ReportSummary, ResultRow } from '../../../shared/types'
import { getApi } from '../api'
import { errorText } from '../lib/errors'
import { fmtDate, fmtNum, fmtPct, fmtSigned, fmtValue, plural, rateBasis, sourceWords, unitLabel, rangeText } from '../lib/format'
import { AiPanel, type CitedResult } from './AiPanel'
import { NextRetest, ReminderRow } from './Reminders'
import { StatusPill } from './StatusPill'
import { TestIcon } from './TestIcon'
import { TrendChart } from './TrendChart'

/** Imported reports waiting for review, each with a Review button. Also shown on the empty first screen. */
export function PendingList({ pending, onReview }: { pending: ReportSummary[]; onReview: (reportId: string) => void }) {
  return (
    <ul className="review-list">
      {pending.map((r) => (
        <li key={r.id} className="review-item">
          <FileText aria-hidden="true" size={18} className="review-icon" />
          <div className="stack">
            <span className="review-name">Report of {fmtDate(r.collectedAt)}</span>
            <span className="caption">
              {sourceWords(r.sourceKind)}, {plural(r.pages, 'page', 'pages')}
              {r.pendingNote ? ` · ${r.pendingNote}` : ''}
            </span>
          </div>
          <button type="button" className="btn btn-ink" onClick={() => onReview(r.id)} aria-label={`Review the report of ${fmtDate(r.collectedAt)}`}>
            Review
          </button>
        </li>
      ))}
    </ul>
  )
}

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
    const unit = unitLabel(row.measure.unit)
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

/** "Since your first result on 14 Feb 2022: −88 ng/mL (−70%) · 5 results over 57 months". */
export function baselineSentence(row: ResultRow): string | null {
  const b = row.fromBaseline
  if (!b || !row.measure) return null
  const unit = unitLabel(row.measure.unit)
  const pct = fmtPct(b.pct)
  const change = b.abs === 0 ? 'no change' : `${fmtSigned(b.abs)} ${unit}${pct ? ` (${pct})` : ''}`
  return `Since your first result on ${fmtDate(b.collectedAt)}: ${change} · ${plural(b.n, 'result', 'results')} over ${plural(b.months, 'month', 'months')}`
}

/** "Show in" unit switch for the selected test. Choices come from the test's history view (verified rules only). */
function UnitSwitch({ profileId, row, onChanged }: { profileId: string; row: ResultRow; onChanged: () => Promise<void> }) {
  const [choices, setChoices] = useState<{ units: string[]; defaultUnit: string | null } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    if (row.calculated || !row.measure) return
    let alive = true
    getApi()
      .then((api) => api.history.test(profileId, row.test.id))
      .then((v) => alive && setChoices({ units: v.unitChoices, defaultUnit: v.test.defaultUnit }))
      .catch(() => alive && setChoices(null))
    return () => {
      alive = false
    }
  }, [profileId, row.test.id, row.calculated, row.measure])
  if (!choices || choices.units.length < 2 || !row.measure) return null
  const change = async (unit: string): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      const api = await getApi()
      await api.history.setDisplayUnit(profileId, row.test.id, unit === choices.defaultUnit ? null : unit)
      await onChanged()
    } catch (e) {
      setError(`Couldn't switch the unit. ${errorText(e)}`)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="unit-line">
      <label className="unit-switch">
        <span className="caption">Show in</span>
        <select value={row.measure.unit} onChange={(e) => void change(e.target.value)} disabled={busy}>
          {choices.units.map((u) => (
            <option key={u} value={u}>
              {unitLabel(u)}
            </option>
          ))}
        </select>
      </label>
      {error && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}
    </div>
  )
}

function SelectedTest({
  row,
  profileId,
  reminders,
  onOpenHistory,
  onUnitChanged
}: {
  row: ResultRow
  profileId: string
  reminders: RemindersView
  onOpenHistory: () => void
  onUnitChanged: () => Promise<void>
}) {
  const [span, setSpan] = useState<'5' | 'all'>('5')
  const points = span === '5' ? row.history.slice(-5) : row.history
  const unit = unitLabel(row.measure?.unit ?? row.interval?.unit ?? '')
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
              {fmtValue(row.measure)} <span className="big-unit">{unitLabel(row.measure.unit)}</span>
            </span>
          ) : row.interval ? (
            <span className={row.status === 'high' || row.status === 'low' || row.interval.partly ? 'big-value is-out' : 'big-value'}>
              {row.qualitative} <span className="big-unit">{unitLabel(row.interval.unit)}</span>
            </span>
          ) : (
            <span className="big-value">{row.qualitative ?? '—'}</span>
          )}
          <StatusPill status={row.status} check labFlag={row.labFlag} partly={row.interval?.partly ?? null} />
        </div>
        <p className="caption">{row.ref ? `Lab range: ${rangeText(row.ref)} ${unit}` : 'The lab gave no range for this test.'}</p>
        {row.calculated && (
          <p className="caption">
            Calculated with {row.calculated.formula} from {row.calculated.source}.
          </p>
        )}
        <UnitSwitch profileId={profileId} row={row} onChanged={onUnitChanged} />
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
          {row.verdict && (
            <div className={row.verdict.beyond ? 'side-verdict is-beyond' : 'side-verdict'}>
              <p className="side-verdict-text">{row.verdict.text}</p>
              <p className="caption">{row.verdict.basis}</p>
            </div>
          )}
          {baselineSentence(row) && <p className="side-baseline tnum">{baselineSentence(row)}</p>}
          {row.unusual && (
            <p className="side-unusual">
              <TriangleAlert aria-hidden="true" size={18} className="side-unusual-icon" />
              <span>
                <strong>Check this value.</strong> {row.unusual.text}
              </span>
            </p>
          )}
        </>
      )}

      {!row.calculated && !row.test.id.startsWith('unmatched:') && (
        <ReminderRow profileId={profileId} testId={row.test.id} testName={row.test.name} view={reminders} onChanged={onUnitChanged} />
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
  onSelectRow,
  onUnitChanged,
  onOpenSettings,
  onSeeReminders
}: {
  view: LatestView
  row: ResultRow | null
  onOpenHistory: () => void
  onReview: (reportId: string) => void
  onSelectRow: (rowId: string) => void
  onUnitChanged: () => Promise<void>
  onOpenSettings: () => void
  onSeeReminders: () => void
}) {
  // Evidence cites result ids; map each (latest or earlier result) to the table row that shows its test.
  const rowFor = new Map<string, CitedResult>()
  // Lab rows first, so a creatinine result links to Creatinine, not to the eGFR row calculated from it.
  const ordered = [...view.rows].sort((a, b) => Number(a.calculated !== null) - Number(b.calculated !== null))
  for (const r of ordered) {
    for (const h of r.history)
      if (!rowFor.has(h.resultId)) rowFor.set(h.resultId, { rowId: r.rowId, testName: r.test.name, collectedAt: h.collectedAt })
    if (!rowFor.has(r.rowId)) rowFor.set(r.rowId, { rowId: r.rowId, testName: r.test.name, collectedAt: view.report.collectedAt })
  }
  return (
    <aside className="side panel" aria-label="Selected test and notes">
      {row ? (
        <SelectedTest key={row.rowId} row={row} profileId={view.profile.id} reminders={view.reminders} onOpenHistory={onOpenHistory} onUnitChanged={onUnitChanged} />
      ) : <p className="muted">Select a test to see its trend.</p>}

      <section className="side-section side-divided" aria-labelledby="review-title">
        <h2 id="review-title" className="section-title section-title-sm">
          Waiting for your review ({view.pending.length})
        </h2>
        {view.pending.length === 0 ? <p className="caption">Nothing is waiting for review.</p> : <PendingList pending={view.pending} onReview={onReview} />}
      </section>

      <AiPanel
        profileId={view.profile.id}
        reportId={view.report.id}
        initial={view.aiSummary}
        rowFor={rowFor}
        onSelectRow={onSelectRow}
        onOpenSettings={onOpenSettings}
      />

      <NextRetest view={view.reminders} onSeeAll={onSeeReminders} />
    </aside>
  )
}
