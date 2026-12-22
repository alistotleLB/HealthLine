import { expect, test, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { dropFiles, launch, launchAt, openDemo, setContentSize, settleForScreenshot } from './helpers'

// Release pieces on the built app: the first-run tour (direction A, spotlight), About and What's new (direction C,
// header status), and the update status. Updates use the stand-in (HEALTHLINE_UPDATE_STANDIN), never GitHub.
const ROOT = resolve(__dirname, '../..')
const SHOTS = join(ROOT, 'docs', 'screenshots')
const VERSION = (JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { version: string }).version
const INTRO = { HEALTHLINE_SKIP_INTRO: '0' }

async function ringAround(page: Page, target: string): Promise<void> {
  const ring = await page.locator('.tour-ring').boundingBox()
  const box = await page.locator(`[data-tour="${target}"]`).boundingBox()
  expect(ring && box).toBeTruthy()
  expect(ring!.x).toBeLessThanOrEqual(box!.x)
  expect(ring!.y).toBeLessThanOrEqual(box!.y)
  expect(ring!.x + ring!.width).toBeGreaterThanOrEqual(box!.x + box!.width)
  expect(ring!.y + ring!.height).toBeGreaterThanOrEqual(box!.y + box!.height)
}

/** Every edge of the element is inside the window. */
async function insideWindow(page: Page, selector: string): Promise<void> {
  const r = await page.locator(selector).evaluate((el) => {
    const b = el.getBoundingClientRect()
    return { l: b.left, t: b.top, r: b.right, b: b.bottom, w: window.innerWidth, h: window.innerHeight }
  })
  expect(r.l).toBeGreaterThanOrEqual(0)
  expect(r.t).toBeGreaterThanOrEqual(0)
  expect(r.r).toBeLessThanOrEqual(r.w + 0.5)
  expect(r.b).toBeLessThanOrEqual(r.h + 0.5)
}

const zoom = (app: import('@playwright/test').ElectronApplication, f: number) =>
  app.evaluate(({ BrowserWindow }, z) => BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(z), f)

test('first-run tour: once on a fresh install, Back/Next/Done, then never again; About replays it', async () => {
  const { app, page, errors } = await launch('release-tour', INTRO)
  await setContentSize(app, 1440, 1000)
  const card = page.getByRole('dialog', { name: 'Getting around HealthLine' })
  // 1.3.0: the welcome step asks for the person first; the tour follows it.
  const welcome = page.getByRole('dialog', { name: 'Welcome to HealthLine' })
  await expect(welcome).toBeVisible()
  await expect(card).toHaveCount(0)
  await expect(welcome.getByRole('textbox', { name: 'Name' })).toBeFocused()
  await welcome.getByRole('textbox', { name: 'Name' }).fill('Maya K.')
  await welcome.getByLabel('Date of birth').fill('1990-05-02')
  await welcome.getByRole('radio', { name: 'Female' }).check()
  await welcome.getByRole('button', { name: 'Create profile' }).click()
  await expect(welcome).toBeHidden()
  await expect(card).toBeVisible()
  await expect(card).toContainText('Step 1 of 5')
  await expect(card).toContainText('Start here. Import a PDF lab report')
  await ringAround(page, 'import')
  await expect(card.getByRole('button', { name: 'Back' })).toBeDisabled()
  // Focus sits on Next; the app behind can't be clicked.
  await expect(card.getByRole('button', { name: 'Next' })).toBeFocused()
  expect(await page.locator('.app').getAttribute('inert')).not.toBeNull()

  // Tab and Shift+Tab stay inside the card (Skip tour and Next on step 1; Back is greyed).
  await page.keyboard.press('Tab')
  await expect(card.getByRole('button', { name: 'Skip tour' })).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await expect(card.getByRole('button', { name: 'Next' })).toBeFocused()

  await card.getByRole('button', { name: 'Next' }).click()
  await expect(card).toContainText('Step 2 of 5')
  await ringAround(page, 'latest')
  await settleForScreenshot(app, page)
  await page.screenshot({ path: join(SHOTS, 'release-tour-1440.png') })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setIgnoreMouseEvents(false))

  await card.getByRole('button', { name: 'Back' }).click()
  await expect(card).toContainText('Step 1 of 5')
  for (const [step, target] of [
    [2, 'latest'],
    [3, 'timeline'],
    [4, 'ask'],
    [5, 'profile']
  ] as const) {
    await card.getByRole('button', { name: 'Next' }).click()
    await expect(card).toContainText(`Step ${step} of 5`)
    await ringAround(page, target)
  }
  await ringAround(page, 'profile')
  await card.getByRole('button', { name: 'Done' }).click()
  await expect(card).toBeHidden()
  expect(await page.locator('.app').getAttribute('inert')).toBeNull()

  // A reload (or the next start) shows nothing.
  await page.reload()
  await expect(page.getByRole('heading', { name: 'No reports for Maya K. yet' })).toBeVisible()
  await page.waitForTimeout(600)
  await expect(card).toBeHidden()
  await expect(welcome).toHaveCount(0)

  // About replays it; Escape ends it.
  await page.getByRole('button', { name: /Maya K\./ }).click()
  await page.getByRole('menuitem', { name: 'About HealthLine' }).click()
  await page.getByRole('button', { name: 'Take the tour again' }).click()
  await expect(card).toContainText('Step 1 of 5')
  // A click on the dimmed window, then Escape: still ends the tour.
  await page.mouse.click(1000, 700)
  await page.keyboard.press('Escape')
  await expect(card).toBeHidden()

  // 200% zoom: the card stays inside the window, every step.
  await zoom(app, 2)
  await page.getByRole('button', { name: /Maya K\./ }).click()
  await page.getByRole('menuitem', { name: 'About HealthLine' }).click()
  await insideWindow(page, '.dialog[open]')
  await page.getByRole('button', { name: 'Take the tour again' }).click()
  for (let k = 0; k < 5; k++) {
    await insideWindow(page, '.tour-card')
    if (k < 4) await card.getByRole('button', { name: 'Next' }).click()
  }
  await card.getByRole('button', { name: 'Done' }).click()
  await zoom(app, 1)

  // Narrow window: the card stays inside the window.
  await setContentSize(app, 800, 700)
  await page.getByRole('button', { name: /Maya K\./ }).click()
  await page.getByRole('menuitem', { name: 'About HealthLine' }).click()
  await page.getByRole('button', { name: 'Take the tour again' }).click()
  await insideWindow(page, '.tour-card')
  await settleForScreenshot(app, page)
  await page.screenshot({ path: join(SHOTS, 'release-tour-narrow.png') })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setIgnoreMouseEvents(false))
  await card.getByRole('button', { name: 'Skip tour' }).click()
  await expect(card).toBeHidden()
  expect(errors).toEqual([])
  await app.close()
})

