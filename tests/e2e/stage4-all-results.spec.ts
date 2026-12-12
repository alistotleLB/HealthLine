import { expect, test, type Locator } from '@playwright/test'
import { writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { launch, openDemo, setContentSize, settleForScreenshot, type Launched } from './helpers'

// Stage 4: the All results sheet (N-022 direction A) through the real built app, with the demo profile.
// Screenshots go to docs/screenshots/stage4-all-results-*.png.
const SHOTS = resolve(__dirname, '../../docs/screenshots')

let L: Launched
test.beforeEach(async ({}, info) => {
  L = await launch(info.title, { HEALTHLINE_AI_STANDIN: '1' })
})
test.afterEach(async () => {
  await L.app.close()
})

const sheet = (): Locator => L.page.locator('table.ar-sheet')
const row = (name: string): Locator => sheet().locator('tbody tr.ar-row').filter({ has: L.page.locator('.ar-test-name', { hasText: new RegExp(`^${name}$`) }) })

test('All results: sheet, search, categories, keyboard and history', async () => {
  test.setTimeout(120_000)
  const { app, page, errors } = L
  await setContentSize(app, 1440, 1000)
  await openDemo(page)
  await page.getByRole('link', { name: 'All results' }).first().click()
  await expect(page).toHaveURL(/#\/all-results$/)
  await expect(sheet()).toBeVisible()

  // Columns: report dates, newest first, lab name under each.
  const dates = await sheet().locator('thead .ar-col-date').allTextContents()
  expect(dates).toEqual(['28 Nov 2026', '12 May 2026', '20 Nov 2025', '6 Mar 2025', '18 Jun 2024'])
  await expect(sheet().locator('thead .ar-col-lab').first()).not.toBeEmpty()

  // Ferritin: the five demo values in column order, none outside the range, no arrows.
  const ferritin = row('Ferritin')
  await expect(ferritin).toHaveCount(1)
  expect((await ferritin.locator('td .ar-value').allTextContents()).map((s) => s.trim())).toEqual(['38', '61', '84', '112', '126'])
  await expect(ferritin.locator('.ar-arrow')).toHaveCount(0)

  // An out-of-range value carries an arrow and the word, not only red.
  const out = sheet().locator('td.is-out').first()
  await expect(out.locator('.ar-arrow')).toHaveText(/[▲▼]/)
  await expect(out.locator('.sr-only').first()).toHaveText(/High|Low/)

  // A calculated row says so, with the formula as tooltip.
  const calc = sheet().locator('.ar-calc').first()
  await expect(calc).toBeVisible()
  await expect(calc).toHaveText(/calculated/)
  expect(await calc.getAttribute('title')).toBeTruthy()

  // Category headings and chips; every chip's category has rows.
  const chips = page.getByRole('group', { name: 'Show category' }).getByRole('button')
  expect(await chips.count()).toBeGreaterThan(2)
  await expect(chips.first()).toHaveAttribute('aria-pressed', 'true')

  await settleForScreenshot(app, page)
  await ferritin.click()
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  await page.waitForTimeout(200)
  await page.screenshot({ path: resolve(SHOTS, 'stage4-all-results-1440.png') })

  await setContentSize(app, 800, 1000)
  await page.waitForTimeout(400)
  await page.screenshot({ path: resolve(SHOTS, 'stage4-all-results-narrow.png') })
  // The page itself never scrolls sideways; the sheet scrolls inside its box.
  const wide = await page.evaluate(() =>
    [...document.querySelectorAll('body *')]
      .filter((e) => e.getBoundingClientRect().right > document.documentElement.clientWidth + 1)
      .filter((e) => !e.closest('.ar-scroll'))
      .slice(0, 5)
      .map((e) => `${e.tagName}.${e.className} ${Math.round(e.getBoundingClientRect().right)}`)
  )
  expect(wide).toEqual([])
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1)).toBe(true)
  expect(await page.locator('.ar-scroll').evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true)

  await setContentSize(app, 1440, 1000)
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(2))
  await page.waitForTimeout(500)
  const png = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString('base64'))
  writeFileSync(resolve(SHOTS, 'stage4-all-results-zoom200.png'), Buffer.from(png, 'base64'))
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1)).toBe(true)
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(1))
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setIgnoreMouseEvents(false))
  await page.waitForTimeout(300)

  // Search filters rows live; no match says so.
  const search = page.getByRole('searchbox', { name: 'Search tests' })
  await search.fill('ferr')
  await expect(sheet().locator('tbody tr.ar-row')).toHaveCount(1)
  await expect(row('Ferritin')).toHaveCount(1)
  await search.fill('zzzz')
  await expect(page.getByText('No tests match “zzzz”.')).toBeVisible()
  await page.getByRole('button', { name: 'Show all tests' }).click()
  await expect(search).toHaveValue('')

  // A category chip hides the other categories.
  const second = chips.nth(1)
  const cat = (await second.textContent())!.trim()
  await second.click()
  await expect(second).toHaveAttribute('aria-pressed', 'true')
  expect(await sheet().locator('tbody tr.ar-cat').allTextContents()).toEqual([cat])
  await chips.first().click()

  // Keyboard: Up/Down moves the yellow selection, Enter opens that row's history.
  await row('Ferritin').click()
  await expect(row('Ferritin')).toHaveAttribute('aria-selected', 'true')
  await expect(row('Ferritin')).toBeFocused()
  const keys = await sheet().locator('tbody tr.ar-row').evaluateAll((els) => els.map((e) => e.getAttribute('data-key')))
  const i = keys.indexOf('ferritin')
  await page.keyboard.press('ArrowDown')
  const below = sheet().locator(`tbody tr.ar-row[data-key="${keys[i + 1]}"]`)
  await expect(below).toHaveAttribute('aria-selected', 'true')
  await expect(below).toBeFocused()
  await page.keyboard.press('ArrowUp')
  await expect(row('Ferritin')).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/#\/history\/ferritin$/)

  // Double-click opens history too.
  await page.goBack()
  await expect(sheet()).toBeVisible()
  await row('Ferritin').dblclick()
  await expect(page).toHaveURL(/#\/history\/ferritin$/)

  expect(errors).toEqual([])
})

test('All results: no reports yet asks to import first', async () => {
  const { page, errors } = L
  await page.evaluate(async () => {
    const p = await window.healthline.profiles.create({ name: 'Test Person', dateOfBirth: '1990-01-01', sex: 'female' })
    await window.healthline.profiles.setActive(p.id)
  })
  await page.goto(page.url().replace(/#.*$/, '') + '#/all-results')
  await page.reload()
  await expect(page.getByText(/Import your lab reports first/)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Import reports' }).last()).toBeVisible()
  await expect(page.locator('table.ar-sheet')).toHaveCount(0)
  expect(errors).toEqual([])
})
