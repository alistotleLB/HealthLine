// What the AI summary panel shows, tied to the report it belongs to, so an answer that arrives after another report
// came on screen is never shown beside it (audit A24). Pure and testable: no React here.
import type { AiStatus, AiSummary } from '../../../shared/types'

export interface PanelState {
  /** The report everything below belongs to (reportKey). */
  key: string
  view: { kind: 'loading' } | { kind: 'generating' } | { kind: 'status'; status: AiStatus; from: 'check' | 'generate' }
  summary: AiSummary | null
}

export const reportKey = (profileId: string, reportId: string): string => `${profileId}/${reportId}`

export const openPanel = (key: string, summary: AiSummary | null): PanelState => ({ key, view: { kind: 'loading' }, summary })

/** Applies an answer meant for report `key`; ignored when the panel has moved on to another report. */
export function applyFor(key: string, change: Partial<Omit<PanelState, 'key'>>): (prev: PanelState) => PanelState {
  return (prev) => (prev.key === key ? { ...prev, ...change } : prev)
}

/** The failure to show, if any. One left over from another AI call says nothing about a summary that is there and up
 *  to date, so it isn't shown beside it (audit A23). */
export function failureToShow(s: PanelState): Extract<AiStatus, { state: 'unavailable' }> | null {
  if (s.view.kind !== 'status' || s.view.status.state !== 'unavailable') return null
  if (s.view.from === 'check' && s.summary && !s.summary.outdated) return null
  return s.view.status
}