test('first-run tour: dropping a report during the tour ends it, and the profile dialog that opens is usable', async () => {
  const { app, page, errors } = await launch('release-tour-drop', INTRO)
  const card = page.getByRole('dialog', { name: 'Getting around HealthLine' })
  // "Not now" on the welcome step: the app is usable without a profile, and the tour still follows.
  await page.getByRole('dialog', { name: 'Welcome to HealthLine' }).getByRole('button', { name: 'Not now' }).click()
  await expect(card).toBeVisible()
  await dropFiles(page, [join(ROOT, 'samples', 'tune', 't01-qadisha-en-text.pdf')])
  await expect(card).toBeHidden()
  const dlg = page.getByRole('dialog', { name: 'Create a profile first' })
  await expect(dlg).toBeVisible()
  expect(await page.locator('.app').getAttribute('inert')).toBeNull()
  await dlg.getByRole('textbox').first().fill('Test person')
  await expect(dlg.getByRole('textbox').first()).toHaveValue('Test person')
  expect(errors).toEqual([])
  await app.close()
})

test('What\u2019s new: once after an update (data from an older version), never the tour', async () => {
  // First start "on an older version": intro skipped, so no version is recorded; a profile is made.
  const first = await launch('release-whatsnew')
  await openDemo(first.page)
  const dataDir = await first.page.evaluate(async () => (await window.healthline.app.info()).dataDir)
  await first.app.close()

  const { app, page, errors } = await launchAt(dataDir, INTRO)
  await setContentSize(app, 1440, 1000)
  const dlg = page.getByRole('dialog', { name: `What\u2019s new in ${VERSION}` })
  await expect(dlg).toBeVisible()
  await expect(dlg.locator('.whats-new-list li').first()).toBeVisible()
  await expect(page.locator('.tour-card')).toHaveCount(0)
  await settleForScreenshot(app, page)
  await page.screenshot({ path: join(SHOTS, 'release-whatsnew-1440.png') })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setIgnoreMouseEvents(false))
  await dlg.getByRole('button', { name: 'Close' }).click()
  await expect(dlg).toBeHidden()
  await app.close()

  const again = await launchAt(dataDir, INTRO)
  await again.page.locator('table.results tbody tr').first().waitFor()
  await again.page.waitForTimeout(600)
  await expect(again.page.getByRole('dialog')).toHaveCount(0)
  expect([...errors, ...again.errors]).toEqual([])
  await again.app.close()
})

