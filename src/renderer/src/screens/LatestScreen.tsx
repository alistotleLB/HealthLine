import { ChevronRight } from 'lucide-react'
import type { HandResult, LatestView } from '../../../shared/types'
import { Masthead } from '../components/Masthead'
import { ResultsTable } from '../components/ResultsTable'
import { SideColumn } from '../components/SideColumn'
import { StatusPill } from '../components/StatusPill'
import { TestIcon } from '../components/TestIcon'
import { fmtDate, unitLabel } from '../lib/format'

/** Hand-entered results newer than the shown lab report (Ali, N-013): listed, never made the latest report. */
function AddedByHand({ items, onOpen }: { items: HandResult[]; onOpen: (testId: string) => void }) {
  return (
    <section className="panel by-hand" aria-labelledby="by-hand-title">
      <h2 id="by-hand-title" className="section-title section-title-sm">
        Added by hand since this report
      </h2>
      <ul className="by-hand-list">
        {items.map((r) => {
          const body = (
            <>
              <TestIcon icon={r.icon} size={20} />
              <span className="test-name">{r.testName}</span>
              <span className="by-hand-value tnum">{r.text}</span>
              <span className="by-hand-unit">{unitLabel(r.unit)}</span>
              <span className="by-hand-date">{fmtDate(r.collectedAt)}</span>
              <span className="by-hand-status">{r.status !== 'unknown' && <StatusPill status={r.status} />}</span>
            </>
          )
          return (
            <li key={r.resultId}>
              {r.testId ? (
                <button type="button" className="by-hand-row" onClick={() => onOpen(r.testId as string)} aria-label={`${r.testName} ${r.text} ${r.unit ?? ''}, ${fmtDate(r.collectedAt)}. Open history`}>
                  {body}
                  <ChevronRight aria-hidden="true" size={16} className="by-hand-go" />
                </button>
              ) : (
                <div className="by-hand-row">{body}</div>
              )}
            </li>
          )
        })}
      </ul>
    </section>
  )
}

export function LatestScreen({
  view,
  selectedId,
  onSelect,
  onOpenHistory,
  onReview,
  focusOnMount,
  onFocused,
  onUnitChanged,
  onOpenSettings,
  onOpenTest
}: {
  view: LatestView
  selectedId: string | null
  onSelect: (rowId: string) => void
  onOpenHistory: (rowId: string) => void
  onReview: (reportId: string) => void
  focusOnMount?: boolean
  onFocused?: () => void
  onUnitChanged: () => Promise<void>
  onOpenSettings: () => void
  onOpenTest: (testId: string) => void
}) {
  const row = view.rows.find((r) => r.rowId === selectedId) ?? null
  return (
    <div className="latest">
      <div className="latest-main">
        <Masthead view={view} onChanged={onUnitChanged} />
        <div className="panel table-panel">
          {view.rows.length ? (
            <ResultsTable
              rows={view.rows}
              reportDate={view.report.collectedAt}
              selectedId={selectedId}
              onSelect={onSelect}
              onOpen={onOpenHistory}
              focusOnMount={focusOnMount}
              onFocused={onFocused}
              label={`Results of ${fmtDate(view.report.collectedAt)}`}
            />
          ) : (
            <p className="panel-note">This report has no confirmed results yet.</p>
          )}
        </div>
        {view.addedByHand.length > 0 && <AddedByHand items={view.addedByHand} onOpen={onOpenTest} />}
      </div>
      <SideColumn
        view={view}
        row={row}
        onOpenHistory={() => row && onOpenHistory(row.rowId)}
        onReview={onReview}
        onSelectRow={onSelect}
        onUnitChanged={onUnitChanged}
        onOpenSettings={onOpenSettings}
      />
    </div>
  )
}
