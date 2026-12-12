// A test's full history: the chart with stepped lab ranges, the exact-value table under it, and an inspector
// for the selected result (printed text, conversion and its source, range, lab, correction) with
// "Open source page", which shows the original page with that row outlined.
import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowLeft, FileSearch, FlaskConical, PencilLine, RefreshCw } from 'lucide-react'
import type { HistoryPointDetail, Profile, TestHistoryView } from '../../../shared/types'
import { getApi } from '../api'
import { Dialog } from '../components/Dialog'
import { HistoryChart } from '../components/HistoryChart'
import { SourcePage } from '../components/SourcePage'
import { StatusPill } from '../components/StatusPill'
import { TestIcon } from '../components/TestIcon'
import { errorText } from '../lib/errors'
import { fmtDate, fmtRate, fmtValue, measureDecimals, plural, rateBasis, unitLabel, rangeText } from '../lib/format'

function factorText(f: number): string {
  return Number(f.toPrecision(6)).toString()
}

export function PageViewerDialog({ point, onClose }: { point: HistoryPointDetail; onClose: () => void }) {
  return (
    <Dialog title={`Source page: ${point.labName}, ${fmtDate(point.collectedAt)}`} onClose={onClose} size="page">
      <p className="caption">
        {point.box ? 'The result is outlined in yellow.' : "This result's place on the page wasn't recorded, so nothing is outlined."} Printed “{point.original.text}
        {point.original.unit ? ` ${point.original.unit}` : ''}”.
      </p>
      <SourcePage sourceFileId={point.sourceFileId} highlight={point.box} label={`Report from ${point.labName}, ${fmtDate(point.collectedAt)}`} className="source-dialog" />
    </Dialog>
  )
}

function Inspector({ point, unit, onOpenSource }: { point: HistoryPointDetail; unit: string; onOpenSource: () => void }) {
  const c = point.conversion
  return (
    <section className="side-section" aria-labelledby="inspect-title">
      <h2 id="inspect-title" className="section-title">
        Result of {fmtDate(point.collectedAt)}
      </h2>
      <div className="value-box">
        <div className="value-box-main">
          {point.measure ? (
            <span className={point.status === 'high' || point.status === 'low' ? 'big-value is-out' : 'big-value'}>
              {fmtValue(point.measure)} <span className="big-unit">{unitLabel(point.measure.unit)}</span>
            </span>
          ) : (
            <span className="big-value">—</span>
          )}
          <StatusPill status={point.status} check />
        </div>
        <p className="caption">{point.ref ? `Lab range that day: ${rangeText(point.ref)} ${unit}` : 'The lab gave no range that day.'}</p>
      </div>
      <dl className="facts">
        <dt>Printed</dt>
        <dd>
          “{point.original.text}
          {point.original.unit ? ` ${point.original.unit}` : ''}”{point.original.refText ? `, range “${point.original.refText}”` : ''}
        </dd>
        <dt>Shown as</dt>
        <dd>
          {c ? (
            <>
              Converted from {c.from} to {c.to}, factor {factorText(c.factor)} (rule {c.ruleId}, version {c.ruleVersion}).
              <span className="caption facts-source">Source: {c.source}</span>
            </>
          ) : (
            'In the unit the lab printed.'
          )}
        </dd>
        <dt>Lab</dt>
        <dd>{point.labName}</dd>
        <dt>Collected</dt>
        <dd>{fmtDate(point.collectedAt)}</dd>
        {point.corrected && (
          <>
            <dt>Corrected</dt>
            <dd className="facts-flag">
              <PencilLine aria-hidden="true" size={16} />
              You corrected this result during review.
            </dd>
          </>
        )}
        {point.note && (
          <>
            <dt>Note</dt>
            <dd>{point.note}</dd>
          </>
        )}
      </dl>
      <button type="button" className="row-button" onClick={onOpenSource} disabled={!point.sourceFileId}>
        <FileSearch aria-hidden="true" size={18} />
        <span>{point.sourceFileId ? 'Open source page' : 'No original file stored'}</span>
      </button>
    </section>
  )
}

