import { _electron as electron, type ElectronApplication, type Page } from '@playwright/test'
import { mkdirSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'

const ROOT = resolve(__dirname, '../..')

export interface Launched {
  app: ElectronApplication
  page: Page
  errors: string[]
}

/** Launches out/main/index.js with a fresh data folder under .test-data/ and collects console errors. */
export async function launch(name: string): Promise<Launched> {
  const dataDir = join(ROOT, '.test-data', `${name.replace(/[^a-z0-9-]+/gi, '-')}-${process.pid}-${Date.now()}`)
  rmSync(dataDir, { recursive: true, force: true })
  mkdirSync(dataDir, { recursive: true })
  const env = { ...process.env, HEALTHLINE_DATA_DIR: dataDir } as Record<string, string>
  delete env.ELECTRON_RENDERER_URL
  delete env.ELECTRON_RUN_AS_NODE
  const app = await electron.launch({ args: [join(ROOT, 'out/main/index.js')], cwd: ROOT, env })
  const page = await app.firstWindow()
  const errors: string[] = []
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  page.on('pageerror', (e) => errors.push(String(e)))
  await page.waitForLoadState('domcontentloaded')
  return { app, page, errors }
}

/** Sets the window's content area to an exact size. */
export async function setContentSize(app: ElectronApplication, width: number, height: number): Promise<void> {
  await app.evaluate(({ BrowserWindow }, [w, h]) => {
    const win = BrowserWindow.getAllWindows()[0]
    win.setMinimumSize(200, 200)
    win.setContentSize(w, h)
  }, [width, height] as const)
}

export async function openDemo(page: Page): Promise<void> {
  await page.getByRole('button', { name: /open the demo profile/i }).click()
  await page.locator('table.results tbody tr').first().waitFor()
}

/** Screenshots: the window is real, so ignore the desk mouse and park the test mouse away from the rows. */
export async function settleForScreenshot(app: ElectronApplication, page: Page): Promise<void> {
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setIgnoreMouseEvents(true))
  await page.mouse.move(700, 120)
  await page.waitForTimeout(150)
}
