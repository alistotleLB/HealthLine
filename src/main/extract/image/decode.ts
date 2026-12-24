// Decode JPG, PNG and HEIC photos to RGBA in pure JavaScript/WASM (no native modules), and encode PNG.
import jpeg from 'jpeg-js'
import { PNG } from 'pngjs'
import { mirror, rotateQuarter, type Raster } from './raster'

export type ImageMime = 'image/jpeg' | 'image/png' | 'image/heic'

/** Thrown when an image cannot be decoded; message is one plain sentence. */
export class ImageDecodeError extends Error {}

const MAX_PIXELS = 80_000_000 // ~ a 10000 x 8000 photo; larger is refused rather than exhausting memory

export async function decodeImage(bytes: Uint8Array, mime: ImageMime): Promise<Raster> {
  let img: Raster
  try {
    if (mime === 'image/jpeg') img = decodeJpeg(bytes)
    else if (mime === 'image/png') img = decodePng(bytes)
    else img = await decodeHeic(bytes)
  } catch (err) {
    if (err instanceof ImageDecodeError) throw err
    throw new ImageDecodeError('This image could not be opened; it may be damaged or in an unsupported format.')
  }
  if (img.width * img.height > MAX_PIXELS) throw new ImageDecodeError('This image is too large to read.')
  return img
}

function decodeJpeg(bytes: Uint8Array): Raster {
  const d = jpeg.decode(bytes, { useTArray: true, formatAsRGBA: true, maxResolutionInMP: MAX_PIXELS / 1e6, maxMemoryUsageInMB: 2048 })
  const img: Raster = { width: d.width, height: d.height, channels: 4, data: new Uint8Array(d.data.buffer, d.data.byteOffset, d.data.byteLength) }
  return applyExifOrientation(img, exifOrientation(bytes))
}

/** Width and height from a PNG's IHDR header (bytes 16-23), or null when the header is not a PNG's. */
export function pngSize(bytes: Uint8Array): { width: number; height: number } | null {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
  if (bytes.length < 24 || sig.some((b, i) => bytes[i] !== b)) return null
  if (String.fromCharCode(bytes[12], bytes[13], bytes[14], bytes[15]) !== 'IHDR') return null
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  return { width: v.getUint32(16), height: v.getUint32(20) }
}

function decodePng(bytes: Uint8Array): Raster {
  // Refuse an oversized picture from its header: pngjs would otherwise allocate the whole raster first (A28).
  const size = pngSize(bytes)
  if (size && size.width * size.height > MAX_PIXELS) throw new ImageDecodeError('This image is too large to read.')
  const png = PNG.sync.read(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength))
  return { width: png.width, height: png.height, channels: 4, data: new Uint8Array(png.data.buffer, png.data.byteOffset, png.data.byteLength) }
}

interface HeifImage {
  is_primary(): boolean
  free(): void
  get_width(): number
  get_height(): number
  display(target: { data: Uint8ClampedArray; width: number; height: number }, cb: (r: unknown) => void): void
}
interface Heif {
  HeifDecoder: new () => { decoder: unknown; decode(b: Uint8Array): HeifImage[] }
  heif_context_free(context: unknown): void
}
let heifPromise: Promise<Heif> | null = null

