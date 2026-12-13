// The original page with the selected row or field outlined in yellow. Printed-text pages are drawn with pdf.js;
// scanned pages and photos show the straightened page image the readers used (outline boxes are fractions of
// that image). A page that could not be read says so. Page switcher and zoom sit in a small toolbar; the outline
// is scrolled into view whenever it changes, and selecting a row on another page jumps to it. Printed lines that
// were not read (N-014) carry a dashed outline with their number from Review's "Not read" list.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, CircleAlert, Minus, Plus, RefreshCw } from 'lucide-react'
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist'
import type { ReviewPage, SourceBox } from '../../../shared/types'
import { getApi } from '../api'
import { errorText } from '../lib/errors'
import { LruCache } from '../lib/lru'
import { loadSourcePdf } from '../lib/pdf'

const ZOOMS = [0.75, 1, 1.25, 1.5, 2, 3]

/** Page images as object URLs, the most recently used few cached per image id so moving between pages is instant.
 *  An evicted image's URL is released (A28); a page already on screen keeps showing its loaded picture. */
const MAX_IMAGES = 12
const images = new LruCache<Promise<string>>(MAX_IMAGES, (_id, p) => void p.then((url) => URL.revokeObjectURL(url), () => undefined))

function loadPageImage(imageId: string): Promise<string> {
  const hit = images.get(imageId)
  if (hit) return hit
  const p = getApi()
    .then((api) => api.files.pageImage(imageId))
    .then((img) => URL.createObjectURL(new Blob([img.bytes], { type: img.mime || 'image/png' })))
  p.catch(() => images.get(imageId) === p && images.delete(imageId))
  images.set(imageId, p)
  return p
}

/** Releases a report's page images (after the report is deleted). */
export function forgetPageImages(imageIds: string[]): void {
  for (const id of imageIds) images.delete(id)
}

function pageInfo(pages: ReviewPage[] | undefined, n: number): ReviewPage {
  return pages?.find((p) => p.page === n) ?? { page: n, view: 'pdf', imageId: null, reader: 'text', failed: null }
}

