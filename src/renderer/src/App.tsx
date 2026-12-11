import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { X } from 'lucide-react'
import type { ImportFile, LatestResponse, NewProfile, Profile } from '../../shared/types'
import { getApi } from './api'
import { Dialog } from './components/Dialog'
import { Header, type NavKey } from './components/Header'
import { DropOverlay, ImportDialog, NewProfileDialog, type ImportItem } from './components/ImportFlow'
import { errorText } from './lib/errors'
import { plural } from './lib/format'
import { HistoryScreen } from './screens/HistoryScreen'
import { LatestScreen } from './screens/LatestScreen'
import { EmptyFirstRun, LaterScreen, LoadError, Loading } from './screens/Placeholders'
import { ReviewScreen } from './screens/ReviewScreen'
import { SettingsScreen } from './screens/SettingsScreen'
import { StyleTile } from './screens/StyleTile'

type Route =
  | { name: 'latest' }
  | { name: 'history'; testId: string }
  | { name: 'review'; reportId: string }
  | { name: 'settings' }
  | { name: 'later'; section: string }
  | { name: 'style-tile' }

function parseHash(hash: string): Route {
  const path = hash.replace(/^#/, '')
  if (path === '/style-tile') return { name: 'style-tile' }
  if (path === '/settings') return { name: 'settings' }
  const history = /^\/history\/(.+)$/.exec(path)
  if (history) return { name: 'history', testId: decodeURIComponent(history[1]) }
  const review = /^\/review\/(.+)$/.exec(path)
  if (review) return { name: 'review', reportId: decodeURIComponent(review[1]) }
  const later = /^\/later\/([a-z-]+)$/.exec(path)
  if (later) return { name: 'later', section: later[1] }
  return { name: 'latest' }
}

function useHashRoute(): [Route, (hash: string) => void] {
  const [route, setRoute] = useState<Route>(() => parseHash(window.location.hash))
  useEffect(() => {
    const onHash = (): void => setRoute(parseHash(window.location.hash))
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])
  const go = useCallback((hash: string) => {
    if (window.location.hash === hash || (hash === '#/' && !window.location.hash)) setRoute(parseHash(hash))
    else window.location.hash = hash
  }, [])
  return [route, go]
}

type Load = { state: 'loading' } | { state: 'error'; message: string } | { state: 'ready'; data: LatestResponse }
type Message = { title: string; body: string }

const hasFiles = (e: DragEvent): boolean => Array.from(e.dataTransfer?.types ?? []).includes('Files')

export function App() {
  const [route, go] = useHashRoute()
  const [load, setLoad] = useState<Load>({ state: 'loading' })
  const [profile, setProfile] = useState<Profile | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [message, setMessage] = useState<Message | null>(null)
  const [flash, setFlash] = useState<string | null>(null)
  const [demoBusy, setDemoBusy] = useState(false)
  const [returnFocus, setReturnFocus] = useState(false)
  const [imports, setImports] = useState<ImportItem[]>([])
  const [importOpen, setImportOpen] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [needProfile, setNeedProfile] = useState<{ files: ImportFile[] | null } | null>(null)
  const queue = useRef<Promise<void>>(Promise.resolve())
  const seq = useRef(0)
  const profileRef = useRef<Profile | null>(null)
  profileRef.current = profile

  /** quiet = keep the current screen while fresh data loads (after a unit switch, import or confirm). */
  const reload = useCallback(async (quiet = false) => {
    if (!quiet) setLoad({ state: 'loading' })
    try {
      const api = await getApi()
      const active = await api.profiles.getActive()
      setProfile(active)
      const data: LatestResponse = active ? await api.home.latest(active.id) : { kind: 'empty', profile: null, pending: [] }
      if (data.kind === 'report') {
        const rows = data.view.rows
        setSelectedId((prev) => (prev && rows.some((r) => r.rowId === prev) ? prev : (rows[0]?.rowId ?? null)))
        setProfile(data.view.profile)
      }
      setLoad({ state: 'ready', data })
    } catch (e) {
      if (quiet) setMessage({ title: "Couldn't refresh your results", body: errorText(e) })
      else setLoad({ state: 'error', message: errorText(e) })
    }
  }, [])

  useEffect(() => {
    void reload()
  }, [reload])

  useEffect(() => setFlash(null), [route.name])

  // ----- import -----
  const runItems = useCallback(
    (keys: string[], files: Map<string, ImportFile>, profileId: string) => {
      for (const key of keys) {
        queue.current = queue.current.then(async () => {
          const file = files.get(key)!
          setImports((list) => list.map((i) => (i.key === key ? { ...i, state: 'reading', outcome: null } : i)))
          let outcome: ImportItem['outcome']
          try {
            const api = await getApi()
            outcome = (await api.import.files(profileId, [file]))[0] ?? { kind: 'failed', fileName: file.name, message: 'Nothing came back for this file.', retryable: true }
          } catch (e) {
            outcome = { kind: 'failed', fileName: file.name, message: errorText(e), retryable: true }
          }
          setImports((list) => list.map((i) => (i.key === key ? { ...i, state: 'done', outcome } : i)))
        })
      }
      queue.current = queue.current.then(() => reload(true))
    },
    [reload]
  )

  const startImport = useCallback(
    (files: ImportFile[]) => {
      if (!files.length) return
      const p = profileRef.current
      if (!p) {
        setNeedProfile({ files })
        return
      }
      const fresh: ImportItem[] = files.map((file) => ({ key: `f${++seq.current}`, file, profileId: p.id, state: 'waiting', outcome: null }))
      setImports((list) => {
        // Keep earlier items while a batch is still running; start a clean list otherwise.
        const running = list.some((i) => i.state !== 'done')
        return running ? [...list, ...fresh] : fresh
      })
      setImportOpen(true)
      runItems(
        fresh.map((i) => i.key),
        new Map(fresh.map((i) => [i.key, i.file])),
        p.id
      )
    },
    [runItems]
  )

  const pickAndImport = useCallback(async () => {
    if (!profileRef.current) {
      setNeedProfile({ files: null })
      return
    }
    try {
      const api = await getApi()
      startImport(await api.import.pickFiles())
    } catch (e) {
      setMessage({ title: "Couldn't open the file picker", body: errorText(e) })
    }
  }, [startImport])

  const retry = useCallback(
    (key: string) => {
      const item = imports.find((i) => i.key === key)
      if (!item) return
      setImports((list) => list.map((i) => (i.key === key ? { ...i, state: 'waiting', outcome: null } : i)))
      runItems([key], new Map([[key, item.file]]), item.profileId)
    },
    [imports, runItems]
  )

  // Drag-and-drop anywhere on the window.
  useEffect(() => {
    let depth = 0
    const enter = (e: DragEvent): void => {
      if (!hasFiles(e)) return
      e.preventDefault()
      depth++
      setDragging(true)
    }
    const over = (e: DragEvent): void => {
      if (!hasFiles(e)) return
      e.preventDefault()
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'
    }
    const leave = (e: DragEvent): void => {
      if (!hasFiles(e)) return
      depth = Math.max(0, depth - 1)
      if (depth === 0) setDragging(false)
    }
    const drop = (e: DragEvent): void => {
      if (!hasFiles(e)) return
      e.preventDefault()
      depth = 0
      setDragging(false)
      const list = Array.from(e.dataTransfer?.files ?? [])
      void Promise.all(list.map(async (f) => ({ name: f.name, bytes: await f.arrayBuffer() }))).then(startImport, (err) =>
        setMessage({ title: "Couldn't read the dropped files", body: errorText(err) })
      )
    }
    window.addEventListener('dragenter', enter)
    window.addEventListener('dragover', over)
    window.addEventListener('dragleave', leave)
    window.addEventListener('drop', drop)
    return () => {
      window.removeEventListener('dragenter', enter)
      window.removeEventListener('dragover', over)
      window.removeEventListener('dragleave', leave)
      window.removeEventListener('drop', drop)
    }
  }, [startImport])

  const createProfile = useCallback(
    async (input: NewProfile) => {
      const api = await getApi()
      const p = await api.profiles.create(input)
      await api.profiles.setActive(p.id)
      profileRef.current = p
      setProfile(p)
      const pending = needProfile?.files ?? null
      setNeedProfile(null)
      await reload(true)
      if (pending) startImport(pending)
      else void pickAndImport()
    },
    [needProfile, reload, startImport, pickAndImport]
  )

  // ----- profiles and demo -----
  const openDemo = useCallback(async () => {
    setDemoBusy(true)
    try {
      const api = await getApi()
      await api.demo.open()
      setSelectedId(null)
      go('#/')
      await reload()
    } catch (e) {
      setMessage({ title: "Couldn't open the demo profile", body: errorText(e) })
    } finally {
      setDemoBusy(false)
    }
  }, [go, reload])

  const switchProfile = useCallback(
    async (id: string) => {
      try {
        const api = await getApi()
        await api.profiles.setActive(id)
        setSelectedId(null)
        go('#/')
        await reload()
      } catch (e) {
        setMessage({ title: "Couldn't switch profile", body: errorText(e) })
      }
    },
    [go, reload]
  )

  const backToLatest = useCallback(() => {
    setReturnFocus(true)
    go('#/')
  }, [go])

  const openReview = useCallback(
    (reportId: string) => {
      setImportOpen(false)
      go(`#/review/${encodeURIComponent(reportId)}`)
    },
    [go]
  )

  const nav: NavKey | null =
    route.name === 'latest' || route.name === 'history'
      ? 'latest'
      : route.name === 'later'
        ? ((['all-results', 'timeline', 'documents', 'ask'] as NavKey[]).find((k) => k === route.section) ?? null)
        : null

  let body: ReactNode
  if (route.name === 'style-tile') body = <StyleTile onBack={backToLatest} />
  else if (route.name === 'later') body = <LaterScreen section={route.section} onBack={backToLatest} />
  else if (route.name === 'settings') body = <SettingsScreen onBack={backToLatest} />
  else if (route.name === 'review')
    body = (
      <ReviewScreen
        key={route.reportId}
        reportId={route.reportId}
        profile={profile}
        onBack={backToLatest}
        onConfirmed={(count) => {
          go('#/')
          void reload(true).then(() => setFlash(`Report confirmed. ${plural(count, 'result', 'results')} added to your records.`))
        }}
        onDiscarded={() => {
          go('#/')
          void reload(true).then(() => setFlash('Report discarded.'))
        }}
      />
    )
  else if (load.state === 'loading') body = <Loading />
  else if (load.state === 'error') body = <LoadError message={load.message} onRetry={() => void reload()} />
  else if (route.name === 'history') body = <HistoryScreen key={route.testId} profile={profile} testId={route.testId} onBack={backToLatest} />
  else if (load.data.kind === 'empty')
    body = <EmptyFirstRun profile={load.data.profile ?? profile} pending={load.data.pending} onReview={openReview} onImport={() => void pickAndImport()} onOpenDemo={() => void openDemo()} busy={demoBusy} />
  else {
    const view = load.data.view
    body = (
      <LatestScreen
        view={view}
        selectedId={selectedId}
        onSelect={setSelectedId}
        onOpenHistory={(rowId) => {
          setSelectedId(rowId)
          const testId = view.rows.find((r) => r.rowId === rowId)?.test.id ?? rowId
          go(`#/history/${encodeURIComponent(testId)}`)
        }}
        onReview={openReview}
        focusOnMount={returnFocus}
        onFocused={() => setReturnFocus(false)}
        onUnitChanged={() => reload(true)}
        onOpenSettings={() => go('#/settings')}
      />
    )
  }

  const importRunning = imports.some((i) => i.state !== 'done')
  return (
    <div className="app">
      <Header
        current={nav}
        profile={profile}
        onImport={() => (imports.length && importRunning ? setImportOpen(true) : void pickAndImport())}
        onSwitchProfile={(id) => void switchProfile(id)}
        onOpenDemo={() => void openDemo()}
        onOpenSettings={() => go('#/settings')}
      />
      <main className="app-main">
        {flash && (
          <div className="flash" role="status">
            <span>{flash}</span>
            <button type="button" className="icon-btn" onClick={() => setFlash(null)} aria-label="Dismiss message">
              <X aria-hidden="true" size={18} />
            </button>
          </div>
        )}
        {importRunning && !importOpen && (
          <div className="flash" role="status">
            <span>Importing {plural(imports.filter((i) => i.state !== 'done').length, 'file', 'files')}…</span>
            <button type="button" className="link-button" onClick={() => setImportOpen(true)}>
              Show progress
            </button>
          </div>
        )}
        {body}
      </main>
      {import.meta.env.DEV && route.name !== 'style-tile' && (
        <footer className="dev-footer">
          <a href="#/style-tile">Style tile (development only)</a>
        </footer>
      )}
      {dragging && <DropOverlay />}
      {importOpen && imports.length > 0 && <ImportDialog items={imports} onRetry={retry} onReview={openReview} onClose={() => setImportOpen(false)} />}
      {needProfile && <NewProfileDialog onCreate={createProfile} onClose={() => setNeedProfile(null)} />}
      {message && (
        <Dialog title={message.title} onClose={() => setMessage(null)}>
          <p>{message.body}</p>
        </Dialog>
      )}
    </div>
  )
}
