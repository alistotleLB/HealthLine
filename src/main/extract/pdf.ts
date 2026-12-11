// Loads a PDF with pdf.js and returns its positioned text items, page by page.
// Coordinates are in PDF points on the rendered page, origin top-left (pdf.js viewport space).
import { ExtractError } from './types'

export interface TextItem {
  str: string
  x0: number
  x1: number
  top: number
  bottom: number
  /** Font size in points. */
  h: number
  /** Contains Arabic script. */
  arabic: boolean
}

export interface PdfPage {
  page: number // from 1
  width: number
  height: number
  items: TextItem[]
}

type PdfJs = typeof import('pdfjs-dist/legacy/build/pdf.mjs')
let pdfjsPromise: Promise<PdfJs> | null = null

function loadPdfJs(): Promise<PdfJs> {
  pdfjsPromise ??= import('pdfjs-dist/legacy/build/pdf.mjs')
  return pdfjsPromise
}

/**
 * Arabic presentation forms (one code point per glyph shape) and Latin ligatures become ordinary letters;
 * everything else stays exactly as printed (µ, ³, ² are kept).
 */
export function normalizeGlyphs(s: string): string {
  return s
    .replace(/[\ufb00-\ufb06\ufb50-\ufdff\ufe70-\ufeff]+/g, (m) => m.normalize('NFKC'))
    .replace(/\u06cc/g, '\u064a') // Farsi yeh -> Arabic yeh
    .replace(/\u06be/g, '\u0647') // heh doachashmee -> heh
    .replace(/\u06a9/g, '\u0643') // keheh -> kaf
}

const ARABIC = /[؀-ۿݐ-ݿﭐ-﷿ﹰ-﻿]/

/** Read every page's text items. Throws ExtractError for encrypted, corrupt or image-only files. */
export async function readPdf(bytes: Uint8Array): Promise<PdfPage[]> {
  const pdfjs = await loadPdfJs()
  let doc: Awaited<ReturnType<PdfJs['getDocument']>['promise']>
  let task: ReturnType<PdfJs['getDocument']> | null = null
  try {
    task = pdfjs.getDocument({
      data: new Uint8Array(bytes), // pdf.js may transfer the buffer; never hand over the caller's
      disableFontFace: true,
      useSystemFonts: false,
      verbosity: 0
    })
    doc = await task.promise
  } catch (err) {
    void task?.destroy()
    const name = (err as { name?: string })?.name ?? ''
    if (name === 'PasswordException') throw new ExtractError('This PDF is protected by a password, so it cannot be read.', 'failed')
    throw new ExtractError('This file could not be opened as a PDF; it may be damaged.', 'failed')
  }

  const pages: PdfPage[] = []
  try {
    for (let p = 1; p <= doc.numPages; p++) {
      const page = await doc.getPage(p)
      const viewport = page.getViewport({ scale: 1 })
      const content = await page.getTextContent()
      const items: TextItem[] = []
      for (const raw of content.items) {
        if (!('str' in raw)) continue
        const str = normalizeGlyphs(raw.str)
        if (!str.trim()) continue
        const [a, b, c, d, e, f] = raw.transform as number[]
        const h = Math.hypot(c, d) || Math.hypot(a, b) || raw.height || 10
        const w = raw.width
        const p1 = viewport.convertToViewportPoint(e, f - 0.25 * h)
        const p2 = viewport.convertToViewportPoint(e + w, f + 0.85 * h)
        items.push({
          str,
          x0: Math.min(p1[0], p2[0]),
          x1: Math.max(p1[0], p2[0]),
          top: Math.min(p1[1], p2[1]),
          bottom: Math.max(p1[1], p2[1]),
          h,
          arabic: ARABIC.test(str)
        })
      }
      if (items.length === 0) {
        throw new ExtractError(
          `Page ${p} is a scanned image with no readable text. Scans and photos can be imported from Stage 2.`,
          'unsupported'
        )
      }
      pages.push({ page: p, width: viewport.width, height: viewport.height, items })
      page.cleanup()
    }
  } catch (err) {
    if (err instanceof ExtractError) throw err
    throw new ExtractError('Part of this PDF could not be read; it may be damaged.', 'failed')
  } finally {
    void task.destroy()
  }
  return pages
}
