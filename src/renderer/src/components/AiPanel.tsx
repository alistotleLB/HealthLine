// "Summary · AI-generated" in the side column. States: off (plain sentence + Open settings), unavailable
// (the accurate message + Try again), generating, outdated (says so + Regenerate) and ok, where each evidence
// link jumps to the result row it cites. The panel never shows anything the AI wrote as if the app calculated it.
import { useCallback, useEffect, useState } from 'react'
import { RefreshCw, Settings } from 'lucide-react'
import type { AiSummary } from '../../../shared/types'
import { getApi } from '../api'
import { errorText } from '../lib/errors'
import { fmtDate, fmtShortDate } from '../lib/format'
import { applyFor, failureToShow, openPanel, reportKey, type PanelState } from '../lib/summaryPanel'

/** A cited result as the Latest table shows it: its row, test and collection date. */
export interface CitedResult {
  rowId: string
  testName: string
  collectedAt: string
}

export function AiPanel({
  profileId,
  reportId,
  initial,
  rowFor,
  onSelectRow,
  onOpenSettings
}: {
  profileId: string
  reportId: string
  initial: AiSummary | null
  /** Maps a cited result id to the Latest row that shows it, when there is one. */
  rowFor: Map<string, CitedResult>
  onSelectRow: (rowId: string) => void
  onOpenSettings: () => void
}) {
  const key = reportKey(profileId, reportId)
  const [stored, setStored] = useState<PanelState>(() => openPanel(key, initial))
  // Another report came on screen: nothing of the last one shows, not even until the check below has run.
  const panel = stored.key === key ? stored : openPanel(key, initial)

  const check = useCallback(async () => {
    const mine = reportKey(profileId, reportId)
    setStored((p) => openPanel(mine, p.key === mine ? p.summary : null))
    try {
      const api = await getApi()
      const [status, latest] = await Promise.all([api.ai.status(), api.ai.latestSummary(profileId, reportId)])
      setStored(applyFor(mine, { summary: latest, view: { kind: 'status', status, from: 'check' } }))
    } catch (e) {
      setStored(applyFor(mine, { view: { kind: 'status', status: { state: 'unavailable', message: `Couldn't check the AI settings. ${errorText(e)}` }, from: 'check' } }))
    }
  }, [profileId, reportId])

  useEffect(() => {
    void check()
  }, [check])

  useEffect(() => setStored(applyFor(key, { summary: initial })), [key, initial])

  const generate = async (): Promise<void> => {
    setStored(applyFor(key, { view: { kind: 'generating' } }))
    try {
      const api = await getApi()
      const res = await api.ai.summarize(profileId, reportId)
      if (res.kind === 'ok') {
        const status = await api.ai.status()
        setStored(applyFor(key, { summary: res.summary, view: { kind: 'status', status, from: 'generate' } }))
      } else setStored(applyFor(key, { view: { kind: 'status', status: res.status, from: 'generate' } }))
    } catch (e) {
      setStored(applyFor(key, { view: { kind: 'status', status: { state: 'unavailable', message: `Couldn't write the summary. ${errorText(e)}` }, from: 'generate' } }))
    }
  }

  const { view: state, summary } = panel
  const status = state.kind === 'status' ? state.status : null
  const ready = status?.state === 'ready'
  const failure = failureToShow(panel)

  return (
    <section className="ai-box" aria-labelledby="ai-title" aria-busy={state.kind !== 'status'}>
      <div className="ai-head">
        <h2 id="ai-title" className="section-title ai-title">
          Summary
        </h2>
        <span className="caption ai-tag">AI-generated</span>
      </div>

      {state.kind === 'loading' && <p className="caption">Checking AI settings…</p>}
      {state.kind === 'generating' && (
        <p className="ai-text" role="status">
          Writing the summary from your confirmed results… This can take up to a minute.
        </p>
      )}

      {status?.state === 'off' && (
        <>
          <p className="ai-text">{status.message}</p>
          <button type="button" className="btn btn-secondary" onClick={onOpenSettings}>
            <Settings aria-hidden="true" size={18} />
            Open settings
          </button>
        </>
      )}

      {failure && (
        <>
          <p className="ai-text" role="alert">
            {failure.message} The rest of HealthLine works as usual.
          </p>
          <button type="button" className="btn btn-secondary" onClick={() => void generate()}>
            <RefreshCw aria-hidden="true" size={18} />
            Try again
          </button>
        </>
      )}

      {state.kind === 'status' && summary && (
        <>
          {summary.outdated && (
            <div className="ai-outdated-row">
              <p className="ai-outdated">Outdated: your confirmed results or HealthLine’s checks changed after this summary was written.</p>
              {ready && (
                <button type="button" className="btn btn-ink" onClick={() => void generate()}>
                  <RefreshCw aria-hidden="true" size={18} />
                  Regenerate
                </button>
              )}
            </div>
          )}
          {summary.evidence.length > 0 ? (
            <ul className="ai-claims">
              {summary.evidence.map((ev, i) => {
                const cited = ev.resultIds.map((id) => rowFor.get(id)).filter((c): c is CitedResult => Boolean(c))
                const target = cited[0]
                const tests = [...new Set(cited.map((c) => c.testName))].join(', ')
                const dates = [...new Set(cited.map((c) => c.collectedAt).sort().map((d) => fmtShortDate(d)))].join(' and ')
                return (
                  <li key={i} className="ai-claim">
                    <p className="ai-text">{ev.label}</p>
                    {target ? (
                      <button type="button" className="link-button ai-source" onClick={() => onSelectRow(target.rowId)}>
                        {tests} · {dates}
                      </button>
                    ) : (
                      <span className="caption">Source result is not on this screen.</span>
                    )}
                  </li>
                )
              })}
            </ul>
          ) : (
            <p className="ai-text">{summary.text}</p>
          )}
          <p className="caption">
            {summary.model}, {fmtDate(summary.createdAt)}. It explains your confirmed results and does not diagnose.
          </p>
        </>
      )}

      {ready && !summary && (
        <>
          <p className="ai-text">No summary for this report yet.</p>
          <button type="button" className="btn btn-ink" onClick={() => void generate()}>
            Write summary
          </button>
        </>
      )}
    </section>
  )
}
