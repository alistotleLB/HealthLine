// The pages of an imported report: how each was read, what Review shows, the straightened page pictures of
// OCR'd pages (PNG files under <dataDir>/files/) and the page readings, kept so a report can be read again
// (Retry of failed pages, the AI check) without reading the original file again.
// No electron import: unit tests run this in plain Node.
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import type { Store, StoredReportPage } from '../db/store'
import type { PageReading } from '../extract/page'
import type { ReadDocumentResult } from '../extract/scan'
import type { ReviewPage } from '../../shared/types'

/** Page images are stored as files/page-<imageId>.png. */
const imageFile = (imageId: string) => `page-${imageId}.png`

function resolveStored(store: Store, rel: string): string {
  return join(store.filesDir, basename(rel)) // only a bare file name inside the files folder is ever used
}

/**
 * Stores a reading's pages for a report: every readable page (with its straightened picture for OCR'd pages)
 * and every failed page. Pages already stored and not in `result` are kept, so a Retry that read only the
 * failed pages replaces just those. A page image that is replaced is deleted.
 */
export function savePages(store: Store, reportId: string, result: ReadDocumentResult): void {
  mkdirSync(store.filesDir, { recursive: true })
  const photo = result.kind === 'photo'
  const old: string[] = []
  const replace = (row: StoredReportPage) => {
    const before = store.getReportPage(reportId, row.page)
    if (before?.imagePath && before.imagePath !== row.imagePath) old.push(before.imagePath)
    store.saveReportPage(row)
  }
  for (const p of result.pages) {
    const png = p.source === 'ocr' ? result.images.get(p.page) : undefined
    let imageId: string | null = null
    if (png) {
      imageId = randomUUID()
      const path = join(store.filesDir, imageFile(imageId))
      writeFileSync(path, png, { flag: 'wx' })
      // Removed again if the import step this runs in is rolled back.
      store.onTransactionEnd({ undo: () => rmSync(path, { force: true }) })
    }
    const reading: PageReading = p.image ? { ...p, image: { ...p.image, imageId } } : p
    replace({
      reportId,
      page: p.page,
      view: p.source === 'ocr' ? 'image' : 'pdf',
      reader: p.source === 'ocr' ? 'ocr' : 'text',
      imageId,
      imagePath: imageId ? imageFile(imageId) : null,
      failed: null,
      readingJson: JSON.stringify(reading)
    })
  }
  for (const f of result.failedPages) {
    replace({
      reportId,
      page: f.page,
      view: photo ? 'image' : 'pdf',
      reader: result.kind === 'text-pdf' ? 'text' : 'ocr',
      imageId: null,
      imagePath: null,
      failed: f.message,
      readingJson: null
    })
  }
  // Replaced pictures go only once the step is kept (at once outside a transaction).
  for (const rel of old) store.onTransactionEnd({ done: () => rmSync(resolveStored(store, rel), { force: true }) })
}

/** Review's page list for a report (empty for reports imported before Stage 2). */
export function listPages(store: Store, reportId: string): ReviewPage[] {
  return store.listReportPages(reportId).map((p) => ({ page: p.page, view: p.view, imageId: p.imageId, reader: p.reader, failed: p.failed }))
}

/** The stored readings of a report's readable pages, in page order. */
export function pageReadings(store: Store, reportId: string): PageReading[] {
  const out: PageReading[] = []
  for (const p of store.listReportPages(reportId)) {
    if (p.failed || !p.readingJson) continue
    try {
      out.push(JSON.parse(p.readingJson) as PageReading)
    } catch {
      // A damaged row is skipped; the page counts as not read.
    }
  }
  return out
}

/** The straightened picture (PNG) of one OCR'd page, or null (text pages, failed pages, missing file). */
export function pageImagePng(store: Store, reportId: string, page: number): Uint8Array | null {
  const p = store.getReportPage(reportId, page)
  if (!p?.imagePath) return null
  const path = resolveStored(store, p.imagePath)
  return existsSync(path) ? new Uint8Array(readFileSync(path)) : null
}

/** A stored page picture for Review (files.pageImage). */
export function readPageImage(store: Store, imageId: string): { mime: string; bytes: ArrayBuffer } {
  const p = store.findPageImage(imageId)
  if (!p?.imagePath) throw new Error('That page picture is not in HealthLine.')
  const path = resolveStored(store, p.imagePath)
  if (!existsSync(path)) throw new Error('The page picture is missing from the HealthLine data folder.')
  const buf = readFileSync(path)
  return { mime: 'image/png', bytes: buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer }
}

/** Deletes a report's page pictures (before the report is discarded; its page rows go with the report). */
export function deletePageImages(store: Store, reportId: string): void {
  for (const p of store.listReportPages(reportId)) if (p.imagePath) rmSync(resolveStored(store, p.imagePath), { force: true })
}
