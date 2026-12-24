// The visit report PDF (audit A65, A66): Save writes the very file the preview shows, and a preview nobody waits for
// any more is not made. Electron is faked; nothing opens.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const fake = vi.hoisted(() => ({ printed: 0, savePath: '', gate: null as Promise<void> | null }))
vi.mock('electron', () => ({
  app: { getPath: () => '' },
  shell: { showItemInFolder: () => undefined },
  dialog: { showSaveDialog: async () => ({ canceled: false, filePath: fake.savePath }) },
  BrowserWindow: class {
    webContents = {
      on: () => undefined,
      setWindowOpenHandler: () => undefined,
      executeJavaScript: async () => true,
      printToPDF: async () => {
        await fake.gate
        return Buffer.from(`pdf ${++fake.printed}`)
      }
    }
    loadURL = async () => undefined
    destroy = () => undefined
  }
}))

import { CATALOGUE } from '../../src/main/db/catalogue'
import { Store } from '../../src/main/db/store'
import { buildVisitData } from '../../src/main/services/visit'
import { defaultSelection } from '../../src/core/visit'
import { previewVisitPdf, saveVisitPdf } from '../../src/main/visit-pdf'
import type { VisitSelection } from '../../src/shared/types'

const root = join(process.cwd(), '.test-data')
let store: Store
let dir: string
let pid: string
let sel: VisitSelection

const add = (day: string, value: number): void => {
  const id = store.createReport({ profileId: pid, labName: 'Invented Lab', collectedAt: `${day}T08:00:00`, status: 'pending_review', sourceKind: 'pdf', pages: 1 })
  store.addResult({ reportId: id, testId: 'hdl', reportedName: 'HDL', reportedText: String(value), value, unit: 'mg/dL', status: 'pending', accepted: true })
  store.confirmReport(id)
}

beforeEach(() => {
  mkdirSync(root, { recursive: true })
  dir = mkdtempSync(join(root, 'visit-pdf-'))
  store = Store.open(join(dir, 'data'))
  store.seedCatalogue(CATALOGUE)
  pid = store.createProfile({ name: 'Test person', dateOfBirth: '1980-01-01', sex: 'female' }).id
  add('2026-01-10', 50)
  sel = defaultSelection(buildVisitData(store, pid, '2026-12-20'), '2025-01-01', '2026-12-20')
  fake.printed = 0
  fake.gate = null
  fake.savePath = join(dir, 'report.pdf')
})
afterEach(() => {
  store.close()
  rmSync(dir, { recursive: true, force: true })
})

describe('saving the visit report', () => {
  it('writes the previewed file itself, even when the records changed since', async () => {
    const shown = await previewVisitPdf(store, pid, sel)
    add('2026-02-10', 55)
    await expect(saveVisitPdf(pid, sel, null)).resolves.toMatchObject({ kind: 'saved' })
    expect(readFileSync(fake.savePath, 'utf8')).toBe(shown.toString('utf8'))
    expect(fake.printed).toBe(1)
  })

  it('refuses while the preview shows something else', async () => {
    await previewVisitPdf(store, pid, sel)
    await expect(saveVisitPdf(pid, { ...sel, to: '2026-06-01' }, null)).rejects.toThrow(/preview/)
    expect(existsSync(fake.savePath)).toBe(false)
  })

  it('refuses an empty report', async () => {
    const none = { ...sel, tests: [], findings: [], medicines: [], questions: [] }
    await previewVisitPdf(store, pid, none)
    await expect(saveVisitPdf(pid, none, null)).rejects.toThrow(/at least one item/)
  })
})

describe('previews', () => {
  it('only the running one and the newest are made; the ones between are skipped', async () => {
    let open = (): void => undefined
    fake.gate = new Promise((r) => (open = r))
    const make = (d: number) => previewVisitPdf(store, pid, { ...sel, from: `2025-01-0${d}` })
    const first = make(1)
    await new Promise((r) => setTimeout(r, 50)) // printing
    const done = Promise.allSettled([first, make(2), make(3), make(4)])
    open()
    expect((await done).map((r) => r.status)).toEqual(['fulfilled', 'rejected', 'rejected', 'fulfilled'])
    expect(fake.printed).toBe(2)
  })
})
