// Documents library, direction B "Shelves" (Ali, 2026-12-13; docs/mockups/stage6-documents-b.png).
// Five shelves by kind, newest first, each card a real thumbnail of the first page; a drawer on the right shows the
// selected document, its details and links. The search box filters every shelf as you type (titles, sources and the
// text HealthLine read). Dropping files on a shelf adds them as that kind.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ChevronLeft, ChevronRight, ExternalLink, FileText, Link2, Pencil, Plus, Search, Trash2, X } from 'lucide-react'
import type { DocumentInput, DocumentKind, DocumentSearchHit, DocumentsView, HealthDocument, ImportFile, Profile } from '../../../shared/types'
import { fmtDay } from '../../../core/days'
import { getApi } from '../api'
import { Dialog } from '../components/Dialog'
import { errorText } from '../lib/errors'
import { plural } from '../lib/format'
import { drawPdfPage, forgetDoc, loadDoc, thumbnail, type LoadedDoc } from '../lib/docs'
import { kindWord, SHELVES } from '../lib/documentKinds'
import { AddDocumentsDialog, EditDocumentDialog, LinkDialog, TextDialog } from '../components/DocumentDialogs'
import '../styles/documents.css'


type Load = { state: 'loading' } | { state: 'error'; message: string } | { state: 'ready'; view: DocumentsView }

/** Size in plain words. */
function sizeWords(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function pagesWords(d: HealthDocument): string {
  if (d.mime !== 'application/pdf') return 'Photo'
  return d.pageCount === null ? 'PDF' : plural(d.pageCount, 'page', 'pages')
}

function textWords(d: HealthDocument): { text: string; tone: 'quiet' | 'busy' | 'problem' } {
  if (d.textState === 'reading') return { text: 'Reading the text…', tone: 'busy' }
  if (d.textState === 'failed') return { text: 'Couldn’t read the text, so search can’t find words inside it.', tone: 'problem' }
  if (d.textState === 'no_text') return { text: 'No writing found, so search uses its title and details only.', tone: 'problem' }
  if (d.failedPages.length) return { text: `Text read, except ${plural(d.failedPages.length, 'page', 'pages')} ${d.failedPages.join(', ')}. You can search it.`, tone: 'problem' }
  return { text: 'Text read: you can search it.', tone: 'quiet' }
}

// ---------- pictures ----------

function Thumb({ doc }: { doc: HealthDocument }) {
  const [src, setSrc] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let alive = true
    thumbnail(doc.id).then(
      (s) => alive && setSrc(s),
      () => alive && setFailed(true)
    )
    return () => {
      alive = false
    }
  }, [doc.id])
  return (
    <span className="doc-thumb" aria-hidden="true">
      {src ? <img src={src} alt="" draggable={false} /> : <FileText size={24} className={failed ? 'doc-thumb-failed' : 'doc-thumb-wait'} />}
    </span>
  )
}

/** One page of a document, drawn to fit `width`, with page arrows when it has more than one. */
export function PageView({ doc, width, label }: { doc: HealthDocument; width: number; label: string }) {
  const [loaded, setLoaded] = useState<LoadedDoc | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [page, setPage] = useState(1)
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    let alive = true
    setLoaded(null)
    setError(null)
    setPage(1)
    loadDoc(doc.id).then(
      (d) => alive && setLoaded(d),
      (e) => alive && setError(errorText(e))
    )
    return () => {
      alive = false
    }
  }, [doc.id])
  useEffect(() => {
    if (!loaded || loaded.kind !== 'pdf' || !canvas.current) return
    let alive = true
    const drawing = drawPdfPage(loaded.pdf, page, canvas.current, width)
    drawing.done.catch((e) => alive && setError(errorText(e)))
    return () => {
      alive = false
      drawing.cancel()
    }
  }, [loaded, page, width])
  const pages = loaded?.pages ?? 1
  return (
    <div className="doc-page">
      <div className="doc-page-box" style={{ minHeight: Math.round(width * 0.6) }}>
        {error ? (
          <p className="doc-page-error" role="alert">
            Couldn’t show this document: {error}
          </p>
        ) : !loaded ? (
          <p className="caption">Opening…</p>
        ) : loaded.kind === 'pdf' ? (
          <canvas ref={canvas} role="img" aria-label={`${label}, page ${page} of ${pages}`} />
        ) : (
          <img src={loaded.url} alt={label} style={{ maxWidth: width }} />
        )}
      </div>
      {pages > 1 && (
        <div className="doc-page-nav">
          <button type="button" className="btn btn-secondary btn-icon" onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={page <= 1} aria-label="Previous page">
            <ChevronLeft aria-hidden="true" size={18} />
          </button>
          <span className="tnum" aria-live="polite">
            Page {page} of {pages}
          </span>
          <button type="button" className="btn btn-secondary btn-icon" onClick={() => setPage((p) => Math.min(pages, p + 1))} disabled={page >= pages} aria-label="Next page">
            <ChevronRight aria-hidden="true" size={18} />
          </button>
        </div>
      )}
    </div>
  )
}

