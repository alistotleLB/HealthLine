import { expect, test } from '@playwright/test'
import { resolve } from 'node:path'
import { launch, openDemo, setContentSize, settleForScreenshot, type Launched } from './helpers'

// Stage 6 Timeline (direction B "Lanes") through the real UI of the built app, on the demo profile's invented timeline.
// Screenshots go to docs/screenshots/stage6-*.png.
const ROOT = resolve(__dirname, '../..')
const SHOTS = resolve(ROOT, 'docs/screenshots')

let L: Launched
test.beforeEach(async ({}, info) => {
  L = await launch(info.title)
})
test.afterEach(async () => {
  await L.app.close()
})

async function shot(name: string, narrow = true): Promise<void> {
  const { app, page } = L
  const sizes = narrow ? ([[1440, '1440'], [900, 'narrow']] as const) : ([[1440, '1440']] as const)
  for (const [w, suffix] of sizes) {
    await setContentSize(app, w, 1000)
    await page.waitForTimeout(400)
    await settleForScreenshot(app, page)
    await page.screenshot({ path: resolve(SHOTS, `stage6-${name}-${suffix}.png`) })
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setIgnoreMouseEvents(false))
  }
  await setContentSize(app, 1440, 1000)
}

test('Stage 6: the timeline lanes and list move together, and entries can be added and changed', async () => {
  test.setTimeout(180_000)
  const { app, page, errors } = L
  await setContentSize(app, 1440, 1000)
  await openDemo(page)

  await page.getByRole('link', { name: 'Timeline' }).click()
  await expect(page.getByRole('heading', { name: 'Timeline', level: 1 })).toBeVisible()
  const lanes = page.getByRole('group', { name: /Timeline lanes/ })
  await expect(lanes).toBeVisible()
  const rows = page.locator('.tl-table tbody tr')
  await expect(rows.first()).toHaveClass(/is-selected/)
  await expect(rows.first()).toContainText('3 DEC 2026')
  await expect(page.getByRole('heading', { name: 'Entries around 3 Dec 2026' })).toBeVisible()
  // The newest lab report says how many results were outside the range, in words.
  await expect(rows.filter({ hasText: '28 NOV 2026' }).filter({ hasText: 'Lab report' })).toContainText(/\d+ (high|low)/)
  await shot('timeline')

  // Left on the lanes moves to the next older entry; the list follows at once.
  await lanes.focus()
  await page.keyboard.press('ArrowLeft')
  await expect(page.getByRole('heading', { name: 'Entries around 1 Dec 2026' })).toBeVisible()
  await expect(rows.nth(1)).toHaveClass(/is-selected/)

  // Clicking a row moves the yellow cursor to its day.
  await page.locator('.tl-table tbody tr[data-kind="illness"]').filter({ hasText: 'Flu' }).locator('.tl-date').click()
  await expect(page.getByRole('heading', { name: 'Entries around 4 Jan 2026' })).toBeVisible()
  await expect(page.locator('.tl-cursor text')).toHaveText('4 JAN 2026')

  // Filter and search.
  await page.getByLabel('Show kind of entry').selectOption('medicines')
  await expect(rows).toHaveCount(4) // Omeprazole start and stop, vitamin D3 start and dose change
  await page.getByLabel('Search timeline').fill('zzz')
  await expect(page.getByText('Nothing matches “zzz” in medicines and supplements.')).toBeVisible()
  await page.getByRole('button', { name: 'Show everything' }).click()
  await expect(rows.first()).toContainText('3 DEC 2026')

  // Add a symptom.
  await page.getByRole('button', { name: 'Add entry' }).click()
  const add = page.getByRole('dialog', { name: 'Add to your timeline' })
  await add.getByText('Symptom', { exact: true }).click()
  await add.getByLabel('Name').fill('Headache')
  await add.getByRole('button', { name: 'Add symptom' }).click()
  await expect(add).toBeHidden()
  await expect(rows.filter({ hasText: 'Headache' })).toHaveCount(1)

  // Change the vitamin D3 dose from its details.
  await rows.filter({ hasText: 'Vitamin D3' }).filter({ hasText: 'Dose changed' }).getByRole('button', { name: /View details/ }).click()
  await page.getByRole('button', { name: 'Change dose…' }).click()
  const change = page.getByRole('dialog', { name: 'Change the Vitamin D3 dose' })
  await change.getByLabel('New dose').fill('4000 IU')
  await change.getByLabel('How often (optional)').fill('daily')
  await change.getByLabel('From').fill('2026-12-10')
  await change.getByRole('button', { name: 'Change dose' }).click()
  await expect(change).toBeHidden()
  await page.keyboard.press('Escape')
  await expect(rows.filter({ hasText: 'Dose changed: 2000 IU daily → 4000 IU daily' })).toHaveCount(1)
  await shot('timeline-after-changes', false)

  // A weight row opens the weight chart.
  await rows.filter({ hasText: 'Weight' }).first().getByRole('button', { name: /See chart/ }).click()
  await expect(page.getByRole('heading', { name: /Weight/ }).first()).toBeVisible()
  await shot('weight')

  // The vitamin D history chart can show the medicine changes as event lines.
  await page.goto(page.url().replace(/#.*$/, '#/history/vitamin-d'))
  await page.getByLabel('Medicines').check()
  await expect(page.locator('svg text', { hasText: /vitamin d3/i }).first()).toBeVisible()
  await shot('history-events', false)

  expect(errors).toEqual([])
})

test('Stage 6: a new profile gets an empty timeline that says what to do first', async () => {
  const { page, errors } = L
  await page.getByRole('button', { name: /open the demo profile/i }).waitFor()
  await page.getByRole('link', { name: 'Timeline' }).click()
  await expect(page.getByRole('heading', { name: 'Timeline' })).toBeVisible()
  await expect(page.getByText(/Choose or create a profile first|Nothing on your timeline yet/)).toBeVisible()
  expect(errors).toEqual([])
})
