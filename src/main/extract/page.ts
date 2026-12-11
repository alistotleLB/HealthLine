// The shared page-reading format (Stage 2). Pinned before the Stage 2 build; change on purpose.
//
// Every reader hands the table reader (readReport in ./index.ts) the same thing: one PageReading per page,
// holding positioned text items. Three readers produce it:
//   - 'text'   the PDF's own text (pdf.js), coordinates in PDF points, conf absent (printed text is certain)
//   - 'ocr'    local OCR (tesseract.js) of a straightened page image, coordinates in that image's pixels
//   - 'vision' the AI vision model's reading of the same straightened image, coordinates in its pixels
// layout.ts (lines, phrases, headers, columns) and the table reader only ever see PageReading/TextItem, so
// nothing downstream knows which reader produced a page.

/** One positioned run of text: a PDF text item, an OCR word, or a vision-model cell. */
export interface TextItem {
  str: string
  /** Box in the page's own units (see PageReading.width/height), origin top-left. */
  x0: number
  x1: number
  top: number
  bottom: number
  /**
   * Approximate font size in the page's units. Layout tolerances scale with it, so OCR and vision readers
   * set it from the text line's height (line height / 1.15), the same for every word of a line, never from
   * a single word's ink box (an "x" is shorter than an "H").
   */
  h: number
  /** Contains Arabic script. */
  arabic: boolean
  /** Reader confidence 0-1 for OCR and vision items; absent for printed PDF text (certain). */
  conf?: number
}

export type ReaderKind = 'text' | 'ocr' | 'vision'

/** How the page image a reading refers to was made from the original file (OCR and vision only). */
export interface PageImageInfo {
  /** Stored straightened page image (PNG) shown on Review; boxes are fractions of this image. */
  imageId: string | null
  /** Clockwise rotation applied first (0, 90, 180, 270), then the fine deskew angle in degrees. */
  rotation: 0 | 90 | 180 | 270
  deskewDegrees: number
  /** True when a perspective (four-corner) correction was applied. */
  perspective: boolean
}

/**
 * A table cell read a second time on its own (OCR pages, HEALTHLINE_OCR_REREAD=1; scan.ts). The box is the
 * cell as the table reader found it, in the page's units. The table reader compares it with the first reading
 * and asks for a check when they differ; it never replaces what was read.
 */
export interface CellReread {
  field: 'value' | 'unit'
  x0: number
  x1: number
  top: number
  bottom: number
  /** The second reading; value cells are read with digits and number signs only. */
  text: string
  conf: number
}

export interface PageReading {
  page: number // page of the source document, from 1
  source: ReaderKind
  /** Coordinate space of the items: PDF points for 'text', straightened-image pixels for 'ocr' and 'vision'. */
  width: number
  height: number
  items: TextItem[]
  /** Present for 'ocr' and 'vision' pages. Highlights on Review are drawn on this image, not on the original. */
  image?: PageImageInfo
  /** Mean item confidence 0-1 ('ocr'/'vision'); a page under 0.5 is reported as hard to read. */
  meanConf?: number
  /** Second readings of the table's value and unit cells (OCR pages only, when re-reading is on). */
  rereads?: CellReread[]
}

/** Backwards-compatible name used by the Stage 1 code. */
export type PdfPage = PageReading
