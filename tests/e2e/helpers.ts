import { _electron as electron, type ElectronApplication, type Page } from '@playwright/test'
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { Store } from '../../src/main/db/store'
import { ensureDemoProfile } from '../support/demo'

const ROOT = resolve(__dirname, '../..')

export interface Launched {
  app: ElectronApplication
  page: Page
  errors: string[]
}

/** Launches out/main/index.js with a fresh data folder under .test-data/ and collects console errors. */
export async function launch(name: string, extraEnv: Record<string, string> = {}): Promise<Launched> {
  const dataDir = join(ROOT, '.test-data', `${name.replace(/[^a-z0-9-]+/gi, '-')}-${process.pid}-${Date.now()}`)
  rmSync(dataDir, { recursive: true, force: true })
  mkdirSync(dataDir, { recursive: true })
  return launchAt(dataDir, extraEnv)
}

/** Launches the built app on an existing data folder (a second start of the same install). */
export async function launchAt(dataDir: string, extraEnv: Record<string, string> = {}): Promise<Launched> {
  // Tests that are not about the first-run tour or What's new start without them (pass HEALTHLINE_SKIP_INTRO: '0').
  const env = { ...process.env, HEALTHLINE_SKIP_INTRO: '1', ...behindEnv(), ...extraEnv, HEALTHLINE_DATA_DIR: dataDir } as Record<string, string>
  delete env.ELECTRON_RENDERER_URL
  delete env.ELECTRON_RUN_AS_NODE
  // HEALTHLINE_APP_OUT lets parallel work build to its own folder (npx electron-vite build --outDir out-x).
  const app = await electron.launch({ args: [join(ROOT, process.env.HEALTHLINE_APP_OUT ?? 'out', 'main/index.js')], cwd: ROOT, env })
  const page = await app.firstWindow()
  const errors: string[] = []
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  page.on('pageerror', (e) => errors.push(String(e)))
  await page.waitForLoadState('domcontentloaded')
  return { app, page, errors }
}

/**
 * Test windows are real and full size but open behind every other window without taking focus, and keep drawing
 * while covered (src/main/test-window.ts), so whoever is at the PC can keep working. Ali's send-to-back script
 * lowers them; without it they still open without focus.
 */
export function behindEnv(): Record<string, string> {
  const script = join(homedir(), '.claude', 'bin', 'send-to-back.ps1')
  return { HEALTHLINE_TEST_BEHIND: '1', ...(existsSync(script) ? { HEALTHLINE_SEND_TO_BACK: script } : {}) }
}

/** Sets the window's content area to an exact size. */
export async function setContentSize(app: ElectronApplication, width: number, height: number): Promise<void> {
  await app.evaluate(({ BrowserWindow }, [w, h]) => {
    const win = BrowserWindow.getAllWindows()[0]
    win.setMinimumSize(200, 200)
    win.setContentSize(w, h)
  }, [width, height] as const)
}

/**
 * Opens the invented demo profile. The app holds no demo code (1.4.0): the test writes it straight into the running
 * app's data folder (SQLite in WAL mode with a busy timeout takes a second writer), makes it active and reloads.
 */
export async function openDemo(page: Page): Promise<void> {
  await firstScreen(page)
  const dataDir = await page.evaluate(async () => (await window.healthline.app.info()).dataDir)
  seedDemo(dataDir)
  await page.evaluate(() => (window.location.hash = '#/'))
  await page.reload()
  await page.locator('table.results tbody tr').first().waitFor()
}

/** Writes the demo profile into a data folder (made if missing) and makes it the active profile. */
export function seedDemo(dataDir: string): void {
  mkdirSync(join(dataDir, 'files'), { recursive: true })
  const store = Store.open(dataDir)
  try {
    store.setActiveProfile(ensureDemoProfile(store).id)
  } finally {
    store.close()
  }
}

/** Waits for the first screen of a fresh install (no profile yet): the empty screen's Import reports button. */
export async function firstScreen(page: Page): Promise<void> {
  await page.locator('main').getByRole('button', { name: /Import reports/i }).waitFor()
}

/** Screenshots: the window is real, so ignore the desk mouse and park the test mouse away from the rows. */
export async function settleForScreenshot(app: ElectronApplication, page: Page): Promise<void> {
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setIgnoreMouseEvents(true))
  await page.mouse.move(700, 120)
  await page.waitForTimeout(150)
}

/** Drops real files onto the window the way the OS would (a synthetic drop event with File objects); no system dialog. */
export async function dropFiles(page: Page, paths: string[], onSelector?: string): Promise<void> {
  const files = paths.map((p) => ({ name: basename(p), b64: readFileSync(p).toString('base64') }))
  await page.evaluate(([list, sel]) => {
    const dt = new DataTransfer()
    for (const f of list) {
      const bin = atob(f.b64)
      const bytes = new Uint8Array(bin.length)
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
      dt.items.add(new File([bytes], f.name, { type: 'application/pdf' }))
    }
    window.dispatchEvent(new DragEvent('dragenter', { dataTransfer: dt, bubbles: true, cancelable: true }))
    window.dispatchEvent(new DragEvent('dragover', { dataTransfer: dt, bubbles: true, cancelable: true }))
    // Dropped on an element (e.g. a Documents shelf) the event bubbles up to the window's handler from there.
    const target: EventTarget = (sel && document.querySelector(sel)) || window
    target.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }))
  }, [files, onSelector ?? null] as const)
}