export function SourcePage({
  sourceFileId,
  pages,
  highlight,
  label,
  className,
  marks,
  onMark
}: {
  sourceFileId: string | null
  /** Printed lines HealthLine did not read (N-014): dashed outlines with their number from the "Not read" list. */
  marks?: { id: string; n: number; box: SourceBox }[]
  /** A mark was clicked: select that line in the list. */
  onMark?: (id: string) => void
  /** How each page is shown (Review). Absent = every page is a PDF page (Stage 1 callers). */
  pages?: ReviewPage[]
  highlight: SourceBox | null
  /** Accessible name of the page image, e.g. "Original report, page 1". */
  label: string
  className?: string
}) {
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [page, setPage] = useState(highlight?.page ?? 1)
  const [zoom, setZoom] = useState(1)
  const [fitWidth, setFitWidth] = useState(600)
  const [size, setSize] = useState<{ w: number; h: number } | null>(null)
  const [drawing, setDrawing] = useState(false)
  const [img, setImg] = useState<{ id: string; url: string | null; error: string | null; natural: { w: number; h: number } | null } | null>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const outline = useRef<HTMLDivElement>(null)

  const listed = pages && pages.length > 0 ? pages : undefined
  const needPdf = !listed || listed.some((p) => p.view === 'pdf')
  const current = pageInfo(listed, page)
  const total = listed ? Math.max(...listed.map((p) => p.page)) : (doc?.numPages ?? 0)

  useEffect(() => {
    if (!sourceFileId || !needPdf) return
    let alive = true
    setDoc(null)
    setError(null)
    loadSourcePdf(sourceFileId)
      .then((d) => alive && setDoc(d))
      .catch((e) => alive && setError(errorText(e)))
    return () => {
      alive = false
    }
  }, [sourceFileId, attempt, needPdf])

  // Follow the outline to its page.
  useEffect(() => {
    if (highlight) setPage(highlight.page)
  }, [highlight?.page, highlight])

  useLayoutEffect(() => {
    const el = scroller.current
    if (!el) return
    const update = (): void => setFitWidth(Math.max(240, el.clientWidth - 24))
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => ro.disconnect()
  }, [doc, current.view])

  // Image pages: fetch the straightened PNG.
  useEffect(() => {
    if (current.view !== 'image' || !current.imageId) return
    const id = current.imageId
    let alive = true
    setImg({ id, url: null, error: null, natural: null })
    loadPageImage(id)
      .then((url) => alive && setImg((s) => (s && s.id === id ? { ...s, url } : s)))
      .catch((e) => alive && setImg({ id, url: null, error: errorText(e), natural: null }))
    return () => {
      alive = false
    }
  }, [current.view, current.imageId, attempt])

  // Image pages: size to the width of the pane times the zoom.
  useEffect(() => {
    if (current.view !== 'image' || !img?.natural) return
    const w = fitWidth * zoom
    setSize({ w, h: (img.natural.h / img.natural.w) * w })
  }, [current.view, img?.natural, fitWidth, zoom])

  // PDF pages: draw with pdf.js.
  useEffect(() => {
    if (current.view !== 'pdf' || !doc || !canvas.current) return
    const n = Math.min(Math.max(1, page), doc.numPages)
    let task: RenderTask | null = null
    let alive = true
    setDrawing(true)
    void doc.getPage(n).then(
      (p) => {
        if (!alive || !canvas.current) return
        const base = p.getViewport({ scale: 1 })
        const cssScale = (fitWidth / base.width) * zoom
        const ratio = window.devicePixelRatio || 1
        const vp = p.getViewport({ scale: cssScale * ratio })
        const c = canvas.current
        c.width = Math.floor(vp.width)
        c.height = Math.floor(vp.height)
        const w = vp.width / ratio
        const h = vp.height / ratio
        c.style.width = `${w}px`
        c.style.height = `${h}px`
        setSize({ w, h })
        task = p.render({ canvas: c, viewport: vp })
        task.promise.then(() => alive && setDrawing(false)).catch(() => undefined)
      },
      (e) => alive && setError(errorText(e))
    )
    return () => {
      alive = false
      task?.cancel()
    }
  }, [doc, page, zoom, fitWidth, current.view])

  // Scroll the outline into view inside the page box only (never the whole window).
  useEffect(() => {
    const el = scroller.current
    const o = outline.current
    if (!el || !o || !size) return
    const top = o.offsetTop - el.clientHeight / 3
    const left = o.offsetLeft - 24
    el.scrollTo({ top: Math.max(0, top), left: Math.max(0, left) })
  }, [highlight, size])

  const setZoomStep = useCallback((dir: 1 | -1) => {
    setZoom((z) => {
      const i = ZOOMS.indexOf(z)
      return ZOOMS[Math.min(ZOOMS.length - 1, Math.max(0, i + dir))]
    })
  }, [])

  const goTo = (n: number): void => {
    setSize(null)
    setPage(n)
  }

  if (!sourceFileId && !listed?.some((p) => p.view === 'image'))
    return <p className="source-note">The original file isn't stored for this report, so its page can't be shown.</p>
  const failedToOpen = current.view === 'pdf' ? error : current.view === 'image' && img?.id === current.imageId ? img.error : null
  const showOutline = highlight && highlight.page === page && highlight.w > 0 && size && !current.failed
  const pageLabel = `${label}, page ${page}${current.view === 'image' ? ' (straightened scan)' : ''}`

  return (
    <div className={className ? `source ${className}` : 'source'}>
      <div className="source-bar" role="toolbar" aria-label="Page view">
        <button type="button" className="icon-btn" onClick={() => goTo(Math.max(1, page - 1))} disabled={page <= 1} aria-label="Previous page">
          <ChevronLeft aria-hidden="true" size={18} />
        </button>
        <span className="source-count" aria-live="polite">
          {total ? `Page ${page} of ${total}` : 'Opening…'}
        </span>
        <button type="button" className="icon-btn" onClick={() => goTo(Math.min(total, page + 1))} disabled={!total || page >= total} aria-label="Next page">
          <ChevronRight aria-hidden="true" size={18} />
        </button>
        {listed && listed.length > 1 && (
          <span className="page-strip" role="group" aria-label="Pages">
            {listed.map((p) => (
              <button
                key={p.page}
                type="button"
                className={['page-chip', p.page === page && 'is-current', p.failed && 'is-failed'].filter(Boolean).join(' ')}
                aria-pressed={p.page === page}
                aria-label={`Page ${p.page}${p.failed ? ', could not be read' : p.view === 'image' ? ', scan' : ''}`}
                title={p.failed ?? undefined}
                onClick={() => goTo(p.page)}
              >
                {p.page}
                {p.failed && <CircleAlert aria-hidden="true" size={12} />}
              </button>
            ))}
          </span>
        )}
        <span className="source-gap" />
        <button type="button" className="icon-btn" onClick={() => setZoomStep(-1)} disabled={zoom <= ZOOMS[0]} aria-label="Zoom out">
          <Minus aria-hidden="true" size={18} />
        </button>
        <span className="source-count tnum">{Math.round(zoom * 100)}%</span>
        <button type="button" className="icon-btn" onClick={() => setZoomStep(1)} disabled={zoom >= ZOOMS[ZOOMS.length - 1]} aria-label="Zoom in">
          <Plus aria-hidden="true" size={18} />
        </button>
        <button type="button" className="btn btn-secondary btn-small" onClick={() => setZoom(1)} disabled={zoom === 1}>
          Fit width
        </button>
      </div>
      <div ref={scroller} className="source-scroll" tabIndex={0} aria-label={pageLabel}>
        {current.failed && (
          <div className="source-failed" role="note">
            <CircleAlert aria-hidden="true" size={18} />
            <p>
              <strong>Page {page} couldn't be read.</strong> {current.failed} Its rows are not in the list.
            </p>
          </div>
        )}
        {failedToOpen ? (
          <div className="source-note" role="alert">
            <p>Couldn't open page {page}. {failedToOpen}</p>
            <button type="button" className="btn btn-secondary" onClick={() => setAttempt((a) => a + 1)}>
              <RefreshCw aria-hidden="true" size={18} />
              Try again
            </button>
          </div>
        ) : current.view === 'image' && !current.imageId ? (
          !current.failed && <p className="source-note">There is no image of this page.</p>
        ) : (
          <>
            {current.view === 'pdf' && !doc && <p className="caption source-loading">Opening the original page…</p>}
            {current.view === 'image' && !img?.natural && <p className="caption source-loading">Opening the page image…</p>}
            <div className="source-sheet" style={size ? { width: size.w, height: size.h } : undefined} aria-busy={drawing}>
              {current.view === 'pdf' ? (
                <canvas ref={canvas} role="img" aria-label={pageLabel} />
              ) : (
                img?.url &&
                img.id === current.imageId && (
                  <img
                    className="source-image"
                    src={img.url}
                    alt={pageLabel}
                    draggable={false}
                    style={size ? { width: size.w, height: size.h } : { visibility: 'hidden' }}
                    onLoad={(e) => {
                      const el = e.currentTarget
                      const natural = { w: el.naturalWidth, h: el.naturalHeight }
                      setImg((s) => (s && s.id === current.imageId ? { ...s, natural } : s))
                    }}
                  />
                )
              )}
              {size &&
                !current.failed &&
                marks
                  ?.filter((m) => m.box.page === page)
                  .map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      className="source-unread"
                      tabIndex={-1}
                      aria-hidden="true"
                      title={`Line ${m.n}: not read`}
                      onClick={() => onMark?.(m.id)}
                      style={{ left: `${m.box.x * 100}%`, top: `${m.box.y * 100}%`, width: `${m.box.w * 100}%`, height: `${m.box.h * 100}%` }}
                    >
                      <span className="source-unread-n">{m.n}</span>
                    </button>
                  ))}
              {showOutline && (
                <div
                  ref={outline}
                  className="source-outline"
                  aria-hidden="true"
                  style={{
                    left: `${highlight.x * 100}%`,
                    top: `${highlight.y * 100}%`,
                    width: `${highlight.w * 100}%`,
                    height: `${highlight.h * 100}%`
                  }}
                />
              )}
            </div>
          </>
        )}
      </div>
    </div>
  )
}
