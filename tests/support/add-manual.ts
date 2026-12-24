// Test help only: saves one hand-typed result through the real route (services/manual.ts addManualReport), a report of
// one line, and gives the answer for that line.
import type { Store } from '../../src/main/db/store'
import { addManualReport } from '../../src/main/services/manual'
import type { DuplicateQuestion, ManualReportInput } from '../../src/shared/types'

export interface ManualResultInput {
  profileId: string
  testId: string
  collectedAt: string
  valueText: string
  unit: string | null
  refText: string | null
  labName: string | null
}
export type ManualResultOutcome =
  | { kind: 'saved'; reportId: string; resultId: string }
  | { kind: 'check'; messages: string[]; duplicate: DuplicateQuestion['existing'] | null }
  | { kind: 'invalid'; message: string }

/** confirmed = "It's right" for whatever concern the line raises. */
export function addManual(store: Store, input: ManualResultInput, confirmed: boolean): ManualResultOutcome {
  const { testId, valueText, unit, refText, ...report } = input
  const ask = (approvedMessages: string[] | null, save: boolean) =>
    addManualReport(store, { ...report, fasting: null, lines: [{ testId, valueText, unit, refText, markedRight: approvedMessages !== null, approvedMessages }] } satisfies ManualReportInput, save)
  let out = ask(null, false)
  if (out.kind !== 'checked') return out as ManualResultOutcome
  const [line] = out.lines
  if (line.state === 'invalid' || line.state === 'empty') return { kind: 'invalid', message: line.messages[0] ?? 'The line is empty.' }
  if (line.state === 'check' && !confirmed) return { kind: 'check', messages: line.messages, duplicate: line.duplicate }
  out = ask(line.messages, true)
  if (out.kind !== 'saved') throw new Error(`not saved: ${JSON.stringify(out)}`)
  return { kind: 'saved', reportId: out.reportId, resultId: out.resultIds[0] }
}
