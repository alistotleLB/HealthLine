import { lazy, Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { X } from 'lucide-react'
import type { ChangelogEntry, DocumentKind, ImportFile, IntroDecision, LatestResponse, MeasurementKind, NewProfile, Profile } from '../../shared/types'
import { getApi } from './api'
import { Dialog } from './components/Dialog'
import { Header, type NavKey } from './components/Header'
import { DropOverlay, ImportDialog, NewProfileDialog, useImports, type ProfileFormMode } from './components/ImportFlow'
import { AboutDialog, WhatsNewDialog } from './components/Release'
import { Tour } from './components/Tour'
import { LEFT_OUT_TITLE } from '../../core/file-limits'
import { receiveDrop } from './lib/drop'
import { errorText } from './lib/errors'
import { loadActive } from './lib/loadActive'
import { useTurns } from './lib/turns'
import { fmtDate, plural } from './lib/format'
import { answerClosing, leaveOrAsk } from './lib/leaving'
import { hasUnsavedWork, watchUnsavedWork } from './lib/updates'
import { HistoryScreen } from './screens/HistoryScreen'
import { AllResultsScreen } from './screens/AllResultsScreen'
import { CompareScreen } from './screens/CompareScreen'
import { LatestScreen } from './screens/LatestScreen'
import { EmptyFirstRun, LaterScreen, LoadError, Loading } from './screens/Placeholders'
import { ReviewScreen } from './screens/ReviewScreen'
import { SettingsScreen } from './screens/SettingsScreen'
import { ManualEntryScreen } from './screens/ManualEntryScreen'
import { AskScreen } from './screens/AskScreen'
import { VisitScreen } from './screens/VisitScreen'
import { VisitReportScreen } from './screens/VisitReportScreen'
import { MeasurementPage, TimelineScreen } from './screens/TimelineScreen'
import { DocumentsScreen } from './screens/DocumentsScreen'
import { SearchScreen } from './screens/SearchScreen'
import { isMeasurementKind } from '../../core/measurements'

type Route =
  | { name: 'latest' }
  | { name: 'history'; testId: string }
  | { name: 'review'; reportId: string }
  | { name: 'settings' }
  | { name: 'later'; section: string }
  | { name: 'style-tile' }
  | { name: 'manual' }
  | { name: 'all-results' }
  | { name: 'compare'; a: string | null; b: string | null }
  | { name: 'ask' }
  | { name: 'visit' }
  | { name: 'visit-report' }
  | { name: 'timeline'; focusKey: string | null }
  | { name: 'measurement'; kind: MeasurementKind }
  | { name: 'documents'; focusId: string | null }
  | { name: 'search'; query: string }

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s)
  } catch {
    return s
  }
}

