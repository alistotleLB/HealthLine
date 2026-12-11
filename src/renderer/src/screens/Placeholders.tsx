import { useEffect, useRef } from 'react'
import { ArrowLeft, RefreshCw, Upload } from 'lucide-react'
import type { Profile, ResultRow } from '../../../shared/types'
import { TestIcon } from '../components/TestIcon'

function BackButton({ onBack }: { onBack: () => void }) {
  return (
    <button type="button" className="btn btn-secondary" onClick={onBack}>
      <ArrowLeft aria-hidden="true" size={18} />
      Back to latest results
    </button>
  )
}

/** Stage 0 stand-in for a test's history. Escape also goes back. */
export function HistoryPlaceholder({ row, onBack }: { row: ResultRow | null; onBack: () => void }) {
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    heading.current?.focus()
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && !document.querySelector('dialog[open]')) onBack()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onBack])
  return (
    <div className="page-narrow">
      <div className="panel placeholder">
        <div className="placeholder-head">
          {row && <TestIcon icon={row.test.icon} size={26} />}
          <h1 className="page-title" tabIndex={-1} ref={heading}>
            {row ? `${row.test.name} history` : 'Test history'}
          </h1>
        </div>
        <p>The full history of each test, with every result and its source page, arrives in Stage 4.</p>
        <BackButton onBack={onBack} />
      </div>
    </div>
  )
}

const LATER: Record<string, { title: string; stage: number; what: string }> = {
  'all-results': { title: 'All results', stage: 4, what: 'Every confirmed result across all your reports' },
  timeline: { title: 'Timeline', stage: 6, what: 'Your reports and health events in date order' },
  documents: { title: 'Documents', stage: 6, what: 'The original files of every report you import' },
  ask: { title: 'Ask my records', stage: 5, what: 'Questions about your records, answered by AI from your confirmed results' }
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

export function EmptyFirstRun({ profile, onImport, onOpenDemo, busy }: { profile: Profile | null; onImport: () => void; onOpenDemo: () => void; busy: boolean }) {
  return (
    <div className="page-wide">
      <div className="empty">
        <div className="empty-body">
          <h1 className="lab-name">{profile ? `No reports for ${profile.name} yet` : 'No reports yet'}</h1>
          <p className="empty-lead">Import a lab report (PDF, scan or phone photo) and its results will appear here, ready for you to check.</p>
          <div className="empty-actions">
            <button type="button" className="btn btn-primary btn-large" onClick={onImport}>
              <Upload aria-hidden="true" size={18} />
              Import reports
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