test('updates: header pill, popover, release notes and Restart to update; About shows version, credit and GitHub', async () => {
  const { app, page, errors } = await launch('release-ready', { HEALTHLINE_UPDATE_STANDIN: 'ready' })
  await setContentSize(app, 1440, 1000)
  await openDemo(page)
  const pill = page.getByRole('button', { name: 'Update ready' })
  await expect(pill).toBeVisible()
  // The pill never pushes the header onto a second row (a round button below 1540 px, words from there).
  for (const w of [1440, 1560, 1650, 1920]) {
    await setContentSize(app, w, 1000)
    await expect.poll(() => page.locator('.app-header').evaluate((h) => h.getBoundingClientRect().height), { message: `header at ${w}` }).toBeLessThan(70)
  }
  // A longer profile name is shortened while the button shows, so the header still fits one row at 1440.
  await page.evaluate(async () => {
    const p = await window.healthline.profiles.create({ name: 'Alexandra Montgomery-Haddad', dateOfBirth: '1984-03-12', sex: 'female' })
    await window.healthline.profiles.setActive(p.id)
  })
  await page.reload()
  await expect(pill).toBeVisible()
  await setContentSize(app, 1440, 1000)
  await expect.poll(() => page.locator('.app-header').evaluate((h) => h.getBoundingClientRect().height)).toBeLessThan(70)
  await page.locator('[data-tour="profile"]').click()
  await page.getByRole('menuitemradio', { name: /demo/ }).click()
  await page.locator('table.results tbody tr').first().waitFor()
  await pill.click()
  const pop = page.getByRole('dialog', { name: 'HealthLine 9.9.0 is ready' })
  await expect(pop).toContainText('9.9.0 is ready')
  await expect(pop.locator('li')).toHaveCount(2)
  await settleForScreenshot(app, page)
  await page.screenshot({ path: join(SHOTS, 'release-pill-1440.png') })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setIgnoreMouseEvents(false))
  await page.keyboard.press('Escape')
  await expect(pop).toBeHidden()
  await expect(pill).toBeFocused()

  await pill.click()
  await pop.getByRole('button', { name: 'See what\u2019s new' }).click()
  const notes = page.getByRole('dialog', { name: 'What\u2019s new in 9.9.0' })
  await expect(notes.locator('.whats-new-list li')).toHaveCount(3)
  await notes.getByRole('button', { name: 'Restart to update' }).click()
  expect(await app.evaluate(() => (globalThis as { healthlineRestartRequested?: boolean }).healthlineRestartRequested)).toBe(true)
  await notes.getByRole('button', { name: 'Close' }).click()

  await page.locator('[data-tour="profile"]').click()
  await page.getByRole('menuitem', { name: 'About HealthLine' }).click()
  const about = page.getByRole('dialog', { name: 'About HealthLine' })
  await expect(about).toContainText(`Version ${VERSION}`)
  await expect(about).toContainText('Created by Ali Chehade Farhat')
  await expect(about).toContainText('github.com/alistotleLB/HealthLine')
  await expect(about).toContainText('HealthLine 9.9.0 is ready to install.')
  await expect(about.getByRole('button', { name: 'Restart to update' })).toBeVisible()
  const icon = about.locator('img.about-icon')
  expect(await icon.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true)
  // The GitHub link opens the browser (shell.openExternal), never a page inside HealthLine.
  await app.evaluate(({ shell }) => {
    ;(globalThis as { opened?: string }).opened = ''
    shell.openExternal = (async (u: string) => {
      ;(globalThis as { opened?: string }).opened = u
    }) as typeof shell.openExternal
  })
  await about.getByRole('button', { name: /HealthLine on GitHub/ }).click()
  expect(await app.evaluate(() => (globalThis as { opened?: string }).opened)).toBe('https://github.com/alistotleLB/HealthLine')
  await settleForScreenshot(app, page)
  await page.screenshot({ path: join(SHOTS, 'release-about-1440.png') })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setIgnoreMouseEvents(false))
  await about.getByRole('button', { name: 'Close' }).click()
  // Focus goes back to the profile button that opened the menu.
  await expect(page.locator('[data-tour="profile"]')).toBeFocused()
  expect(errors).toEqual([])
  await app.close()
})

