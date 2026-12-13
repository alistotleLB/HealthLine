// Audit 2026-12-13: the main window is sandboxed and its preload still works (A24); the release renderer build
// carries no development fixture (A22); data saved by a newer HealthLine is refused in the app's own window and
// left untouched (A23).
import { expect, test } from '@playwright/test'
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { launch, launchAt } from './helpers'

const ROOT = resolve(__dirname, '../..')
const OUT = join(ROOT, process.env.HEALTHLINE_APP_OUT ?? 'out')

test('the main window is sandboxed and its preload still reaches the data', async () => {
  const L = await launch('hardening-sandbox')
  try {
    const prefs = await L.app.evaluate(({ BrowserWindow }) => {
      const wc = BrowserWindow.getAllWindows()[0].webContents as unknown as { getLastWebPreferences(): Record<string, unknown> | null }
      const p = wc.getLastWebPreferences()
      return { sandbox: p?.sandbox, contextIsolation: p?.contextIsolation, nodeIntegration: p?.nodeIntegration }
    })
    expect(prefs).toEqual({ sandbox: true, contextIsolation: true, nodeIntegration: false })
    const seen = await L.page.evaluate(async () => {
      const info = await window.healthline.app.info()
      return { name: info.name, hasRequire: typeof (window as unknown as { require?: unknown }).require !== 'undefined' }
    })
    expect(seen).toEqual({ name: 'HealthLine', hasRequire: false })
    await expect(L.page.locator('main').getByRole('button', { name: /Import reports/i })).toBeVisible()
    expect(L.errors).toEqual([])
  } finally {
    await L.app.close()
  }
})

test('the release renderer build has no development fixture', () => {
  const assets = join(OUT, 'renderer', 'assets')
  const js = readdirSync(assets).filter((f) => f.endsWith('.js'))
  expect(js.length).toBeGreaterThan(0)
  for (const f of js) {
    const text = readFileSync(join(assets, f), 'utf8')
    expect(text, f).not.toContain('createDevFixtureApi')
    expect(text, f).not.toContain('QML-25-118204') // the fixture's invented accession number
  }
})

test('data saved by a newer HealthLine is refused in the app window and left untouched', async () => {
  const first = await launch('hardening-newer')
  const dataDir = (await first.page.evaluate(() => window.healthline.app.info())).dataDir
  await first.app.close()
  const dbPath = join(dataDir, 'healthline.db')
  const db = new DatabaseSync(dbPath)
  const latest = (db.prepare('SELECT MAX(version) AS v FROM schema_version').get() as { v: number }).v
  db.prepare('INSERT INTO schema_version (version, name, applied_at) VALUES (?, ?, ?)').run(latest + 1, 'from a newer HealthLine', '2027-01-01T00:00:00.000Z')
  db.exec('PRAGMA wal_checkpoint(TRUNCATE)')
  db.close()
  const hash = () => createHash('sha256').update(readFileSync(dbPath)).digest('hex')
  const before = hash()

  const again = await launchAt(dataDir)
  try {
    await expect(again.page.getByRole('heading', { level: 1 })).toHaveText('Update HealthLine to open your data')
    await expect(again.page.getByText('This data was saved by a newer HealthLine. Update HealthLine to open it.')).toBeVisible()
  } finally {
    await again.app.close()
  }
  expect(hash()).toBe(before)
})
