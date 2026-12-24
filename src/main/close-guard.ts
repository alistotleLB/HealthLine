// Closing the window (the X, Alt+F4, the taskbar) goes through the page first, so results typed in Add by hand are
// never dropped without asking (audit A22). The page answers "close" when nothing would be lost, or "asking" while it
// shows its own "Leave without saving?". The page also says beforehand whether something is typed: then a page too slow to
// answer is waited for. One with nothing typed, or that crashed, never keeps the window open.
// No electron import: unit tests run this in plain Node.

/** How long the page has to answer before the window closes anyway, when nothing is typed on it. */
export const ANSWER_MS = 3000
/** With something typed the window never closes by itself. After this long without any answer the page counts as stuck, and
 *  closing the window once more closes it. */
export const STUCK_MS = 30_000

export type CloseAnswer = 'close' | 'asking'

export interface CloseState {
  /** The page listens and can show the question. */
  listening: boolean
  /** Its process is gone. */
  crashed: boolean
  /** The page said yes, or HealthLine is quitting (an update) or Windows is shutting down. */
  settled: boolean
}

/** True when the window may close at once, false when the page is asked first. */
export function mayCloseNow(s: CloseState): boolean {
  return s.settled || s.crashed || !s.listening
}

export interface GuardedWindow {
  crashed(): boolean
  /** Asks the page. */
  ask(): void
  /** Closes the window normally. */
  close(): void
  /** Closes it without waiting for the page. */
  force(): void
}

export class CloseGuard {
  private listening = false
  private settled = false
  private timer: ReturnType<typeof setTimeout> | null = null
  private typed = false
  /** When the page was first asked without having answered since. */
  private askedAt: number | null = null

  constructor(private readonly win: GuardedWindow) {}

  /** The page started or stopped listening (a reload starts again from "not listening"). One that goes away while it is
   *  being asked can't answer any more: the wait runs out and the window closes. */
  listen(on: boolean): void {
    this.listening = on
    if (!on) this.askedAt = null // the next page is asked afresh
  }

  /** The page says that something typed on it isn't saved, or no longer. */
  unsaved(on: boolean): void {
    this.typed = on
  }

  /** From here nothing may hold the window open. */
  settle(): void {
    this.settled = true
    this.stopWaiting()
  }

  /** Someone closes the window: true when it may go, false when it must stay while the page is asked. */
  closing(): boolean {
    if (mayCloseNow({ listening: this.listening, crashed: this.win.crashed(), settled: this.settled })) return true
    if (this.typed && this.askedAt !== null && Date.now() - this.askedAt >= STUCK_MS) {
      this.settle()
      this.timer = setTimeout(() => this.win.force(), 0) // a normal close would wait for the stuck page again
      return false
    }
    this.askedAt ??= Date.now()
    this.stopWaiting()
    this.timer = setTimeout(() => {
      if (this.typed) return // slow, not gone: what was typed is worth the wait
      this.settle()
      this.win.force()
    }, ANSWER_MS)
    this.win.ask()
    return false
  }

  answer(a: CloseAnswer): void {
    this.stopWaiting()
    this.askedAt = null
    if (a !== 'close' || this.settled) return
    this.settle()
    this.win.close()
  }

  private stopWaiting(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
  }
}
