// One load at a time for a screen: when a newer one starts (another person, test or report was chosen), the answer of
// the older one is dropped, however late it comes. Without this a slow answer for the person before could replace the
// one on screen (audit V4).
import { useRef } from 'react'

export class Turns {
  private last = 0

  /** Starts a turn. The returned check says whether it is still the newest. */
  next(): () => boolean {
    const mine = ++this.last
    return () => mine === this.last
  }

  /** Runs a load; `done` or `failed` is called only if no newer turn has started. */
  async run<T>(work: (current: () => boolean) => Promise<T>, done: (value: T) => void, failed: (error: unknown) => void): Promise<void> {
    const current = this.next()
    try {
      const value = await work(current)
      if (current()) done(value)
    } catch (e) {
      if (current()) failed(e)
    }
  }
}

export function useTurns(): Turns {
  const ref = useRef<Turns | null>(null)
  return (ref.current ??= new Turns())
}
