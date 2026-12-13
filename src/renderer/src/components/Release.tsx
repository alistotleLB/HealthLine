// About, What's new and the update status (Ali 2026-12-13, direction C "Header status", docs/mockups/release-about-c.png):
// a yellow "Update ready" pill in the header only when an update is downloaded, with a small popover; About is a
// two-column dialog (icon and credit on the left, status and buttons on the right). Settings shows the same status.
import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { AlertCircle, CheckCircle2, Download, ExternalLink, ListChecks, Loader2, Play, RefreshCw } from 'lucide-react'
import type { AppInfo, ChangelogEntry, UpdateState } from '../../../shared/types'
import appIcon from '../../../../build/icon.png'
import { getApi } from '../api'
import { hasUnsavedWork, updateWords, useUpdateState } from '../lib/updates'
import { Dialog } from './Dialog'
import '../styles/release.css'

export const CREDIT = 'Created by Ali Chehade Farhat'

function StatusIcon({ s }: { s: UpdateState | null }) {
  const st = s?.state
  if (!s || st === 'checking') return <Loader2 className="update-icon is-spinning" aria-hidden="true" size={20} />
  if (st === 'up-to-date' || st === 'ready') return <CheckCircle2 className="update-icon is-ok" aria-hidden="true" size={20} />
  if (st === 'downloading') return <Download className="update-icon" aria-hidden="true" size={20} />
  if (st === 'error') return <AlertCircle className="update-icon is-alarm" aria-hidden="true" size={20} />
  return null
}

/**
 * "Restart to update", the same everywhere. It asks first while typed results are unsaved (Add by hand), and once
 * pressed it says "Restarting…" and can't be pressed again while HealthLine closes.
 */
export function RestartButton({ primary = true }: { primary?: boolean }) {
  const [asking, setAsking] = useState(false)
  const [pressed, setPressed] = useState(false)
  const restart = (): void => {
    setAsking(false)
    setPressed(true)
    void getApi()
      .then((api) => api.updates.restart())
      .catch(() => setPressed(false))
    // If HealthLine is still open after a while (an installer that did not start), the button works again.
    window.setTimeout(() => setPressed(false), 15000)
  }
  return (
    <>
      <button type="button" className={primary ? 'btn btn-primary' : 'btn btn-secondary'} disabled={pressed} onClick={() => (hasUnsavedWork() ? setAsking(true) : restart())}>
        <RefreshCw aria-hidden="true" size={18} />
        {pressed ? 'Restarting\u2026' : 'Restart to update'}
      </button>
      {asking && (
        <Dialog
          title="Restart without saving?"
          onClose={() => setAsking(false)}
          actions={
            <>
              <button type="button" className="btn btn-secondary" autoFocus onClick={() => setAsking(false)}>
                Keep working
              </button>
              <button type="button" className="btn btn-primary" onClick={restart}>
                Restart anyway
              </button>
            </>
          }
        >
          <p>Results you typed in Add by hand aren&rsquo;t saved yet and would be lost. Save them first, or restart anyway.</p>
        </Dialog>
      )}
    </>
  )
}

/** Check for updates / Try again. It stays in place (greyed, "Checking…") during a check, so keyboard focus stays. */
function CheckButton({ state }: { state: UpdateState | null }) {
  const words = updateWords(state)
  const [busy, setBusy] = useState(false)
  const checking = busy || state?.state === 'checking'
  if (!checking && words.action !== 'check' && words.action !== 'retry') return null
  const check = async (): Promise<void> => {
    setBusy(true)
    try {
      await (await getApi()).updates.check()
    } finally {
      setBusy(false)
    }
  }
  return (
    // aria-disabled, not disabled: Chromium takes focus away from a button the moment it is disabled.
    <button type="button" className="btn btn-secondary" aria-disabled={checking} onClick={() => (checking ? undefined : void check())}>
      <RefreshCw aria-hidden="true" size={18} />
      {checking ? 'Checking\u2026' : words.action === 'retry' ? 'Try again' : 'Check for updates'}
    </button>
  )
}

/**
 * The status line, its detail, a progress bar while downloading, and the buttons that fit. In Settings it carries
 * its own buttons (with See what's new beside Restart to update); About (`inAbout`) puts them in its button row.
 */