// Its own app: after one Restart to update the app ignores any other, so a check after an earlier press proves nothing.
test('Restart to update with typed results not saved: Keep working restarts nothing, Restart anyway restarts once', async () => {
  const { app, page, errors } = await launch('release-unsaved', { HEALTHLINE_UPDATE_STANDIN: 'ready' })
  await setContentSize(app, 1440, 1000)
  await openDemo(page)
  await app.evaluate(() => {
    const g = globalThis as { restarts?: number }
    g.restarts = 0
    Object.defineProperty(globalThis, 'healthlineRestartRequested', { configurable: true, get: () => g.restarts! > 0, set: () => void g.restarts!++ })
  })
  const restarts = () => app.evaluate(() => (globalThis as { restarts?: number }).restarts)
  await page.evaluate(() => (window.location.hash = '#/manual'))
  const lab = page.getByPlaceholder('Lab name as printed')
  await lab.fill('Qadisha Medical Lab')
  const askToRestart = async () => {
    await page.getByRole('button', { name: 'Update ready' }).click()
    await page.getByRole('dialog', { name: 'HealthLine 9.9.0 is ready' }).getByRole('button', { name: 'Restart to update' }).click()
    const ask = page.getByRole('dialog', { name: 'Restart without saving?' })
    await expect(ask).toBeVisible()
    return ask
  }
  const ask = await askToRestart()
  expect(await restarts()).toBe(0)
  await ask.getByRole('button', { name: 'Keep working' }).click()
  await expect(ask).toBeHidden()
  await expect(lab).toHaveValue('Qadisha Medical Lab')
  await page.waitForTimeout(300)
  expect(await restarts()).toBe(0)
  await page.keyboard.press('Escape')
  await (await askToRestart()).getByRole('button', { name: 'Restart anyway' }).click()
  await expect.poll(restarts).toBe(1)
  expect(errors).toEqual([])
  await app.close()
})

test('updates: a failed check says so and Try again works; Settings shows the same status; portable never updates', async () => {
  const { app, page, errors } = await launch('release-error', { HEALTHLINE_UPDATE_STANDIN: 'error' })
  await setContentSize(app, 1440, 1000)
  await page.evaluate(() => (window.location.hash = '#/settings'))
  const section = page.getByRole('region', { name: 'Updates' })
  await expect(section).toContainText(`HealthLine ${VERSION}`)
  await expect(section).toContainText("Couldn't check for updates")
  await section.getByRole('button', { name: 'Try again' }).focus()
  await page.keyboard.press('Enter')
  await expect(section).toContainText('HealthLine is up to date.')
  // The button stayed in place while checking, so keyboard focus is still on it.
  await expect(section.getByRole('button', { name: 'Check for updates' })).toBeFocused()
  await expect(section).toContainText(/Checked today at \d\d:\d\d\./)
  await expect(section.getByRole('button', { name: 'Check for updates' })).toBeVisible()
  await section.scrollIntoViewIfNeeded()
  await settleForScreenshot(app, page)
  await page.screenshot({ path: join(SHOTS, 'release-settings-1440.png') })
  expect(errors).toEqual([])
  await app.close()

  // The real portable branch: the portable launcher sets PORTABLE_EXECUTABLE_DIR (tests keep their own data folder).
  const portable = await launch('release-portable', { PORTABLE_EXECUTABLE_DIR: join(ROOT, '.test-data') })
  await portable.page.getByRole('button', { name: /no profile yet/i }).click()
  await portable.page.getByRole('menuitem', { name: 'About HealthLine' }).click()
  const about = portable.page.getByRole('dialog', { name: 'About HealthLine' })
  await expect(about).toContainText('This portable version doesn\u2019t update itself.')
  await expect(about.getByRole('button', { name: /Check for updates|Restart to update/ })).toHaveCount(0)
  await about.getByRole('button', { name: 'See what\u2019s new' }).click()
  await expect(portable.page.getByRole('dialog', { name: `What\u2019s new in ${VERSION}` })).toBeVisible()
  expect(portable.errors).toEqual([])
  await portable.app.close()
})

