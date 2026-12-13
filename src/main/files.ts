// Stored originals under <dataDir>/files/. Files are kept byte-for-byte as imported.
// No electron import: unit tests run this in plain Node.
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { basename, extname, join } from 'node:path'
import type { Store } from './db/store'

export function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

/** What the first bytes say the file is. */
export function sniffMime(bytes: Uint8Array): string | null {
  const b = bytes
  const at = (i: number, s: string): boolean => [...s].every((c, k) => b[i + k] === c.charCodeAt(0))
  // A PDF header may follow a few junk bytes; the spec allows it within the first 1024.
  const head = Buffer.from(b.subarray(0, 1024)).toString('latin1')
  if (head.includes('%PDF-')) return 'application/pdf'
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg'
  if (b[0] === 0x89 && at(1, 'PNG')) return 'image/png'
  if (at(4, 'ftyp') && ['heic', 'heix', 'mif1', 'msf1', 'hevc'].some((t) => at(8, t))) return 'image/heic'
  return null
}

const EXT: Record<string, string> = { 'application/pdf': '.pdf', 'image/jpeg': '.jpg', 'image/png': '.png', 'image/heic': '.heic' }

/** Writes the original unchanged and returns its path relative to the files folder. */
export function writeOriginal(store: Store, bytes: Uint8Array, mime: string, originalName: string): string {
  const ext = EXT[mime] ?? (extname(originalName).toLowerCase().replace(/[^.a-z0-9]/g, '') || '.bin')
  const rel = `${randomUUID()}${ext}`
  writeFileSync(join(store.filesDir, rel), bytes, { flag: 'wx' })
  return rel
}

/** Absolute path of a stored file. Only a bare file name inside the files folder is ever used. */
function resolveStored(store: Store, storedPath: string): string {
  return join(store.filesDir, basename(storedPath))
}

export function removeOriginal(store: Store, storedPath: string): void {
  rmSync(resolveStored(store, storedPath), { force: true })
}

/** A stored file's bytes by its stored name (documents keep their own name, not a source_files row). */
export function readOriginalBytes(store: Store, storedPath: string): Uint8Array {
  const path = resolveStored(store, storedPath)
  if (!existsSync(path)) throw new Error('The original file is missing from the HealthLine data folder.')
  return readFileSync(path)
}

/** The stored original for the page viewer. */
export function readOriginal(store: Store, sourceFileId: string): { mime: string; name: string; bytes: ArrayBuffer } {
  const file = store.getSourceFile(sourceFileId)
  if (!file) throw new Error('That file is not in HealthLine.')
  const path = resolveStored(store, file.storedPath)
  if (!existsSync(path)) throw new Error('The original file is missing from the HealthLine data folder.')
  const buf = readFileSync(path)
  const bytes = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer
  return { mime: file.mime, name: file.originalName, bytes }
}
