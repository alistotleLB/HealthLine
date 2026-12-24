// Audit A44 and A45: libheif's and the scan reader's memory is outside JavaScript's, so it is given back by hand.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { decodeImage } from '../../src/main/extract/image/decode'
import { paddleOcrPage } from '../../src/main/extract/paddle'
import { makeRaster } from '../../src/main/extract/image/raster'

const heif = vi.hoisted(() => ({ log: [] as string[], pictures: [] as { name: string; primary: boolean; shade: number; ok: boolean }[] }))
vi.mock('libheif-js/wasm-bundle.js', () => ({
  default: {
    heif_context_free: (c: string) => heif.log.push(`free ${c}`),
    HeifDecoder: class {
      decoder: string | null = null
      decode() {
        this.decoder = 'file'
        return heif.pictures.map((p) => ({
          get_width: () => 2,
          get_height: () => 1,
          is_primary: () => p.primary,
          free: () => heif.log.push(`free ${p.name}`),
          display: (t: { data: Uint8ClampedArray }, cb: (r: unknown) => void) => {
            t.data.fill(p.shade)
            setTimeout(() => cb(p.ok ? t : null), 0)
          }
        }))
      }
    }
  }
}))

const ort = vi.hoisted(() => ({ made: 0, released: [] as number[] }))
vi.mock('onnxruntime-web', () => ({
  env: { wasm: {} },
  InferenceSession: {
    create: async () => {
      const n = ++ort.made
      if (n % 2 === 0) throw new Error('out of memory')
      return { release: async () => void ort.released.push(n) }
    }
  }
}))

beforeEach(() => {
  heif.log.length = 0
})

describe('iPhone photos (audit A44)', () => {
  it('reads the main picture of a file with several, and releases all of them', async () => {
    heif.pictures = [
      { name: 'a', primary: false, shade: 10, ok: true },
      { name: 'b', primary: true, shade: 99, ok: true }
    ]
    const img = await decodeImage(new Uint8Array(4), 'image/heic')
    expect(img.data[0]).toBe(99)
    expect(heif.log).toEqual(['free a', 'free b', 'free file'])
  })
  it('releases them when the picture cannot be decoded, or there is none', async () => {
    heif.pictures = [{ name: 'a', primary: true, shade: 0, ok: false }]
    await expect(decodeImage(new Uint8Array(4), 'image/heic')).rejects.toThrow('could not be decoded')
    expect(heif.log).toEqual(['free a', 'free file'])
    heif.pictures = []
    await expect(decodeImage(new Uint8Array(4), 'image/heic')).rejects.toThrow('holds no picture')
    expect(heif.log).toEqual(['free a', 'free file', 'free file'])
  })
})

describe('the scan reader (audit A45)', () => {
  it('releases its first part when the second cannot load, on every try', async () => {
    await expect(paddleOcrPage(makeRaster(40, 40, 1))).rejects.toThrow('out of memory')
    expect(ort.released).toEqual([1])
    await expect(paddleOcrPage(makeRaster(40, 40, 1))).rejects.toThrow('out of memory')
    expect(ort.released).toEqual([1, 3])
  })
})
