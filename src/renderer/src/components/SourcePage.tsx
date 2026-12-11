// The original page, drawn with pdf.js, with the selected row or field outlined in yellow.
// Page navigation and zoom sit in a small toolbar; the outline is scrolled into view whenever it changes.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, Minus, Plus, RefreshCw } from 'lucide-react'
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist'
import type { SourceBox } from '../../../shared/types'
import { errorText } from '../lib/errors'
import { loadSourcePdf } from '../lib/pdf'

const ZOOMS = [0.75, 1, 1.25, 1.5, 2, 3]

export function SourcePage({
  sourceFileId,
  highlight,
  label,
  className
}: {
  sourceFileId: string | null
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
  const scroller = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const outline = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!sourceFileId) return
    let alive = true
    setDoc(null)
    setError(null)
    loadSourcePdf(sourceFileId)
      .then((d) => alive && setDoc(d))
      .catch((e) => alive && setError(errorText(e)))
    return () => {
      alive = false
    }
  }, [sourceFileId, attempt])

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
  }, [doc])

  useEffect(() => {
    if (!doc || !canvas.current) return
    const n = Math.min(Math.max(1, page), doc.numPages)
    let task: RenderTask | null = null
    let alive = true
    setDrawing(true)
    void doc.getPage(n).then((p) => {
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
      task.promise
        .then(() => alive && setDrawing(false))
        .catch(() => undefined)
    }, (e) => alive && setError(errorText(e)))
    return () => {
      alive = false
      task?.cancel()
    }
  }, [doc, page, zoom, fitWidth])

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

  if (!sourceFileId) return <p className="source-note">The original file isn't stored for this report, so its page can't be shown.</p>
  if (error)
    return (
      <div className="source-note" role="alert">
        <p>Couldn't open the original page. {error}</p>
        <button type="button" className="btn btn-secondary" onClick={() => setAttempt((a) => a + 1)}>
          <RefreshCw aria-hidden="true" size={18} />
          Try again
        </button>
      </div>
    )

  const pages = doc?.numPages ?? 0
  const showOutline = highlight && highlight.page === page && size
  return (
    <div className={className ? `source ${className}` : 'source'}>
      <div className="source-bar" role="toolbar" aria-label="Page view">
        <button type="button" className="icon-btn" onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={page <= 1} aria-label="Previous page">
          <ChevronLeft aria-hidden="true" size={18} />
        </button>
        <span className="source-count" aria-live="polite">
          {pages ? `Page ${page} of ${pages}` : 'Opening…'}
        </span>
        <button type="button" className="icon-btn" onClick={() => setPage((p) => Math.min(pages, p + 1))} disabled={!pages || page >= pages} aria-label="Next page">
          <ChevronRight aria-hidden="true" size={18} />
        </button>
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
      <div ref={scroller} className="source-scroll" tabIndex={0} aria-label={`${label}, page ${page}`}>
        {!doc && <p className="caption source-loading">Opening the original page…</p>}
        <div className="source-sheet" style={size ? { width: size.w, height: size.h } : undefined} aria-busy={drawing}>
          <canvas ref={canvas} role="img" aria-label={`${label}, page ${page}`} />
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
      </div>
    </div>
  )
}
