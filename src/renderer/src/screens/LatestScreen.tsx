import type { LatestView } from '../../../shared/types'
import { Masthead } from '../components/Masthead'
import { ResultsTable } from '../components/ResultsTable'
import { SideColumn } from '../components/SideColumn'
import { fmtDate } from '../lib/format'

export function LatestScreen({
  view,
  selectedId,
  onSelect,
  onOpenHistory,
  onReview,
  focusOnMount,
  onFocused,
  onUnitChanged,
  onOpenSettings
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
}) {
  const row = view.rows.find((r) => r.rowId === selectedId) ?? null
  return (
    <div className="latest">
      <div className="latest-main">
        <Masthead view={view} />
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
