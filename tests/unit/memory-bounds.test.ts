// A28: bounded memory. The renderer's small LRU cache (report previews, page images) and the picked-file list that
// main reads one file at a time.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { LruCache } from '../../src/renderer/src/lib/lru'
import { PickedFiles } from '../../src/main/picked'

describe('LruCache (A28)', () => {
  it('keeps at most max entries, evicting the least recently used and telling the caller', () => {
    const gone: string[] = []
    const c = new LruCache<string>(2, (k) => gone.push(k))
    c.set('a', 'A')
    c.set('b', 'B')
    expect(c.get('a')).toBe('A') // a is now the newest
    c.set('c', 'C')
    expect(gone).toEqual(['b'])
    expect(c.get('b')).toBeUndefined()
    expect(c.size).toBe(2)
    c.delete('a')
    expect(gone).toEqual(['b', 'a'])
    c.set('c', 'C2') // replacing a value releases the old one
    expect(gone).toEqual(['b', 'a', 'c'])
  })
})

describe('PickedFiles (A28)', () => {
  const root = join(process.cwd(), '.test-data')
  let dir: string
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it('hands back names without bytes and reads each file only when its bytes are asked for', () => {
    mkdirSync(root, { recursive: true })
    dir = mkdtempSync(join(root, 'picked-'))
    const path = join(dir, 'report.pdf')
    writeFileSync(path, 'first')
    const picked = new PickedFiles(100)
    const [f] = picked.register([path])
    expect(f.name).toBe('report.pdf')
    expect(f.bytes.byteLength).toBe(0)
    const [lazy] = picked.resolve([f]) as { name: string; bytes: ArrayBuffer }[]
    writeFileSync(path, 'second') // read at use, not at pick or resolve time
    expect(Buffer.from(lazy.bytes).toString()).toBe('second')
  })

  it('passes dropped files (bytes, no id) through unchanged and gives empty bytes for an unknown id', () => {
    dir = mkdtempSync(join(root, 'picked-'))
    const picked = new PickedFiles(100)
    const dropped = { name: 'x.pdf', bytes: new ArrayBuffer(3) }
    const [same, unknown] = picked.resolve([dropped, { name: 'y.pdf', bytes: new ArrayBuffer(0), pickedId: 'nope' }]) as { bytes: ArrayBuffer }[]
    expect(same).toBe(dropped)
    expect(unknown.bytes.byteLength).toBe(0)
  })
})
