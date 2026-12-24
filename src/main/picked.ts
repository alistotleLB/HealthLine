// Files chosen in the native open-file picker (A28) or dropped from a folder (audit A42). Main hands the renderer names and an id, not the bytes,
// so picking 50 large files does not load them all at once; main reads each file only when the import (or the
// documents library) reaches it. Ids are random and only ever map to a path the person picked or dropped.
import { randomUUID } from 'node:crypto'
import { readFileSync, statSync } from 'node:fs'
import { basename } from 'node:path'
import { MAX_FILE_BYTES } from '../core/file-limits'
import type { ImportFile } from '../shared/types'

const KEEP = 2000 // ids remembered (oldest forgotten first); a pick is at most 50 files, and imports can queue up

export class PickedFiles {
  private readonly paths = new Map<string, string>()

  constructor(private readonly keep = KEEP) {}

  /** One entry per path: its name, empty bytes and the id main reads it by later. */
  register(paths: string[]): ImportFile[] {
    return paths.map((path) => {
      const pickedId = randomUUID()
      this.paths.set(pickedId, path)
      while (this.paths.size > this.keep) this.paths.delete(this.paths.keys().next().value as string)
      return { name: basename(path), bytes: new ArrayBuffer(0), pickedId }
    })
  }

  /**
   * Swaps picked entries for ones whose bytes are read from disk when first asked for, so a batch holds one file
   * in memory at a time. Dropped files (bytes, no id) and anything else pass through unchanged. Too-large or
   * missing files read as empty, which the import reports per file.
   */
  resolve(files: unknown[]): unknown[] {
    return files.map((f) => {
      const id = (f as { pickedId?: unknown } | null)?.pickedId
      if (typeof id !== 'string') return f
      const path = this.paths.get(id)
      const name = (f as { name?: unknown }).name
      return {
        name,
        get bytes(): ArrayBuffer {
          return path ? readPicked(path) : new ArrayBuffer(0)
        }
      }
    })
  }
}

function readPicked(path: string): ArrayBuffer {
  try {
    const info = statSync(path)
    if (!info.isFile() || info.size > MAX_FILE_BYTES) return new ArrayBuffer(0)
    const buf = readFileSync(path)
    return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer
  } catch {
    return new ArrayBuffer(0)
  }
}
