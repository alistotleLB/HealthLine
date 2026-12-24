// Before your visit (Stage 5, Ali N-023: findings and doctor questions on their own page, like mockup C parts 1-2).
// 1 What stands out: HealthLine's findings (its own counts and periods), worded by the AI when a review exists;
//   with AI off they show in HealthLine's own sentences, which are never put in the lavender AI area.
// 2 Your questions: the saved, editable, ordered list the Stage 6 visit report will use.
import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, Check, FileText, Pencil, Plus, RefreshCw, Trash2 } from 'lucide-react'
import type { AiStatus, DoctorQuestion, HistoryFinding, HistoryReview, Profile } from '../../../shared/types'
import { getApi } from '../api'
import { Dialog } from '../components/Dialog'
import { StatusPill } from '../components/StatusPill'
import { canTryAi } from '../lib/conversations'
import { errorText } from '../lib/errors'
import '../styles/ask.css'
import { fmtDate, fmtValue, plural, rangeText, unitLabel } from '../lib/format'

type Load = { state: 'loading' } | { state: 'error'; message: string } | { state: 'ready'; review: HistoryReview; questions: DoctorQuestion[] }

const MAX_QUESTION = 300

function valuesText(f: HistoryFinding): string {
  const vals = f.points.map((p) => (p.measure ? fmtValue(p.measure) : '?'))
  const shown = (f.kind === 'sustained_change' || f.kind === 'baseline_shift') && vals.length > 2 ? `${vals[0]} → ${vals[vals.length - 1]}` : vals.join(', ')
  return shown
}

function months(n: number): string {
  return n < 1 ? 'under a month' : `${n} mo`
}

