// The page viewer's PDF reader: pdfjs-dist in the renderer, its worker bundled by Vite.
// Documents are cached per stored file, so moving between pages or reopening a source page is instant.
import { GlobalWorkerOptions, getDocument, type PDFDocumentLoadingTask, type PDFDocumentProxy } from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import { getApi } from '../api'

GlobalWorkerOptions.workerSrc = workerUrl

const cache = new Map<string, { doc: Promise<PDFDocumentProxy>; task: PDFDocumentLoadingTask | null }>()

export function loadSourcePdf(sourceFileId: string): Promise<PDFDocumentProxy> {
  const hit = cache.get(sourceFileId)
  if (hit) return hit.doc
  const entry: { doc: Promise<PDFDocumentProxy>; task: PDFDocumentLoadingTask | null } = { doc: Promise.resolve(null as never), task: null }
  entry.doc = getApi()
    .then((api) => api.files.original(sourceFileId))
    .then((file) => {
      if (file.mime !== 'application/pdf') throw new Error('This original is not a PDF, so it cannot be shown yet.')
      // pdf.js takes ownership of the bytes it is given, so hand it a copy.
      entry.task = getDocument({ data: new Uint8Array(file.bytes.slice(0)) })
      return entry.task.promise
    })
  entry.doc.catch(() => cache.delete(sourceFileId))
  cache.set(sourceFileId, entry)
  return entry.doc
}

/** Forget a file (after its report is discarded) and free its worker resources. */
export function forgetSourcePdf(sourceFileId: string): void {
  const hit = cache.get(sourceFileId)
  cache.delete(sourceFileId)
  void hit?.task?.destroy().catch(() => undefined)
}

/** A PDF made on the fly (the visit report preview); not cached. The caller destroys it when replaced. */
export function loadPdfBytes(bytes: ArrayBuffer): Promise<PDFDocumentProxy> {
  return getDocument({ data: new Uint8Array(bytes.slice(0)) }).promise
}
