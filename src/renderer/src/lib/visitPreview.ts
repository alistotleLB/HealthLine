// The visit report screen's preview, apart from React: which PDF is open, and when Save may be used.
import type { VisitSelection } from '../../../shared/types'

interface OpenPdf {
  loadingTask: { destroy(): Promise<void> }
}

/** Holds the one PDF the preview shows. Every other one (replaced, or ready too late) is closed, and close() closes the
 *  last one when the screen is left (audit A66). */
export class PdfSlot {
  private seq = 0
  private doc: OpenPdf | null = null

  /** A new preview begins: earlier ones still being made will be too late. */
  start(): number {
    return ++this.seq
  }

  isCurrent(n: number): boolean {
    return n === this.seq
  }

  /** Takes a finished PDF. False when a newer preview began, or the screen was left, meanwhile. */
  show(n: number, doc: OpenPdf): boolean {
    if (!this.isCurrent(n)) {
      destroy(doc)
      return false
    }
    if (this.doc && this.doc !== doc) destroy(this.doc)
    this.doc = doc
    return true
  }

  close(): void {
    this.seq++
    if (this.doc) destroy(this.doc)
    this.doc = null
  }
}

function destroy(doc: OpenPdf): void {
  doc.loadingTask.destroy().catch(() => undefined)
}

/** Save works only when the preview is ready and was made from exactly the ticks on screen (audit A65). */
export function visitCanSave(preview: { state: 'making' | 'ready' | 'error'; of: VisitSelection | null }, sel: VisitSelection, empty: boolean, saving: boolean): boolean {
  return !empty && !saving && preview.state === 'ready' && preview.of === sel
}