export function HistoryScreen({ profile, testId: openedId, onBack }: { profile: Profile | null; testId: string; onBack: () => void }) {
  // An own test merged into a known test (N-020) goes on showing that test's history.
  const [testId, setTestId] = useState(openedId)
  useEffect(() => setTestId(openedId), [openedId])
  const [mergeTo, setMergeTo] = useState('')
  const [mergeBusy, setMergeBusy] = useState(false)
  const [mergeError, setMergeError] = useState<string | null>(null)
  const [view, setView] = useState<TestHistoryView | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [viewer, setViewer] = useState<HistoryPointDetail | null>(null)
  const [unitBusy, setUnitBusy] = useState(false)
  const [unitError, setUnitError] = useState<string | null>(null)
  const heading = useRef<HTMLHeadingElement>(null)

  const load = useCallback(async () => {
    if (!profile) return
    setError(null)
    try {
      const api = await getApi()
      const v = await api.history.test(profile.id, testId)
      setView(v)
      setSelectedId((prev) => (prev && v.points.some((p) => p.resultId === prev) ? prev : (v.points[v.points.length - 1]?.resultId ?? null)))
    } catch (e) {
      setError(errorText(e))
    }
  }, [profile, testId])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    if (view) heading.current?.focus()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view === null])

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && !document.querySelector('dialog[open]')) onBack()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onBack])

  const setUnit = async (unit: string): Promise<void> => {
    if (!profile || !view) return
    setUnitBusy(true)
    setUnitError(null)
    try {
      const api = await getApi()
      await api.history.setDisplayUnit(profile.id, testId, unit === view.test.defaultUnit ? null : unit)
      setView(await api.history.test(profile.id, testId))
    } catch (e) {
      setUnitError(`Couldn't switch the unit. ${errorText(e)}`)
    } finally {
      setUnitBusy(false)
    }
  }

  const merge = async (): Promise<void> => {
    if (!profile || !view || !mergeTo) return
    setMergeBusy(true)
    setMergeError(null)
    try {
      const api = await getApi()
      const v = await api.history.mergeOwnTest(profile.id, view.test.id, mergeTo)
      setTestId(v.test.id)
      setView(v)
      setMergeTo('')
    } catch (e) {
      setMergeError(`Couldn't join the results. ${errorText(e)}`)
    } finally {
      setMergeBusy(false)
    }
  }

  const back = (
    <button type="button" className="btn btn-secondary" onClick={onBack}>
      <ArrowLeft aria-hidden="true" size={18} />
      Latest results
    </button>
  )

  if (!profile || error)
    return (
      <div className="page-narrow">
        <div className="panel placeholder error-panel" role="alert">
          <h1 className="page-title">Couldn't load this test's history</h1>
          <p className="caption error-detail">{error ?? 'No profile is open.'}</p>
          <div className="empty-actions">
            {profile && (
              <button type="button" className="btn btn-primary" onClick={() => void load()}>
                <RefreshCw aria-hidden="true" size={18} />
                Try again
              </button>
            )}
            {back}
          </div>
        </div>
      </div>
    )
  if (!view)
    return (
      <div className="page-wide" aria-busy="true">
        <p className="status-line" role="status">
          Loading the history…
        </p>
      </div>
    )

  const unit = unitLabel(view.displayUnit ?? view.test.defaultUnit ?? '')
  const point = view.points.find((p) => p.resultId === selectedId) ?? null
  const newestFirst = [...view.points].reverse()
  const dec = Math.max(0, ...view.points.filter((p) => p.measure).map((p) => measureDecimals(p.measure!)))
  const rateText = view.rate.status === 'ok' ? `${fmtRate(view.rate.perYear, dec)} ${unit} per year` : 'Too few results for a rate per year'

  return (
    <div className="latest history">
      <div className="latest-main">
        <div className="history-head">
          {back}
          <div className="side-test-head">
            <span className="side-test-icon">
              <TestIcon icon={view.test.icon} size={24} />
            </span>
            <div className="stack">
              <h1 className="side-title" tabIndex={-1} ref={heading}>
                {view.test.name}
              </h1>
              <p className="caption">
                {[view.test.description, plural(view.points.length, 'result', 'results'), `${rateText} (${rateBasis(view.rate)})`].filter(Boolean).join(' · ')}
              </p>
            </div>
          </div>
          <label className="unit-switch">
            <span className="caption">Show in</span>
            {view.unitChoices.length > 1 ? (
              <select value={unit} onChange={(e) => void setUnit(e.target.value)} disabled={unitBusy}>
                {view.unitChoices.map((u) => (
                  <option key={u} value={u}>
                    {unitLabel(u)}
                  </option>
                ))}
              </select>
            ) : (
              <span className="unit-only">{unit || 'its own unit'}</span>
            )}
          </label>
        </div>
        {unitError && (
          <p className="field-error" role="alert">
            {unitError}
          </p>
        )}
        {view.test.own && view.mergeChoices && (
          <div className="notice notice-ask own-test-note">
            <FlaskConical aria-hidden="true" size={20} className="notice-icon" />
            <div className="stack">
              <p>
                This test is not in HealthLine's list, so it is kept under the name the lab printed. If it is a test HealthLine knows, choose it: these results
                join that test's history, and the lab's name for it is remembered.
              </p>
              <div className="own-merge">
                <label htmlFor="own-merge" className="caption">
                  Same as
                </label>
                <select id="own-merge" className="input" value={mergeTo} onChange={(e) => setMergeTo(e.target.value)} disabled={mergeBusy}>
                  <option value="">Choose a test</option>
                  {[...new Set(view.mergeChoices.map((t) => t.category))].map((category) => (
                    <optgroup key={category} label={category}>
                      {view.mergeChoices!.filter((t) => t.category === category).map((t) => (
                        <option key={t.testId} value={t.testId}>
                          {t.name}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
                <button type="button" className="btn btn-ink" onClick={() => void merge()} disabled={!mergeTo || mergeBusy}>
                  Join results
                </button>
              </div>
              {mergeError && (
                <p className="field-error" role="alert">
                  {mergeError}
                </p>
              )}
            </div>
          </div>
        )}

        <div className="panel history-chart-panel">
          {view.points.length ? (
            <HistoryChart
              points={view.points}
              unit={unit}
              testName={view.test.name}
              selectedId={selectedId}
              onSelect={setSelectedId}
              onOpen={(id) => {
                const p = view.points.find((x) => x.resultId === id)
                if (p?.sourceFileId) setViewer(p)
              }}
            />
          ) : (
            <p className="panel-note">No confirmed results can be charted in {unit} yet.</p>
          )}
          <p className="caption chart-key">
            Shaded bands show the lab range that applied on each date; a dashed vertical line marks where it changed. Results printed with &lt; or &gt; are drawn as brackets and never joined by the line.
          </p>
        </div>

        <div className="panel table-panel">
          <div className="table-scroll">
            <table className="results history-table" role="grid" aria-label={`Every ${view.test.name} result, newest first, in ${unit}`} aria-readonly="true">
              <thead>
                <tr>
                  <th scope="col">Collected</th>
                  <th scope="col" className="num">
                    Result
                  </th>
                  <th scope="col">
                    <span className="sr-only">Unit</span>
                  </th>
                  <th scope="col" className="num">
                    Lab range
                  </th>
                  <th scope="col">Printed</th>
                  <th scope="col">Lab</th>
                  <th scope="col">Status</th>
                </tr>
              </thead>
              <tbody
                onKeyDown={(e) => {
                  const i = newestFirst.findIndex((p) => p.resultId === selectedId)
                  let next = -1
                  if (e.key === 'ArrowDown') next = Math.min(newestFirst.length - 1, i + 1)
                  else if (e.key === 'ArrowUp') next = Math.max(0, i - 1)
                  else if (e.key === 'Enter' && point?.sourceFileId) {
                    e.preventDefault()
                    setViewer(point)
                    return
                  }
                  if (next < 0) return
                  e.preventDefault()
                  setSelectedId(newestFirst[next].resultId)
                  ;(e.currentTarget.querySelector(`[data-result-id="${newestFirst[next].resultId}"]`) as HTMLElement | null)?.focus()
                }}
              >
                {newestFirst.map((p, idx) => {
                  const sel = p.resultId === selectedId
                  const out = p.status === 'high' || p.status === 'low'
                  return (
                    <tr
                      key={p.resultId}
                      data-result-id={p.resultId}
                      className={['row', sel && 'is-selected', out && 'is-out'].filter(Boolean).join(' ')}
                      aria-selected={sel}
                      tabIndex={sel || (!selectedId && idx === 0) ? 0 : -1}
                      onClick={() => setSelectedId(p.resultId)}
                    >
                      <th scope="row" className="test-name">
                        {fmtDate(p.collectedAt)}
                      </th>
                      <td className="c-result num">
                        <span className="value">{p.measure ? fmtValue(p.measure) : '—'}</span>
                      </td>
                      <td className="c-unit">
                        <span className="unit">{unitLabel(p.measure?.unit ?? '')}</span>
                      </td>
                      <td className="c-range num">{p.ref ? rangeText(p.ref) : <span className="muted">None given</span>}</td>
                      <td>
                        <span className="caption-ink">
                          {p.original.text}
                          {p.original.unit ? ` ${p.original.unit}` : ''}
                        </span>
                        {p.corrected && <span className="caption"> · corrected</span>}
                      </td>
                      <td>{p.labName}</td>
                      <td>
                        <StatusPill status={p.status} />
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>

        {view.excluded.length > 0 && (
          <section className="panel excluded" aria-labelledby="excluded-title">
            <h2 id="excluded-title" className="section-title section-title-sm">
              Left off the chart ({view.excluded.length})
            </h2>
            <ul className="excluded-list">
              {view.excluded.map((x) => (
                <li key={x.resultId}>
                  <strong>{fmtDate(x.collectedAt)}</strong>: “{x.text}
                  {x.unit ? ` ${x.unit}` : ''}”. {x.reason}
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>

      <aside className="side panel" aria-label="Selected result">
        {point ? <Inspector point={point} unit={unit} onOpenSource={() => setViewer(point)} /> : <p className="muted">Select a result on the chart or in the table.</p>}
      </aside>

      {viewer && <PageViewerDialog point={viewer} onClose={() => setViewer(null)} />}
    </div>
  )
}
