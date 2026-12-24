// Stage 6 part 2: the Documents library. Prescriptions, imaging reports, visit notes and other papers are kept
// byte-for-byte; their text is read (pdf.js for text pages, the local OCR for scans and photos) for search only and
// never becomes results (BUILD.md section 2). Every check is made here, never trusted from the renderer.
import type {
  DocumentAddOutcome,
  DocumentDateSuggestion,
  DocumentInput,
  DocumentKind,
  DocumentLink,
  DocumentLinkRef,
  DocumentSearchHit,
  DocumentsView,
  HealthDocument,
  ImportFile,
  TimelineEntryKind
} from '../../shared/types'
import { existsSync, readdirSync, renameSync, rmSync } from 'node:fs'
import { basename, join } from 'node:path'
import { dayOf, fmtDay, isDay } from '../../core/days'
import { suggestDocumentDate } from '../../core/docdate'
import { MEASUREMENTS, measurementText } from '../../core/measurements'
import { MAX_FILE_BYTES, MAX_FILES } from '../../core/file-limits'
import { findExcerpt, matchesAll, queryWords, dayWords } from '../../core/search'
import type { Store, StoredDocument } from '../db/store'
import { readOriginalBytes, removeOriginal, sha256, sniffMime, writeOriginal } from '../files'
import { AI_KINDS_USING_TIMELINE, today } from './timeline'

export const DOCUMENT_KINDS: { kind: DocumentKind; label: string }[] = [
  { kind: 'blood_test', label: 'Lab test' },
  { kind: 'prescription', label: 'Prescription' },
  { kind: 'imaging', label: 'Imaging report' },
  { kind: 'visit_note', label: 'Visit note' },
  { kind: 'other', label: 'Other' }
]

/** Pages of one document read for search (a scanned page takes seconds). The rest are listed as not read. */
const MAX_PAGES_READ = 100
const ACCEPTED = new Set(['application/pdf', 'image/jpeg', 'image/png', 'image/heic'])

// ---------- reading the view ----------

function linkLabels(store: Store, profileId: string): Map<string, { entryKind: TimelineEntryKind; label: string; date: string }> {
  const out = new Map<string, { entryKind: TimelineEntryKind; label: string; date: string }>()
  for (const r of store.listReports(profileId, 'confirmed')) out.set(`report:${r.id}`, { entryKind: 'lab_report', label: `${r.labName} (lab report)`, date: dayOf(r.collectedAt) })
  for (const m of store.listMedicines(profileId))
    out.set(`medicine:${m.id}`, { entryKind: m.kind, label: `${m.name} (${m.kind})`, date: m.spans[0].startsOn })
  for (const x of store.listMeasurements(profileId))
    out.set(`measurement:${x.id}`, { entryKind: 'measurement', label: `${MEASUREMENTS[x.kind].label} ${measurementText(x)}`, date: x.measuredOn })
  for (const e of store.listTimelineEvents(profileId)) {
    const what = e.kind === 'note' ? 'doctor’s note' : e.kind
    out.set(`event:${e.id}`, { entryKind: e.kind, label: `${e.title} (${what})`, date: e.startsOn })
  }
  return out
}

function isKind(v: unknown): v is DocumentKind {
  return DOCUMENT_KINDS.some((k) => k.kind === v)
}

function toView(d: StoredDocument, links: DocumentLink[]): HealthDocument {
  return {
    id: d.id,
    kind: isKind(d.kind) ? d.kind : 'other',
    title: d.title,
    datedOn: d.datedOn,
    author: d.author,
    note: d.note,
    fileName: d.originalName,
    mime: d.mime,
    sizeBytes: d.sizeBytes,
    pageCount: d.pageCount,
    textState: d.textState,
    failedPages: d.failedPages,
    addedAt: d.addedAt,
    links
  }
}

/** Every document's links, labelled. Links to items that no longer exist are left out. */
export function documentLinks(store: Store, profileId: string): Map<string, DocumentLink[]> {
  const labels = linkLabels(store, profileId)
  const out = new Map<string, DocumentLink[]>()
  for (const l of store.listDocumentLinks(profileId)) {
    const lab = labels.get(`${l.type}:${l.id}`)
    if (!lab) continue
    const list = out.get(l.documentId) ?? []
    list.push({ type: l.type, id: l.id, ...lab } as DocumentLink)
    out.set(l.documentId, list)
  }
  for (const list of out.values()) list.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
  return out
}