function parseHash(hash: string): Route {
  const path = hash.replace(/^#/, '')
  if (path === '/ask' || path === '/later/ask') return { name: 'ask' }
  if (path === '/visit') return { name: 'visit' }
  if (path === '/visit/report') return { name: 'visit-report' }
  if (path === '/timeline' || path === '/later/timeline') return { name: 'timeline', focusKey: null }
  const entry = /^\/timeline\/([^/]+)$/.exec(path)
  if (entry) return { name: 'timeline', focusKey: safeDecode(entry[1]) }
  if (path === '/search') return { name: 'search', query: '' }
  const search = /^\/search\/(.*)$/.exec(path)
  if (search) return { name: 'search', query: safeDecode(search[1]) }
  if (path === '/documents' || path === '/later/documents') return { name: 'documents', focusId: null }
  const doc = /^\/documents\/([^/]+)$/.exec(path)
  if (doc) return { name: 'documents', focusId: decodeURIComponent(doc[1]) }
  const measurement = /^\/measurement\/([a-z_]+)$/.exec(path)
  if (measurement && isMeasurementKind(measurement[1])) return { name: 'measurement', kind: measurement[1] }
  if (path === '/style-tile' && import.meta.env.DEV) return { name: 'style-tile' }
  if (path === '/manual') return { name: 'manual' }
  if (path === '/settings') return { name: 'settings' }
  if (path === '/all-results') return { name: 'all-results' }
  const compare = /^\/compare(?:\/([^/]+)\/([^/]+))?$/.exec(path)
  if (compare) return { name: 'compare', a: compare[1] ? decodeURIComponent(compare[1]) : null, b: compare[2] ? decodeURIComponent(compare[2]) : null }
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

/** Any dialog, the app's own <dialog> without a role included. */
const dialogOpen = (): boolean => document.querySelector('[role="dialog"], [role="alertdialog"], dialog[open]') !== null

const hasFiles = (e: DragEvent): boolean => Array.from(e.dataTransfer?.types ?? []).includes('Files')

// The style tile and its sample data are development tools only: left out of the built app (1.4.0, no demo data ships).
const StyleTile = import.meta.env.DEV ? lazy(() => import('./screens/StyleTile').then((m) => ({ default: m.StyleTile }))) : null

export function App() {
  const [route, go] = useHashRoute()
  const [load, setLoad] = useState<Load>({ state: 'loading' })
  const [profile, setProfile] = useState<Profile | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [message, setMessage] = useState<Message | null>(null)
  const [flash, setFlash] = useState<string | null>(null)
  const [returnFocus, setReturnFocus] = useState(false)
  const [importOpen, setImportOpen] = useState(false)
  const [dragging, setDragging] = useState(false)
  // then: what follows creating the profile ('stay' = show the new profile's Latest; otherwise import or hand entry).
  const [needProfile, setNeedProfile] = useState<{ files: ImportFile[] | null; then?: 'manual' | 'stay'; mode?: ProfileFormMode } | null>(null)
  // Release pieces: About, What's new (changelog entries, or a downloaded update's notes) and the first-run tour.
  const [aboutOpen, setAboutOpen] = useState(false)
  const [whatsNew, setWhatsNew] = useState<{ entries: ChangelogEntry[]; update: { version: string; notes: string[] } | null } | null>(null)
  const [tourOpen, setTourOpen] = useState(false)
  const [homepage, setHomepage] = useState<string | null>(null)
  // Waiting for "Leave without saving?": what to do when the person leaves (audit A22).
  const [leaving, setLeaving] = useState<{ proceed: () => void } | null>(null)
  /** Every way off a screen goes through here, so results typed in Add by hand are never dropped without asking. */
  const leave = useCallback((proceed: () => void): boolean => leaveOrAsk(proceed, (p) => setLeaving({ proceed: p })), [])
  // Closing the window (X, Alt+F4) asks the same question.
  useEffect(() => {
    let alive = true
    let off: (() => void) | null = null
    void getApi()
      .then((api) => {
        if (!alive) return
        const stopAsking = api.app.onCloseAsked(() => answerClosing(leave, (a) => void api.app.answerClose(a)))
        const stopTelling = watchUnsavedWork((on) => void api.app.setUnsavedWork(on))
        off = () => {
          stopAsking()
          stopTelling()
        }
      })
      .catch(() => undefined) // no link to the data: nothing can be typed, and the window closes without asking
    return () => {
      alive = false
      off?.()
    }
  }, [leave])
  const introAsked = useRef(false)
  // "Delete profile…": the profile asked about, and whether the delete is running.
  const [deleting, setDeleting] = useState<{ profile: Profile; busy: boolean; error: string | null } | null>(null)
  // The tour or What's new waiting for the welcome step to close (created or "Not now").
  const afterWelcome = useRef<IntroDecision | null>(null)
  const profileRef = useRef<Profile | null>(null)
  profileRef.current = profile
  // While Documents is open, dropped files are added as documents (with the shelf they were dropped on).
  const docDrop = useRef<((files: ImportFile[], kind: DocumentKind | null) => void) | null>(null)
  const [docDropOn, setDocDropOn] = useState(false)
  const registerDocDrop = useCallback((fn: ((files: ImportFile[], kind: DocumentKind | null) => void) | null) => {
    docDrop.current = fn
    setDocDropOn(fn !== null)
  }, [])

  const loads = useTurns()
  /** quiet = keep the current screen while fresh data loads (after a unit switch, import or confirm). */
  const reload = useCallback(async (quiet = false) => {
    if (!quiet) setLoad({ state: 'loading' })
    await loadActive(loads, getApi, {
      person: setProfile,
      ready: ({ profile: active, data }) => {
        if (data.kind === 'report') {
          const rows = data.view.rows
          setSelectedId((prev) => (prev && rows.some((r) => r.rowId === prev) ? prev : (rows[0]?.rowId ?? null)))
        }
        setProfile(active)
        setLoad({ state: 'ready', data })
      },
      failed: (e) => {
        if (quiet) setMessage({ title: "Couldn't refresh your results", body: errorText(e) })
        // Also when a quiet refresh took the place of a first load: the screen must not stay on "loading".
        setLoad((l) => (quiet && l.state !== 'loading' ? l : { state: 'error', message: errorText(e) }))
      }
    })
  }, [loads])

  useEffect(() => {
    void reload()
  }, [reload])

  // Once the first screen is up: the tour on a fresh install, or What's new once after an update (never both).
  useEffect(() => {
    if (load.state !== 'ready' || introAsked.current) return
    introAsked.current = true
    void getApi()
      .then(async (api) => {
        setHomepage((await api.app.info()).homepage)
        const intro = await api.app.intro()
        // No profile yet: the welcome step asks for the person first; the tour (or What's new) follows it.
        if (intro.welcome && !profileRef.current) {
          afterWelcome.current = intro
          setNeedProfile({ files: null, then: 'stay', mode: 'welcome' })
        } else showIntro(intro)
      })
      .catch(() => undefined)
  }, [load.state])

  const showIntro = (intro: IntroDecision): void => {
    if (intro.show === 'tour') setTourOpen(true)
    else if (intro.show === 'whats-new') setWhatsNew({ entries: intro.whatsNew, update: null })
  }
  const closeProfileForm = (): void => {
    setNeedProfile(null)
    const next = afterWelcome.current
    afterWelcome.current = null
    if (next) showIntro(next)
  }

  const endTour = useCallback(() => {
    setTourOpen(false)
    void getApi().then((api) => api.app.tourDone()).catch(() => undefined)
  }, [])

  // Anything that opens a dialog of its own (a dropped file, an import finishing, a message) ends the tour first:
  // a modal opened inside the inert app behind the tour could not be used.
  const otherDialog = needProfile !== null || importOpen || message !== null
  useEffect(() => {
    if (tourOpen && otherDialog) endTour()
  }, [tourOpen, otherDialog, endTour])

  /** About's "See what's new": the downloaded update's notes when one waits, otherwise this version's changelog. */
  const openWhatsNew = useCallback(async (preferUpdate: boolean) => {
    try {
      const api = await getApi()
      const st = await api.updates.state()
      if (preferUpdate && st.state === 'ready') return setWhatsNew({ entries: [], update: { version: st.version, notes: st.notes } })
      const [log, info] = await Promise.all([api.app.changelog(), api.app.info()])
      setWhatsNew({ entries: log.filter((e) => e.version === info.version).slice(0, 1), update: null })
    } catch (e) {
      setMessage({ title: "Couldn't show what's new", body: errorText(e) })
    }
  }, [])

  useEffect(() => setFlash(null), [route.name])

  // Review can change confirmed results (Remove on an automatically added report), so the other screens reload
  // whenever Review is left, whichever way (Back, a header tab, Alt+Left).
  const lastRoute = useRef(route.name)
  useEffect(() => {
    if (lastRoute.current === 'review' && route.name !== 'review') void reload(true)
    lastRoute.current = route.name
  }, [route.name, reload])

  // Ctrl+F: search everything from any screen (on the Search page it returns to the box).
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== 'f') return
      if (dialogOpen()) return
      e.preventDefault()
      const box = document.getElementById('search-page-input') as HTMLInputElement | null
      if (box) {
        box.focus()
        box.select()
      } else leave(() => go('#/search'))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [go, leave])

  // Alt+Left / Alt+Right: back and forward through the screens, as in a browser (Search -> a test's history -> Back).
  // Not while a dialog is open, and not when a screen already used the key (e.g. Review's field keys, the timeline
  // lanes). The mouse's own back and forward buttons work by themselves; they are only stopped to ask first.
  useEffect(() => {
    const move = (back: boolean): void => {
      leave(() => (back ? window.history.back() : window.history.forward()))
    }
    const onMouse = (e: MouseEvent): void => {
      if ((e.button !== 3 && e.button !== 4) || !hasUnsavedWork()) return
      e.preventDefault()
      if (!dialogOpen()) move(e.button === 3)
    }
    const onKey = (e: KeyboardEvent): void => {
      if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return
      if (e.defaultPrevented || dialogOpen()) return
      e.preventDefault()
      move(e.key === 'ArrowLeft')
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('mouseup', onMouse)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('mouseup', onMouse)
    }
  }, [leave])

  // ----- import -----
  const imports = useImports({ profileId: profile?.id ?? null, onChanged: () => reload(true), onOpen: () => setImportOpen(true) })
  const startBatch = imports.start

  const startImport = useCallback(
    // The person is passed in, never looked up here: it is the one shown when the files were chosen (audit A7).
    (files: ImportFile[], p: Profile | null) => {
      if (!files.length) return
      if (p) {
        startBatch(files, p.id)
        return
      }
      // Nobody shown: files dropped while the app is still opening belong to the person it opens with, if there is one.
      void getApi()
        .then((api) => api.profiles.getActive())
        .catch(() => null)
        .then((active) => (active ? startBatch(files, active.id) : setNeedProfile({ files })))
    },
    [startBatch]
  )

  const pickAndImport = useCallback(async () => {
    const person = profileRef.current
    if (!person) {
      setNeedProfile({ files: null })
      return
    }
    try {
      const api = await getApi()
      const { files, leftOut } = await api.import.pickFiles()
      startImport(files, person)
      if (leftOut) setMessage({ title: LEFT_OUT_TITLE, body: leftOut })
    } catch (e) {
      setMessage({ title: "Couldn't open the file picker", body: errorText(e) })
    }
  }, [startImport])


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
      const shelf = e.target instanceof Element ? (e.target.closest('[data-doc-kind]')?.getAttribute('data-doc-kind') as DocumentKind | null) : null
      void receiveDrop(Array.from(e.dataTransfer?.files ?? []), {
        person: () => profileRef.current,
        documents: () => docDrop.current,
        register: async (files) => (await getApi()).files.dropped(files),
        toImport: startImport,
        toDocuments: (add, files) => add(files, shelf ?? null),
        tell: (title, body) => setMessage({ title, body })
      }).catch((err) => setMessage({ title: "Couldn't read the dropped files", body: errorText(err) }))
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
      const then = needProfile?.then
      if (then === 'stay') {
        setSelectedId(null)
        go('#/')
        await reload()
        closeProfileForm()
        return
      }
      // The welcome form was replaced by an import or hand entry: like a drop during the tour, the tour is dropped.
      afterWelcome.current = null
      setNeedProfile(null)
      await reload(true)
      if (pending) startImport(pending, p)
      else if (then === 'manual') go('#/manual')
      else void pickAndImport()
    },
    [needProfile, reload, startImport, pickAndImport, go]
  )

  // ----- profiles -----
  const deleteProfile = useCallback(
    async (target: Profile) => {
      setDeleting({ profile: target, busy: true, error: null })
      try {
        const api = await getApi()
        await api.profiles.delete(target.id)
        setDeleting(null)
        setSelectedId(null)
        go('#/')
        await reload()
        setFlash(`${target.name} deleted.`)
        // The last profile gone: like a fresh start, the welcome step asks for the person.
        if ((await api.profiles.list()).length === 0) setNeedProfile({ files: null, then: 'stay', mode: 'welcome' })
      } catch (e) {
        setDeleting({ profile: target, busy: false, error: errorText(e) })
      }
    },
    [go, reload]
  )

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

  const openManual = useCallback(() => {
    if (!profileRef.current) setNeedProfile({ files: null, then: 'manual' })
    else go('#/manual')
  }, [go])

  const backToLatest = useCallback(() => {
    setReturnFocus(true)
    go('#/')
  }, [go])

  const openReview = useCallback(
    (reportId: string) => {
      leave(() => {
        setImportOpen(false)
        go(`#/review/${encodeURIComponent(reportId)}`)
      })
    },
    [go, leave]
  )

  const nav: NavKey | null =
    route.name === 'latest' || route.name === 'history' || route.name === 'compare'
      ? 'latest'
      : route.name === 'all-results'
        ? 'all-results'
      : route.name === 'ask' || route.name === 'visit' || route.name === 'visit-report'
        ? 'ask'
      : route.name === 'timeline' || route.name === 'measurement'
        ? 'timeline'
      : route.name === 'documents'
        ? 'documents'
      : route.name === 'later'
        ? ((['all-results', 'timeline', 'documents', 'ask'] as NavKey[]).find((k) => k === route.section) ?? null)
        : null

  let body: ReactNode
  if (route.name === 'style-tile' && StyleTile)
    body = (
      <Suspense fallback={null}>
        <StyleTile onBack={backToLatest} />
      </Suspense>
    )
  else if (route.name === 'manual')
    body = (
      <ManualEntryScreen
        profile={profile}
        onBack={() => leave(backToLatest)}
        onSaved={(count, collectedAt) => {
          go('#/')
          void reload(true).then(() => setFlash(`${plural(count, 'result', 'results')} from ${fmtDate(collectedAt)} added by hand.`))
        }}
      />
    )
  else if (route.name === 'later') body = <LaterScreen section={route.section} onBack={backToLatest} />
  else if (route.name === 'settings') body = <SettingsScreen onBack={backToLatest} />
  else if (route.name === 'timeline')
    body = (
      <TimelineScreen
        key={`${profile?.id ?? 'none'}-${route.focusKey ?? ''}`}
        profile={profile}
        focusKey={route.focusKey}
        onOpenReport={(id) => go(`#/review/${encodeURIComponent(id)}`)}
        onOpenMeasurement={(k) => go(`#/measurement/${k}`)}
        onOpenDocument={(id) => go(`#/documents/${encodeURIComponent(id)}`)}
        onImport={() => void pickAndImport()}
      />
    )
  else if (route.name === 'search') body = <SearchScreen key={profile?.id ?? 'none'} profile={profile} initialQuery={route.query} />
  else if (route.name === 'documents')
    body = (
      <DocumentsScreen
        key={`${profile?.id ?? 'none'}-${route.focusId ?? ''}`}
        profile={profile}
        focusId={route.focusId}
        registerDrop={registerDocDrop}
        onOpenTimeline={() => go('#/timeline')}
      />
    )
  else if (route.name === 'measurement')
    body = <MeasurementPage key={`${profile?.id ?? 'none'}-${route.kind}`} profile={profile} kind={route.kind} onBack={() => go('#/timeline')} />
  else if (route.name === 'ask')
    body = <AskScreen key={profile?.id ?? 'none'} profile={profile} onOpenVisit={() => go('#/visit')} onOpenSettings={() => go('#/settings')} />
  else if (route.name === 'visit')
    body = (
      <VisitScreen
        key={profile?.id ?? 'none'}
        profile={profile}
        onOpenHistory={(testId) => go(`#/history/${encodeURIComponent(testId)}`)}
        onOpenAsk={() => go('#/ask')}
        onOpenReport={() => go('#/visit/report')}
      />
    )
  else if (route.name === 'visit-report') body = <VisitReportScreen key={profile?.id ?? 'none'} profile={profile} onBack={() => go('#/visit')} />
  else if (route.name === 'review')
    body = (
      <ReviewScreen
        key={`${profile?.id ?? 'none'}:${route.reportId}`}
        reportId={route.reportId}
        profile={profile}
        onBack={backToLatest}
        onConfirmed={(count, addedRows) => {
          go('#/')
          void reload(true).then(() => setFlash(`${addedRows ? '' : 'Report confirmed. '}${plural(count, 'result', 'results')} added to your records.`))
        }}
        onDiscarded={(deleted) => {
          go('#/')
          void reload(true).then(() => setFlash(deleted ? 'Report deleted.' : 'Report discarded.'))
        }}
      />
    )
  else if (load.state === 'loading') body = <Loading />
  else if (load.state === 'error') body = <LoadError message={load.message} onRetry={() => void reload()} />
  else if (route.name === 'history') body = <HistoryScreen key={route.testId} profile={profile} testId={route.testId} onBack={backToLatest} />
  else if (route.name === 'all-results')
    body = <AllResultsScreen profile={profile} onOpenHistory={(key) => go(`#/history/${encodeURIComponent(key)}`)} onImport={() => void pickAndImport()} />
  else if (route.name === 'compare')
    body = (
      <CompareScreen
        key={`${route.a}-${route.b}`}
        profile={profile}
        reportA={route.a}
        reportB={route.b}
        onPick={(a, b) => go(`#/compare/${encodeURIComponent(a)}/${encodeURIComponent(b)}`)}
        onOpenHistory={(key) => go(`#/history/${encodeURIComponent(key)}`)}
        onBack={backToLatest}
      />
    )
  else if (load.data.kind === 'empty')
    body = <EmptyFirstRun profile={load.data.profile ?? profile} pending={load.data.pending} onReview={openReview} onImport={() => void pickAndImport()} onAddByHand={openManual} />
  else {
    const view = load.data.view
    body = (
      <LatestScreen
        view={view}
        selectedId={selectedId}
        onSelect={setSelectedId}
        onOpenHistory={(rowId) => {
          setSelectedId(rowId)
          // A calculated row opens HealthLine's calculated series ("calc:<testId>", N-021), a lab row the lab series.
          const r = view.rows.find((x) => x.rowId === rowId)
          const testId = r ? (r.calculated ? r.rowId : r.test.id) : rowId
          go(`#/history/${encodeURIComponent(testId)}`)
        }}
        onReview={openReview}
        focusOnMount={returnFocus}
        onFocused={() => setReturnFocus(false)}
        onUnitChanged={() => reload(true)}
        onOpenSettings={() => go('#/settings')}
        onOpenTest={(testId) => go(`#/history/${encodeURIComponent(testId)}`)}
      />
    )
  }

  const importRunning = imports.running
  return (
    <div className="app">
      <Header
        current={nav}
        profile={profile}
        showSearch={route.name !== 'search'}
        onNavigate={(href) => leave(() => go(href))}
        onSearch={(q, replace) =>
          leave(() => {
            const hash = q ? `#/search/${encodeURIComponent(q)}` : '#/search'
            if (replace) window.location.replace(hash)
            else go(hash)
          })
        }
        onImport={() => (importRunning ? setImportOpen(true) : void pickAndImport())}
        onAddByHand={openManual}
        onSwitchProfile={(id) => leave(() => void switchProfile(id))}
        onNewProfile={() => leave(() => setNeedProfile({ files: null, then: 'stay', mode: 'new' }))}
        onDeleteProfile={(p) => leave(() => setDeleting({ profile: p, busy: false, error: null }))}
        onOpenSettings={() => leave(() => go('#/settings'))}
        onOpenAbout={() => setAboutOpen(true)}
        onWhatsNew={() => void openWhatsNew(true)}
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
        {importRunning && (!importOpen || imports.runs.length === 0) && (
          <div className="flash" role="status">
            <span>Importing {plural(imports.waitingFiles, 'file', 'files')}…</span>
            {imports.runs.length > 0 && (
              <button type="button" className="link-button" onClick={() => setImportOpen(true)}>
                Show progress
              </button>
            )}
          </div>
        )}
        {body}
      </main>
      {import.meta.env.DEV && route.name !== 'style-tile' && (
        <footer className="dev-footer">
          <a href="#/style-tile">Style tile (development only)</a>
        </footer>
      )}
      {dragging && <DropOverlay documents={docDropOn} />}
      {importOpen && imports.runs.length > 0 && (
        <ImportDialog
          runs={imports.runs}
          onRetry={imports.retry}
          onDismiss={(key) => void imports.dismiss(key).catch((e) => setMessage({ title: "Couldn't clear the import", body: errorText(e) }))}
          onReview={openReview}
          onClose={() => setImportOpen(false)}
        />
      )}
      {deleting && (
        <Dialog
          title={`Delete ${deleting.profile.name}?`}
          alert
          onClose={() => !deleting.busy && setDeleting(null)}
          actions={
            <>
              <button type="button" className="btn btn-secondary" onClick={() => setDeleting(null)} disabled={deleting.busy} autoFocus>
                Cancel
              </button>
              <button type="button" className="btn btn-danger" onClick={() => void deleteProfile(deleting.profile)} disabled={deleting.busy}>
                {deleting.busy ? 'Deleting…' : 'Delete profile'}
              </button>
            </>
          }
        >
          <p>
            All of {deleting.profile.name}'s reports, results, timeline, documents and questions will be deleted from HealthLine, with their stored
            files. This can't be undone. To keep a copy, make a backup in Settings first.
          </p>
          {deleting.error && (
            <p className="field-error" role="alert">
              {deleting.error}
            </p>
          )}
        </Dialog>
      )}
      {needProfile && <NewProfileDialog mode={needProfile.mode} onCreate={createProfile} onClose={closeProfileForm} />}
      {aboutOpen && (
        <AboutDialog
          onClose={() => setAboutOpen(false)}
          onWhatsNew={() => {
            setAboutOpen(false)
            void openWhatsNew(true)
          }}
          onTour={() => {
            // About is a modal dialog on top of everything: it closes first so the tour can point at the header.
            setAboutOpen(false)
            setTourOpen(true)
          }}
        />
      )}
      {whatsNew && <WhatsNewDialog entries={whatsNew.entries} update={whatsNew.update} homepage={homepage} onClose={() => setWhatsNew(null)} />}
      {tourOpen && <Tour onEnd={endTour} />}
      {leaving && (
        <Dialog
          title="Leave without saving?"
          onClose={() => setLeaving(null)}
          actions={
            <>
              <button type="button" className="btn btn-secondary" autoFocus onClick={() => setLeaving(null)}>
                Keep typing
              </button>
              <button
                type="button"
                className="btn btn-ink"
                onClick={() => {
                  setLeaving(null)
                  leaving.proceed()
                }}
              >
                Leave and discard
              </button>
            </>
          }
        >
          <p>What you typed on this page has not been saved and will be lost.</p>
        </Dialog>
      )}
      {message && (
        <Dialog title={message.title} onClose={() => setMessage(null)}>
          <p>{message.body}</p>
        </Dialog>
      )}
    </div>
  )
}
