import { useEffect, useRef } from 'react'
import { ArrowLeft, PenLine, RefreshCw, Upload } from 'lucide-react'
import type { Profile, ReportSummary } from '../../../shared/types'
import { PendingList } from '../components/SideColumn'

function BackButton({ onBack }: { onBack: () => void }) {
  return (
    <button type="button" className="btn btn-secondary" onClick={onBack}>
      <ArrowLeft aria-hidden="true" size={18} />
      Back to latest results
    </button>
  )
}

const LATER: Record<string, { title: string; stage: number; what: string }> = {
  'all-results': { title: 'All results', stage: 4, what: 'Every confirmed result across all your reports' },
  timeline: { title: 'Timeline', stage: 6, what: 'Your reports and health events in date order' },
  documents: { title: 'Documents', stage: 6, what: 'The original files of every report you import' }
}

export function LaterScreen({ section, onBack }: { section: string; onBack: () => void }) {
  const info = LATER[section] ?? { title: 'This page', stage: 1, what: 'This page' }
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => heading.current?.focus(), [section])
  return (
    <div className="page-narrow">
      <div className="panel placeholder">
        <h1 className="page-title" tabIndex={-1} ref={heading}>
          {info.title}
        </h1>
        <p>
          {info.what} will appear here. It arrives in Stage {info.stage}.
        </p>
        <BackButton onBack={onBack} />
      </div>
    </div>
  )
}

export function EmptyFirstRun({
  profile,
  pending,
  onReview,
  onImport,
  onAddByHand,
  onOpenDemo,
  busy
}: {
  profile: Profile | null
  pending: ReportSummary[]
  onReview: (reportId: string) => void
  onImport: () => void
  onAddByHand: () => void
  onOpenDemo: () => void
  busy: boolean
}) {
  return (
    <div className="page-wide">
      <div className="empty">
        <div className="empty-body">
          <h1 className="lab-name">{profile ? `No ${pending.length > 0 ? 'confirmed ' : ''}reports for ${profile.name} yet` : 'No reports yet'}</h1>
          {pending.length > 0 ? (
            <section className="empty-pending" aria-labelledby="empty-review-title">
              <h2 id="empty-review-title" className="section-title section-title-sm">
                Waiting for your review ({pending.length})
              </h2>
              <p className="caption">Check each report against its page and confirm it; its results then appear here.</p>
              <PendingList pending={pending} onReview={onReview} />
            </section>
          ) : (
            <p className="empty-lead">Import a PDF lab report, or drop one anywhere on this window. Its results wait for you to check them against the page, then appear here. For a paper report, add the results by hand.</p>
          )}
          <div className="empty-actions">
            <button type="button" className="btn btn-primary btn-large" onClick={onImport}>
              <Upload aria-hidden="true" size={18} />
              Import reports
            </button>
            <button type="button" className="btn btn-secondary btn-large" onClick={onAddByHand}>
              <PenLine aria-hidden="true" size={18} />
              Add results by hand
            </button>
            <button type="button" className="link-button" onClick={onOpenDemo} disabled={busy}>
              {busy ? 'Opening the demo profile…' : 'Open the demo profile'}
            </button>
          </div>
          <p className="caption">The demo profile holds invented sample results, so you can look around first.</p>
        </div>
      </div>
    </div>
  )
}

export function Loading() {
  return (
    <div className="page-wide" aria-busy="true">
      <p className="status-line" role="status">
        Loading your latest results…
      </p>
    </div>
  )
}

/** Shown instead of the app when a release build starts without its link to the data (see api.ts). */
export function StartupError() {
  return (
    <div className="page-narrow">
      <div className="panel placeholder error-panel" role="alert">
        <h1 className="page-title">HealthLine couldn't start</h1>
        <p>Part of HealthLine didn't load, so it can't show your records. Your records have not been changed.</p>
        <p>Close HealthLine and open it again. If this keeps happening, download HealthLine again and install it over this copy.</p>
      </div>
    </div>
  )
}

export function LoadError({ message, onRetry }: { message: string; onRetry: () => void }) {
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => heading.current?.focus(), [])
  return (
    <div className="page-narrow">
      <div className="panel placeholder error-panel" role="alert">
        <h1 className="page-title" tabIndex={-1} ref={heading}>
          Couldn't load your results
        </h1>
        <p>HealthLine could not read your records just now. Try again, and if it keeps happening, restart the app.</p>
        <p className="caption error-detail">Details: {message}</p>
        <button type="button" className="btn btn-primary" onClick={onRetry}>
          <RefreshCw aria-hidden="true" size={18} />
          Try again
        </button>
      </div>
    </div>
  )
}
