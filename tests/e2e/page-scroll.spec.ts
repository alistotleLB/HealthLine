import { expect, test, type Locator, type Page } from '@playwright/test'
import { resolve } from 'node:path'
import { dropFiles, launch, setContentSize, settleForScreenshot, type Launched } from './helpers'

// Multi-page reports read like a word processor: every page in one scrolling column, the counter following the
// scroll, the arrows jumping between pages. Checked on Review and on the Documents library's full view, with the
// two-page synthetic reports t02 and h06. Screenshots go to docs/screenshots/page-scroll-*.png.
const ROOT = resolve(__dirname, '../..')
const T02 = resolve(ROOT, 'samples/tune/t02-hillside-en-cumulative.pdf')
const H06 = resolve(ROOT, 'samples/holdout/h06-pins-fr-text-critical.pdf')
const SHOTS = resolve(ROOT, 'docs/screenshots')

let L: Launched
test.beforeEach(async ({}, info) => {
  L = await launch(info.title, { HEALTHLINE_AI_STANDIN: '1' })
})
test.afterEach(async () => {
  await L.app.close()
})

async function shot(name: string): Promise<void> {
  const { app, page } = L
  await settleForScreenshot(app, page)
  await page.screenshot({ path: resolve(SHOTS, `page-scroll-${name}.png`) })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setIgnoreMouseEvents(false))
}

async function createProfile(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const p = await window.healthline.profiles.create({ name: 'Rami Haddad', dateOfBirth: '1984-03-12', sex: 'male' })
    await window.healthline.profiles.setActive(p.id)
  })
  await page.reload()
  await page.waitForLoadState('domcontentloaded')
}

/** Both pages are in the column and drawn once scrolled to; the counter and arrows follow. */
async function readsAllPages(viewer: Locator): Promise<void> {
  const scroller = viewer.locator('.source-scroll')
  const count = viewer.locator('.source-bar .source-count').first()
  await expect(viewer.locator('.source-page')).toHaveCount(2)
  await expect(viewer.locator('.source-page').first().locator('canvas')).toBeVisible({ timeout: 30_000 })
  await scroller.evaluate((el) => el.scrollTo({ top: el.scrollHeight }))
  await expect(count).toHaveText('Page 2 of 2')
  await expect(viewer.locator('.source-page').nth(1).locator('canvas')).toBeVisible()
  await expect(viewer.getByRole('img', { name: /, page 2 of 2$/ })).toBeVisible()
  await viewer.getByRole('button', { name: 'Previous page' }).click()
  await expect(count).toHaveText('Page 1 of 2')
  expect(await scroller.evaluate((el) => el.scrollTop)).toBeLessThan(20)
  await viewer.getByRole('button', { name: 'Next page' }).click()
  await expect(count).toHaveText('Page 2 of 2')
  // Zooming keeps the reader on the same page.
  await viewer.getByRole('button', { name: 'Zoom in' }).click()
  await expect(viewer.locator('.source-bar .source-count').nth(1)).toHaveText('125%')
  await expect(count).toHaveText('Page 2 of 2')
  await viewer.getByRole('button', { name: 'Fit width' }).click()
  await expect(count).toHaveText('Page 2 of 2')
}

test('Multi-page reports scroll through every page on Review and in Documents', async () => {
  test.setTimeout(180_000)
  const { app, page, errors } = L
  await setContentSize(app, 1440, 1000)
  await createProfile(page)

  // Review: the outlined row's page is in view; the whole report scrolls.
  await dropFiles(page, [T02])
  const finished = page.getByRole('dialog', { name: 'Import finished' })
  await expect(finished).toBeVisible({ timeout: 90_000 })
  await finished.getByRole('button', { name: 'Review t02-hillside-en-cumulative.pdf' }).click()
  const review = page.locator('.review-source')
  await expect(review.locator('.source-outline')).toBeVisible({ timeout: 30_000 })
  await shot('review-1440')
  await readsAllPages(review)
  await shot('review-page2-1440')
  // The page numbers jump too, and a row printed on page 2 scrolls its outline into view.
  await page.locator('.review-source .page-chip').first().click()
  await expect(review.locator('.source-bar .source-count').first()).toHaveText('Page 1 of 2')
  await page.locator('table.review-table tbody tr', { hasText: 'Total cholesterol' }).first().locator('[data-field="test"]').click()
  await expect(review.locator('.source-bar .source-count').first()).toHaveText('Page 2 of 2')
  await expect(review.locator('.source-page').nth(1).locator('.source-outline')).toBeInViewport()
  // Where one page ends and the next begins.
  await review.locator('.source-scroll').evaluate((el) => {
    const second = el.querySelectorAll<HTMLElement>('.source-page')[1]
    el.scrollTo({ top: second.offsetTop - el.clientHeight / 2 })
  })
  await shot('review-between-pages-1440')
  await setContentSize(app, 900, 1000)
  await page.waitForTimeout(400)
  await shot('review-narrow')
  await setContentSize(app, 1440, 1000)

  // Documents: a two-page report added as a document reads the same way, in the drawer and the full view.
  await page.getByRole('link', { name: 'Documents' }).click()
  await expect(page.getByRole('heading', { name: 'Documents', level: 1 })).toBeVisible()
  await dropFiles(page, [H06])
  const add = page.getByRole('dialog', { name: 'Add a document' })
  await expect(add.getByLabel('Title')).toHaveValue(/h06/i, { timeout: 15_000 })
  await add.getByLabel('Kind').selectOption('visit_note')
  await add.getByLabel('Date on the document').fill('2026-11-18')
  await add.getByRole('button', { name: 'Add document' }).click()
  await expect(add).toBeHidden()
  const drawer = page.getByRole('complementary', { name: /^Document: / })
  await expect(drawer.locator('.source-compact .source-count')).toHaveText('Page 1 of 2')
  await expect(drawer.locator('.source-page').first().locator('canvas')).toBeVisible({ timeout: 30_000 })
  await drawer.locator('.source-scroll').evaluate((el) => el.scrollTo({ top: el.scrollHeight }))
  await expect(drawer.locator('.source-compact .source-count')).toHaveText('Page 2 of 2')
  await shot('documents-drawer-1440')
  await drawer.getByRole('button', { name: 'Open original' }).click()
  const full = page.getByRole('dialog').filter({ has: page.locator('.source-dialog') })
  await expect(full).toBeVisible()
  await shot('documents-full-1440')
  await readsAllPages(full)

  expect(errors).toEqual([])
})