export function buildDocuments(store: Store, profileId: string): DocumentsView {
  if (!store.getProfile(profileId)) throw new Error('That profile does not exist.')
  const links = documentLinks(store, profileId)
  return { profileId, documents: store.listDocuments(profileId).map((d) => toView(d, links.get(d.id) ?? [])) }
}

// ---------- checks ----------

function text(v: unknown, what: string, max: number, required: true): string
function text(v: unknown, what: string, max: number, required: false): string | null
function text(v: unknown, what: string, max: number, required: boolean): string | null {
  // Only text or nothing: any other value is a mistake, never a silent erase.
  if (v !== undefined && v !== null && typeof v !== 'string') throw new Error(`The ${what} must be text.`)
  const s = typeof v === 'string' ? v.replace(/[ \t]+/g, ' ').trim() : ''
  if (!s) {
    if (required) throw new Error(`Type the ${what}.`)
    return null
  }
  if (s.length > max) throw new Error(`Keep the ${what} under ${max} characters.`)
  return s
}

function details(input: unknown): DocumentInput {
  if (!input || typeof input !== 'object') throw new Error('Nothing to save.')
  const i = input as Partial<DocumentInput>
  if (!isKind(i.kind)) throw new Error('Choose what kind of document this is.')
  if (!isDay(i.datedOn)) throw new Error('Choose the date on the document.')
  if (i.datedOn > today()) throw new Error('The date on the document can’t be in the future.')
  if (i.datedOn < '1900-01-01') throw new Error(`Check the date: ${fmtDay(i.datedOn)} is too long ago.`)
  return {
    kind: i.kind,
    title: text(i.title, 'title', 120, true),
    datedOn: i.datedOn,
    author: text(i.author, 'name of who it is from', 120, false),
    note: text(i.note, 'note', 2000, false)
  }
}

function documentOf(store: Store, id: unknown): StoredDocument {
  const d = typeof id === 'string' ? store.getDocument(id) : null
  if (!d) throw new Error('That document is no longer in HealthLine.')
  return d
}

function linkRef(v: unknown): DocumentLinkRef {
  const r = v as Partial<DocumentLinkRef> | null
  if (!r || typeof r !== 'object' || typeof r.id !== 'string' || !['report', 'medicine', 'measurement', 'event'].includes(r.type as string))
    throw new Error('Choose a timeline entry to link.')
  return { type: r.type, id: r.id } as DocumentLinkRef
}

// ---------- reading the text ----------

export interface DocumentDeps {
  /** Told when a document's text has been read (or failed), so open screens can refresh. */
  changed?: (profileId: string, documentId: string) => void
  /** Replaces the real reader in tests. */
  readText?: (bytes: Uint8Array, mime: string) => Promise<ReadText>
}

export interface ReadText {
  pageCount: number | null
  pages: { page: number; source: 'text' | 'ocr'; text: string }[]
  failedPages: number[]
}

/** Text of the readable pages (the first MAX_PAGES_READ), line by line. Text pages keep the PDF's own text; scans and photos go through OCR. */
export async function readDocumentText(bytes: Uint8Array, mime: string): Promise<ReadText> {
  const { readDocument } = await import('../extract/scan')
  const { toLines, joinItems } = await import('../extract/layout')
  const read = await readDocument(bytes, mime as Parameters<typeof readDocument>[1], { maxPages: MAX_PAGES_READ })
  const pages = read.pages.map((p) => ({
    page: p.page,
    source: p.source === 'text' ? ('text' as const) : ('ocr' as const),
    text: toLines(p)
      .map((l) => joinItems(l.items).trim())
      .filter(Boolean)
      .join('\n')
  }))
  const notRead = Array.from({ length: Math.max(0, read.pageCount - MAX_PAGES_READ) }, (_, i) => MAX_PAGES_READ + 1 + i)
  return { pageCount: read.pageCount, pages, failedPages: [...read.failedPages.map((f) => f.page).sort((a, b) => a - b), ...notRead] }
}

// Files are read one at a time (OCR is heavy), whether for a date suggestion or for a document already added
// (audit A43). Suggestions go first: someone is waiting for them.
const waiting: Record<'suggestion' | 'document', (() => Promise<void>)[]> = { suggestion: [], document: [] }
let reading = false

function inTurn<T>(lane: 'suggestion' | 'document', job: () => Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    waiting[lane].push(() => job().then(resolve, reject))
    if (!reading) void readWaiting()
  })
}

async function readWaiting(): Promise<void> {
  reading = true
  await Promise.resolve() // never start inside the caller's own change
  for (let job; (job = waiting.suggestion.shift() ?? waiting.document.shift()); ) await job()
  reading = false
}

