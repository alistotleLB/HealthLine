// Documents library (Stage 6 part 2): opens a document's stored original for viewing and draws its pages (pdf.js for
// PDFs, an <img> for photos; HEIC photos come with a PNG copy for viewing). Memory stays bounded: only the few most
// recently viewed originals stay open, and thumbnails are small pictures made from a copy that is closed at once.
import { getDocument, type PDFDocumentProxy, type RenderTask } from 'pdfjs-dist'
import { getApi } from '../api'
import './pdf' // sets the pdf.js worker

export type LoadedDoc = { kind: 'pdf'; pdf: PDFDocumentProxy; pages: number } | { kind: 'image'; url: string; pages: 1 }

interface Open {
  doc: Promise<LoadedDoc>
  close(): void
}

/** Originals open for viewing, oldest first. The drawer and the full-size view need at most two at once. */
const open = new Map<string, Open>()
const KEEP_OPEN = 4

async function openOriginal(id: string): Promise<{ loaded: LoadedDoc; close(): void }> {
  const file = await (await getApi()).documents.original(id)
  if (file.mime === 'application/pdf') {
    // pdf.js takes ownership of the bytes it is given, so hand it a copy.
    const task = getDocument({ data: new Uint8Array(file.bytes.slice(0)) })
    const pdf = await task.promise
    return { loaded: { kind: 'pdf', pdf, pages: pdf.numPages }, close: () => void task.destroy().catch(() => undefined) }
  }
  const shown = file.view ?? { mime: file.mime, bytes: file.bytes }
  const url = URL.createObjectURL(new Blob([shown.bytes], { type: shown.mime }))
  return { loaded: { kind: 'image', url, pages: 1 }, close: () => URL.revokeObjectURL(url) }
}

export function loadDoc(id: string): Promise<LoadedDoc> {
  const hit = open.get(id)
  if (hit) {
    open.delete(id) // most recently used goes last
    open.set(id, hit)
    return hit.doc
  }
  let close = (): void => {}
  const doc = openOriginal(id).then((o) => {
    close = o.close
    return o.loaded
  })
  const entry: Open = { doc, close: () => void doc.then(() => close(), () => undefined) }
  doc.catch(() => open.get(id) === entry && open.delete(id))
  open.set(id, entry)
  while (open.size > KEEP_OPEN) {
    const [oldest, o] = open.entries().next().value as [string, Open]
    open.delete(oldest)
    o.close()
  }
  return doc
}

const thumbs = new Map<string, Promise<string>>()

/** Free a removed document's memory. */
export function forgetDoc(id: string): void {
  open.get(id)?.close()
  open.delete(id)
  thumbs.delete(id)
}

export interface Drawing {
  done: Promise<void>
  cancel(): void
}

/** Draws one PDF page into a canvas `cssWidth` wide (sharp on high-density screens). Cancel before drawing the same
 *  canvas again: pdf.js refuses two drawings on one canvas at once. */
export function drawPdfPage(pdf: PDFDocumentProxy, n: number, canvas: HTMLCanvasElement, cssWidth: number): Drawing {
  let task: RenderTask | null = null
  let cancelled = false
  const done = pdf.getPage(Math.min(Math.max(1, n), pdf.numPages)).then(async (page) => {
    if (cancelled) return
    const base = page.getViewport({ scale: 1 })
    const ratio = window.devicePixelRatio || 1
    const vp = page.getViewport({ scale: (cssWidth / base.width) * ratio })
    canvas.width = Math.floor(vp.width)
    canvas.height = Math.floor(vp.height)
    canvas.style.width = `${vp.width / ratio}px`
    canvas.style.height = `${vp.height / ratio}px`
    task = page.render({ canvas, viewport: vp })
    try {
      await task.promise
    } catch (e) {
      if (!cancelled) throw e
    }
  })
  return {
    done,
    cancel: () => {
      cancelled = true
      task?.cancel()
    }
  }
}

// Thumbnails: at most two made at a time, each from its own copy of the original, closed as soon as it is drawn.
const THUMB_W = 88
let running = 0
const waiting: (() => void)[] = []

async function slot<T>(fn: () => Promise<T>): Promise<T> {
  if (running >= 2) await new Promise<void>((r) => waiting.push(r))
  running++
  try {
    return await fn()
  } finally {
    running--
    waiting.shift()?.()
  }
}

async function makeThumb(id: string): Promise<string> {
  const o = await openOriginal(id)
  try {
    const ratio = window.devicePixelRatio || 1
    const c = document.createElement('canvas')
    if (o.loaded.kind === 'pdf') {
      await drawPdfPage(o.loaded.pdf, 1, c, THUMB_W).done
    } else {
      const img = new Image()
      img.src = o.loaded.url
      await img.decode()
      const w = Math.round(THUMB_W * ratio)
      c.width = w
      c.height = Math.max(1, Math.round((img.naturalHeight / img.naturalWidth) * w))
      c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height)
    }
    return c.toDataURL('image/png')
  } finally {
    o.close()
  }
}

/** A small picture of the first page, as a data URL. */
export function thumbnail(id: string): Promise<string> {
  const hit = thumbs.get(id)
  if (hit) return hit
  const p = slot(() => makeThumb(id))
  p.catch(() => thumbs.delete(id))
  thumbs.set(id, p)
  return p
}
