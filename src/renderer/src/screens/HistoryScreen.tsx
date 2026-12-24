// A test's full history: the chart with stepped lab ranges, the exact-value table under it, and an inspector
// for the selected result (printed text, conversion and its source, range, lab, correction) with
// "Open source page", which shows the original page with that row outlined.
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { ArrowLeft, Calculator, FileSearch, FlaskConical, Info, PencilLine, RefreshCw, Target, TriangleAlert } from 'lucide-react'
import type { ChangeVerdictInfo, HistoryPointDetail, PersonalTarget, Profile, TestHistoryView, TimelineView, UnusualInfo } from '../../../shared/types'
import { getApi } from '../api'
import { Dialog } from '../components/Dialog'
import { HistoryChart, type ChartEvent } from '../components/HistoryChart'
import { SourcePage } from '../components/SourcePage'
import { StatusPill } from '../components/StatusPill'
import { TestIcon } from '../components/TestIcon'
import { errorText } from '../lib/errors'
import { useTurns } from '../lib/turns'
import { markLatestStale } from '../lib/latestStale'
import { readTypedLimit } from '../../../core/parse'
import { fmtDate, fmtNum, fmtPct, fmtRate, fmtSigned, fmtValue, isoTime, measureDecimals, plural, rateBasis, unitLabel, rangeText } from '../lib/format'
import '../styles/measurement.css'

/** Which timeline events the history chart shows (Stage 6). Remembered in localStorage. */
export interface ChartEventChoice {
  medicines: boolean
  illnesses: boolean
}

const EVENTS_KEY = 'healthline.chartEvents'

function readEventChoice(): ChartEventChoice {
  try {
    const v = JSON.parse(localStorage.getItem(EVENTS_KEY) ?? 'null') as Partial<ChartEventChoice> | null
    return { medicines: v?.medicines === true, illnesses: v?.illnesses === true }
  } catch {
    return { medicines: false, illnesses: false }
  }
}

function saveEventChoice(c: ChartEventChoice): void {
  try {
    localStorage.setItem(EVENTS_KEY, JSON.stringify(c))
  } catch {
    // Storage unavailable: the choice lasts until the screen closes.
  }
}

const DAY = 24 * 60 * 60 * 1000

/**
 * Chart events from the timeline: for each medicine, one at every span start ("Atorvastatin 10 mg", then
 * "Atorvastatin 20 mg" at a dose change) and "Atorvastatin stopped" where taking it ended (the last span's end,
 * or a gap before it was started again); one per illness or symptom (notes are left out).
 */
export function timelineChartEvents(view: TimelineView, choice: ChartEventChoice): ChartEvent[] {
  const out: ChartEvent[] = []
  if (choice.medicines)
    for (const m of view.medicines) {
      m.spans.forEach((sp, i) => {
        const prev = m.spans[i - 1]
        const restart = prev?.endsOn ? isoTime(sp.startsOn) - isoTime(prev.endsOn) > DAY : false
        const dose = `${sp.dose}${sp.frequency ? ` ${sp.frequency}` : ''}`
        out.push({ key: `med-${m.id}-${sp.id}`, date: sp.startsOn, label: `${m.name} ${dose}${restart ? ' (restarted)' : ''}`.trim(), kind: 'medicine' })
        const next = m.spans[i + 1]
        if (sp.endsOn && (!next || isoTime(next.startsOn) - isoTime(sp.endsOn) > DAY))
          out.push({ key: `med-${m.id}-${sp.id}-stop`, date: sp.endsOn, label: `${m.name} stopped`, kind: 'medicine' })
      })
    }
  if (choice.illnesses)
    for (const e of view.events) {
      if (e.kind === 'note') continue
      out.push({ key: `ev-${e.id}`, date: e.startsOn, label: e.title, kind: e.kind, endDate: e.endsOn ?? view.today }) // ongoing: to today
    }
  return out
}

function factorText(f: number): string {
  return Number(f.toPrecision(6)).toString()
}

/** "30 to 150", "at least 30", "at most 150" (no unit). */
export function targetText(t: Pick<PersonalTarget, 'low' | 'high'>): string {
  if (t.low !== null && t.high !== null) return `${fmtNum(t.low)} to ${fmtNum(t.high)}`
  if (t.low !== null) return `at least ${fmtNum(t.low)}`
  return `at most ${fmtNum(t.high!)}`
}