// The newest readings (text only), so suggesting a date for a file and adding it read it once, in either order.
const readings = new Map<string, ReadText>()

/** Called in turn only, so the same file is never read twice at once. */
async function readOnce(bytes: Uint8Array, mime: string, deps: DocumentDeps, hash = sha256(bytes)): Promise<ReadText> {
  const kept = readings.get(hash)
  if (kept) return kept
  const read = await (deps.readText ?? readDocumentText)(bytes, mime)
  readings.set(hash, read)
  while (readings.size > MAX_FILES) readings.delete(readings.keys().next().value as string)
  return read
}

/** Reads a file before it is added and suggests the date printed on it (a suggestion the person checks). */
export function suggestDate(file: unknown, deps: DocumentDeps = {}): Promise<DocumentDateSuggestion | null> {
  return inTurn('suggestion', async () => {
    // A picked file is loaded from disk here, when its turn comes.
    const bytes = fileBytes((file as { bytes?: unknown } | null)?.bytes)
    const mime = sniffMime(bytes)
    if (!mime || !ACCEPTED.has(mime)) return null
    try {
      return suggestDocumentDate((await readOnce(bytes, mime, deps)).pages, today())
    } catch {
      return null
    }
  })
}

function fileBytes(bytesIn: unknown): Uint8Array {
  let bytes: Uint8Array
  if (bytesIn instanceof ArrayBuffer) bytes = new Uint8Array(bytesIn)
  else if (ArrayBuffer.isView(bytesIn)) bytes = new Uint8Array(bytesIn.buffer, bytesIn.byteOffset, bytesIn.byteLength)
  else throw new Error('This file could not be read.')
  if (bytes.byteLength === 0) throw new Error('This file is empty or too large (100 MB at most).')
  if (bytes.byteLength > MAX_FILE_BYTES) throw new Error('This file is too large (100 MB at most).')
  return bytes
}

let last: Promise<void> = Promise.resolve()
let pending = 0

/** Reads documents one after another (OCR is heavy). Resolves when this one is done. */
function enqueue(store: Store, id: string, deps: DocumentDeps): Promise<void> {
  pending++
  const run = inTurn('document', () => readOne(store, id, deps)).finally(() => pending--)
  last = run.catch(() => undefined)
  return run
}

/** True while documents are queued or being read (their text is saved when each one finishes). */
export function documentsBeingRead(): boolean {
  return pending > 0
}

/** For tests: resolves once every queued reading has finished. */
export async function documentsIdle(): Promise<void> {
  while (pending > 0) await last
}

async function readOne(store: Store, id: string, deps: DocumentDeps): Promise<void> {
  const d = store.getDocument(id)
  if (!d || d.textState !== 'reading') return
  let result: ReadText | null = null
  try {
    const bytes = readOriginalBytes(store, d.storedPath)
    result = await readOnce(bytes, d.mime, deps, d.sha256)
  } catch {
    result = null
  }
  const failed = { pageCount: d.pageCount, pages: [], failedPages: [], state: 'failed' as const }
  let saved = false
  try {
    saved = result
      ? store.saveDocumentText(id, {
          pageCount: result.pageCount,
          pages: result.pages.filter((p) => p.text.length > 0),
          failedPages: result.failedPages,
          state: result.pages.some((p) => p.text.length > 0) ? 'read' : result.failedPages.length ? 'failed' : 'no_text'
        })
      : store.saveDocumentText(id, failed)
  } catch {
    // Saving the text failed: record the reading as failed ("Read again" offers another try). If even that fails
    // (the database was closed), the document stays 'reading' and is read again on the next start.
    try {
      saved = store.saveDocumentText(id, failed)
    } catch {
      return
    }
  }
  if (saved) deps.changed?.(d.profileId, id)
}

/** Run at start: finishes or undoes deletions that were cut off, then reads documents left 'reading' by a run that closed. */
export function recoverDocuments(store: Store, deps: DocumentDeps): void {
  for (const name of readdirSync(store.filesDir)) if (name.endsWith(ASIDE)) settleDeletion(store, name.slice(0, -ASIDE.length))
  for (const d of store.documentsReading()) enqueue(store, d.id, deps).catch(() => undefined)
}

// ---------- deleting a stored file ----------

/** Added to the name of a file whose deletion is not final yet. */
const ASIDE = '.deleting'

/** Moves a stored file aside (same folder, so nothing is copied). Throws when Windows refuses. */
function setAside(store: Store, storedPath: string): void {
  const kept = join(store.filesDir, basename(storedPath))
  if (existsSync(kept)) renameSync(kept, `${kept}${ASIDE}`)
}