export function UpdateStatus({ state, inAbout = false }: { state: UpdateState | null; inAbout?: boolean }) {
  const words = updateWords(state)
  const [notes, setNotes] = useState(false)
  const [homepage, setHomepage] = useState<string | null>(null)
  useEffect(() => {
    void getApi()
      .then((api) => api.app.info())
      .then((i) => setHomepage(i.homepage))
      .catch(() => undefined)
  }, [])
  return (
    <div className="update-status">
      {/* The live region says each new state once; the download percent is visible and in the progress bar only,
          so a screen reader is not read a new number every second. */}
      <p className="update-line" role="status" aria-live="polite">
        <StatusIcon s={state} />
        {state?.state === 'downloading' ? (
          <span>
            Downloading {state.version}&hellip; <span aria-hidden="true">{state.percent}%</span>
          </span>
        ) : (
          <span>{words.line}</span>
        )}
      </p>
      {state?.state === 'downloading' && (
        <div className="update-progress" role="progressbar" aria-label="Download" aria-valuemin={0} aria-valuemax={100} aria-valuenow={state.percent}>
          <span style={{ width: `${state.percent}%` }} />
        </div>
      )}
      {words.detail && <p className="caption update-detail">{words.detail}</p>}
      {words.action === 'restart' && state?.state === 'ready' && (
        <div className="update-buttons">
          <RestartButton />
          {!inAbout && (
            <button type="button" className="btn btn-secondary" onClick={() => setNotes(true)}>
              <ListChecks aria-hidden="true" size={18} />
              See what&rsquo;s new
            </button>
          )}
        </div>
      )}
      {!inAbout && (
        <div className="update-buttons update-buttons-check">
          <CheckButton state={state} />
        </div>
      )}
      {notes && state?.state === 'ready' && (
        <WhatsNewDialog entries={[]} update={{ version: state.version, notes: state.notes }} homepage={homepage} onClose={() => setNotes(false)} />
      )}
    </div>
  )
}

/** What's new: CHANGELOG entries (after an update, or from About), or a ready update's release notes (before updating). */
export function WhatsNewDialog({
  entries,
  update,
  homepage,
  onClose
}: {
  entries: ChangelogEntry[]
  /** A downloaded update: its notes come from the release, and the dialog offers to restart. */
  update?: { version: string; notes: string[] } | null
  homepage: string | null
  onClose: () => void
}) {
  const shown: ChangelogEntry[] = update ? [{ version: update.version, items: update.notes }] : entries
  const title = shown.length > 0 ? `What’s new in ${shown[0].version}` : 'What’s new'
  const empty = shown.every((e) => e.items.length === 0)
  return (
    <Dialog
      title={title}
      onClose={onClose}
      size="wide"
      actions={
        <>
          {update && <RestartButton />}
          <button type="button" className={update ? 'btn btn-secondary' : 'btn btn-primary'} onClick={onClose} autoFocus>
            Close
          </button>
        </>
      }
    >
      {empty ? (
        <p>
          This version came without notes in HealthLine.{' '}
          {homepage && (
            <button type="button" className="link-button" onClick={() => void getApi().then((api) => api.app.openHomepage())}>
              See the notes on GitHub
            </button>
          )}
        </p>
      ) : (
        shown.map((e, i) => (
          <section key={e.version} className="whats-new-version">
            {i > 0 && <h3 className="whats-new-heading">Also in {e.version}</h3>}
            <ol className="whats-new-list">
              {e.items.map((item, j) => {
                const m = /^([^:]{2,40}):\s+(.*)$/.exec(item)
                return (
                  <li key={j}>
                    <span className="whats-new-num" aria-hidden="true">
                      {j + 1}
                    </span>
                    <span>{m ? <><strong>{m[1]}:</strong> {m[2]}</> : item}</span>
                  </li>
                )
              })}
            </ol>
          </section>
        ))
      )}
    </Dialog>
  )
}

