import { Calculator, CircleExclamationPoint, Clock, Columns2, MapPin, TestTube } from 'lucide-react'
import type { LatestView } from '../../../shared/types'
import { fmtDate, fmtShortDate, isoParts, plural } from '../lib/format'
import { sampleLabel } from '../../../core/sample'
import { LabNameEditor, LabQuestion } from './LabName'

const MONTHS_UPPER = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC']

export function DateBlock({ iso }: { iso: string }) {
  const p = isoParts(iso)
  return (
    <div className="date-block" aria-label={`Collected ${fmtDate(iso)}`}>
      <span className="date-day" aria-hidden="true">
        {p.d}
      </span>
      <span className="date-month" aria-hidden="true">
        {MONTHS_UPPER[p.m - 1]}
      </span>
      <span className="date-year" aria-hidden="true">
        {p.y}
      </span>
    </div>
  )
}

export function Masthead({ view, onChanged }: { view: LatestView; onChanged: () => Promise<void> }) {
  const r = view.report
  const time = isoParts(r.collectedAt).time
  const meta: string[] = []
  // N-033: what kind of sample the report is about ("Blood test", "Urine test", "Semen analysis").
  const sample = sampleLabel(r.samples)
  if (sample) meta.push(sample)
  if (time) meta.push(`Collected ${time}`)
  if (r.fasting !== null) meta.push(`Fasting: ${r.fasting ? 'Yes' : 'No'}`)
  meta.push(plural(r.pages, 'page', 'pages'))
  if (r.status === 'confirmed' && r.confirmedAt)
    meta.push(r.addedAutomatically ? `Added automatically on ${fmtShortDate(r.confirmedAt, r.collectedAt)}` : `Confirmed by you on ${fmtShortDate(r.confirmedAt, r.collectedAt)}`)
  else if (r.status === 'pending_review') meta.push('Waiting for your review')

  const c = view.counts
  return (
    <div className="masthead">
      <DateBlock iso={r.collectedAt} />
      <div className="masthead-body">
        <LabNameEditor report={r} onChanged={onChanged}>
          <h1 className="lab-name">
            {r.labName}
            {r.labLocation ? `, ${r.labLocation}` : ''}
          </h1>
        </LabNameEditor>
        <p className="masthead-meta">
          {/* N-033: the line leads with the kind of sample when known, so its icon is a test tube, not a place pin. */}
          {sample ? <TestTube aria-hidden="true" size={16} /> : <MapPin aria-hidden="true" size={16} />}
          {meta.map((m, i) => (
            <span key={m}>
              {i > 0 && (
                <span className="dot" aria-hidden="true">
                  {'•'}
                </span>
              )}
              {m}
            </span>
          ))}
        </p>
        <ul className="chips" aria-label="This report">
          <li className="chip">
            <TestTube aria-hidden="true" size={17} />
            {plural(c.labResults, 'lab result', 'lab results')}
          </li>
          <li className="chip">
            <Calculator aria-hidden="true" size={17} />
            {c.calculated} calculated
          </li>
          {c.outsideRange > 0 ? (
            <li className="chip chip-alarm">
              <CircleExclamationPoint aria-hidden="true" size={17} />
              {c.outsideRange} outside lab range
            </li>
          ) : (
            <li className="chip">All inside lab range</li>
          )}
          {view.previousReport ? (
            <li>
              {/* Stage 4: the previous-report chip opens Compare two reports (previous on the left, this one on the
                  right). One chip, so the masthead keeps its single row of counts. */}
              <a
                className="chip chip-link"
                href={`#/compare/${encodeURIComponent(view.previousReport.id)}/${encodeURIComponent(r.id)}`}
                aria-label={`Previous: ${fmtDate(view.previousReport.collectedAt)}. Compare with ${fmtDate(view.previousReport.collectedAt)}`}
              >
                <Clock aria-hidden="true" size={17} />
                Previous: {fmtDate(view.previousReport.collectedAt)}
                <span className="chip-action">
                  <Columns2 aria-hidden="true" size={15} />
                  Compare
                </span>
              </a>
            </li>
          ) : (
            <li className="chip">
              <Clock aria-hidden="true" size={17} />
              No previous report
            </li>
          )}
        </ul>
        <LabQuestion report={r} onChanged={onChanged} />
      </div>
    </div>
  )
}