// The REAL electron-updater (not the stand-in) against a feed served on localhost: check, download and ready with
// the release's notes; then a download whose checksum is wrong ends in "Couldn't check", with no unhandled error.
async function serveFeed(installer: Buffer, sha512: string): Promise<{ url: string; close: () => Promise<void> }> {
  const { createServer } = await import('node:http')
  const yml = [
    'version: 99.0.0',
    'files:',
    '  - url: HealthLine-Setup-99.0.0.exe',
    `    sha512: ${sha512}`,
    `    size: ${installer.length}`,
    'path: HealthLine-Setup-99.0.0.exe',
    `sha512: ${sha512}`,
    "releaseDate: '2026-12-13T00:00:00.000Z'",
    'releaseNotes: |',
    '  - Real feed: notes from the release.',
    '  - General performance and stability improvements.',
    ''
  ].join('\n')
  const server = createServer((req, res) => {
    if (req.url?.startsWith('/latest.yml')) {
      res.writeHead(200, { 'Content-Type': 'text/yaml' })
      res.end(yml)
    } else if (req.url?.startsWith('/HealthLine-Setup-99.0.0.exe')) {
      res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': installer.length })
      res.end(installer)
    } else {
      res.writeHead(404)
      res.end()
    }
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()))
  const port = (server.address() as { port: number }).port
  return { url: `http://127.0.0.1:${port}/`, close: () => new Promise((r) => server.close(() => r())) }
}

for (const broken of [false, true]) {
  test(`updates, real electron-updater on a local feed: ${broken ? 'a broken download says so, and nothing crashes' : 'check, download, ready with the release notes'}`, async () => {
    const { createHash } = await import('node:crypto')
    const { mkdirSync, writeFileSync } = await import('node:fs')
    const installer = Buffer.from('not a real installer, test bytes only')
    const sha = createHash('sha512').update(broken ? Buffer.from('other bytes') : installer).digest('base64')
    const feed = await serveFeed(installer, sha)
    const dir = join(ROOT, '.test-data', `update-feed-${process.pid}-${Date.now()}`)
    mkdirSync(dir, { recursive: true })
    const config = join(dir, 'dev-app-update.yml')
    writeFileSync(config, `provider: generic\nurl: ${feed.url}\nupdaterCacheDirName: healthline-test-updater\n`)
    const { app, page, errors } = await launch(`release-real-${broken ? 'broken' : 'ok'}`, {
      HEALTHLINE_UPDATE_DEV_CONFIG: config,
      // electron-updater keeps its download under LOCALAPPDATA: keep it inside the test folder.
      LOCALAPPDATA: dir
    })
    const stderr: string[] = []
    app.process().stderr?.on('data', (d) => stderr.push(String(d)))
    try {
      await page.evaluate(() => (window.location.hash = '#/settings'))
      const section = page.getByRole('region', { name: 'Updates' })
      if (!broken) {
        await expect(section).toContainText('HealthLine 99.0.0 is ready to install.', { timeout: 20_000 })
        await section.getByRole('button', { name: 'See what’s new' }).click()
        const notes = page.getByRole('dialog', { name: 'What’s new in 99.0.0' })
        await expect(notes).toContainText('Real feed: notes from the release.')
        await notes.getByRole('button', { name: 'Close' }).click()
        await expect(page.getByRole('button', { name: 'Update ready' })).toBeVisible()
      } else {
        await expect(section).toContainText("Couldn't check for updates", { timeout: 20_000 })
        await expect(section.getByRole('button', { name: 'Try again' })).toBeEnabled()
        await page.waitForTimeout(500)
        expect(stderr.join('')).not.toMatch(/unhandled/i)
      }
      expect(errors).toEqual([])
    } finally {
      await app.close()
      await feed.close()
    }
  })
}