/** About HealthLine: icon, name, version, credit and GitHub on the left; update status and buttons on the right. */
export function AboutDialog({ onClose, onWhatsNew, onTour }: { onClose: () => void; onWhatsNew: () => void; onTour: () => void }) {
  const state = useUpdateState()
  const [info, setInfo] = useState<AppInfo | null>(null)
  useEffect(() => {
    let alive = true
    void getApi()
      .then((api) => api.app.info())
      .then((i) => alive && setInfo(i))
    return () => {
      alive = false
    }
  }, [])
  return (
    <Dialog title="About HealthLine" onClose={onClose} size="wide">
      <div className="about">
        <div className="about-id">
          <img className="about-icon" src={appIcon} alt="" width={96} height={96} />
          <div>
            <p className="about-name">HealthLine</p>
            <p className="about-version">Version {info?.version ?? '…'}</p>
            <p className="about-credit">{CREDIT}</p>
            <button type="button" className="link-button about-github" onClick={() => void getApi().then((api) => api.app.openHomepage())}>
              <svg className="about-gh" viewBox="0 0 16 16" width={18} height={18} aria-hidden="true" focusable="false">
                <path
                  fill="currentColor"
                  d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z"
                />
              </svg>
              <span>
                HealthLine on GitHub
                <span className="about-url">{info ? info.homepage.replace(/^https:\/\//, '') : ''}</span>
              </span>
              <ExternalLink aria-hidden="true" size={14} />
            </button>
          </div>
        </div>
        <div className="about-updates">
          <UpdateStatus state={state} inAbout />
          <div className="about-buttons">
            <CheckButton state={state} />
            <button type="button" className="btn btn-secondary" onClick={onWhatsNew}>
              <ListChecks aria-hidden="true" size={18} />
              See what&rsquo;s new
            </button>
            <button type="button" className="btn btn-secondary" onClick={onTour}>
              <Play aria-hidden="true" size={18} />
              Take the tour again
            </button>
          </div>
        </div>
      </div>
    </Dialog>
  )
}

/** Under the pill, right edges lined up, kept inside the window (the header can wrap in a narrow window). */
function popPlace(anchor: HTMLElement | null): { top: number; left: number; maxHeight: number } | undefined {
  if (!anchor) return undefined
  const r = anchor.getBoundingClientRect()
  const w = Math.min(380, window.innerWidth - 32)
  // A short or zoomed window: the popover scrolls inside rather than running off the bottom.
  const top = Math.min(r.bottom + 10, Math.max(16, window.innerHeight - 200))
  return { top, left: Math.max(16, Math.min(r.right - w, window.innerWidth - w - 16)), maxHeight: window.innerHeight - top - 16 }
}

/** The header pill, shown only while a downloaded update waits; its popover offers What's new and Restart to update. */
export function UpdatePill({ onWhatsNew }: { onWhatsNew: () => void }) {
  const state = useUpdateState()
  const [open, setOpen] = useState(false)
  const wrap = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const pop = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    pop.current?.querySelector<HTMLElement>('button')?.focus()
    const onDoc = (e: MouseEvent): void => {
      if (wrap.current && !wrap.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onDoc)
    return () => document.removeEventListener('mousedown', onDoc)
  }, [open])

  if (state?.state !== 'ready') return null
  const onKey = (e: KeyboardEvent<HTMLDivElement>): void => {
    if (e.key === 'Escape') {
      e.preventDefault()
      setOpen(false)
      button.current?.focus()
    }
  }
  return (
    <div className="update-pill-wrap" ref={wrap} onKeyDown={onKey}>
      <button
        ref={button}
        type="button"
        className="update-pill"
        aria-expanded={open}
        aria-haspopup="dialog"
        title={`HealthLine ${state.version} is ready to install`}
        onClick={() => setOpen((o) => !o)}
      >
        <Download aria-hidden="true" size={16} />
        <span className="update-pill-text">Update ready</span>
      </button>
      {open && (
        <div className="update-pop" role="dialog" aria-label={`HealthLine ${state.version} is ready`} ref={pop} style={popPlace(button.current)}>
          <p className="update-pop-title">{state.version} is ready</p>
          {state.notes.length > 0 && (
            <ul className="update-pop-notes">
              {state.notes.slice(0, 2).map((n, i) => (
                <li key={i}>{n}</li>
              ))}
            </ul>
          )}
          <div className="update-pop-buttons">
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => {
                setOpen(false)
                onWhatsNew()
              }}
            >
              See what&rsquo;s new
            </button>
            <RestartButton />
          </div>
        </div>
      )}
    </div>
  )
}
