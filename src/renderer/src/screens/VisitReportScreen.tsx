// Stage 6 part 5: Prepare visit report (Ali N-028, direction A "Checklist beside page", docs/mockups/stage6-visit-a.png).
// Left: the date range and a checklist of what can go in. Right: the PDF itself, made by the main process from the
// store each time a tick changes, drawn with pdf.js, so the preview is exactly the file that is saved.
// Values are never typed or changed here; the renderer only sends back which ids are ticked.
import { type ReactNode, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import { ArrowLeft, CalendarDays, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Download, FolderOpen, RefreshCw } from 'lucide-react'
import { pickVisitReport, presetRange, visitCandidates, defaultSelection, normaliseRange, type VisitPreset } from '../../../core/visit'
import { fmtDay, isDay } from '../../../core/days'
import type { Profile, VisitData, VisitSelection } from '../../../shared/types'
import { getApi } from '../api'
import { errorText } from '../lib/errors'
import { plural } from '../lib/format'
import { loadPdfBytes } from '../lib/pdf'
import { drawPdfPage } from '../lib/docs'
import '../styles/visit-report.css'

type Load = { state: 'loading' } | { state: 'error'; message: string } | { state: 'ready'; data: VisitData }
type Preview = { state: 'making' | 'ready'; doc: PDFDocumentProxy | null } | { state: 'error'; doc: PDFDocumentProxy | null; message: string }
type SaveState = { state: 'idle' } | { state: 'saving' } | { state: 'saved'; fileName: string } | { state: 'error'; message: string }
type SectionKey = 'findings' | 'tests' | 'medicines' | 'questions'

const TESTS_SHOWN = 8
const PREVIEW_DELAY_MS = 250

function Check({ checked, mixed = false, onChange, label, id }: { checked: boolean; mixed?: boolean; onChange: (on: boolean) => void; label?: string; id?: string }) {
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = mixed
  }, [mixed])
  return <input ref={ref} id={id} type="checkbox" className="vr-check" checked={checked} aria-label={label} onChange={(e) => onChange(e.target.checked)} />
}

