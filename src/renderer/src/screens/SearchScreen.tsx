// Stage 6 part 3: Search across everything (Ali 2026-12-13: "Both": a box in the header on every screen and this page).
// Railway timetable look: one panel per group, each hit a timetable row with the day first in bold capitals, the kind
// in words with its icon, and every typed word marked in signal yellow. The list fills in as the person types; every
// row is a link to where the item lives (a test's history, a lab report, a timeline row, a measurement chart, a document).
import { Fragment, useCallback, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { Activity, ChevronRight, FileText, FlaskConical, Pill, Search, Stethoscope, TestTube, Thermometer, X, type LucideIcon } from 'lucide-react'
import type { Profile, SearchGroupKey, SearchHit, SearchHitKind, SearchOpen, SearchResultLine, SearchView } from '../../../shared/types'
import { markWords } from '../../../core/search'
import { fmtDay } from '../../../core/days'
import { getApi } from '../api'
import { errorText } from '../lib/errors'
import { fmtValue, plural, statusWords, unitLabel } from '../lib/format'
import { SHELVES } from '../lib/documentKinds'
import '../styles/search.css'

const GROUP_TITLE: Record<SearchGroupKey, string> = { results: 'Lab results', timeline: 'Timeline', documents: 'Documents' }
const GROUP_IN: Record<SearchGroupKey, string> = { results: 'in lab results', timeline: 'on the timeline', documents: 'in documents' }

const shelf = (k: SearchHitKind) => SHELVES.find((s) => s.kind === k)

const KIND: Record<Exclude<SearchHitKind, 'blood_test' | 'prescription' | 'imaging' | 'visit_note' | 'other'>, { word: string; Icon: LucideIcon }> = {
  test: { word: 'Lab result', Icon: TestTube },
  report: { word: 'Lab report', Icon: FlaskConical },
  medicine: { word: 'Medicine', Icon: Pill },
  supplement: { word: 'Supplement', Icon: Pill },
  measurement: { word: 'Measurement', Icon: Activity },
  measurements: { word: 'Measurements', Icon: Activity },
  symptom: { word: 'Symptom', Icon: Stethoscope },
  illness: { word: 'Illness', Icon: Thermometer },
  note: { word: "Doctor's note", Icon: FileText }
}

function kindOf(k: SearchHitKind): { word: string; Icon: LucideIcon } {
  const s = shelf(k)
  return s ? { word: s.one === 'Other' ? 'Document' : s.one, Icon: s.Icon } : KIND[k as keyof typeof KIND]
}

/** Where a hit opens, as an app address. */
export function hrefOf(o: SearchOpen): string {
  if (o.to === 'history') return `#/history/${encodeURIComponent(o.testId)}`
  if (o.to === 'report') return `#/review/${encodeURIComponent(o.reportId)}`
  if (o.to === 'timeline') return `#/timeline/${encodeURIComponent(o.entryKey)}`
  if (o.to === 'measurement') return `#/measurement/${o.kind}`
  return `#/documents/${encodeURIComponent(o.documentId)}`
}

function openWords(o: SearchOpen): string {
  if (o.to === 'history') return 'Opens its history'
  if (o.to === 'report') return 'Opens the report'
  if (o.to === 'timeline') return 'Opens it on the timeline'
  if (o.to === 'measurement') return 'Opens the chart'
  return 'Opens the document'
}

function Marked({ text, words }: { text: string; words: string[] }) {
  return (
    <>
      {markWords(text, words).map((p, i) => (p.hit ? <mark key={i}>{p.text}</mark> : <Fragment key={i}>{p.text}</Fragment>))}
    </>
  )
}

function ResultLine({ r }: { r: SearchResultLine }) {
  const partly = r.interval?.partly ?? null
  const high = r.status === 'high' || partly === 'above'
  const out = high || r.status === 'low' || partly === 'below'
  const unit = r.measure?.unit ?? r.interval?.unit
  return (
    <li className="sr-result">
      <span className="sr-value tnum">
        {r.measure ? fmtValue(r.measure) : r.text}
        {unit && <span className="sr-unit"> {unitLabel(unit)}</span>}
      </span>
      {out ? (
        <span className="sr-flag">
          <span aria-hidden="true">{high ? '▲' : '▼'}</span> {partly ? `Partly ${high ? 'high' : 'low'}` : statusWords(r.status)}
        </span>
      ) : r.status === 'normal' ? (
        <span className="sr-ok">In range</span>
      ) : null}
      <span className="sr-result-when">
        {fmtDay(r.date)} · {r.labName}
      </span>
    </li>
  )
}

function Hit({ hit, words }: { hit: SearchHit; words: string[] }) {
  const k = kindOf(hit.kind)
  const ex = hit.excerpt
  return (
    <li>
      <a className="sr-row" href={hrefOf(hit.open)} data-search-row="">
        <span className="sr-date tnum">{hit.date ? <Marked text={fmtDay(hit.date).toUpperCase()} words={words} /> : ''}</span>
        <span className="sr-kind">
          <k.Icon aria-hidden="true" size={18} className={`sr-icon sr-icon-${hit.kind}`} />
          {k.word}
        </span>
        <span className="sr-body">
          <span className="sr-title">
            <Marked text={hit.title} words={words} />
          </span>
          {hit.detail && (
            <span className="sr-detail">
              <Marked text={hit.detail} words={words} />
            </span>
          )}
          {ex && (
            <span className="sr-excerpt">
              {ex.page !== null && <span className="sr-page">Page {ex.page}: </span>}
              <Marked text={ex.before + ex.match + ex.after} words={words} />
            </span>
          )}
          {hit.results.length > 0 && (
            <ul className="sr-results" aria-label={`${hit.title}: ${plural(hit.results.length, 'matching result', 'matching results')}${hit.count > hit.results.length ? `, newest ${hit.results.length} of ${hit.count}` : ''}`}>
              {hit.results.map((r) => (
                <ResultLine key={r.resultId} r={r} />
              ))}
              {hit.count > hit.results.length && <li className="sr-more">and {plural(hit.count - hit.results.length, 'more result', 'more results')}</li>}
            </ul>
          )}
        </span>
        <span className="sr-go">
          <span className="sr-go-words">{openWords(hit.open)}</span>
          <ChevronRight aria-hidden="true" size={18} />
        </span>
      </a>
    </li>
  )
}

type State = { kind: 'idle' } | { kind: 'ready'; view: SearchView } | { kind: 'failed'; message: string }

function summaryOf(view: SearchView): string {
  const total = view.groups.reduce((n, g) => n + g.total, 0)
  if (!total) return `Nothing matches “${view.query.trim()}”.`
  const parts = view.groups.filter((g) => g.total).map((g) => `${g.total} ${GROUP_IN[g.key]}`)
  return `Found ${total}: ${parts.join(', ')}.`
}

export function SearchScreen({ profile, initialQuery }: { profile: Profile | null; initialQuery: string }) {
  const [query, setQuery] = useState(initialQuery)
  const [state, setState] = useState<State>({ kind: 'idle' })
  const [searching, setSearching] = useState(false)
  const [again, setAgain] = useState(0)
  const input = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const profileId = profile?.id ?? null

  // The box has the focus on arrival, with the caret after what was typed in the header.
  useEffect(() => {
    const el = input.current
    if (!el) return
    el.focus()
    el.setSelectionRange(el.value.length, el.value.length)
  }, [])

  // Words arriving from outside (letters typed in the header while this page opened, Back and Forward) replace the box's.
  const first = useRef(true)
  useEffect(() => {
    if (first.current) {
      first.current = false
      return
    }
    setQuery(initialQuery)
  }, [initialQuery])

  // The address keeps the words, so Back from an opened item returns to the same list (no new history entry per key).
  useEffect(() => {
    const hash = query ? `#/search/${encodeURIComponent(query)}` : '#/search'
    if (window.location.hash !== hash) window.history.replaceState(null, '', hash)
  }, [query])

  // Fills in as the person types; an older answer arriving late never replaces a newer one.
  useEffect(() => {
    if (!profileId || !query.trim()) {
      setState({ kind: 'idle' })
      setSearching(false)
      return
    }
    let alive = true
    setSearching(true)
    const t = setTimeout(() => {
      void getApi()
        .then((api) => api.search.everything(profileId, query))
        .then(
          (view) => alive && setState({ kind: 'ready', view }),
          (e) => alive && setState({ kind: 'failed', message: errorText(e) })
        )
        .finally(() => alive && setSearching(false))
    }, 120)
    return () => {
      alive = false
      clearTimeout(t)
    }
  }, [profileId, query, again])

  // A document whose text finishes reading may now match.
  useEffect(() => {
    let off: (() => void) | null = null
    let alive = true
    void getApi().then((api) => {
      if (!alive) return
      off = api.documents.onChanged((e) => {
        if (e.profileId === profileId) setAgain((n) => n + 1)
      })
    })
    return () => {
      alive = false
      off?.()
    }
  }, [profileId])

  const current = state.kind === 'ready' && state.view.query === query
  const rows = (): HTMLAnchorElement[] => Array.from(list.current?.querySelectorAll<HTMLAnchorElement>('[data-search-row]') ?? [])

  const onInputKey = (e: KeyboardEvent<HTMLInputElement>): void => {
    if (e.key === 'ArrowDown') {
      const first = rows()[0]
      if (first) {
        e.preventDefault()
        first.focus()
      }
    } else if (e.key === 'Enter') {
      // Only a list made for the words now in the box: never one still showing while the new search runs.
      const first = current ? rows()[0] : undefined
      e.preventDefault()
      first?.click()
    } else if (e.key === 'Escape' && query) {
      e.preventDefault()
      setQuery('')
    }
  }

  const onListKey = (e: KeyboardEvent<HTMLDivElement>): void => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp' && e.key !== 'Escape') return
    const all = rows()
    const i = all.indexOf(document.activeElement as HTMLAnchorElement)
    if (i < 0) return
    e.preventDefault()
    if (e.key === 'Escape') input.current?.focus()
    else if (e.key === 'ArrowDown') all[Math.min(i + 1, all.length - 1)].focus()
    else if (i === 0) input.current?.focus()
    else all[i - 1].focus()
  }

  const clear = useCallback(() => {
    setQuery('')
    input.current?.focus()
  }, [])

  if (!profile)
    return (
      <div className="page-narrow">
        <h1 className="page-title">Search</h1>
        <p>Choose or create a profile first (the button at the top right).</p>
      </div>
    )

  const view = state.kind === 'ready' ? state.view : null
  let body: ReactNode = null
  if (state.kind === 'failed')
    body = (
      <div className="panel sr-message" role="alert">
        <p>Couldn’t search: {state.message}</p>
        <button type="button" className="btn btn-secondary" onClick={() => setAgain((n) => n + 1)}>
          Try again
        </button>
      </div>
    )
  else if (!query.trim())
    body = (
      <div className="panel sr-message">
        <h2 className="section-title">Search all of {profile.name}’s records</h2>
        <p>Lab results and reports, medicines, measurements, symptoms, illnesses, doctor’s notes and the text of documents, in one list.</p>
        <p>Try a test name, a medicine, a doctor’s name, a value such as 142, or a date such as May 2025. Every word you type must appear.</p>
        <p className="caption">Ctrl+F brings you here from any screen.</p>
      </div>
    )
  else if (view)
    body = view.groups
      .filter((g) => g.total > 0)
      .map((g) => (
        <section key={g.key} className="panel sr-group" aria-labelledby={`sr-${g.key}`}>
          <h2 className="sr-group-head" id={`sr-${g.key}`}>
            {GROUP_TITLE[g.key]}
            <span className="sr-count tnum">{g.total}</span>
          </h2>
          <ul className="sr-list">
            {g.hits.map((h) => (
              <Hit key={h.key} hit={h} words={view.words} />
            ))}
          </ul>
          {g.total > g.hits.length && (
            <p className="caption sr-cut">
              Showing the first {g.hits.length} of {g.total}. Add a word to narrow the list.
            </p>
          )}
        </section>
      ))

  const total = view ? view.groups.reduce((n, g) => n + g.total, 0) : 0
  return (
    <div className="sr-page">
      <section className="panel sr-head">
        <h1 className="page-title">Search</h1>
        <div className="sr-field">
          <Search className="sr-field-icon" aria-hidden="true" size={20} />
          <input
            ref={input}
            id="search-page-input"
            className="input"
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onInputKey}
            placeholder="Search results, timeline and documents"
            aria-label="Search everything"
            aria-describedby="sr-summary"
            maxLength={200}
            autoComplete="off"
            spellCheck={false}
          />
          {query && (
            <button type="button" className="icon-btn sr-clear" onClick={clear} aria-label="Clear the search">
              <X aria-hidden="true" size={18} />
            </button>
          )}
        </div>
        <p className="caption sr-summary" id="sr-summary" role="status">
          {query.trim() && view && view.query === query ? summaryOf(view) : query.trim() && searching ? 'Searching…' : ''}
          {view && view.query === query && view.documentsReading > 0 && ` ${plural(view.documentsReading, 'document is', 'documents are')} still being read and may match when done.`}
        </p>
      </section>
      <div className="sr-groups" ref={list} onKeyDown={onListKey} aria-busy={!current && searching}>
        {body}
        {view && query.trim() && view.query === query && total === 0 && state.kind === 'ready' && (
          <div className="panel sr-message">
            <p>Nothing matches “{query.trim()}”. Every word must appear somewhere in one item, so try fewer words.</p>
            <button type="button" className="link-button" onClick={clear}>
              Clear the search
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
