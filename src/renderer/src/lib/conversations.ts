// The conversations of Ask my records, one per person, kept outside the screen while the app is open. An answer that
// arrives after the screen was left, or after switching person, still lands in its own conversation; before, it was
// lost and the question stayed on "Answering" (audit A61). Pure and testable: no React here.
import type { AiStatus, AskAnswer } from '../../../shared/types'

export type Turn =
  | { key: string; question: string; state: 'asking' }
  | { key: string; question: string; state: 'failed'; message: string }
  | { key: string; question: string; state: 'answered'; answer: AskAnswer; added?: boolean; addError?: string }

const NONE: Turn[] = []

export class Conversations {
  private readonly turns = new Map<string, Turn[]>()
  private readonly listeners = new Set<() => void>()

  get(profileId: string | null): Turn[] {
    return (profileId && this.turns.get(profileId)) || NONE
  }

  update(profileId: string, change: (turns: Turn[]) => Turn[]): void {
    this.turns.set(profileId, change(this.get(profileId)))
    for (const l of this.listeners) l()
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
}

/** The conversation after asking again for the saved answers `asked` for: "outdated" is refreshed, and an answer no
 *  longer stored (a report it used was deleted, audit A60) leaves the conversation too. */
export function refreshed(turns: Turn[], asked: string[], saved: Pick<AskAnswer, 'id' | 'outdated'>[]): Turn[] {
  const now = new Map(saved.map((h) => [h.id, h.outdated]))
  return turns.flatMap((t): Turn[] => {
    if (t.state !== 'answered') return [t]
    const outdated = now.get(t.answer.id)
    if (outdated === undefined) return asked.includes(t.answer.id) ? [] : [t]
    return [outdated === t.answer.outdated ? t : { ...t, answer: { ...t.answer, outdated } }]
  })
}

/** Whether to let the person call the AI. An earlier failure ("no internet") must not block it: only a new call can
 *  show that it works again (audit A23). */
export function canTryAi(status: AiStatus | null): boolean {
  return status !== null && status.state !== 'off'
}
