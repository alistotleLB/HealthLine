// The original report, every page stacked in one scrolling column (like a word processor), with the selected row or
// field outlined in yellow. Printed-text pages are drawn with pdf.js; scanned pages and photos show the straightened
// page image the readers used (outline boxes are fractions of that image). A page that could not be read says so.
// The toolbar shows the page in view ("Page 2 of 3"), jumps to a page (arrows, page numbers) and zooms; the outline
// is scrolled into view whenever it changes. Only pages near the visible part are drawn, so long reports stay light.
// Printed lines that were not read (N-014) carry a dashed outline with their number from Review's "Not read" list.
// The Documents library uses the same viewer for its stored originals (documentId), so every report reads the same way.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, CircleAlert, Minus, Plus, RefreshCw } from 'lucide-react'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import type { ReviewPage, SourceBox } from '../../../shared/types'
import { getApi } from '../api'
import { errorText } from '../lib/errors'
import { LruCache } from '../lib/lru'
import { loadSourcePdf } from '../lib/pdf'
import { drawPdfPage, loadDoc } from '../lib/docs'

const ZOOMS = [0.75, 1, 1.25, 1.5, 2, 3]
/** Height over width of a page whose size is not known yet (A4). */
const PLACEHOLDER_RATIO = 297 / 210
/** Pages this many screen heights above or below the visible part are drawn too, so scrolling finds them ready. */
const DRAW_AHEAD = '150% 0px'

/** Page images as object URLs, the most recently used few cached per image id so scrolling back is instant.
 *  An evicted image's URL is released (A28); a page already on screen keeps showing its loaded picture.
 *  Sized for a whole report (import takes at most 20 pages). */
const MAX_IMAGES = 24
const images = new LruCache<Promise<string>>(MAX_IMAGES, (_id, p) => void p.then((url) => URL.revokeObjectURL(url), () => undefined))
/** Natural sizes of page images, by image id: tiny, kept so the page column has its final height at once. */
const imageSizes = new Map<string, { w: number; h: number }>()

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

async function naturalSize(url: string): Promise<{ w: number; h: number }> {
  const img = new Image()
  img.src = url
  await img.decode()
  return { w: img.naturalWidth, h: img.naturalHeight }
}

/** Releases a report's page images (after the report is deleted). */
export function forgetPageImages(imageIds: string[]): void {
  for (const id of imageIds) {
    images.delete(id)
    imageSizes.delete(id)
  }
}

/** One page of the column. `url` is set for a Documents-library photo (already open); `imageId` for a Review scan. */
interface Slot {
  page: number
  view: 'pdf' | 'image'
  imageId: string | null
  url: string | null
  failed: string | null
}

type Size = { w: number; h: number }

