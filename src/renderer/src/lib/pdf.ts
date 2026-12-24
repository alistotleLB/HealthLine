// The page viewer's PDF reader: pdfjs-dist in the renderer, its worker bundled by Vite.
// The few most recently used documents are cached per stored file, so moving between pages or reopening a source
// page is instant; older ones are destroyed so memory stays bounded (A28).
import { GlobalWorkerOptions, getDocument, type PDFDocumentLoadingTask, type PDFDocumentProxy } from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import { getApi } from '../api'
import { LruCache } from './lru'

GlobalWorkerOptions.workerSrc = workerUrl

type Entry = { doc: Promise<PDFDocumentProxy>; task: PDFDocumentLoadingTask | null }
const MAX_DOCS = 4
const cache = new LruCache<Entry>(MAX_DOCS, (_id, e) => void e.task?.destroy().catch(() => undefined))

export function loadSourcePdf(sourceFileId: string): Promise<PDFDocumentProxy> {
  const hit = cache.get(sourceFileId)
  if (hit) return hit.doc
  const entry: Entry = { doc: Promise.resolve(null as never), task: null }
  entry.doc = getApi()
    .then((api) => api.files.original(sourceFileId))
    .then((file) => {
      if (file.mime !== 'application/pdf') throw new Error('This original is not a PDF, so it cannot be shown yet.')
      // pdf.js takes ownership of the bytes it is given, so hand it a copy.
      entry.task = getDocument({ data: new Uint8Array(file.bytes.slice(0)) })
      return entry.task.promise
    })
  entry.doc.catch(() => cache.get(sourceFileId) === entry && cache.delete(sourceFileId))
  cache.set(sourceFileId, entry)
  return entry.doc
}

/** Forget a file (after its report is discarded) and free its worker resources. */
export function forgetSourcePdf(sourceFileId: string): void {
  cache.delete(sourceFileId)
}

/** A PDF made on the fly (the visit report preview); not cached. The caller destroys it when replaced. */
export function loadPdfBytes(bytes: ArrayBuffer): Promise<PDFDocumentProxy> {
  const task = getDocument({ data: new Uint8Array(bytes.slice(0)) })
  // One that can't be opened frees its worker at once: nobody gets a document to close.
  return task.promise.catch(async (e) => {
    await task.destroy().catch(() => undefined)
    throw e
  })
}
