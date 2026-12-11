import { useCallback, useEffect, useState, type ReactNode } from 'react'
import type { LatestResponse, Profile } from '../../shared/types'
import { getApi } from './api'
import { Dialog } from './components/Dialog'
import { Header, type NavKey } from './components/Header'
import { LatestScreen } from './screens/LatestScreen'
import { EmptyFirstRun, HistoryPlaceholder, LaterScreen, LoadError, Loading } from './screens/Placeholders'
import { StyleTile } from './screens/StyleTile'

type Route = { name: 'latest' } | { name: 'history'; rowId: string } | { name: 'later'; section: string } | { name: 'style-tile' }

function parseHash(hash: string): Route {
  const path = hash.replace(/^#/, '')
  if (path === '/style-tile') return { name: 'style-tile' }
  const history = /^\/history\/(.+)$/.exec(path)
  if (history) return { name: 'history', rowId: decodeURIComponent(history[1]) }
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

/** Electron wraps main-process errors as "Error invoking remote method 'x': Error: message"; keep the message. */
function errorText(e: unknown): string {
  const raw = e instanceof Error ? e.message : String(e)
  return raw.replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/, '') || 'Unknown error'
}

type Load = { state: 'loading' } | { state: 'error'; message: string } | { state: 'ready'; data: LatestResponse }
type Message = { title: string; body: string }

const IMPORT_MESSAGE: Message = {
  title: 'Importing arrives in Stage 1',
  body: 'This early build shows how HealthLine looks. Importing PDF reports, scans and phone photos comes in the next stage.'
}
const REVIEW_MESSAGE: Message = {
  title: 'Reviewing arrives in Stage 1',
  body: 'Checking each extracted result against the original page comes in the next stage.'
}

export function App() {
  const [route, go] = useHashRoute()
  const [load, setLoad] = useState<Load>({ state: 'loading' })
  const [profile, setProfile] = useState<Profile | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [message, setMessage] = useState<Message | null>(null)
  const [demoBusy, setDemoBusy] = useState(false)
  const [returnFocus, setReturnFocus] = useState(false)

  const reload = useCallback(async () => {
    setLoad({ state: 'loading' })
    try {
      const api = await getApi()
      const active = await api.profiles.getActive()
      setProfile(active)
      const data: LatestResponse = active ? await api.home.latest(active.id) : { kind: 'empty', profile: null }
      if (data.kind === 'report') {
        const rows = data.view.rows
        setSelectedId((prev) => (prev && rows.some((r) => r.rowId === prev) ? prev : (rows[0]?.rowId ?? null)))
        setProfile(data.view.profile)
      }
      setLoad({ state: 'ready', data })
    } catch (e) {
      setLoad({ state: 'error', message: errorText(e) })
    }
  }, [])

  useEffect(() => {
    void reload()
  }, [reload])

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

  const nav: NavKey | null =
    route.name === 'latest' || route.name === 'history'
      ? 'latest'
      : route.name === 'later'
        ? ((['all-results', 'timeline', 'documents', 'ask'] as NavKey[]).find((k) => k === route.section) ?? null)
        : null

  let body: ReactNode
  if (route.name === 'style-tile') body = <StyleTile onBack={backToLatest} />
  else if (route.name === 'later') body = <LaterScreen section={route.section} onBack={backToLatest} />
  else if (load.state === 'loading') body = <Loading />
  else if (load.state === 'error') body = <LoadError message={load.message} onRetry={() => void reload()} />
  else if (load.data.kind === 'empty')
    body = <EmptyFirstRun profile={load.data.profile ?? profile} onImport={() => setMessage(IMPORT_MESSAGE)} onOpenDemo={() => void openDemo()} busy={demoBusy} />
  else if (route.name === 'history') {
    const row = load.data.view.rows.find((r) => r.rowId === route.rowId) ?? null
    body = <HistoryPlaceholder row={row} onBack={backToLatest} />
  } else {
    body = (
      <LatestScreen
        view={load.data.view}
        selectedId={selectedId}
        onSelect={setSelectedId}
        onOpenHistory={(rowId) => {
          setSelectedId(rowId)
          go(`#/history/${encodeURIComponent(rowId)}`)
        }}
        onReview={() => setMessage(REVIEW_MESSAGE)}
        focusOnMount={returnFocus}
        onFocused={() => setReturnFocus(false)}
      />
    )
  }

  return (
    <div className="app">
      <Header
        current={nav}
        profile={profile}
        onImport={() => setMessage(IMPORT_MESSAGE)}
        onSwitchProfile={(id) => void switchProfile(id)}
        onOpenDemo={() => void openDemo()}
      />
      <main className="app-main">{body}</main>
      {import.meta.env.DEV && route.name !== 'style-tile' && (
        <footer className="dev-footer">
          <a href="#/style-tile">Style tile (development only)</a>
        </footer>
      )}
      {message && (
        <Dialog title={message.title} onClose={() => setMessage(null)}>
          <p>{message.body}</p>
        </Dialog>
      )}
    </div>
  )
}