/**
 * Settles a file that was moved aside by what the database says now: still referred to, it comes back; otherwise it is
 * deleted. Never throws: what can't be done now (another program has the file open) is done at the next start.
 */
function settleDeletion(store: Store, storedPath: string): void {
  if (store.db.isTransaction) return // not settled in the database yet, so nothing here may be final
  const kept = join(store.filesDir, basename(storedPath))
  const aside = `${kept}${ASIDE}`
  try {
    if (!existsSync(aside)) return
    if (!store.storedPathInUse(basename(storedPath))) rmSync(aside, { force: true })
    else if (!existsSync(kept)) renameSync(aside, kept)
  } catch (err) {
    console.error(`Could not finish deleting or putting back the stored file ${basename(storedPath)}:`, err)
  }
}

/**
 * Deletes entries together with their stored files: both or neither (audit A68). `change` runs in the transaction and names
 * the files nothing needs any more. They are only moved aside until the database has let the entries go for good: if
 * Windows refuses to move one (another program has it open) nothing is deleted and the message names `what`; if the
 * database can't finish, the files come back; if HealthLine is cut off in between, the next start settles it
 * (recoverDocuments).
 */
export function deleteWithFiles(store: Store, what: string, change: () => string[]): void {
  let files: string[] = []
  try {
    store.transaction(() => {
      files = change()
      for (const f of files) {
        try {
          setAside(store, f)
        } catch {
          throw new Error(`HealthLine couldn\u2019t delete its copy of ${what}. Close any program that has it open and try again.`)
        }
      }
    })
  } finally {
    for (const f of files) settleDeletion(store, f)
  }
}

// ---------- changes ----------

export interface AddDocumentsResult {
  outcomes: DocumentAddOutcome[]
  view: DocumentsView
}

/** Adds each file as a document with its details. One outcome per file, in order; a failure never undoes the others.
 *  The text is read afterwards, in the background. */
export function addDocuments(store: Store, profileId: string, items: unknown, deps: DocumentDeps = {}): AddDocumentsResult {
  if (!store.getProfile(profileId)) throw new Error('That profile does not exist.')
  if (!Array.isArray(items)) throw new Error('Documents must be a list.')
  if (items.length === 0) throw new Error('Choose at least one file.')
  if (items.length > MAX_FILES) throw new Error(`Add at most ${MAX_FILES} documents at a time.`)
  const outcomes: DocumentAddOutcome[] = []
  for (const raw of items) {
    const item = raw as { file?: Partial<ImportFile> } | null
    const name = typeof item?.file?.name === 'string' && item.file.name ? item.file.name.slice(0, 255) : 'Unnamed file'
    try {
      const info = details(item)
      const bytes = fileBytes(item?.file?.bytes)
      const mime = sniffMime(bytes)
      if (!mime || !ACCEPTED.has(mime)) throw new Error('HealthLine keeps PDFs and photos (JPEG, PNG, HEIC). This file is neither.')
      const hash = sha256(bytes)
      const same = store.findDocumentBySha(profileId, hash)
      if (same) {
        outcomes.push({ kind: 'duplicate', fileName: name, documentId: same.id, message: `${name} is already in your documents as “${same.title}” (${fmtDay(same.datedOn)}).` })
        continue
      }
      const storedPath = writeOriginal(store, bytes, mime, name)
      let id: string
      try {
        id = store.addDocument({ profileId, ...info, sha256: hash, storedPath, mime, originalName: name, sizeBytes: bytes.byteLength })
      } catch (err) {
        removeOriginal(store, storedPath)
        throw err
      }
      outcomes.push({ kind: 'added', fileName: name, documentId: id })
      enqueue(store, id, deps).catch(() => undefined) // readOne records its own failures
    } catch (err) {
      outcomes.push({ kind: 'failed', fileName: name, message: err instanceof Error ? err.message : 'This file could not be added.' })
    }
  }
  if (outcomes.some((o) => o.kind === 'added')) store.markAiOutdated(profileId, AI_KINDS_USING_TIMELINE)
  return { outcomes, view: buildDocuments(store, profileId) }
}

export function updateDocument(store: Store, id: unknown, input: unknown): DocumentsView {
  const d = documentOf(store, id)
  store.updateDocument(d.id, details(input))
  store.markAiOutdated(d.profileId, AI_KINDS_USING_TIMELINE)
  return buildDocuments(store, d.profileId)
}