// ---------- the screen ----------

export function DocumentsScreen({
  profile,
  focusId,
  registerDrop,
  onOpenTimeline
}: {
  profile: Profile | null
  /** A document to select on opening (from the Timeline). */
  focusId: string | null
  /** While this screen is open, files dropped on the window come here (with the shelf they were dropped on). */
  registerDrop: (fn: ((files: ImportFile[], kind: DocumentKind | null) => void) | null) => void
  onOpenTimeline: () => void
}) {
  const [load, setLoad] = useState<Load>({ state: 'loading' })
  const [selected, setSelected] = useState<string | null>(focusId)
  const [query, setQuery] = useState('')
  const [hits, setHits] = useState<Map<string, DocumentSearchHit> | null>(null)
  const [searchError, setSearchError] = useState<string | null>(null)
  const [adding, setAdding] = useState<{ files: ImportFile[]; kind: DocumentKind | null } | null>(null)
  const [editing, setEditing] = useState<HealthDocument | null>(null)
  const [linking, setLinking] = useState<HealthDocument | null>(null)
  const [removing, setRemoving] = useState<HealthDocument | null>(null)
  const [showText, setShowText] = useState<HealthDocument | null>(null)
  const [viewing, setViewing] = useState<HealthDocument | null>(null)
  const [flash, setFlash] = useState<string | null>(null)
  const [problem, setProblem] = useState<{ title: string; body: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const heading = useRef<HTMLHeadingElement>(null)
  const profileId = profile?.id ?? null

  const reload = useCallback(
    async (quiet = false) => {
      if (!profileId) return
      if (!quiet) setLoad({ state: 'loading' })
      try {
        const view = await (await getApi()).documents.list(profileId)
        setLoad({ state: 'ready', view })
      } catch (e) {
        if (quiet) setProblem({ title: 'Couldn’t refresh your documents', body: errorText(e) })
        else setLoad({ state: 'error', message: errorText(e) })
      }
    },
    [profileId]
  )

  useEffect(() => {
    void reload()
  }, [reload])

  useEffect(() => {
    heading.current?.focus()
  }, [])

  // Text finished reading in the background: refresh quietly (and the search, which may now find it).
  const [textTick, setTextTick] = useState(0)
  useEffect(() => {
    let off: (() => void) | null = null
    let alive = true
    void getApi().then((api) => {
      if (!alive) return
      off = api.documents.onChanged((e) => {
        if (e.profileId !== profileId) return
        void reload(true)
        setTextTick((t) => t + 1)
      })
    })
    return () => {
      alive = false
      off?.()
    }
  }, [profileId, reload])

  // Search as you type (titles, sources, notes and the text read).
  useEffect(() => {
    if (!profileId || !query.trim()) {
      setHits(null)
      setSearchError(null)
      return
    }
    let alive = true
    const t = setTimeout(() => {
      void getApi()
        .then((api) => api.documents.search(profileId, query))
        .then(
          (list) => {
            if (!alive) return
            setHits(new Map(list.map((h) => [h.documentId, h])))
            setSearchError(null)
          },
          (e) => alive && setSearchError(errorText(e))
        )
    }, 120)
    return () => {
      alive = false
      clearTimeout(t)
    }
  }, [profileId, query, textTick, load])

  const startAdd = useCallback((files: ImportFile[], kind: DocumentKind | null) => {
    if (files.length) setAdding({ files, kind })
  }, [])

  useEffect(() => {
    registerDrop(startAdd)
    return () => registerDrop(null)
  }, [registerDrop, startAdd])

  const pick = useCallback(
    async (kind: DocumentKind | null) => {
      try {
        startAdd(await (await getApi()).documents.pickFiles(), kind)
      } catch (e) {
        setProblem({ title: 'Couldn’t open the file picker', body: errorText(e) })
      }
    },
    [startAdd]
  )

  const docs = load.state === 'ready' ? load.view.documents : []
  const shown = useMemo(() => (hits ? docs.filter((d) => hits.has(d.id)) : docs), [docs, hits])
  // The drawer shows the selected document only while the search shows it too (clearing the search brings it back).
  const selectedDoc = shown.find((d) => d.id === selected) ?? null

  // A selected document that was removed (or is filtered away) closes the drawer.
  useEffect(() => {
    if (load.state === 'ready' && selected && !docs.some((d) => d.id === selected)) setSelected(null)
  }, [load.state, docs, selected])

  const act = async (fn: () => Promise<DocumentsView>, done: string): Promise<boolean> => {
    if (busy) return false
    setBusy(true)
    try {
      const view = await fn()
      setLoad({ state: 'ready', view })
      setFlash(done)
      return true
    } catch (e) {
      setProblem({ title: 'That didn’t work', body: errorText(e) })
      return false
    } finally {
      setBusy(false)
    }
  }

  if (!profile)
    return (
      <div className="page-narrow">
        <h1 className="page-title" tabIndex={-1} ref={heading}>
          Documents
        </h1>
        <p>Choose or create a profile first (the button at the top right).</p>
      </div>
    )

  let body: ReactNode
  if (load.state === 'loading') body = <p className="caption doc-status">Loading your documents…</p>
  else if (load.state === 'error')
    body = (
      <div className="panel doc-empty" role="alert">
        <p>Couldn’t load your documents: {load.message}</p>
        <button type="button" className="btn btn-secondary" onClick={() => void reload()}>
          Try again
        </button>
      </div>
    )
  else if (docs.length === 0)
    body = (
      <div className="panel doc-empty">
        <h2 className="section-title">Keep your prescriptions, scans and visit notes here</h2>
        <p>Add PDFs or photos of them. HealthLine keeps each file exactly as it is and reads its words so you can search them. Nothing is turned into results.</p>
        <p className="caption">You can also drop files anywhere on this window.</p>
        <button type="button" className="btn btn-primary" onClick={() => void pick(null)}>
          <Plus aria-hidden="true" size={18} /> Add documents
        </button>
      </div>
    )
  else if (hits && shown.length === 0)
    body = (
      <div className="panel doc-empty" role="status">
        <p>No documents match “{query.trim()}”.</p>
        <button type="button" className="link-button" onClick={() => setQuery('')}>
          Clear the search
        </button>
      </div>
    )
  else
    body = SHELVES.map((s) => {
      const items = shown.filter((d) => d.kind === s.kind)
      if (hits && items.length === 0) return null
      return (
        <section key={s.kind} className="panel doc-shelf" data-doc-kind={s.kind} aria-labelledby={`shelf-${s.kind}`}>
          <h2 className="doc-shelf-head" id={`shelf-${s.kind}`}>
            <s.Icon aria-hidden="true" size={20} className={`doc-icon doc-icon-${s.kind}`} />
            {s.label}
            <span className="doc-count tnum">{items.length}</span>
          </h2>
          {items.length === 0 ? (
            <p className="doc-shelf-empty caption">
              None yet. Drop {s.kind === 'other' ? 'other documents' : s.label.toLowerCase()} here, or{' '}
              <button type="button" className="link-button" onClick={() => void pick(s.kind)}>
                add {s.kind === 'other' ? 'one' : `a ${s.one.toLowerCase()}`}
              </button>
              .{s.kind === 'blood_test' && ' To add the results to your charts, use Import instead.'}
            </p>
          ) : (
            <ul className="doc-cards">
              {items.map((d) => {
                const hit = hits?.get(d.id)
                const sel = d.id === selected
                return (
                  <li key={d.id}>
                    <button type="button" className={sel ? 'doc-card doc-card-selected' : 'doc-card'} aria-pressed={sel} onClick={() => setSelected(sel ? null : d.id)}>
                      <Thumb doc={d} />
                      <span className="doc-card-body">
                        <span className="doc-date tnum">{fmtDay(d.datedOn).toUpperCase()}</span>
                        <span className="doc-card-title">{d.title}</span>
                        {d.author && <span className="doc-card-meta">{d.author}</span>}
                        <span className="doc-card-meta">{pagesWords(d)}</span>
                        {d.textState === 'reading' && <span className="doc-card-meta doc-busy">Reading the text…</span>}
                        {hit?.inText && (
                          <span className="doc-excerpt">
                            {hit.inText.excerpt.before}
                            <mark>{hit.inText.excerpt.match}</mark>
                            {hit.inText.excerpt.after}
                          </span>
                        )}
                      </span>
                      {d.links.length > 0 && (
                        <span className="doc-link-chip">
                          <Link2 aria-hidden="true" size={14} />
                          <span>{d.links[0].label.replace(/ \([^)]*\)$/, '')}</span>
                          {d.links.length > 1 && <span className="tnum">+{d.links.length - 1}</span>}
                        </span>
                      )}
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </section>
      )
    })

  const count = docs.length
  return (
    <div className={selectedDoc ? 'documents documents-open' : 'documents'}>
      <div className="doc-main">
        <div className="panel doc-head">
          <div>
            <h1 className="page-title" tabIndex={-1} ref={heading}>
              Documents
            </h1>
            {count > 0 && <p className="caption">{plural(count, 'document', 'documents')}, newest first on each shelf</p>}
          </div>
          {count > 0 && (
          <div className="doc-tools">
            <div className="tl-search doc-search">
              <Search className="tl-search-icon" aria-hidden="true" size={18} />
              <input className="input" type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search documents and their text" aria-label="Search documents and their text" maxLength={200} />
            </div>
            <button type="button" className="btn btn-secondary" onClick={() => void pick(null)}>
              <Plus aria-hidden="true" size={18} /> Add documents
            </button>
            <span className="caption doc-drop-hint">or drop files here</span>
          </div>
          )}
          {searchError && (
            <p className="field-error" role="alert">
              Search didn’t work: {searchError}
            </p>
          )}
          {hits && shown.length > 0 && (
            <p className="caption" role="status">
              {plural(shown.length, 'document matches', 'documents match')} “{query.trim()}”.
            </p>
          )}
        </div>
        {flash && (
          <div className="flash" role="status">
            <span>{flash}</span>
            <button type="button" className="icon-btn" onClick={() => setFlash(null)} aria-label="Dismiss message">
              <X aria-hidden="true" size={18} />
            </button>
          </div>
        )}
        {body}
      </div>

      {selectedDoc && (
        <aside className="panel doc-drawer" aria-label={`Document: ${selectedDoc.title}`}>
          <div className="doc-drawer-head">
            <h2 className="doc-drawer-title">{selectedDoc.title}</h2>
            <button type="button" className="icon-btn" onClick={() => setSelected(null)} aria-label="Close the document">
              <X aria-hidden="true" size={20} />
            </button>
          </div>
          <PageView key={selectedDoc.id} doc={selectedDoc} width={250} label={selectedDoc.title} />
          <dl className="doc-facts">
            <dt>Kind</dt>
            <dd>{kindWord(selectedDoc.kind)}</dd>
            <dt>Date</dt>
            <dd className="tnum">{fmtDay(selectedDoc.datedOn)}</dd>
            {selectedDoc.author && (
              <>
                <dt>From</dt>
                <dd>{selectedDoc.author}</dd>
              </>
            )}
            <dt>File</dt>
            <dd className="doc-file">
              {selectedDoc.fileName} · {pagesWords(selectedDoc)} · {sizeWords(selectedDoc.sizeBytes)}
            </dd>
            <dt>Added</dt>
            <dd className="tnum">{fmtDay(selectedDoc.addedAt.slice(0, 10))}</dd>
            {selectedDoc.note && (
              <>
                <dt>Note</dt>
                <dd className="doc-note">{selectedDoc.note}</dd>
              </>
            )}
            <dt>Text</dt>
            <dd>
              <span className={`doc-text-${textWords(selectedDoc).tone}`}>{textWords(selectedDoc).text}</span>{' '}
              {selectedDoc.textState === 'read' && (
                <button type="button" className="link-button" onClick={() => setShowText(selectedDoc)}>
                  Show the text
                </button>
              )}
              {(selectedDoc.textState === 'failed' || selectedDoc.failedPages.length > 0) && (
                <button type="button" className="link-button" disabled={busy} onClick={() => void act(async () => (await getApi()).documents.readAgain(selectedDoc.id), `Reading the text of “${selectedDoc.title}” again.`)}>
                  Read it again
                </button>
              )}
            </dd>
            <dt>Linked to</dt>
            <dd>
              {selectedDoc.links.length === 0 ? (
                <span className="muted">Nothing on your timeline yet.</span>
              ) : (
                <ul className="doc-links">
                  {selectedDoc.links.map((l) => (
                    <li key={`${l.type}:${l.id}`}>
                      <Link2 aria-hidden="true" size={14} />
                      <span>
                        {l.label} <span className="muted tnum">· {fmtDay(l.date)}</span>
                      </span>
                      <button
                        type="button"
                        className="icon-btn icon-btn-sm"
                        disabled={busy}
                        aria-label={`Unlink ${l.label}`}
                        title="Unlink"
                        onClick={() => void act(async () => (await getApi()).documents.unlink(selectedDoc.id, { type: l.type, id: l.id } as never), `Unlinked ${l.label}.`)}
                      >
                        <X aria-hidden="true" size={16} />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <button type="button" className="link-button" onClick={onOpenTimeline}>
                See the timeline
              </button>
            </dd>
          </dl>
          <div className="doc-actions">
            <button type="button" className="btn btn-primary" onClick={() => setViewing(selectedDoc)}>
              <ExternalLink aria-hidden="true" size={18} /> Open original
            </button>
            <button type="button" className="btn btn-secondary" onClick={() => setEditing(selectedDoc)}>
              <Pencil aria-hidden="true" size={18} /> Edit details
            </button>
            <button type="button" className="btn btn-secondary" onClick={() => setLinking(selectedDoc)}>
              <Link2 aria-hidden="true" size={18} /> Link to timeline
            </button>
            <button type="button" className="btn btn-secondary" onClick={() => setRemoving(selectedDoc)}>
              <Trash2 aria-hidden="true" size={18} /> Remove
            </button>
          </div>
        </aside>
      )}

      {adding && (
        <AddDocumentsDialog
          profileId={profile.id}
          files={adding.files}
          kind={adding.kind}
          onClose={() => setAdding(null)}
          onAdded={(view, added, firstId) => {
            setLoad({ state: 'ready', view })
            setAdding(null)
            if (firstId) setSelected(firstId)
            setFlash(`${plural(added, 'document', 'documents')} added. HealthLine is reading ${added === 1 ? 'its' : 'their'} text for search.`)
          }}
          onView={(view) => setLoad({ state: 'ready', view })}
        />
      )}
      {editing && (
        <EditDocumentDialog
          doc={editing}
          onClose={() => setEditing(null)}
          onSave={async (input: DocumentInput) => {
            const view = await (await getApi()).documents.update(editing.id, input)
            setLoad({ state: 'ready', view })
            setEditing(null)
            setFlash('Details saved.')
          }}
        />
      )}
      {linking && (
        <LinkDialog
          profileId={profile.id}
          doc={linking}
          onClose={() => setLinking(null)}
          onLinked={(view, label) => {
            setLoad({ state: 'ready', view })
            setLinking(null)
            setFlash(`Linked to ${label}.`)
          }}
        />
      )}
      {showText && <TextDialog doc={showText} onClose={() => setShowText(null)} />}
      {viewing && (
        <Dialog title={viewing.title} size="page" onClose={() => setViewing(null)}>
          <p className="caption">
            {kindWord(viewing.kind)} · {fmtDay(viewing.datedOn)} · {viewing.fileName}. This is the file exactly as you added it.
          </p>
          <PageView doc={viewing} width={760} label={viewing.title} />
        </Dialog>
      )}
      {removing && (
        <Dialog
          title={`Remove “${removing.title}”?`}
          alert
          onClose={() => setRemoving(null)}
          actions={
            <>
              <button type="button" className="btn btn-secondary" onClick={() => setRemoving(null)} autoFocus>
                Keep it
              </button>
              <button
                type="button"
                className="btn btn-danger"
                disabled={busy}
                onClick={() => {
                  const d = removing
                  void act(async () => (await getApi()).documents.remove(d.id), `Removed “${d.title}”.`).then((ok) => {
                    if (!ok) return
                    forgetDoc(d.id)
                    setRemoving(null)
                    setSelected(null)
                  })
                }}
              >
                Remove document
              </button>
            </>
          }
        >
          <p>HealthLine deletes its copy of the file, the text it read and its links to your timeline. This can’t be undone. The file on your computer, if you still have it, is not touched.</p>
        </Dialog>
      )}
      {problem && (
        <Dialog title={problem.title} onClose={() => setProblem(null)}>
          <p>{problem.body}</p>
        </Dialog>
      )}
    </div>
  )
}
