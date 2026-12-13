// Ask my records (Stage 5, Ali N-023: "a simpler chat-like interface", direction A "Plain conversation").
// One calm column: the person's questions on the right, answers under them in the lavender AI area with chips for
// the results each sentence rests on, and a table of exact values built by HealthLine (never typed by the model).
// A follow-up carries the conversation's last answers so "and the year before?" makes sense. The conversation stays
// while the app is open (per profile); "New conversation" starts over and earlier answers stay listed when empty.
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { Check, Plus, RefreshCw, Settings } from 'lucide-react'
import type { AiStatus, AskAnswer, Profile } from '../../../shared/types'
import { getApi } from '../api'
import { StatusPill } from '../components/StatusPill'
import { errorText } from '../lib/errors'
import '../styles/ask.css'
import { fmtDate, fmtValue, plural, rangeText, unitLabel } from '../lib/format'
import { KIND_ICON, KIND_LABEL } from '../lib/timelineKinds'
import { fmtDay } from '../../../core/days'

type Turn =
  | { key: string; question: string; state: 'asking' }
  | { key: string; question: string; state: 'failed'; message: string }
  | { key: string; question: string; state: 'answered'; answer: AskAnswer; added?: boolean; addError?: string }

/** Conversations survive moving between screens while the app is open, one per profile. */
const conversations = new Map<string, Turn[]>()

const SUGGESTED = ['Which tests were flagged more than once?', 'What changed since my last report?', 'Which results are outside the lab range now?']
const MAX_QUESTION = 500
let turnSeq = 0

/** What answers can draw on: confirmed results and timeline entries (lab reports aside). */
type Basis = { results: number; lastOn: string | null; entries: number }