/** A small visible "Check" mark for a possibly unusual value; the reason is in the tooltip and the accessible text. */
export function UnusualMark({ unusual }: { unusual: UnusualInfo }) {
  return (
    <span className="unusual-mark" title={unusual.text}>
      <TriangleAlert aria-hidden="true" size={14} />
      <span aria-hidden="true">Check</span>
      <span className="sr-only">Unusual value: {unusual.text}</span>
    </span>
  )
}

/** "Beyond usual variation" / "Within usual variation", with where the limit comes from as tooltip and description. */
export function VerdictWord({ verdict }: { verdict: ChangeVerdictInfo }) {
  return (
    <span className={verdict.beyond ? 'verdict-word is-beyond' : 'verdict-word'} title={verdict.basis}>
      {verdict.beyond ? 'Beyond usual variation' : 'Within usual variation'}
      <span className="sr-only">. {verdict.basis}</span>
    </span>
  )
}

type FilterKey = 'lab' | 'specimen' | 'method' | 'fasting'
const FILTER_LABEL: Record<FilterKey, string> = { lab: 'Lab', specimen: 'Sample', method: 'Method', fasting: 'Fasting' }
const NOT_RECORDED = '__none__'

function filterValue(p: HistoryPointDetail, k: FilterKey): string {
  if (k === 'lab') return p.labName || NOT_RECORDED
  if (k === 'fasting') return p.fasting === true ? 'yes' : p.fasting === false ? 'no' : NOT_RECORDED
  const v = k === 'specimen' ? p.specimen : p.method
  return v?.trim() ? v.trim() : NOT_RECORDED
}

function filterText(k: FilterKey, v: string): string {
  if (v === NOT_RECORDED) return 'Not recorded'
  if (k === 'fasting') return v === 'yes' ? 'Fasting' : 'Not fasting'
  return v
}

