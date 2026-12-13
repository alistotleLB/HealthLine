// The update status in words, one wording for About and Settings, plus a hook that follows the live state.
import { useEffect, useState } from 'react'
import type { UpdateState } from '../../../shared/types'
import { getApi } from '../api'

export interface UpdateWords {
  /** The status line. */
  line: string
  /** A smaller line under it, or null. */
  detail: string | null
  /** The button that fits this state: check, try again, restart, or none. */
  action: 'check' | 'retry' | 'restart' | null
}

function clock(iso: string, now: Date): string {
  const d = new Date(iso)
  const hm = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
  return d.toDateString() === now.toDateString() ? `today at ${hm}` : `${d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} at ${hm}`
}

export function updateWords(s: UpdateState | null, now = new Date()): UpdateWords {
  if (!s) return { line: 'Checking for updates…', detail: null, action: null }
  switch (s.state) {
    case 'unsupported':
      return s.reason === 'portable'
        ? { line: 'This portable version doesn’t update itself.', detail: 'To get a newer version, download it from HealthLine’s GitHub page.', action: null }
        : { line: 'Updates work in the installed HealthLine.', detail: 'This copy was not installed with the HealthLine installer.', action: null }
    case 'idle':
      return { line: 'Not checked for updates yet.', detail: null, action: 'check' }
    case 'checking':
      return { line: 'Checking for updates…', detail: null, action: null }
    case 'up-to-date':
      return { line: 'HealthLine is up to date.', detail: `Checked ${clock(s.checkedAt, now)}.`, action: 'check' }
    case 'downloading':
      return { line: `Downloading ${s.version}… ${s.percent}%`, detail: 'You can keep working. HealthLine asks before it restarts.', action: null }
    case 'ready':
      return { line: `HealthLine ${s.version} is ready to install.`, detail: 'Restarting takes a few seconds. Your records stay as they are.', action: 'restart' }
    case 'error':
      return { line: s.message, detail: null, action: 'retry' }
  }
}

/** The live update state; null until the first answer arrives. */
export function useUpdateState(): UpdateState | null {
  const [state, setState] = useState<UpdateState | null>(null)
  useEffect(() => {
    let alive = true
    let off: (() => void) | null = null
    void getApi().then((api) => {
      if (!alive) return
      off = api.updates.onState((s) => setState(s))
      void api.updates.state().then((s) => alive && setState((cur) => cur ?? s))
    })
    return () => {
      alive = false
      off?.()
    }
  }, [])
  return state
}

// Screens holding typed work that isn't saved (Add by hand) say so here, so "Restart to update" can ask first.
const unsavedChecks = new Set<() => boolean>()

/** Registers a check; returns the function that removes it (call it on unmount). */
export function registerUnsavedWork(check: () => boolean): () => void {
  unsavedChecks.add(check)
  return () => {
    unsavedChecks.delete(check)
  }
}

export function hasUnsavedWork(): boolean {
  for (const check of unsavedChecks) if (check()) return true
  return false
}