export function VisitReportScreen({ profile, onBack }: { profile: Profile | null; onBack: () => void }) {
  const profileId = profile?.id ?? null
  const [load, setLoad] = useState<Load>({ state: 'loading' })
  const [sel, setSel] = useState<VisitSelection | null>(null)
  const [preset, setPreset] = useState<VisitPreset | 'custom'>('12-months')
  const [rangeOpen, setRangeOpen] = useState(false)
  const [closed, setClosed] = useState<Set<SectionKey>>(new Set())
  const [allTests, setAllTests] = useState(false)
  const [preview, setPreview] = useState<Preview>({ state: 'making', doc: null })
  const [page, setPage] = useState(1)
  const [attempt, setAttempt] = useState(0)
  const [save, setSave] = useState<SaveState>({ state: 'idle' })
  const heading = useRef<HTMLHeadingElement>(null)

  const refresh = useCallback(async () => {
    if (!profileId) return
    setLoad({ state: 'loading' })
    try {
      const data = await (await getApi()).visit.data(profileId)
      const r = presetRange(data, '12-months')!
      setSel(defaultSelection(data, r.from, r.to))
      setPreset('12-months')
      setLoad({ state: 'ready', data })
    } catch (e) {
      setLoad({ state: 'error', message: errorText(e) })
    }
  }, [profileId])

  useEffect(() => {
    void refresh().then(() => heading.current?.focus())
  }, [refresh])

  // The preview: a new PDF a moment after the last change; answers to older requests are dropped.
  const seq = useRef(0)
  useEffect(() => {
    if (!profileId || !sel) return
    const n = ++seq.current
    setPreview((p) => ({ state: 'making', doc: p.doc }))
    const timer = window.setTimeout(async () => {
      try {
        const bytes = await (await getApi()).visit.preview(profileId, sel)
        const doc = await loadPdfBytes(bytes)
        if (n !== seq.current) {
          void doc.loadingTask.destroy()
          return
        }
        setPreview((p) => {
          if (p.doc && p.doc !== doc) void p.doc.loadingTask.destroy()
          return { state: 'ready', doc }
        })
        setPage((pg) => Math.min(pg, doc.numPages))
      } catch (e) {
        if (n === seq.current) setPreview((p) => ({ state: 'error', doc: p.doc, message: errorText(e) }))
      }
    }, PREVIEW_DELAY_MS)
    return () => window.clearTimeout(timer)
  }, [profileId, sel, attempt])

  // A "Saved" or error line belongs to the ticks it was made from.
  useEffect(() => {
    setSave((s) => (s.state === 'saved' || s.state === 'error' ? { state: 'idle' } : s))
  }, [sel])
  // Leaving the screen: a preview still being made is dropped (and freed) when it arrives.
  useEffect(
    () => () => {
      seq.current++
    },
    []
  )

  // Every page of the PDF in one scrolling column, like a word processor, at the width of the preview column.
  const paper = useRef<HTMLDivElement>(null)
  const pageEls = useRef<(HTMLCanvasElement | null)[]>([])
  const [fit, setFit] = useState(640)
  useLayoutEffect(() => {
    const el = paper.current
    if (!el) return
    const update = (): void => setFit(Math.max(260, Math.min(760, el.clientWidth - 48)))
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => ro.disconnect()
  }, [load.state])
  const doc = preview.doc
  // Page sizes up front, so the column keeps its height while a new preview is drawn.
  const [ratios, setRatios] = useState<number[]>([])
  useEffect(() => {
    if (!doc) return
    let alive = true
    Promise.all(Array.from({ length: doc.numPages }, (_, i) => doc.getPage(i + 1).then((p) => p.getViewport({ scale: 1 })))).then(
      (vps) => alive && setRatios(vps.map((v) => v.height / v.width)),
      () => undefined
    )
    return () => {
      alive = false
    }
  }, [doc])

  // The page in view: the one under a line a third of the way down the visible part of the column (the last one once
  // scrolled to the end). The column scrolls on its own in wide windows and with the window in narrow ones.
  const frame = useRef(0)
  const readPage = useCallback(() => {
    const area = paper.current
    const els = pageEls.current.filter((e): e is HTMLCanvasElement => !!e)
    if (!area || !els.length) return
    const r = area.getBoundingClientRect()
    const barBottom = document.querySelector('.vr-toolbar')?.getBoundingClientRect().bottom ?? 0 // sticky above the pages in narrow windows
    const top = Math.max(r.top, barBottom)
    const bottom = Math.min(r.bottom, window.innerHeight)
    const own = area.scrollHeight > area.clientHeight + 1
    const root = document.scrollingElement ?? document.documentElement
    const atEnd = own ? area.scrollTop > 2 && area.scrollTop + area.clientHeight >= area.scrollHeight - 2 : root.scrollTop > 2 && root.scrollTop + root.clientHeight >= root.scrollHeight - 2 && r.bottom <= window.innerHeight
    let n = 1
    if (atEnd) n = els.length
    else {
      const probe = top + (bottom - top) / 3
      els.forEach((e, i) => {
        if (e.getBoundingClientRect().top <= probe) n = i + 1
      })
    }
    setPage(n)
  }, [])
  useEffect(() => {
    const onScroll = (): void => {
      cancelAnimationFrame(frame.current)
      frame.current = requestAnimationFrame(readPage)
    }
    document.addEventListener('scroll', onScroll, { capture: true, passive: true })
    window.addEventListener('resize', onScroll)
    return () => {
      document.removeEventListener('scroll', onScroll, { capture: true })
      window.removeEventListener('resize', onScroll)
      cancelAnimationFrame(frame.current)
    }
  }, [readPage])
  const goTo = (n: number): void => {
    pageEls.current[n - 1]?.scrollIntoView({ block: 'start' })
    setPage(n)
  }

  // Free the last PDF when leaving the screen.
  const docRef = useRef<PDFDocumentProxy | null>(null)
  useEffect(() => {
    docRef.current = doc
  }, [doc])
  useEffect(() => () => void docRef.current?.loadingTask.destroy(), [])

  const data = load.state === 'ready' ? load.data : null
  const cand = useMemo(() => (data && sel ? visitCandidates(data, sel.from, sel.to) : null), [data, sel])
  const report = useMemo(() => (data && sel ? pickVisitReport(data, sel) : null), [data, sel])

  if (!profileId) {
    return (
      <div className="page-narrow">
        <div className="panel placeholder">
          <h1 className="page-title">Prepare visit report</h1>
          <p>Create a profile and import a report first.</p>
        </div>
      </div>
    )
  }
  if (load.state === 'loading') return <p className="status-line vr-status" role="status">Loading your records…</p>
  if (load.state === 'error' || !data || !sel || !cand || !report)
    return (
      <div className="page-narrow">
        <div className="panel placeholder error-panel" role="alert">
          <h1 className="page-title">Couldn't load the visit report</h1>
          <p className="caption error-detail">Details: {load.state === 'error' ? load.message : 'No data.'}</p>
          <button type="button" className="btn btn-primary" onClick={() => void refresh()}>
            <RefreshCw aria-hidden="true" size={18} />
            Try again
          </button>
        </div>
      </div>
    )

  const chooseRange = (from: string, to: string, p: VisitPreset | 'custom'): void => {
    const r = normaliseRange(from, to)
    const next = defaultSelection(data, r.from, r.to)
    setSel({ ...next, questions: sel.questions }) // questions don't depend on the range: keep their ticks
    setPreset(p)
  }
  const usePreset = (p: VisitPreset): void => {
    const r = presetRange(data, p)
    if (r) chooseRange(r.from, r.to, p)
  }
  const toggle = (key: SectionKey, id: string, on: boolean): void => {
    const list = sel[key].filter((x) => x !== id)
    setSel({ ...sel, [key]: on ? [...list, id] : list })
  }
  const setAll = (key: SectionKey, ids: string[], on: boolean): void => setSel({ ...sel, [key]: on ? ids : [] })
  const flip = (key: SectionKey): void =>
    setClosed((c) => {
      const n = new Set(c)
      if (n.has(key)) n.delete(key)
      else n.add(key)
      return n
    })

  const pages = doc?.numPages ?? 0
  const lastVisit = data.lastVisit

  const doSave = async (): Promise<void> => {
    setSave({ state: 'saving' })
    try {
      const res = await (await getApi()).visit.save(profileId, sel)
      setSave(res.kind === 'saved' ? { state: 'saved', fileName: res.fileName } : { state: 'idle' })
    } catch (e) {
      setSave({ state: 'error', message: errorText(e) })
    }
  }

  const section = (key: SectionKey, title: string, ids: string[], body: ReactNode, emptyText: ReactNode, unit?: [string, string]) => {
    const on = ids.filter((id) => sel[key].includes(id)).length
    const open = !closed.has(key)
    const headId = `vr-${key}`
    return (
      <section className="vr-section" aria-labelledby={headId}>
        <div className="vr-section-head">
          {ids.length > 0 ? (
            <Check checked={on > 0 && on === ids.length} mixed={on > 0 && on < ids.length} onChange={(v) => setAll(key, ids, v)} label={`Include all ${title.toLowerCase()}`} />
          ) : (
            <span className="vr-check-gap" aria-hidden="true" />
          )}
          <h2 id={headId} className="vr-section-title">
            {title}
          </h2>
          <span className="vr-count">{ids.length > 0 ? `${on} of ${unit ? plural(ids.length, unit[0], unit[1]) : ids.length}` : 'None'}</span>
          <button type="button" className="icon-btn" aria-expanded={open} aria-controls={`${headId}-list`} aria-label={open ? `Hide ${title.toLowerCase()}` : `Show ${title.toLowerCase()}`} onClick={() => flip(key)}>
            {open ? <ChevronUp aria-hidden="true" size={18} /> : <ChevronDown aria-hidden="true" size={18} />}
          </button>
        </div>
        {open && (
          <div id={`${headId}-list`} className="vr-section-body">
            {ids.length > 0 ? body : <p className="vr-empty">{emptyText}</p>}
          </div>
        )}
      </section>
    )
  }

  const tests = allTests ? cand.tests : cand.tests.slice(0, TESTS_SHOWN)
  const rangeWords = `${fmtDay(sel.from)} – ${fmtDay(sel.to)}`

  return (
    <div className="vr-page">
      <aside className="panel vr-list" aria-labelledby="vr-title" aria-busy={save.state === 'saving'} inert={save.state === 'saving'}>
        <button type="button" className="link-button vr-back" onClick={onBack}>
          <ArrowLeft aria-hidden="true" size={16} /> Before your visit
        </button>
        <h1 id="vr-title" className="vr-title" tabIndex={-1} ref={heading}>
          Prepare visit report
        </h1>
        <p className="vr-intro">Choose the dates and what to include. The page preview is the PDF exactly as it will be saved.</p>

        <div className="vr-range">
          <div className="vr-range-row">
            <span className="vr-label" id="vr-range-label">
              Date range
            </span>
            <button type="button" className="btn btn-secondary vr-range-button" aria-expanded={rangeOpen} aria-controls="vr-range-days" aria-describedby="vr-range-label" onClick={() => setRangeOpen((o) => !o)}>
              <CalendarDays aria-hidden="true" size={18} />
              {rangeWords}
              <ChevronDown aria-hidden="true" size={16} />
            </button>
          </div>
          {rangeOpen && (
            <div id="vr-range-days" className="vr-range-days">
              <label>
                From
                <input
                  type="date"
                  value={sel.from}
                  max={data.today}
                  onChange={(e) => {
                    if (isDay(e.target.value)) chooseRange(e.target.value, sel.to, 'custom')
                  }}
                />
              </label>
              <label>
                To
                <input
                  type="date"
                  value={sel.to}
                  max={data.today}
                  onChange={(e) => {
                    if (isDay(e.target.value)) chooseRange(sel.from, e.target.value, 'custom')
                  }}
                />
              </label>
            </div>
          )}
          <div className="vr-presets" role="group" aria-label="Date range presets">
            <button type="button" className={`btn vr-preset${preset === 'last-visit' ? ' is-on' : ''}`} aria-pressed={preset === 'last-visit'} disabled={!lastVisit} onClick={() => usePreset('last-visit')}>
              Since last visit
            </button>
            <button type="button" className={`btn vr-preset${preset === '12-months' ? ' is-on' : ''}`} aria-pressed={preset === '12-months'} onClick={() => usePreset('12-months')}>
              12 months
            </button>
            <button type="button" className={`btn vr-preset${preset === 'all' ? ' is-on' : ''}`} aria-pressed={preset === 'all'} onClick={() => usePreset('all')}>
              All
            </button>
          </div>
          <p className="caption vr-visit-note">
            {lastVisit ? `Last visit: ${lastVisit.title}, ${fmtDay(lastVisit.day)}` : 'Add a doctor’s note on the Timeline to use “Since last visit”.'}
          </p>
        </div>

        {section(
          'findings',
          'Key changes',
          cand.findings.map((f) => f.key),
          <ul className="vr-items">
            {cand.findings.map((f) => (
              <li key={f.key}>
                <label className="vr-item">
                  <Check checked={sel.findings.includes(f.key)} onChange={(v) => toggle('findings', f.key, v)} />
                  <span className="vr-item-text">
                    {f.text}
                    <span className="caption vr-evidence"> {f.evidence}</span>
                  </span>
                  {f.ai && <span className="caption ai-tag vr-ai">AI-generated</span>}
                </label>
              </li>
            ))}
          </ul>,
          'Nothing stands out in this range.'
        )}

        {section(
          'tests',
          'Results',
          cand.tests.map((t) => t.series.key),
          <>
            <ul className="vr-items">
              {tests.map((t) => (
                <li key={t.series.key}>
                  <label className="vr-item vr-item-test">
                    <Check checked={sel.tests.includes(t.series.key)} onChange={(v) => toggle('tests', t.series.key, v)} />
                    <span className="vr-item-text">
                      {t.series.name}
                      {t.series.calculated && <span className="vr-calc">Calculated</span>}
                    </span>
                    <span className="vr-values">{plural(t.values.length, 'value', 'values')}</span>
                  </label>
                </li>
              ))}
            </ul>
            {cand.tests.length > TESTS_SHOWN && (
              <button type="button" className="link-button vr-more" onClick={() => setAllTests((a) => !a)}>
                {allTests ? 'Show fewer tests' : `Show ${plural(cand.tests.length - TESTS_SHOWN, 'more test', 'more tests')}`}
              </button>
            )}
          </>,
          'No confirmed results in this range.',
          ['test', 'tests']
        )}

        {section(
          'medicines',
          'Medicine changes',
          cand.medicines.map((m) => m.key),
          <ul className="vr-items">
            {cand.medicines.map((m) => (
              <li key={m.key}>
                <label className="vr-item">
                  <Check checked={sel.medicines.includes(m.key)} onChange={(v) => toggle('medicines', m.key, v)} />
                  <span className="vr-item-text">
                    <span className="vr-day">{fmtDay(m.day)}</span> <strong>{m.name}</strong> · {m.text}
                  </span>
                </label>
              </li>
            ))}
          </ul>,
          'No medicines started, changed or stopped in this range.'
        )}

        {section(
          'questions',
          'Your questions',
          cand.questions.map((q) => q.id),
          <ol className="vr-items">
            {cand.questions.map((q, i) => (
              <li key={q.id}>
                <label className="vr-item">
                  <Check checked={sel.questions.includes(q.id)} onChange={(v) => toggle('questions', q.id, v)} />
                  <span className="vr-item-text">
                    {i + 1}. {q.text}
                  </span>
                  {q.ai && <span className="caption ai-tag vr-ai">AI draft</span>}
                </label>
              </li>
            ))}
          </ol>,
          <>
            No questions yet.{' '}
            <button type="button" className="link-button" onClick={onBack}>
              Add them on Before your visit
            </button>
          </>
        )}
      </aside>

      <section className="vr-preview" aria-label="Report preview">
        <div className="vr-toolbar">
          <div className="vr-pager">
            <button type="button" className="icon-btn vr-page-btn" aria-label="Previous page" disabled={page <= 1} onClick={() => goTo(page - 1)}>
              <ChevronLeft aria-hidden="true" size={20} />
            </button>
            <span className="vr-page-count" aria-live="polite">
              {pages ? `Page ${Math.min(page, pages)} of ${pages}` : 'Page –'}
            </span>
            <button type="button" className="icon-btn vr-page-btn" aria-label="Next page" disabled={page >= pages} onClick={() => goTo(page + 1)}>
              <ChevronRight aria-hidden="true" size={20} />
            </button>
          </div>
          <button type="button" className="btn btn-primary btn-large vr-save" disabled={report.empty || save.state === 'saving'} onClick={() => void doSave()}>
            <Download aria-hidden="true" size={18} />
            {save.state === 'saving' ? 'Saving…' : 'Save as PDF'}
          </button>
        </div>
        <div className="vr-status-row" role="status">
          {report.empty && <span>Tick at least one item to save a report.</span>}
          {preview.state === 'making' && !report.empty && <span>Updating the preview…</span>}
          {save.state === 'saved' && (
            <span className="vr-saved">
              Saved {save.fileName}
              <button type="button" className="link-button" onClick={() => void getApi().then((api) => api.visit.showSaved())}>
                <FolderOpen aria-hidden="true" size={16} /> Show in folder
              </button>
            </span>
          )}
        </div>
        {save.state === 'error' && (
          <p className="vr-problem" role="alert">
            Couldn't save the report. {save.message}{' '}
            <button type="button" className="link-button" onClick={() => void doSave()}>
              Try again
            </button>
          </p>
        )}
        {preview.state === 'error' && (
          <p className="vr-problem" role="alert">
            Couldn't update the preview{preview.doc ? ', so the page shown is out of date' : ''}. {preview.message}{' '}
            <button type="button" className="link-button" onClick={() => setAttempt((a) => a + 1)}>
              Try again
            </button>
          </p>
        )}
        <div className="vr-paper-area" ref={paper}>
          {doc ? (
            <div className="vr-pages">
              {Array.from({ length: pages }, (_, i) => (
                <VisitPage
                  key={i}
                  doc={doc}
                  n={i + 1}
                  width={fit}
                  ratio={ratios[i] ?? 297 / 210}
                  updating={preview.state !== 'ready'}
                  label={`Visit report, page ${i + 1} of ${pages}`}
                  canvasRef={(el) => {
                    pageEls.current[i] = el
                  }}
                />
              ))}
            </div>
          ) : (
            preview.state !== 'error' && <p className="vr-making">Making the preview…</p>
          )}
        </div>
      </section>
    </div>
  )
}

/** One page of the visit report preview, redrawn when the PDF changes. */
function VisitPage({ doc, n, width, ratio, updating, label, canvasRef }: { doc: PDFDocumentProxy; n: number; width: number; ratio: number; updating: boolean; label: string; canvasRef: (el: HTMLCanvasElement | null) => void }) {
  const canvas = useRef<HTMLCanvasElement | null>(null)
  useEffect(() => {
    const c = canvas.current
    if (!c) return
    const drawing = drawPdfPage(doc, n, c, width)
    drawing.done.catch(() => undefined)
    return () => drawing.cancel()
  }, [doc, n, width])
  return (
    <canvas
      ref={(el) => {
        canvas.current = el
        canvasRef(el)
      }}
      className={`vr-paper${updating ? ' is-updating' : ''}`}
      style={{ width, height: Math.round(width * ratio) }}
      role="img"
      aria-label={label}
    />
  )
}
