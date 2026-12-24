import { expect, test } from '@playwright/test'
import { writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { launch, openDemo, setContentSize, settleForScreenshot, type Launched } from './helpers'

// Stage 6 part 3: search across everything through the real UI of the built app, on the demo profile.
// The header box (wide windows) or button, Ctrl+F, the list filling in while typing, and each kind of hit opening
// where it lives. Screenshots go to docs/screenshots/stage6-search-*.png.
const ROOT = resolve(__dirname, '../..')
const SHOTS = resolve(ROOT, 'docs/screenshots')

let L: Launched
test.beforeEach(async ({}, info) => {
  L = await launch(info.title)
})
test.afterEach(async () => {
  await L.app.close()
})

async function shot(name: string, sizes: [number, string][] = [[1440, '1440'], [900, 'narrow']]): Promise<void> {
  const { app, page } = L
  for (const [w, suffix] of sizes) {
    await setContentSize(app, w, 1000)
    await page.waitForTimeout(400)
    await settleForScreenshot(app, page)
    await page.screenshot({ path: resolve(SHOTS, `stage6-search-${name}-${suffix}.png`) })
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setIgnoreMouseEvents(false))
  }
  await setContentSize(app, 1440, 1000)
}

test('Stage 6: search across everything finds results, timeline entries and documents and opens each', async () => {
  test.setTimeout(180_000)
  const { app, page, errors } = L
  await setContentSize(app, 1700, 1000)
  await openDemo(page)

  // Wide window: a box in the header. Typing opens the Search page, which carries on with the same words.
  const headerBox = page.getByRole('searchbox', { name: 'Search everything' })
  await expect(headerBox).toBeVisible()
  // The header stays one row with the box in it.
  expect(await page.locator('.app-header').evaluate((el) => el.getBoundingClientRect().height)).toBeLessThan(70)
  await shot('header', [[1700, 'wide']])
  await setContentSize(app, 1700, 1000)
  await headerBox.click()
  await page.keyboard.type('vitamin d')
  await expect(page.getByRole('heading', { name: 'Search', level: 1 })).toBeVisible()
  const box = page.locator('#search-page-input')
  await expect(box).toHaveValue('vitamin d')
  await expect(box).toBeFocused()
  await expect(page.getByRole('status').filter({ hasText: 'Found' })).toHaveText(/Found 6: 1 in lab results, 3 on the timeline, 2 in documents\./)
  const results = page.getByRole('region', { name: /^Lab results/ })
  const timeline = page.getByRole('region', { name: /^Timeline/ })
  const documents = page.getByRole('region', { name: /^Documents/ })
  await expect(results).toContainText('Vitamin D, 25-OH')
  await expect(results).toContainText('▼ Low')
  await expect(timeline).toContainText('Vitamin D3')
  await expect(documents).toContainText('Vitamin D3 2000 IU')
  await expect(page.locator('.sr-body mark').first()).toBeVisible()
  await shot('vitamin', [[1440, '1440'], [900, 'narrow'], [1700, 'wide']])
  // At 1440 the header has no room for a box: a magnifier button stands in its place and the header stays one row.
  await page.getByRole('link', { name: 'Latest', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Search everything' })).toBeVisible()
  expect(await page.locator('.app-header').evaluate((el) => el.getBoundingClientRect().height)).toBeLessThan(70)
  await page.goBack()
  await expect(results).toContainText('Vitamin D, 25-OH')

  // Arrow down from the box reaches the first row; Enter opens the test's history. Back returns to the same list.
  await box.press('ArrowDown')
  await expect(page.locator('.sr-row').first()).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/#\/history\/vitamin-d$/)
  // 1.3.0: Alt+Left is Back, as the checklist promised (it did nothing before).
  await page.keyboard.press('Alt+ArrowLeft')
  await expect(page).toHaveURL(/#\/search/)
  await expect(page.locator('#search-page-input')).toHaveValue('vitamin d')
  await expect(results).toContainText('Vitamin D, 25-OH')

  // A dose found on the timeline opens that row of the Timeline, selected.
  await setContentSize(app, 1440, 1000)
  await page.locator('#search-page-input').fill('2000 IU')
  const dose = page.locator('.sr-row', { hasText: 'Dose changed' })
  await expect(dose).toBeVisible()
  await expect(dose.locator('mark', { hasText: '2000' })).toHaveCount(1)
  await dose.click()
  await expect(page.getByRole('heading', { name: 'Timeline', level: 1 })).toBeVisible()
  const sel = page.locator('tr.is-selected')
  await expect(sel).toContainText('Vitamin D3')
  await expect(sel).toContainText('1000 IU daily → 2000 IU daily')
  await expect(sel).toBeFocused()

  // Ctrl+F from any screen opens Search with the box ready; a word inside a document opens that document.
  await page.keyboard.press('Control+f')
  await expect(page.locator('#search-page-input')).toBeFocused()
  await page.keyboard.type('gallbladder')
  const doc = page.locator('.sr-row', { hasText: 'Abdominal ultrasound' })
  await expect(doc).toContainText('Page 1:')
  await expect(doc.locator('mark')).toHaveText('Gallbladder')
  await doc.click()
  await expect(page.getByRole('complementary', { name: 'Document: Abdominal ultrasound' })).toBeVisible()

  // A year lists that year's lab reports (not every test on them); a report opens with its page.
  await page.getByRole('button', { name: 'Search everything' }).click()
  await page.locator('#search-page-input').fill('2025')
  await expect(results.locator('.sr-row')).toHaveCount(2)
  await expect(results.locator('.sr-kind')).toHaveText(['Lab report', 'Lab report'])
  await shot('year', [[1440, '1440']])
  await results.locator('.sr-row').first().click()
  await expect(page).toHaveURL(/#\/review\//)
  // The address changes some milliseconds before the screen does, and Search needs as long to open: faster than any
  // person presses, so both are waited for.
  await expect(page.locator('#search-page-input')).toHaveCount(0)

  // The whole of a measurement kind opens its chart.
  await page.keyboard.press('Control+f')
  await expect(page.locator('#search-page-input')).toBeFocused()
  await page.keyboard.type('weight')
  const weight = page.locator('.sr-row', { hasText: '8 measurements' })
  await weight.click()
  await expect(page).toHaveURL(/#\/measurement\/weight$/)
  await expect(page.locator('#search-page-input')).toHaveCount(0)

  // Nothing found says so and offers to clear; Escape clears; the empty page says what search covers.
  await page.keyboard.press('Control+f')
  await expect(page.locator('#search-page-input')).toBeFocused()
  await page.keyboard.type('zzzz')
  await expect(page.getByText('Nothing matches “zzzz”. Every word must appear', { exact: false })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('#search-page-input')).toHaveValue('')
  await expect(page.getByRole('heading', { name: /^Search all of .*’s records$/ })).toBeVisible()
  await shot('empty', [[1440, '1440']])

  // 200% zoom: nothing runs off the side.
  await page.locator('#search-page-input').fill('LDL')
  await expect(results).toContainText('LDL cholesterol')
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(2))
  await page.waitForTimeout(500)
  const png = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString('base64'))
  writeFileSync(resolve(SHOTS, 'stage6-search-ldl-zoom200.png'), Buffer.from(png, 'base64'))
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1)).toBe(true)
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(1))

  expect(errors).toEqual([])
})