async function decodeHeic(bytes: Uint8Array): Promise<Raster> {
  // The WASM bundle carries its binary inside the script, so nothing is fetched or located at run time.
  heifPromise ??= import('libheif-js/wasm-bundle.js').then((m) => ((m as { default?: unknown }).default ?? m) as never)
  const libheif = await heifPromise
  const decoder = new libheif.HeifDecoder()
  let images: HeifImage[] = []
  try {
    images = decoder.decode(bytes)
    if (!images.length) throw new ImageDecodeError('This HEIC file holds no picture.')
    // The picture the phone shows (the file can hold others before it); HEIC orientation is applied by libheif.
    const image = images.find((i) => i.is_primary()) ?? images[0]
    const width = image.get_width()
    const height = image.get_height()
    if (width * height > MAX_PIXELS) throw new ImageDecodeError('This image is too large to read.')
    const target = { data: new Uint8ClampedArray(width * height * 4), width, height }
    const ok = await new Promise<unknown>((resolve) => image.display(target, resolve))
    if (!ok) throw new ImageDecodeError('This HEIC photo could not be decoded.')
    return { width, height, channels: 4, data: new Uint8Array(target.data.buffer) }
  } finally {
    // libheif's memory is not garbage collected: every picture and the file itself are given back (audit A44).
    for (const i of images) i.free()
    if (decoder.decoder) libheif.heif_context_free(decoder.decoder)
  }
}

/** EXIF orientation (1-8) from a JPEG's APP1 segment; 1 when absent. */
export function exifOrientation(bytes: Uint8Array): number {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return 1
  let p = 2
  while (p + 4 < bytes.length) {
    if (bytes[p] !== 0xff) return 1
    const marker = bytes[p + 1]
    const len = (bytes[p + 2] << 8) | bytes[p + 3]
    if (marker === 0xda || marker === 0xd9) return 1 // start of scan: no EXIF before the image data
    if (marker === 0xe1 && bytes[p + 4] === 0x45 && bytes[p + 5] === 0x78 && bytes[p + 6] === 0x69 && bytes[p + 7] === 0x66) {
      const t = p + 10 // TIFF header
      const le = bytes[t] === 0x49
      const u16 = (o: number) => (le ? bytes[o] | (bytes[o + 1] << 8) : (bytes[o] << 8) | bytes[o + 1])
      const u32 = (o: number) => (le ? (bytes[o] | (bytes[o + 1] << 8) | (bytes[o + 2] << 16) | (bytes[o + 3] << 24)) >>> 0 : ((bytes[o] << 24) | (bytes[o + 1] << 16) | (bytes[o + 2] << 8) | bytes[o + 3]) >>> 0)
      const ifd = t + u32(t + 4)
      if (ifd + 2 > bytes.length) return 1
      const n = u16(ifd)
      for (let i = 0; i < n; i++) {
        const e = ifd + 2 + i * 12
        if (e + 12 > bytes.length) return 1
        if (u16(e) === 0x0112) {
          const v = u16(e + 8)
          return v >= 1 && v <= 8 ? v : 1
        }
      }
      return 1
    }
    p += 2 + len
  }
  return 1
}

/** Turn the stored pixels upright as the camera recorded (EXIF orientation 1-8). */
export function applyExifOrientation(img: Raster, orientation: number): Raster {
  switch (orientation) {
    case 2:
      return mirror(img)
    case 3:
      return rotateQuarter(img, 2)
    case 4:
      return mirror(rotateQuarter(img, 2))
    case 5:
      return mirror(rotateQuarter(img, 1))
    case 6:
      return rotateQuarter(img, 1)
    case 7:
      return mirror(rotateQuarter(img, 3))
    case 8:
      return rotateQuarter(img, 3)
    default:
      return img
  }
}

/** Encode as PNG: grey (1 channel) or RGB (4 channels, alpha dropped). */
export function encodePng(img: Raster, opts: { fast?: boolean } = {}): Uint8Array {
  const png = new PNG({ width: img.width, height: img.height, colorType: img.channels === 1 ? 0 : 2, inputColorType: img.channels === 1 ? 0 : 6, inputHasAlpha: img.channels === 4, bitDepth: 8 } as never)
  png.data = Buffer.from(img.data.buffer, img.data.byteOffset, img.data.byteLength)
  const buf = PNG.sync.write(png, { colorType: img.channels === 1 ? 0 : 2, inputColorType: img.channels === 1 ? 0 : 6, inputHasAlpha: img.channels === 4, deflateLevel: opts.fast ? 1 : 6 } as never)
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength)
}
