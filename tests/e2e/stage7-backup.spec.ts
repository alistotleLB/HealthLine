import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { existsSync, mkdirSync, readdirSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { behindEnv, launch, openDemo, setContentSize, settleForScreenshot, type Launched } from './helpers'

// Stage 7 part 1: backup and restore through the real Settings screen of the built app. Native dialogs are answered
// by the test (their functions are replaced in the main process, as in the visit report spec). The restore restarts
// HealthLine; HEALTHLINE_TEST_NO_RELAUNCH=1 makes it exit instead, and the test opens it again on the same data folder.
const ROOT = resolve(__dirname, '../..')

async function answerSaveDialog(app: ElectronApplication, path: string): Promise<void> {
  await app.evaluate(({ dialog }, p) => {
    dialog.showSaveDialog = (async () => ({ canceled: false, filePath: p })) as typeof dialog.showSaveDialog
  }, path)
}

async function answerOpenDialog(app: ElectronApplication, path: string): Promise<void> {
  await app.evaluate(({ dialog }, p) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [p] })) as typeof dialog.showOpenDialog
  }, path)
}

/** What must survive a restore: profiles, the demo's documents and the bytes of each original, and Latest. */
async function snapshot(page: Page): Promise<{ profiles: string[]; documents: string[]; latestRows: string[] }> {
  return page.evaluate(async () => {
    const hl = window.healthline
    const profiles = await hl.profiles.list()
    const demo = profiles.find((p) => p.isDemo)!
    const docs = await hl.documents.list(demo.id)
    const documents: string[] = []
    for (const d of docs.documents) {
      const o = await hl.documents.original(d.id)
      const hash = await crypto.subtle.digest('SHA-256', o.bytes)
      documents.push(`${d.title}:${[...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('')}`)
    }
    const latest = await hl.home.latest(demo.id)
    const rows = latest.kind === 'report' ? latest.view.rows.map((r) => JSON.stringify(r)) : []
    return { profiles: profiles.map((p) => p.name).sort(), documents: documents.sort(), latestRows: rows }
  })
}

test('Stage 7: back up from Settings, restore it over changed data, and automatic backups', async () => {
  test.setTimeout(180_000)
  const L: Launched = await launch('stage7-backup', { HEALTHLINE_TEST_NO_RELAUNCH: '1', HEALTHLINE_AI_STANDIN: '1' })
  const { app, page, errors } = L
  const dataDir = await page.evaluate(async () => (await window.healthline.app.info()).dataDir)
  const outDir = join(ROOT, '.test-data', `backup-out-${process.pid}-${Date.now()}`)
  mkdirSync(outDir, { recursive: true })
  await setContentSize(app, 1440, 1000)
  await openDemo(page)
  const before = await snapshot(page)
  expect(before.documents.length).toBeGreaterThan(0)

  // Back up now: one visible click; the save dialog answers with a path.
  await page.evaluate(() => (window.location.hash = '#/settings'))
  await expect(page.getByRole('heading', { name: 'Backup' })).toBeVisible()
  await expect(page.getByText('Your AI key is not included', { exact: false }).first()).toBeVisible()
  const target = join(outDir, 'HealthLine backup test.hlbackup')
  await answerSaveDialog(app, target)
  await page.getByRole('button', { name: 'Back up now' }).click()
  await expect(page.getByText('Backup saved and checked.')).toBeVisible({ timeout: 60_000 })
  await expect(page.locator('.backup-result')).toContainText('HealthLine backup test.hlbackup')
  expect(existsSync(target)).toBe(true)
  expect(existsSync(`${target}.part`)).toBe(false)
  // Screenshots of Settings > Backup after a backup (docs/screenshots/stage7-backup-*.png).
  for (const [w, suffix] of [[1440, '1440'], [900, 'narrow']] as const) {
    await setContentSize(app, w, 1000)
    await page.locator('.backup-frequency').scrollIntoViewIfNeeded()
    await settleForScreenshot(app, page)
    await page.screenshot({ path: join(ROOT, 'docs/screenshots', `stage7-backup-${suffix}.png`) })
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setIgnoreMouseEvents(false))
  }
  await setContentSize(app, 1440, 1000)

  // Change the data after the backup: a new profile the restore must take away.
  await page.evaluate(async () => {
    await window.healthline.profiles.create({ name: 'Added after the backup', dateOfBirth: '1990-05-05', sex: 'female' })
  })

  // Automatic backups: choose a folder, turn on every day; the first one is saved straight away.
  const autoDir = join(outDir, 'auto')
  mkdirSync(autoDir)
  await answerOpenDialog(app, autoDir)
  await page.getByRole('button', { name: 'Change folder…' }).click()
  await expect(page.locator('.backup-folder')).toContainText(autoDir)
  // The choice shows once it is saved, so it is waited for (check() looks at once).
  await page.getByRole('radio', { name: 'Every day' }).click()
  await expect(page.getByRole('radio', { name: 'Every day' })).toBeChecked()
  await expect(page.locator('.backup-auto-status')).toContainText(/Last automatic backup: \d+ \w+ \d{4}, \d\d:\d\d\./, { timeout: 60_000 })
  expect(readdirSync(autoDir).filter((n) => /^HealthLine automatic backup .*\.hlbackup$/.test(n))).toHaveLength(1)

  // Restore: the app's own dialog shows what the backup holds and warns before replacing anything.
  await answerOpenDialog(app, target)
  await page.getByRole('button', { name: 'Restore from a backup…' }).click()
  const dlg = page.getByRole('alertdialog', { name: 'Restore this backup?' })
  await expect(dlg).toBeVisible({ timeout: 60_000 })
  await expect(dlg).toContainText('This replaces everything now in HealthLine')
  await expect(dlg).toContainText('Made on')
  await expect(dlg).not.toContainText('Added after the backup')
  const closed = new Promise<void>((done) => app.process().once('exit', () => done()))
  await dlg.getByRole('button', { name: 'Replace and restore' }).click()
  await expect(dlg).toContainText('HealthLine is restarting', { timeout: 60_000 })
  expect(errors).toEqual([])
  await closed

  // The safety copy of the data as it was just before the restore, next to the data folder.
  const safety = join(dirname(dataDir), `${basename(dataDir)} safety backups`)
  expect(readdirSync(safety).filter((n) => /^Before restore .*\.hlbackup$/.test(n))).toHaveLength(1)

  // Start again on the same data folder: the data is exactly as backed up.
  const env = { ...process.env, ...behindEnv(), HEALTHLINE_DATA_DIR: dataDir, HEALTHLINE_AI_STANDIN: '1', HEALTHLINE_SKIP_INTRO: '1' } as Record<string, string>
  delete env.ELECTRON_RENDERER_URL
  delete env.ELECTRON_RUN_AS_NODE
  const again = await electron.launch({ args: [join(ROOT, process.env.HEALTHLINE_APP_OUT ?? 'out', 'main/index.js')], cwd: ROOT, env })
  try {
    const page2 = await again.firstWindow()
    await page2.waitForLoadState('domcontentloaded')
    const after = await snapshot(page2)
    expect(after).toEqual(before)
    expect(existsSync(join(dataDir, 'restore-incoming'))).toBe(false)
    expect(existsSync(join(dataDir, 'restore-previous'))).toBe(false)
    // The automatic backup settings came back from the backup too (they were off when it was made).
    await page2.evaluate(() => (window.location.hash = '#/settings'))
    await expect(page2.getByRole('radio', { name: 'Off', exact: true })).toBeChecked()
  } finally {
    await again.close()
  }
})