function TargetDialog({
  view,
  profileId,
  testKey,
  onSaved,
  onClose
}: {
  view: TestHistoryView
  profileId: string
  testKey: string
  onSaved: (v: TestHistoryView) => void
  onClose: () => void
}) {
  const t = view.target ?? null
  const units = view.unitChoices.length ? view.unitChoices : [view.displayUnit ?? view.test.defaultUnit ?? ''].filter(Boolean)
  const [low, setLow] = useState(t?.low !== null && t?.low !== undefined ? String(t.low) : '')
  const [high, setHigh] = useState(t?.high !== null && t?.high !== undefined ? String(t.high) : '')
  const [unit, setUnit] = useState(t?.unit ?? view.displayUnit ?? units[0] ?? '')
  const [note, setNote] = useState(t?.note ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [bad, setBad] = useState<'low' | 'high' | null>(null)
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, '')


  const call = async (target: { low: number | null; high: number | null; unit: string; note: string | null } | null): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      const api = await getApi()
      onSaved(await api.history.setTarget(profileId, testKey, target))
    } catch (e) {
      setError(`Couldn't save the target. ${errorText(e)}`)
      setBusy(false)
    }
  }

  const save = (): void => {
    // One reader for typed numbers (core): "1,200" is asked about, never saved as 1.2 (audit A21).
    const l = readTypedLimit(low)
    const h = readTypedLimit(high)
    setBad(null)
    if (l !== null && typeof l === 'object') {
      setBad('low')
      return setError(l.error ?? 'Type the lower limit as a number, like 30 or 4.5.')
    }
    if (h !== null && typeof h === 'object') {
      setBad('high')
      return setError(h.error ?? 'Type the upper limit as a number, like 150 or 6.2.')
    }
    if (l === null && h === null) return setError('Give a lower limit, an upper limit or both.')
    if (l !== null && h !== null && l > h) {
      setBad('low')
      return setError('The lower limit must not be above the upper limit.')
    }
    void call({ low: l, high: h, unit, note: note.trim() || null })
  }

  return (
    <Dialog
      title={t ? 'Change your target range' : 'Set your target range'}
      onClose={onClose}
      actions={
        <>
          {t && (
            <button type="button" className="btn btn-secondary target-clear" onClick={() => void call(null)} disabled={busy}>
              Clear target
            </button>
          )}
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={busy} autoFocus>
            Cancel
          </button>
          <button type="button" className="btn btn-primary" onClick={save} disabled={busy}>
            Save target
          </button>
        </>
      }
    >
      <p className="caption">A range your doctor gave you for {view.test.name}. It is drawn on the chart beside the lab range. Leave a limit empty when there is none.</p>
      <form
        className="form target-form"
        onSubmit={(e) => {
          e.preventDefault()
          save()
        }}
      >
        <div className="target-limits">
          <label className="field-label" htmlFor={`${id}-low`}>
            Lower limit
            <input id={`${id}-low`} className="input tnum" inputMode="decimal" value={low} onChange={(e) => setLow(e.target.value)} aria-invalid={bad === 'low'} />
          </label>
          <label className="field-label" htmlFor={`${id}-high`}>
            Upper limit
            <input id={`${id}-high`} className="input tnum" inputMode="decimal" value={high} onChange={(e) => setHigh(e.target.value)} aria-invalid={bad === 'high'} />
          </label>
          <label className="field-label" htmlFor={`${id}-unit`}>
            Unit
            <select id={`${id}-unit`} className="input" value={unit} onChange={(e) => setUnit(e.target.value)}>
              {(units.includes(unit) ? units : [unit, ...units]).filter(Boolean).map((u) => (
                <option key={u} value={u}>
                  {unitLabel(u)}
                </option>
              ))}
            </select>
          </label>
        </div>
        <label className="field-label" htmlFor={`${id}-note`}>
          Who gave it <span className="caption">(optional)</span>
          <input id={`${id}-note`} className="input" value={note} maxLength={200} placeholder="For example: Dr Haddad, March 2026" onChange={(e) => setNote(e.target.value)} />
        </label>
        <button type="submit" hidden tabIndex={-1} aria-hidden="true" />
      </form>
      {error && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}
    </Dialog>
  )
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
          ) : point.interval ? (
            <span className={point.status === 'high' || point.status === 'low' || point.interval.partly ? 'big-value is-out' : 'big-value'}>
              {point.qualitative} <span className="big-unit">{unitLabel(point.interval.unit)}</span>
            </span>
          ) : (
            <span className="big-value">{point.qualitative ?? '—'}</span>
          )}
          <StatusPill status={point.status} check partly={point.interval?.partly ?? null} />
        </div>
        <p className="caption">{point.ref ? `Lab range that day: ${rangeText(point.ref)} ${unit}` : 'The lab gave no range that day.'}</p>
      </div>
      <dl className="facts">
        {!point.inputIds && (
          <>
            <dt>Printed</dt>
            <dd>
              “{point.original.text}
              {point.original.unit ? ` ${point.original.unit}` : ''}”{point.original.refText ? `, range “${point.original.refText}”` : ''}
            </dd>
          </>
        )}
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
        {point.inputIds && (
          <>
            <dt>Worked out</dt>
            <dd>By HealthLine from {plural(point.inputIds.length, 'lab result', 'lab results')} of that day.</dd>
          </>
        )}
        {point.change && (
          <>
            <dt>Change</dt>
            <dd>
              {fmtSigned(point.change.abs)} {unit}
              {fmtPct(point.change.pct) ? ` (${fmtPct(point.change.pct)})` : ''} from the result before.
              {point.verdict && (
                <span className="facts-source">
                  {point.verdict.text} <span className="caption">{point.verdict.basis}</span>
                </span>
              )}
            </dd>
          </>
        )}
        {point.unusual && (
          <>
            <dt>Unusual</dt>
            <dd className="facts-flag">
              <TriangleAlert aria-hidden="true" size={16} />
              {point.unusual.text}
            </dd>
          </>
        )}
        <dt>Lab</dt>
        <dd>{point.labName}</dd>
        {point.method && !point.inputIds && (
          <>
            <dt>Method</dt>
            <dd>{point.method}</dd>
          </>
        )}
        {point.specimen && (
          <>
            <dt>Sample</dt>
            <dd>{point.specimen}</dd>
          </>
        )}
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
  const [targetOpen, setTargetOpen] = useState(false)
  const [filters, setFilters] = useState<Partial<Record<FilterKey, string>>>({})
  useEffect(() => setFilters({}), [testId])
  const heading = useRef<HTMLHeadingElement>(null)
  const [eventChoice, setEventChoice] = useState<ChartEventChoice>(readEventChoice)
  const [timeline, setTimeline] = useState<TimelineView | null>(null)
  const [timelineError, setTimelineError] = useState<string | null>(null)
  const [timelineBusy, setTimelineBusy] = useState(false)
  const wantEvents = eventChoice.medicines || eventChoice.illnesses
  const profileId = profile?.id ?? null
  const timelineLoads = useTurns()
  useEffect(() => {
    // An answer still on its way is for the person before.
    timelineLoads.next()
    setTimelineBusy(false)
    setTimeline(null)
    setTimelineError(null)
  }, [profileId, timelineLoads])

  const loadTimeline = useCallback(async () => {
    if (!profileId) return
    setTimelineBusy(true)
    setTimelineError(null)
    await timelineLoads.run(
      async () => (await getApi()).timeline.get(profileId),
      (t) => {
        setTimeline(t)
        setTimelineBusy(false)
      },
      (e) => {
        setTimelineError(errorText(e))
        setTimelineBusy(false)
      }
    )
  }, [profileId, timelineLoads])

  useEffect(() => {
    if (wantEvents && !timeline && !timelineError && !timelineBusy) void loadTimeline()
  }, [wantEvents, timeline, timelineError, timelineBusy, loadTimeline])

  const chooseEvents = (c: ChartEventChoice): void => {
    setEventChoice(c)
    saveEventChoice(c)
  }

  const loads = useTurns()
  const load = useCallback(async () => {
    if (!profile) return
    setError(null)
    await loads.run(
      async () => (await getApi()).history.test(profile.id, testId),
      (v) => {
        setView(v)
        setSelectedId((prev) => (prev && v.points.some((p) => p.resultId === prev) ? prev : (v.points[v.points.length - 1]?.resultId ?? null)))
      },
      (e) => setError(errorText(e))
    )
  }, [profile, testId, loads])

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
      // A calculated series has no default unit of its own (null = the unit its formula answered in), so its choice is sent.
      await api.history.setDisplayUnit(profile.id, testId, unit === view.test.defaultUnit && !view.calculated ? null : unit)
      markLatestStale()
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
      markLatestStale()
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
  const shownUnit = view.displayUnit ?? view.test.defaultUnit ?? ''
  const filterChoices = (['lab', 'specimen', 'method', 'fasting'] as FilterKey[])
    .map((k) => ({ key: k, values: [...new Set(view.points.map((p) => filterValue(p, k)))] }))
    .filter((f) => f.values.length > 1)
  const activeFilters = filterChoices.filter((f) => filters[f.key] && f.values.includes(filters[f.key]!))
  const visible = view.points.filter((p) => activeFilters.every((f) => filterValue(p, f.key) === filters[f.key]))
  const point = view.points.find((p) => p.resultId === selectedId) ?? null
  const newestFirst = [...visible].reverse()
  // Ranges of counts ("0 - 2") and words have no single number to draw or to work a rate out of.
  const drawable = view.points.some((p) => p.measure)
  const target = view.target ?? null
  const targetDrawn = target && target.unit === shownUnit ? target : null
  const dec = Math.max(0, ...view.points.filter((p) => p.measure).map((p) => measureDecimals(p.measure!)))
  const chartEvents = timeline && wantEvents ? timelineChartEvents(timeline, eventChoice) : undefined
  const rateText = view.rate.status === 'ok' ? `${fmtRate(view.rate.perYear, dec)} ${unit} per year` : drawable ? 'Too few results for a rate per year' : ''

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
                {[view.test.description, plural(view.points.length, 'result', 'results'), rateText && `${rateText} (${rateBasis(view.rate)})`].filter(Boolean).join(' · ')}
              </p>
              {view.calculated && (
                <p className="calc-line">
                  <Calculator aria-hidden="true" size={16} />
                  <span>
                    Calculated by HealthLine with {view.calculated.formula}, from {view.calculated.source}. Not printed by a lab.
                  </span>
                </p>
              )}
            </div>
          </div>
          <label className="unit-switch">
            <span className="caption">Show in</span>
            {view.unitChoices.length > 1 ? (
              <select value={shownUnit} onChange={(e) => void setUnit(e.target.value)} disabled={unitBusy}>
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
        <div className="target-line">
          <Target aria-hidden="true" size={18} className="target-icon" />
          <p className="target-text">
            {target ? (
              <>
                <strong>Your target:</strong>{' '}
                <span className="tnum">
                  {targetText(target)} {unitLabel(target.unit)}
                </span>
                {target.note && <span className="caption"> · from {target.note}</span>}
                {!targetDrawn && <span className="caption"> · not drawn on the chart: it is in another unit</span>}
              </>
            ) : (
              <span className="caption">No personal target range. Add one if your doctor gave you a range to aim for.</span>
            )}
          </p>
          <button type="button" className="btn btn-secondary btn-small" onClick={() => setTargetOpen(true)}>
            {target ? 'Change target' : 'Set target range'}
          </button>
        </div>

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
          {!drawable && view.points.length > 0 ? (
            <p className="panel-note">These results are ranges or words, not single numbers, so there is nothing to draw on a chart. They are listed below.</p>
          ) : visible.length ? (
            <HistoryChart
              points={visible}
              target={targetDrawn}
              events={chartEvents}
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
          {drawable && (
            <>
              <p className="caption chart-key">
                Shaded bands show the lab range that applied on each date; a dashed vertical line marks where it changed. Results printed with &lt; or &gt; are drawn as brackets and never joined by the line.
                {targetDrawn && ' The dashed outlined band is your own target range.'}
              </p>
              <div className="chart-events-choice" role="group" aria-labelledby="chart-events-label">
                <span id="chart-events-label" className="caption">
                  Show events:
                </span>
                <label className="check-label">
                  <input type="checkbox" checked={eventChoice.medicines} onChange={(e) => chooseEvents({ ...eventChoice, medicines: e.target.checked })} />
                  Medicines
                </label>
                <label className="check-label">
                  <input type="checkbox" checked={eventChoice.illnesses} onChange={(e) => chooseEvents({ ...eventChoice, illnesses: e.target.checked })} />
                  Illnesses and symptoms
                </label>
                {wantEvents && timelineBusy && !timeline && (
                  <span className="caption" role="status">
                    Loading your timeline…
                  </span>
                )}
                {wantEvents && timelineError && (
                  <span className="chart-events-error" role="alert">
                    <span className="field-error" title={timelineError}>
                      Couldn't load your timeline events.
                    </span>
                    <button type="button" className="btn btn-secondary btn-small" onClick={() => void loadTimeline()} disabled={timelineBusy}>
                      <RefreshCw aria-hidden="true" size={16} />
                      Retry
                    </button>
                  </span>
                )}
              </div>
            </>
          )}
          {(view.comparability ?? []).map((n) => (
            <p key={n} className="chart-note">
              <Info aria-hidden="true" size={16} />
              <span>{n}</span>
            </p>
          ))}
        </div>

        {filterChoices.length > 0 && (
          <div className="history-filters" role="group" aria-label="Filter results">
            {filterChoices.map((f) => (
              <label key={f.key} className="history-filter">
                <span className="caption">{FILTER_LABEL[f.key]}</span>
                <select value={filters[f.key] ?? ''} onChange={(e) => setFilters((prev) => ({ ...prev, [f.key]: e.target.value }))}>
                  <option value="">All</option>
                  {f.values.map((v) => (
                    <option key={v} value={v}>
                      {filterText(f.key, v)}
                    </option>
                  ))}
                </select>
              </label>
            ))}
            {activeFilters.length > 0 && (
              <>
                <span className="caption filter-note">
                  Showing {visible.length} of {view.points.length} results. Rate per year uses all results.
                </span>
                <button type="button" className="btn btn-secondary btn-small" onClick={() => setFilters({})}>
                  Show all
                </button>
              </>
            )}
          </div>
        )}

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
                    Change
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
                  const out = p.status === 'high' || p.status === 'low' || !!p.interval?.partly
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
                        <span className="value">{p.measure ? fmtValue(p.measure) : (p.qualitative ?? '—')}</span>
                        {p.unusual && <UnusualMark unusual={p.unusual} />}
                      </td>
                      <td className="c-unit">
                        <span className="unit">{unitLabel(p.measure?.unit ?? p.interval?.unit ?? '')}</span>
                      </td>
                      <td className="c-change num">
                        {p.change ? (
                          <span className="stack history-change">
                            <span>
                              {p.change.abs === 0 ? 'No change' : `${fmtSigned(p.change.abs)} ${unit}`}
                              {p.change.abs !== 0 && fmtPct(p.change.pct) && <span className="change-pct"> ({fmtPct(p.change.pct)})</span>}
                            </span>
                            {p.verdict && <VerdictWord verdict={p.verdict} />}
                          </span>
                        ) : (
                          <span className="muted">—</span>
                        )}
                      </td>
                      <td className="c-range num">{p.ref ? rangeText(p.ref) : <span className="muted">None given</span>}</td>
                      <td>
                        {p.inputIds ? (
                          <span className="caption-ink">Calculated</span>
                        ) : (
                          <span className="caption-ink">
                            {p.original.text}
                            {p.original.unit ? ` ${p.original.unit}` : ''}
                          </span>
                        )}
                        {p.corrected && <span className="caption"> · corrected</span>}
                      </td>
                      <td>{p.labName}</td>
                      <td>
                        <StatusPill status={p.status} partly={p.interval?.partly ?? null} />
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
      {targetOpen && (
        <TargetDialog
          view={view}
          profileId={profile.id}
          testKey={testId}
          onClose={() => setTargetOpen(false)}
          onSaved={(v) => {
            setView(v)
            setTargetOpen(false)
          }}
        />
      )}
    </div>
  )
}
