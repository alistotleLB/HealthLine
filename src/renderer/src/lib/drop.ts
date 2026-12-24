// What happens to files dropped on the window. Kept apart from App so the rules can be tested: the person and the
// place (Documents, or an import) are the ones at the moment of the drop, whatever is opened while the files are
// taken in (audit A7); count and sizes are checked before any file is loaded (audit A42); and anything left out is
// said in plain words (audit A40).
import { chooseFiles, LEFT_OUT_TITLE, leftOutText } from '../../../core/file-limits'
import type { ImportFile } from '../../../shared/types'

/** The part of a browser File used here. */
export interface DroppedFile {
  name: string
  size: number
  arrayBuffer(): Promise<ArrayBuffer>
}

export interface DropPlace<F extends DroppedFile, Person, Docs> {
  /** The person shown now (null = none yet). */
  person(): Person
  /** The open Documents screen, null on any other. */
  documents(): Docs | null
  /** Hands the files to the main process by their place on disk; null for one that has none (dragged from a web page). */
  register(files: F[]): Promise<(ImportFile | null)[]>
  toImport(files: ImportFile[], person: Person): void
  toDocuments(docs: Docs, files: ImportFile[]): void
  tell(title: string, body: string): void
}

export async function receiveDrop<F extends DroppedFile, Person, Docs>(dropped: F[], at: DropPlace<F, Person, Docs>): Promise<void> {
  // Before the first wait: the person can be switched while the files are taken in.
  const person = at.person()
  const docs = at.documents()
  const { take, leftOut } = chooseFiles(dropped)
  const known = take.length ? await at.register(take).catch(() => []) : []
  const files: ImportFile[] = []
  for (const [i, f] of take.entries()) {
    try {
      files.push(known[i] ?? { name: f.name, bytes: await f.arrayBuffer() })
    } catch {
      leftOut.unreadable.push(f.name) // a folder, or a file that has gone: the others are still taken
    }
  }
  if (docs !== null && at.documents() !== docs) {
    at.tell('The files were not added', 'You left Documents before they were ready. Go back and drop them again.')
    return
  }
  // The files first, so the message about what was left out opens on top of their dialog.
  if (files.length) {
    if (docs !== null) at.toDocuments(docs, files)
    else at.toImport(files, person)
  }
  const text = leftOutText(leftOut)
  if (text) at.tell(files.length ? LEFT_OUT_TITLE : 'No files were added', text)
}