test('Stage 7: something saved while the safety copy is being made stops the restore, and pressing again works', async () => {
  test.setTimeout(120_000)
  const { app, page, errors } = await launch('stage7-late-write', { HEALTHLINE_TEST_NO_RELAUNCH: '1', HEALTHLINE_AI_STANDIN: '1' })
  const outDir = join(ROOT, '.test-data', `backup-late-${process.pid}-${Date.now()}`)
  mkdirSync(outDir, { recursive: true })
  await setContentSize(app, 1440, 1000)
  await openDemo(page)
  await page.evaluate(() => (window.location.hash = '#/settings'))
  const target = join(outDir, 'late.hlbackup')
  await answerSaveDialog(app, target)
  await page.getByRole('button', { name: 'Back up now' }).click()
  await expect(page.getByText('Backup saved and checked.')).toBeVisible({ timeout: 60_000 })

  // Just before the copy is written, the screen saves a new profile. The main process is held for a moment so the
  // request is already waiting, and is handled at the copy's first pause.
  await app.evaluate(({ BrowserWindow }) => {
    const fs = process.getBuiltinModule('node:fs')
    const real = fs.mkdirSync
    fs.mkdirSync = ((path: string, o?: object) => {
      const made = real(path, o)
      if (String(path).includes('safety backups')) {
        fs.mkdirSync = real
        void BrowserWindow.getAllWindows()[0].webContents.executeJavaScript("void window.healthline.profiles.create({ name: 'Saved meanwhile', dateOfBirth: '1990-05-05', sex: 'female' })")
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1500)
      }
      return made
    }) as typeof fs.mkdirSync
  })
  await answerOpenDialog(app, target)
  await page.getByRole('button', { name: 'Restore from a backup…' }).click()
  const dlg = page.getByRole('alertdialog', { name: 'Restore this backup?' })
  await dlg.getByRole('button', { name: 'Replace and restore' }).click({ timeout: 60_000 })
  await expect(page.getByText('Nothing was changed. HealthLine saved something new while it was making the safety copy. Choose Restore again.')).toBeVisible({ timeout: 60_000 })
  await expect(dlg).toBeHidden()
  expect(await page.evaluate(async () => (await window.healthline.profiles.list()).map((p) => p.name))).toContain('Saved meanwhile')

  // Choosing Restore again, as the message says, makes a new copy and restores.
  const closed = new Promise<void>((done) => app.process().once('exit', () => done()))
  await page.getByRole('button', { name: 'Restore from a backup…' }).click()
  await dlg.getByRole('button', { name: 'Replace and restore' }).click({ timeout: 60_000 })
  await expect(dlg).toContainText('HealthLine is restarting', { timeout: 60_000 })
  expect(errors).toEqual([])
  await closed
})