/** Removes the document, its stored file, its text and its links. */
export function removeDocument(store: Store, id: unknown): DocumentsView {
  const d = documentOf(store, id)
  deleteWithFiles(store, `\u201c${d.title}\u201d`, () => {
    store.deleteDocument(d.id)
    return [d.storedPath]
  })
  readings.delete(d.sha256)
  store.markAiOutdated(d.profileId, AI_KINDS_USING_TIMELINE)
  return buildDocuments(store, d.profileId)
}

export function readTextAgain(store: Store, id: unknown, deps: DocumentDeps = {}): DocumentsView {
  const d = documentOf(store, id)
  if (d.textState === 'reading') throw new Error('HealthLine is still reading this document.')
  store.restartDocumentText(d.id)
  readings.delete(d.sha256) // a fresh reading, not the kept one
  enqueue(store, d.id, deps).catch(() => undefined)
  return buildDocuments(store, d.profileId)
}

export function linkDocument(store: Store, id: unknown, target: unknown): DocumentsView {
  const d = documentOf(store, id)
  const ref = linkRef(target)
  if (store.linkTargetProfile(ref) !== d.profileId) throw new Error('That timeline entry is no longer there.')
  store.addDocumentLink(d.id, ref)
  store.markAiOutdated(d.profileId, AI_KINDS_USING_TIMELINE)
  return buildDocuments(store, d.profileId)
}

export function unlinkDocument(store: Store, id: unknown, target: unknown): DocumentsView {
  const d = documentOf(store, id)
  store.removeDocumentLink(d.id, linkRef(target))
  store.markAiOutdated(d.profileId, AI_KINDS_USING_TIMELINE)
  return buildDocuments(store, d.profileId)
}

/** The text read from a document, page by page. */
export function documentText(store: Store, id: unknown): { page: number; source: 'text' | 'ocr'; text: string }[] {
  return store.documentPages(documentOf(store, id).id)
}

/** The stored original, unchanged. HEIC photos (which a page cannot show) also come as a PNG for viewing. */
export async function documentOriginal(store: Store, id: unknown): Promise<{ mime: string; name: string; bytes: ArrayBuffer; view?: { mime: string; bytes: ArrayBuffer } }> {
  const d = documentOf(store, id)
  const buf = readOriginalBytes(store, d.storedPath)
  const bytes = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer
  if (d.mime !== 'image/heic') return { mime: d.mime, name: d.originalName, bytes }
  const { decodeImage, encodePng } = await import('../extract/image/decode')
  const png = encodePng(await decodeImage(buf, 'image/heic'), { fast: true })
  return { mime: d.mime, name: d.originalName, bytes, view: { mime: 'image/png', bytes: png.buffer.slice(png.byteOffset, png.byteOffset + png.byteLength) as ArrayBuffer } }
}

/** Documents matching every word typed (title, kind, from, note, file name, date and the text read), newest first.
 *  A match inside the text comes with a short excerpt and its page. */
export function searchDocuments(store: Store, profileId: unknown, query: unknown): DocumentSearchHit[] {
  if (typeof profileId !== 'string' || !store.getProfile(profileId)) throw new Error('That profile does not exist.')
  if (typeof query !== 'string' || query.length > 200) throw new Error('Type at most 200 characters to search.')
  const words = queryWords(query)
  if (!words.length) return []
  const pages = new Map<string, { page: number; text: string }[]>()
  for (const p of store.profileDocumentText(profileId)) {
    const list = pages.get(p.documentId)
    if (list) list.push({ page: p.page, text: p.text })
    else pages.set(p.documentId, [{ page: p.page, text: p.text }])
  }
  const hits: DocumentSearchHit[] = []
  for (const d of store.listDocuments(profileId)) {
    const label = DOCUMENT_KINDS.find((k) => k.kind === d.kind)?.label ?? 'Other'
    const own = [d.title, label, d.author, d.note, d.originalName, ...dayWords(d.datedOn)]
    const text = pages.get(d.id) ?? []
    if (!matchesAll([...own, ...text.map((p) => p.text)], words)) continue
    let inText: DocumentSearchHit['inText'] = null
    // The excerpt shows a word the details don't already explain ("visit gallbladder" on a "Visit" note shows gallbladder).
    const need = words.filter((w) => !matchesAll(own, [w]))
    if (need.length)
      for (const p of text) {
        const ex = findExcerpt(p.text, need, 32)
        if (ex) {
          inText = { page: p.page, excerpt: ex }
          break
        }
      }
    hits.push({ documentId: d.id, inText })
  }
  return hits
}