export function SourcePage({
  sourceFileId,
  documentId,
  pages,
  highlight,
  label,
  className,
  compact,
  marks,
  onMark
}: {
  sourceFileId: string | null
  /** A Documents-library original (PDF or photo) instead of a report's stored file. */
  documentId?: string
  /** Printed lines HealthLine did not read (N-014): dashed outlines with their number from the "Not read" list. */
  marks?: { id: string; n: number; box: SourceBox }[]
  /** A mark was clicked: select that line in the list. */
  onMark?: (id: string) => void
  /** How each page is shown (Review). Absent = every page is a PDF page (Stage 1 callers). */
  pages?: ReviewPage[]
  highlight: SourceBox | null
  /** Accessible name of the report, e.g. "Original report from Cedar Lab". */
  label: string
  className?: string
  /** A small preview (Documents drawer): the page count only, no zoom or page buttons. */
  compact?: boolean
}) {
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null)
  const [docImage, setDocImage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [current, setCurrent] = useState(highlight?.page ?? 1)
  const [zoom, setZoom] = useState(1)
  const [fitWidth, setFitWidth] = useState(600)
  const [pdfSizes, setPdfSizes] = useState<Map<number, Size> | null>(null)
  const [imgSizes, setImgSizes] = useState<Map<string, Size | 'none'>>(() => new Map())
  const [near, setNear] = useState<Set<number>>(() => new Set([highlight?.page ?? 1]))
  const scroller = useRef<HTMLDivElement>(null)
  const pageEls = useRef(new Map<number, HTMLDivElement>())

  const listed = pages && pages.length > 0 ? pages : undefined
  const needPdf = !documentId && (!listed || listed.some((p) => p.view === 'pdf'))

  const slots = useMemo<Slot[]>(() => {
    if (documentId) {
      if (docImage) return [{ page: 1, view: 'image', imageId: null, url: docImage, failed: null }]
      return doc ? Array.from({ length: doc.numPages }, (_, i) => ({ page: i + 1, view: 'pdf', imageId: null, url: null, failed: null })) : []
    }
    if (listed) return [...listed].sort((a, b) => a.page - b.page).map((p) => ({ page: p.page, view: p.view, imageId: p.imageId, url: null, failed: p.failed }))
    return doc ? Array.from({ length: doc.numPages }, (_, i) => ({ page: i + 1, view: 'pdf', imageId: null, url: null, failed: null })) : []
  }, [documentId, docImage, doc, listed])
  const total = slots.length ? slots[slots.length - 1].page : 0

  // Open the original.
  useEffect(() => {
    let alive = true
    setError(null)
    setDoc(null)
    setDocImage(null)
    setPdfSizes(null)
    if (documentId) {
      loadDoc(documentId).then(
        (d) => alive && (d.kind === 'pdf' ? setDoc(d.pdf) : setDocImage(d.url)),
        (e) => alive && setError(errorText(e))
      )
    } else if (sourceFileId && needPdf) {
      loadSourcePdf(sourceFileId).then(
        (d) => alive && setDoc(d),
        (e) => alive && setError(errorText(e))
      )
    }
    return () => {
      alive = false
    }
  }, [documentId, sourceFileId, attempt, needPdf])

  // PDF pages: every page's size up front, so the column has its final height before anything is drawn.
  useEffect(() => {
    if (!doc) return
    let alive = true
    Promise.all(
      Array.from({ length: doc.numPages }, (_, i) =>
        doc.getPage(i + 1).then((p) => {
          const v = p.getViewport({ scale: 1 })
          return [i + 1, { w: v.width, h: v.height }] as const
        })
      )
    ).then(
      (list) => alive && setPdfSizes(new Map(list)),
      (e) => alive && setError(errorText(e))
    )
    return () => {
      alive = false
    }
  }, [doc])

  // Image pages: their sizes, one after another (pages near the outline first).
  useEffect(() => {
    const todo = slots.filter((s) => s.view === 'image' && (s.imageId || s.url))
    if (!todo.length) return
    const first = highlight?.page ?? 1
    todo.sort((a, b) => Math.abs(a.page - first) - Math.abs(b.page - first))
    let alive = true
    void (async () => {
      for (const s of todo) {
        const key = s.imageId ?? s.url!
        let size: Size | 'none' = 'none'
        const known = s.imageId ? imageSizes.get(s.imageId) : undefined
        if (known) size = known
        else
          try {
            size = await naturalSize(s.url ?? (await loadPageImage(s.imageId!)))
            if (s.imageId) imageSizes.set(s.imageId, size)
          } catch {
            // The page itself shows the error with Try again.
          }
        if (!alive) return
        setImgSizes((m) => (m.get(key) === size ? m : new Map(m).set(key, size)))
      }
    })()
    return () => {
      alive = false
    }
    // highlight only orders the work; a new outline must not reload every size.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slots, attempt])

  const sizeOf = useCallback(
    (s: Slot): Size => {
      const w = fitWidth * zoom
      let ratio = PLACEHOLDER_RATIO
      if (s.view === 'pdf') {
        const b = pdfSizes?.get(s.page)
        if (b) ratio = b.h / b.w
      } else {
        const n = imgSizes.get(s.imageId ?? s.url ?? '')
        if (n && n !== 'none') ratio = n.h / n.w
      }
      return { w, h: w * ratio }
    },
    [fitWidth, zoom, pdfSizes, imgSizes]
  )

  /** True once the column above (and including) page n has its final height. */
  const settledTo = useCallback(
    (n: number): boolean =>
      slots.length > 0 &&
      slots.filter((s) => s.page <= n).every((s) => (s.view === 'pdf' ? !!pdfSizes : !(s.imageId || s.url) || imgSizes.has(s.imageId ?? s.url!))),
    [slots, pdfSizes, imgSizes]
  )

  // Which page is in view: the one under a line a third of the way down; the first at the very top, the last at
  // the very bottom (a short last page can never reach that line).
  const frame = useRef(0)
  const readCurrent = useCallback(() => {
    const el = scroller.current
    if (!el || !slots.length) return
    let n = slots[0].page
    if (el.scrollTop + el.clientHeight >= el.scrollHeight - 2 && el.scrollTop > 2) n = slots[slots.length - 1].page
    else {
      const probe = el.scrollTop + el.clientHeight / 3
      for (const s of slots) {
        const p = pageEls.current.get(s.page)
        if (p && p.offsetTop <= probe) n = s.page
      }
    }
    setCurrent(n)
  }, [slots])
  const onScroll = (): void => {
    cancelAnimationFrame(frame.current)
    frame.current = requestAnimationFrame(readCurrent)
  }
  useEffect(() => () => cancelAnimationFrame(frame.current), [])

  // Keep the reading position when the zoom or the pane width changes: the same spot of the same page stays put.
  const anchor = useRef<{ page: number; frac: number; left: number } | null>(null)
  const keepPlace = useCallback(() => {
    const el = scroller.current
    if (!el) return
    const probe = el.scrollTop + el.clientHeight / 3
    for (const s of [...slots].reverse()) {
      const p = pageEls.current.get(s.page)
      if (p && p.offsetTop <= probe) {
        anchor.current = { page: s.page, frac: (probe - p.offsetTop) / Math.max(1, p.offsetHeight), left: el.scrollWidth > el.clientWidth ? el.scrollLeft / el.scrollWidth : 0 }
        return
      }
    }
  }, [slots])

  useLayoutEffect(() => {
    const el = scroller.current
    if (!el) return
    const update = (): void => {
      const w = Math.max(240, el.clientWidth - 24)
      setFitWidth((old) => {
        if (old !== w && el.scrollTop > 0) keepPlace()
        return w
      })
    }
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => ro.disconnect()
  }, [keepPlace])

  useLayoutEffect(() => {
    const el = scroller.current
    const a = anchor.current
    if (!el || !a) return
    anchor.current = null
    const p = pageEls.current.get(a.page)
    if (!p) return
    el.scrollTo({ top: Math.max(0, p.offsetTop + a.frac * p.offsetHeight - el.clientHeight / 3), left: a.left * el.scrollWidth })
  }, [zoom, fitWidth])

  // Draw only the pages near the visible part.
  useEffect(() => {
    const root = scroller.current
    if (!root || !slots.length) return
    const io = new IntersectionObserver(
      (entries) =>
        setNear((old) => {
          const next = new Set(old)
          for (const e of entries) {
            const n = Number((e.target as HTMLElement).dataset.page)
            if (e.isIntersecting) next.add(n)
            else next.delete(n)
          }
          return next.size === old.size && [...next].every((n) => old.has(n)) ? old : next
        }),
      { root, rootMargin: DRAW_AHEAD }
    )
    for (const el of pageEls.current.values()) io.observe(el)
    return () => io.disconnect()
  }, [slots])

  // Scroll the outline into view inside the page column only (never the whole window), once the pages above it
  // have their final size. A new report with nothing outlined starts at the top.
  const focused = useRef<string | null>(null)
  const focusKey = `${documentId ?? sourceFileId ?? slots[0]?.imageId ?? ''}|${highlight ? `${highlight.page},${highlight.x},${highlight.y},${highlight.w},${highlight.h}` : '-'}`
  useLayoutEffect(() => {
    const el = scroller.current
    if (!el || focused.current === focusKey || !slots.length) return
    if (!highlight) {
      focused.current = focusKey
      el.scrollTo({ top: 0, left: 0 })
      setCurrent(slots[0].page)
      return
    }
    if (!settledTo(highlight.page)) return
    focused.current = focusKey
    const p = pageEls.current.get(highlight.page)
    if (!p) return
    const sheet = p.querySelector<HTMLElement>('.source-sheet')
    const s = slots.find((x) => x.page === highlight.page)
    if (!sheet || !s) return
    const size = sizeOf(s)
    const top = p.offsetTop + sheet.offsetTop + highlight.y * size.h - el.clientHeight / 3
    const left = sheet.offsetLeft + highlight.x * size.w - 24
    el.scrollTo({ top: Math.max(0, highlight.w > 0 ? top : p.offsetTop - 12), left: Math.max(0, highlight.w > 0 ? left : 0) })
    setCurrent(highlight.page)
  }, [focusKey, highlight, slots, settledTo, sizeOf])

  const setZoomStep = useCallback(
    (dir: 1 | -1) => {
      keepPlace()
      setZoom((z) => {
        const i = ZOOMS.indexOf(z)
        return ZOOMS[Math.min(ZOOMS.length - 1, Math.max(0, i + dir))]
      })
    },
    [keepPlace]
  )

  const goTo = (n: number): void => {
    const el = scroller.current
    const p = pageEls.current.get(n)
    if (!el || !p) return
    el.scrollTo({ top: Math.max(0, p.offsetTop - 12), left: el.scrollLeft })
    setCurrent(n)
  }

  if (!sourceFileId && !documentId && !listed?.some((p) => p.view === 'image'))
    return <p className="source-note">The original file isn't stored for this report, so its page can't be shown.</p>

  const many = total > 1
  const reportLabel = many ? `${label}, ${total} pages` : label
  const pageLabel = (s: Slot): string => `${label}, page ${s.page}${many ? ` of ${total}` : ''}${s.imageId ? ' (straightened scan)' : ''}`
  const idx = slots.findIndex((s) => s.page === current)

  return (
    <div className={['source', compact && 'source-compact', className].filter(Boolean).join(' ')}>
      {compact ? (
        many && (
          <div className="source-bar">
            <span className="source-count" aria-live="polite">
              Page {current} of {total}
            </span>
          </div>
        )
      ) : (
        <div className="source-bar" role="toolbar" aria-label="Page view">
          <button type="button" className="icon-btn" onClick={() => goTo(slots[idx - 1].page)} disabled={idx <= 0} aria-label="Previous page">
            <ChevronLeft aria-hidden="true" size={18} />
          </button>
          <span className="source-count" aria-live="polite">
            {total ? `Page ${current} of ${total}` : 'Opening…'}
          </span>
          <button type="button" className="icon-btn" onClick={() => goTo(slots[idx + 1].page)} disabled={idx < 0 || idx >= slots.length - 1} aria-label="Next page">
            <ChevronRight aria-hidden="true" size={18} />
          </button>
          {listed && listed.length > 1 && (
            <span className="page-strip" role="group" aria-label="Pages">
              {slots.map((p) => (
                <button
                  key={p.page}
                  type="button"
                  className={['page-chip', p.page === current && 'is-current', p.failed && 'is-failed'].filter(Boolean).join(' ')}
                  aria-pressed={p.page === current}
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
          <button
            type="button"
            className="btn btn-secondary btn-small"
            onClick={() => {
              keepPlace()
              setZoom(1)
            }}
            disabled={zoom === 1}
          >
            Fit width
          </button>
        </div>
      )}
      <div ref={scroller} className="source-scroll" tabIndex={0} aria-label={reportLabel} onScroll={onScroll}>
        {error ? (
          <div className="source-note" role="alert">
            <p>Couldn't open the original. {error}</p>
            <button type="button" className="btn btn-secondary" onClick={() => setAttempt((a) => a + 1)}>
              <RefreshCw aria-hidden="true" size={18} />
              Try again
            </button>
          </div>
        ) : (
          !slots.length && <p className="caption source-loading">Opening the original…</p>
        )}
        {slots.map((s) => {
          const size = sizeOf(s)
          const drawn = near.has(s.page)
          const showOutline = highlight && highlight.page === s.page && highlight.w > 0 && !s.failed
          const noImage = s.view === 'image' && !s.imageId && !s.url
          return (
            <div
              key={s.page}
              className="source-page"
              data-page={s.page}
              ref={(el) => {
                if (el) pageEls.current.set(s.page, el)
                else pageEls.current.delete(s.page)
              }}
            >
              {s.failed && (
                <div className="source-failed" role="note">
                  <CircleAlert aria-hidden="true" size={18} />
                  <p>
                    <strong>Page {s.page} couldn't be read.</strong> {s.failed} Its rows are not in the list.
                  </p>
                </div>
              )}
              {noImage ? (
                !s.failed && <p className="source-note">There is no image of page {s.page}.</p>
              ) : (
                <div className="source-sheet" style={{ width: size.w, height: size.h }}>
                  {drawn &&
                    (s.view === 'pdf' ? (
                      doc && <PdfCanvas doc={doc} page={s.page} width={size.w} label={pageLabel(s)} />
                    ) : (
                      <PageImage imageId={s.imageId} url={s.url} size={size} label={pageLabel(s)} page={s.page} />
                    ))}
                  {!s.failed &&
                    marks
                      ?.filter((m) => m.box.page === s.page)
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
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}

/** One PDF page drawn at `width` CSS pixels (sharp on high-density screens). Its canvas is freed when it scrolls away. */
function PdfCanvas({ doc, page, width, label }: { doc: PDFDocumentProxy; page: number; width: number; label: string }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    const c = canvas.current
    if (!c) return
    let alive = true
    setBusy(true)
    setError(null)
    const drawing = drawPdfPage(doc, page, c, width)
    drawing.done.then(
      () => alive && setBusy(false),
      (e) => alive && setError(errorText(e))
    )
    return () => {
      alive = false
      drawing.cancel()
    }
  }, [doc, page, width, attempt])
  // Give the bitmap back as soon as the page leaves the drawn set.
  useEffect(() => {
    const c = canvas.current
    return () => {
      if (c) c.width = c.height = 0
    }
  }, [])
  if (error)
    return (
      <div className="source-note" role="alert">
        <p>
          Couldn't open page {page}. {error}
        </p>
        <button type="button" className="btn btn-secondary" onClick={() => setAttempt((a) => a + 1)}>
          <RefreshCw aria-hidden="true" size={18} />
          Try again
        </button>
      </div>
    )
  return <canvas ref={canvas} role="img" aria-label={label} aria-busy={busy} />
}

/** One page image (a straightened scan, or a photo from the Documents library). */
function PageImage({ imageId, url, size, label, page }: { imageId: string | null; url: string | null; size: Size; label: string; page: number }) {
  const [src, setSrc] = useState<string | null>(url)
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    if (url) {
      setSrc(url)
      return
    }
    if (!imageId) return
    let alive = true
    setError(null)
    loadPageImage(imageId).then(
      (u) => alive && setSrc(u),
      (e) => alive && setError(errorText(e))
    )
    return () => {
      alive = false
    }
  }, [imageId, url, attempt])
  if (error)
    return (
      <div className="source-note" role="alert">
        <p>
          Couldn't open page {page}. {error}
        </p>
        <button type="button" className="btn btn-secondary" onClick={() => setAttempt((a) => a + 1)}>
          <RefreshCw aria-hidden="true" size={18} />
          Try again
        </button>
      </div>
    )
  return src ? <img className="source-image" src={src} alt={label} draggable={false} style={{ width: size.w, height: size.h }} /> : null
}
