// A small least-recently-used cache. Report previews and page images use it so memory stays bounded while the app
// runs (A28): when an entry is evicted, replaced or deleted, onEvict releases it (pdf.js document, object URL).

export class LruCache<V> {
  private readonly map = new Map<string, V>()

  constructor(
    private readonly max: number,
    private readonly onEvict: (key: string, value: V) => void = () => undefined
  ) {}

  get size(): number {
    return this.map.size
  }

  /** The value, now counted as the most recently used. */
  get(key: string): V | undefined {
    if (!this.map.has(key)) return undefined
    const v = this.map.get(key) as V
    this.map.delete(key)
    this.map.set(key, v)
    return v
  }

  set(key: string, value: V): void {
    this.delete(key)
    this.map.set(key, value)
    while (this.map.size > this.max) {
      const oldest = this.map.keys().next().value as string
      this.delete(oldest)
    }
  }

  delete(key: string): void {
    if (!this.map.has(key)) return
    const v = this.map.get(key) as V
    this.map.delete(key)
    this.onEvict(key, v)
  }
}