export function VisitScreen({
  profile,
  onOpenHistory,
  onOpenAsk,
  onOpenReport
}: {
  profile: Profile | null
  onOpenHistory: (testId: string) => void
  onOpenAsk: () => void
  onOpenReport: () => void
}) {
  const profileId = profile?.id ?? null
  const [load, setLoad] = useState<Load>({ state: 'loading' })
  const [status, setStatus] = useState<AiStatus | null>(null)
  const [working, setWorking] = useState<string | null>(null) // 'review' or a finding key
  const [problem, setProblem] = useState<string | null>(null)
  const [editing, setEditing] = useState<string | null>(null) // question id, or 'new'
  const [text, setText] = useState('')
  const [removing, setRemoving] = useState<DoctorQuestion | null>(null)
  const heading = useRef<HTMLHeadingElement>(null)

  const refresh = useCallback(async () => {
    if (!profileId) return
    try {
      const api = await getApi()
      const [review, questions, s] = await Promise.all([api.history.review(profileId), api.questions.list(profileId), api.ai.status()])
      setLoad({ state: 'ready', review, questions })
      setStatus(s)
    } catch (e) {
      setLoad({ state: 'error', message: errorText(e) })
    }
  }, [profileId])

  useEffect(() => {
    void refresh().then(() => heading.current?.focus())
  }, [refresh])

  const setQuestions = (questions: DoctorQuestion[]): void => setLoad((l) => (l.state === 'ready' ? { ...l, questions } : l))

  const run = async (what: string, fn: () => Promise<void>): Promise<void> => {
    setWorking(what)
    setProblem(null)
    try {
      await fn()
    } catch (e) {
      setProblem(errorText(e))
    } finally {
      setWorking(null)
    }
  }

  if (!profileId) {
    return (
      <div className="page-narrow">
        <div className="panel placeholder">
          <h1 className="page-title">Before your visit</h1>
          <p>Create a profile and import a report first.</p>
        </div>
      </div>
    )
  }
  if (load.state === 'loading') return <p className="status-line visit-page" role="status">Loading what stands out…</p>
  if (load.state === 'error')
    return (
      <div className="page-narrow">
        <div className="panel placeholder error-panel" role="alert">
          <h1 className="page-title">Couldn't load this page</h1>
          <p className="caption error-detail">Details: {load.message}</p>
          <button type="button" className="btn btn-primary" onClick={() => void refresh()}>
            <RefreshCw aria-hidden="true" size={18} />
            Try again
          </button>
        </div>
      </div>
    )

  const { review, questions } = load
  const ready = status?.state === 'ready'
  const asked = new Set(questions.map((q) => q.findingKey).filter(Boolean))

  const reword = (): Promise<void> =>
    run('review', async () => {
      const api = await getApi()
      const res = await api.ai.reviewHistory(profileId)
      if (res.kind === 'ok') setLoad((l) => (l.state === 'ready' ? { ...l, review: res.review } : l))
      else setProblem(('message' in res.status ? res.status.message : 'The AI could not answer. Try again.'))
    })

  const addFor = (f: HistoryFinding): Promise<void> =>
    run(f.key, async () => {
      const api = await getApi()
      if (ready) {
        const res = await api.ai.suggestQuestions(profileId, [f.key])
        setQuestions(res.questions)
        if (res.kind === 'failed') setProblem(('message' in res.status ? res.status.message : 'The AI could not answer. Try again.'))
      } else setQuestions(await api.questions.add(profileId, `Could we talk about my ${f.testName} results?`, f.key))
    })

  const save = (): Promise<void> =>
    run('save', async () => {
      const api = await getApi()
      setQuestions(editing === 'new' ? await api.questions.add(profileId, text, null) : await api.questions.update(editing!, text))
      setEditing(null)
      setText('')
    })

  const editor = (
    <div className="visit-editor">
      <label htmlFor="visit-question" className="sr-only">
        Question
      </label>
      <textarea id="visit-question" className="visit-input" rows={2} maxLength={MAX_QUESTION} value={text} onChange={(e) => setText(e.target.value)} autoFocus />
      <div className="visit-editor-actions">
        <button type="button" className="btn btn-ink btn-small" onClick={() => void save()} disabled={!text.trim() || working === 'save'}>
          Save
        </button>
        <button
          type="button"
          className="btn btn-secondary btn-small"
          onClick={() => {
            setEditing(null)
            setText('')
          }}
        >
          Cancel
        </button>
      </div>
    </div>
  )

  const { basedOn } = review
  return (
    <div className="visit-page">
      <article className="panel visit-sheet" aria-labelledby="visit-title">
        <header className="visit-header">
          <h1 id="visit-title" className="visit-title" tabIndex={-1} ref={heading}>
            Before your next visit
          </h1>
          <span className="visit-header-actions">
            <button type="button" className="link-button" onClick={onOpenAsk}>
              Ask my records
            </button>
            <button type="button" className="btn btn-primary" onClick={onOpenReport}>
              <FileText aria-hidden="true" size={18} />
              Prepare visit report
            </button>
          </span>
        </header>

        {problem && (
          <p className="visit-problem" role="alert">
            {problem}
          </p>
        )}

        <section className="visit-section" aria-labelledby="visit-1">
          <div className="visit-section-head">
            <h2 id="visit-1" className="visit-section-title">
              <span className="visit-num" aria-hidden="true">
                1
              </span>
              What stands out
            </h2>
            {canTryAi(status) && review.findings.length > 0 && (!review.ai || review.ai.outdated) && (
              <button type="button" className="btn btn-secondary btn-small" onClick={() => void reword()} disabled={working !== null}>
                {working === 'review' ? 'Rewording…' : review.ai ? 'Reword again with AI' : 'Reword with AI'}
              </button>
            )}
          </div>
          {review.ai?.outdated && <p className="ai-outdated visit-outdated">Outdated: your confirmed results or HealthLine’s checks changed after the AI wording below.</p>}

          {review.findings.length === 0 ? (
            <p className="visit-empty">
              {basedOn.results === 0
                ? 'There are no confirmed results yet. Import and confirm a report first.'
                : 'Nothing stands out: no test was outside the lab range more than once, and none changed steadily over time.'}
            </p>
          ) : (
            <ul className="visit-findings">
              {review.findings.map((f) => {
                const latest = f.points[f.points.length - 1]
                return (
                  <li key={f.key} className="visit-finding">
                    {f.aiText ? (
                      <div className="visit-finding-text is-ai">
                        <p>{f.aiText}</p>
                        <span className="caption ai-tag">AI-generated</span>
                      </div>
                    ) : (
                      <div className="visit-finding-text">
                        <p>{f.text}</p>
                      </div>
                    )}
                    <span className="visit-evidence">
                      {plural(f.n, 'result', 'results')} · {months(f.months)}
                    </span>
                    <span className="visit-values">
                      <strong>{valuesText(f)}</strong> <span className="unit">{unitLabel(f.unit)}</span>
                    </span>
                    <span className="visit-range">{latest?.ref ? rangeText(latest.ref) : ''}</span>
                    <span>{latest && <StatusPill status={latest.status} />}</span>
                    <span className="visit-kind">{f.label}</span>
                    <span className="visit-links">
                      <button type="button" className="link-button" onClick={() => onOpenHistory(f.testId)}>
                        See {plural(f.n, 'result', 'results')}
                      </button>
                      {asked.has(f.key) ? (
                        <span className="caption visit-asked">
                          <Check aria-hidden="true" size={14} strokeWidth={2.5} /> In your questions
                        </span>
                      ) : (
                        <button type="button" className="link-button" onClick={() => void addFor(f)} disabled={working !== null}>
                          {working === f.key ? 'Adding…' : 'Add a question'}
                        </button>
                      )}
                    </span>
                  </li>
                )
              })}
            </ul>
          )}
          {basedOn.results > 0 && (
            <p className="caption">
              Based on your {plural(basedOn.results, 'confirmed result', 'confirmed results')} from {plural(basedOn.reports, 'report', 'reports')}
              {basedOn.firstOn && basedOn.lastOn ? `, ${fmtDate(basedOn.firstOn)} to ${fmtDate(basedOn.lastOn)}` : ''}. HealthLine found these patterns itself
              {review.ai ? `; ${review.ai.model} worded them on ${fmtDate(review.ai.createdAt)}` : ''}. It explains your results and does not diagnose.
            </p>
          )}
        </section>

        <section className="visit-section" aria-labelledby="visit-2">
          <div className="visit-section-head">
            <h2 id="visit-2" className="visit-section-title">
              <span className="visit-num" aria-hidden="true">
                2
              </span>
              Your questions
            </h2>
          </div>
          {questions.length === 0 && editing !== 'new' && (
            <p className="visit-empty">No questions yet. Add your own, or use "Add a question" on anything above.</p>
          )}
          {questions.length > 0 && (
            <ol className="visit-questions">
              {questions.map((q, i) => (
                <li key={q.id} className="visit-question">
                  <span className="visit-qnum">{i + 1}.</span>
                  {editing === q.id ? (
                    editor
                  ) : (
                    <>
                      <p className="visit-qtext">
                        {q.text}
                        {q.source === 'ai' && <span className="caption ai-tag visit-draft"> AI draft</span>}
                      </p>
                      <span className="visit-qactions">
                        <button type="button" className="icon-btn" aria-label={`Move question ${i + 1} up`} disabled={i === 0 || working !== null} onClick={() => void run('move', async () => setQuestions(await (await getApi()).questions.move(q.id, -1)))}>
                          <ArrowUp aria-hidden="true" size={16} />
                        </button>
                        <button
                          type="button"
                          className="icon-btn"
                          aria-label={`Move question ${i + 1} down`}
                          disabled={i === questions.length - 1 || working !== null}
                          onClick={() => void run('move', async () => setQuestions(await (await getApi()).questions.move(q.id, 1)))}
                        >
                          <ArrowDown aria-hidden="true" size={16} />
                        </button>
                        <button
                          type="button"
                          className="icon-btn"
                          aria-label={`Edit question ${i + 1}`}
                          onClick={() => {
                            setEditing(q.id)
                            setText(q.text)
                          }}
                        >
                          <Pencil aria-hidden="true" size={16} />
                        </button>
                        <button type="button" className="icon-btn" aria-label={`Remove question ${i + 1}`} onClick={() => setRemoving(q)}>
                          <Trash2 aria-hidden="true" size={16} />
                        </button>
                      </span>
                    </>
                  )}
                </li>
              ))}
            </ol>
          )}
          {editing === 'new' ? (
            editor
          ) : (
            <div className="visit-add-row">
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => {
                  setEditing('new')
                  setText('')
                }}
              >
                <Plus aria-hidden="true" size={18} />
                Add a question
              </button>
              <span className="caption">Your visit report will list these questions.</span>
            </div>
          )}
        </section>
      </article>

      {removing && (
        <Dialog
          title="Remove this question?"
          onClose={() => setRemoving(null)}
          alert
          actions={
            <>
              <button type="button" className="btn btn-secondary" onClick={() => setRemoving(null)} autoFocus>
                Keep it
              </button>
              <button
                type="button"
                className="btn btn-danger"
                onClick={() => {
                  const q = removing
                  setRemoving(null)
                  void run('remove', async () => setQuestions(await (await getApi()).questions.remove(q.id)))
                }}
              >
                <Trash2 aria-hidden="true" size={18} />
                Remove
              </button>
            </>
          }
        >
          <p>“{removing.text}”</p>
        </Dialog>
      )}
    </div>
  )
}