export function AskScreen({ profile, onOpenVisit, onOpenSettings }: { profile: Profile | null; onOpenVisit: () => void; onOpenSettings: () => void }) {
  const profileId = profile?.id ?? null
  const [turns, setTurnsState] = useState<Turn[]>(() => (profileId ? (conversations.get(profileId) ?? []) : []))
  const [status, setStatus] = useState<AiStatus | null>(null)
  const [earlier, setEarlier] = useState<AskAnswer[]>([])
  const [basis, setBasis] = useState<Basis | null>(null)
  const [draft, setDraft] = useState('')
  const [selected, setSelected] = useState<string | null>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)

  const setTurns = useCallback(
    (update: (prev: Turn[]) => Turn[]) => {
      setTurnsState((prev) => {
        const next = update(prev)
        if (profileId) conversations.set(profileId, next)
        return next
      })
    },
    [profileId]
  )

  const check = useCallback(async () => {
    if (!profileId) return
    try {
      const api = await getApi()
      // The conversation's own answer ids go along, so answers older than the newest 20 are refreshed too.
      const shown = (conversations.get(profileId) ?? []).flatMap((t) => (t.state === 'answered' ? [t.answer.id] : []))
      const [s, history, review, timeline] = await Promise.all([api.ai.status(), api.ai.askHistory(profileId, shown), api.history.review(profileId), api.timeline.get(profileId)])
      setStatus(s)
      setEarlier(history.slice(0, 20))
      // Answers kept in this conversation pick up "outdated" when the records changed while away from this screen.
      const fresh = new Map(history.map((h) => [h.id, h.outdated]))
      setTurns((prev) =>
        prev.map((t) => (t.state === 'answered' && fresh.has(t.answer.id) && fresh.get(t.answer.id) !== t.answer.outdated ? { ...t, answer: { ...t.answer, outdated: fresh.get(t.answer.id)! } } : t))
      )
      setBasis({ results: review.basedOn.results, lastOn: review.basedOn.lastOn, entries: timeline.entries.filter((e) => e.kind !== 'lab_report').length })
    } catch (e) {
      setStatus({ state: 'unavailable', message: `Couldn't check the AI settings. ${errorText(e)}` })
    }
  }, [profileId, setTurns])

  useEffect(() => {
    void check()
    heading.current?.focus()
  }, [check])

  const busy = turns.some((t) => t.state === 'asking')

  const ask = async (question: string, retryKey?: string): Promise<void> => {
    if (!profileId) return
    const q = question.replace(/\s+/g, ' ').trim()
    if (!q || busy) return
    const key = retryKey ?? `t${++turnSeq}`
    // The ids of this conversation's last answers, so a follow-up knows what "that" refers to.
    const earlierIds = turns.flatMap((t) => (t.state === 'answered' && t.key !== key ? [t.answer.id] : [])).slice(-3)
    setTurns((prev) => (retryKey ? prev.map((t) => (t.key === key ? { key, question: q, state: 'asking' } : t)) : [...prev, { key, question: q, state: 'asking' }]))
    if (!retryKey) setDraft('')
    try {
      const api = await getApi()
      const res = await api.ai.ask(profileId, q, earlierIds)
      setTurns((prev) =>
        prev.map((t) => (t.key !== key ? t : res.kind === 'ok' ? { key, question: q, state: 'answered', answer: res.answer } : { key, question: q, state: 'failed', message: ('message' in res.status ? res.status.message : 'The AI could not answer. Try again.') }))
      )
      if (res.kind === 'failed' && res.status.state === 'off') setStatus(res.status)
    } catch (e) {
      setTurns((prev) => prev.map((t) => (t.key === key ? { key, question: q, state: 'failed', message: errorText(e) } : t)))
    }
    input.current?.focus()
  }

  const submit = (e: FormEvent): void => {
    e.preventDefault()
    void ask(draft)
  }

  const addToQuestions = async (turn: Turn & { state: 'answered' }): Promise<void> => {
    if (!profileId) return
    try {
      const api = await getApi()
      await api.questions.add(profileId, turn.question, null)
      setTurns((prev) => prev.map((t) => (t.key === turn.key && t.state === 'answered' ? { ...t, added: true, addError: undefined } : t)))
    } catch (e) {
      setTurns((prev) => prev.map((t) => (t.key === turn.key && t.state === 'answered' ? { ...t, addError: `Couldn't add the question. ${errorText(e)}` } : t)))
    }
  }

  const showEarlier = (a: AskAnswer): void => {
    setTurns((prev) => [...prev, { key: `t${++turnSeq}`, question: a.question, state: 'answered', answer: a }])
  }

  // The newest turn scrolls into view as it appears and again when its answer arrives.
  const last = turns[turns.length - 1]
  const lastRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    lastRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }, [last?.key, last?.state])

  const off = status?.state === 'off'
  const noResults = basis?.results === 0
  // A timeline alone is enough to ask about; suggestions are about results, so they need results.
  const noRecords = noResults && basis?.entries === 0

  return (
    <div className="ask-page">
      <div className="ask-top">
        <button type="button" className="link-button" onClick={onOpenVisit}>
          Before your visit
        </button>
      </div>
      <section className="panel ask-column" aria-labelledby="ask-title">
        <div className="ask-head">
          <h1 id="ask-title" className="ask-title" tabIndex={-1} ref={heading}>
            Ask my records
          </h1>
          {turns.length > 0 && (
            <button type="button" className="link-button" onClick={() => setTurns(() => [])} disabled={busy}>
              New conversation
            </button>
          )}
        </div>

        {!profile && <p className="ask-lead">Create a profile and import a report first. Then you can ask about your results here.</p>}

        {profile && turns.length === 0 && (
          <div className="ask-empty">
            <p className="ask-lead">Ask about your results and your timeline in your own words. Each answer shows the results and entries it is based on.</p>
            {noRecords ? (
              <p className="ask-lead">There is nothing to ask about yet. Import and confirm a report, or add to your timeline, first.</p>
            ) : noResults ? null : (
              !off && (
                <ul className="ask-suggested" aria-label="Suggested questions">
                  {SUGGESTED.map((s) => (
                    <li key={s}>
                      <button type="button" className="ask-suggestion" onClick={() => void ask(s)} disabled={busy || status?.state !== 'ready'}>
                        {s}
                      </button>
                    </li>
                  ))}
                </ul>
              )
            )}
            {earlier.length > 0 && (
              <section className="ask-earlier" aria-labelledby="ask-earlier-title">
                <h2 id="ask-earlier-title" className="caption ask-earlier-title">
                  Earlier questions
                </h2>
                <ul>
                  {earlier.slice(0, 5).map((a) => (
                    <li key={a.id}>
                      <button type="button" className="link-button ask-earlier-link" onClick={() => showEarlier(a)}>
                        {a.question}
                      </button>
                      <span className="caption"> · {fmtDate(a.createdAt)}</span>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </div>
        )}

        <div className="ask-thread" aria-live="polite">
          {turns.map((t, i) => (
            <div key={t.key} className="ask-turn" ref={i === turns.length - 1 ? lastRef : undefined}>
              <p className="ask-question">
                <span className="sr-only">You asked: </span>
                {t.question}
              </p>
              {t.state === 'asking' && (
                <div className="ai-box ask-answer" aria-busy="true">
                  <span className="caption ai-tag">AI-generated</span>
                  <p className="ai-text" role="status">
                    Reading your confirmed results…
                  </p>
                </div>
              )}
              {t.state === 'failed' && (
                <div className="ask-failed" role="alert">
                  <p>{t.message}</p>
                  {!off && (
                    <button type="button" className="btn btn-secondary btn-small" onClick={() => void ask(t.question, t.key)} disabled={busy}>
                      <RefreshCw aria-hidden="true" size={16} />
                      Try again
                    </button>
                  )}
                </div>
              )}
              {t.state === 'answered' && (
                <Answer turn={t} selected={selected} onSelect={setSelected} onAdd={() => void addToQuestions(t)} />
              )}
            </div>
          ))}
        </div>

        {profile && (
          <div className="ask-compose">
            {off ? (
              <div className="ask-off">
                <p>{status?.message ?? 'AI is off.'} Ask my records needs AI. Everything else in HealthLine works without it.</p>
                <button type="button" className="btn btn-secondary" onClick={onOpenSettings}>
                  <Settings aria-hidden="true" size={18} />
                  Open settings
                </button>
              </div>
            ) : (
              <form className="ask-form" onSubmit={submit}>
                <label htmlFor="ask-input" className="sr-only">
                  Your question
                </label>
                <textarea
                  id="ask-input"
                  ref={input}
                  className="ask-input"
                  rows={1}
                  maxLength={MAX_QUESTION}
                  placeholder="Ask about your results or your timeline"
                  value={draft}
                  disabled={noRecords}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault()
                      void ask(draft)
                    }
                  }}
                />
                <button type="submit" className="btn btn-primary" disabled={busy || !draft.trim() || noRecords || status?.state !== 'ready'}>
                  {busy ? 'Answering…' : 'Ask'}
                </button>
              </form>
            )}
            {status?.state === 'unavailable' && !off && <p className="caption ask-warning">{status.message}</p>}
            {basis && basis.results > 0 && (
              <p className="caption">
                Answers use only your {plural(basis.results, 'confirmed result', 'confirmed results')}
                {basis.lastOn ? ` up to ${fmtDate(basis.lastOn)}` : ''} and your timeline. They explain your records and do not diagnose.
              </p>
            )}
            {basis && basis.results === 0 && basis.entries > 0 && (
              <p className="caption">Answers use only your timeline; you have no confirmed lab results yet. They explain your records and do not diagnose.</p>
            )}
          </div>
        )}
      </section>
    </div>
  )
}

type Row = AskAnswer['table'][number]

function valueOf(r: Row): string {
  return r.measure ? fmtValue(r.measure) : r.text
}

function Answer({
  turn,
  selected,
  onSelect,
  onAdd
}: {
  turn: Turn & { state: 'answered' }
  selected: string | null
  onSelect: (id: string | null) => void
  onAdd: () => void
}) {
  const a = turn.answer
  const rows = new Map(a.table.map((r) => [r.resultId, r]))
  const entries = new Map(a.entries.map((e) => [e.key, e]))
  const sel = (id: string): string => `${a.id}:${id}`
  const rowRefs = useRef(new Map<string, HTMLTableRowElement>())
  const pick = (id: string): void => {
    onSelect(sel(id))
    rowRefs.current.get(id)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }
  const add = turn.added ? (
    <p className="ask-added" role="status">
      <Check aria-hidden="true" size={16} strokeWidth={2.5} />
      Added to your doctor questions
    </p>
  ) : (
    <>
      <button type="button" className={a.answerable ? 'link-button ask-add' : 'btn btn-secondary btn-small ask-add'} onClick={onAdd}>
        <Plus aria-hidden="true" size={16} />
        Add to my doctor questions
      </button>
      {turn.addError && (
        <p className="ask-add-error" role="alert">
          {turn.addError}
        </p>
      )}
    </>
  )
  return (
    <div className="ask-answer-wrap">
      <div className="ai-box ask-answer">
        <span className="caption ai-tag">AI-generated</span>
        {a.outdated && <p className="ai-outdated">Outdated: your records changed after this answer. Ask again for a fresh one.</p>}
        {a.sentences.map((s, i) => {
          const cited = s.resultIds.map((id) => rows.get(id)).filter((r): r is Row => !!r)
          const onTimeline = s.entryKeys.map((k) => entries.get(k)).filter((e): e is AskAnswer['entries'][number] => !!e)
          return (
            <div key={i} className="ask-sentence">
              <p className="ai-text">{s.text}</p>
              {onTimeline.length > 0 && (
                <ul className="ask-chips" aria-label="Timeline entries behind this sentence">
                  {onTimeline.map((e) => {
                    const Icon = KIND_ICON[e.kind]
                    return (
                      <li key={e.key}>
                        <a
                          className="ask-chip ask-chip-entry"
                          href={`#/timeline/${encodeURIComponent(e.key)}`}
                          aria-label={`${KIND_LABEL[e.kind]}: ${e.title}${e.detail ? `, ${e.detail}` : ''}, ${fmtDay(e.date)}. Open on your timeline.`}
                          title={e.detail ?? undefined}
                        >
                          <Icon aria-hidden="true" size={14} strokeWidth={2} />
                          {fmtDay(e.date)} · {e.title}
                        </a>
                      </li>
                    )
                  })}
                </ul>
              )}
              {cited.length > 0 && (
                <ul className="ask-chips" aria-label="Results behind this sentence">
                  {cited.map((r) => (
                    <li key={r.resultId}>
                      <button
                        type="button"
                        className={selected === sel(r.resultId) ? 'ask-chip is-selected' : 'ask-chip'}
                        aria-pressed={selected === sel(r.resultId)}
                        aria-label={`${r.testName}, ${fmtDate(r.collectedAt)}, ${valueOf(r)} ${unitLabel(r.measure?.unit)}. Show in the table.`}
                        onClick={() => pick(r.resultId)}
                      >
                        {fmtDate(r.collectedAt)} · {valueOf(r)}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )
        })}
        {!a.answerable && add}
        <p className="caption">
          {a.model}, {fmtDate(a.createdAt)}.
        </p>
      </div>
      {a.table.length > 0 && (
        <div className="ask-table-wrap">
          <table className="ask-table">
            <caption className="sr-only">Exact values from your records</caption>
            <thead>
              <tr>
                <th scope="col">Test</th>
                <th scope="col">Date</th>
                <th scope="col" className="num">
                  Result
                </th>
                <th scope="col">Lab range</th>
                <th scope="col">Status</th>
              </tr>
            </thead>
            <tbody>
              {a.table.map((r) => (
                <tr
                  key={r.resultId}
                  ref={(el) => {
                    if (el) rowRefs.current.set(r.resultId, el)
                    else rowRefs.current.delete(r.resultId)
                  }}
                  className={selected === sel(r.resultId) ? 'is-selected' : undefined}
                >
                  <td>{r.testName}</td>
                  <td>{fmtDate(r.collectedAt)}</td>
                  <td className="num">
                    <span className="ask-value">{valueOf(r)}</span> <span className="unit">{unitLabel(r.measure?.unit)}</span>
                  </td>
                  <td>{r.ref ? rangeText(r.ref) : '–'}</td>
                  <td>
                    <StatusPill status={r.status} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {a.answerable && <div className="ask-answer-foot">{add}</div>}
    </div>
  )
}
