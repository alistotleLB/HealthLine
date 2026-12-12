import { expect, test, type Locator } from '@playwright/test'
import { writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { launch, openDemo, setContentSize, settleForScreenshot, type Launched } from './helpers'

// Stage 4: Compare two reports (N-022, direction C) through the real UI of the built app, on the demo profile.
// Screenshots go to docs/screenshots/stage4-compare-*.png.
const ROOT = resolve(__dirname, '../..')
const SHOTS = resolve(ROOT, 'docs/screenshots')

let L: Launched
test.beforeEach(async ({}, info) => {
  L = await launch(info.title, { HEALTHLINE_AI_STANDIN: '1' })
})
test.afterEach(async () => {
  await L.app.close()
})

const row = (name: string | RegExp): Locator => L.page.locator('tr.cmp-row').filter({ has: L.page.locator('th.c-test', { hasText: name }) })
const leftDate = (): Locator => L.page.locator('.cmp-panel-head.side-left .cmp-date')
const rightDate = (): Locator => L.page.locator('.cmp-panel-head.side-right .cmp-date')

async function noSidewaysOverflow(): Promise<void> {
  const o = await L.page.locator('.cmp-scroll').evaluate((el) => ({
    sw: el.scrollWidth,
    cw: el.clientWidth,
    doc: document.documentElement.scrollWidth,
    win: window.innerWidth
  }))
  expect(o.sw, 'compare table fits without scrolling sideways').toBeLessThanOrEqual(o.cw + 1)
  expect(o.doc, 'page fits the window').toBeLessThanOrEqual(o.win + 1)
}

test('Stage 4: compare two reports side by side', async () => {
  test.setTimeout(120_000)
  const { app, page, errors } = L
  await setContentSize(app, 1440, 1000)
  await openDemo(page)

  // Entry point on Latest: next to the previous report's date.
  const link = page.getByRole('link', { name: 'Compare with 12 May 2026' })
  await expect(link).toBeVisible()
  await link.click()
  await expect(page.getByRole('heading', { name: 'Compare two reports' })).toBeVisible()
  expect(page.url()).toMatch(/#\/compare\//)

  // Default pair: the previous report on the left, the latest on the right.
  await expect(leftDate()).toHaveText('12 May 2026')
  await expect(rightDate()).toHaveText('28 Nov 2026')
  await expect(page.getByLabel('Report on the left')).toHaveValue(/.+/)
  await expect(page.locator('.cmp-counts')).toContainText('tests on both reports')

  // Ferritin 61 -> 38: aligned on one line, change in the gutter, beyond usual variation.
  const ferritin = row('Ferritin')
  await expect(ferritin.locator('td.side-left.c-result')).toContainText('61')
  await expect(ferritin.locator('td.side-right.c-result')).toContainText('38')
  await expect(ferritin.locator('td.gutter')).toContainText('−23')
  await expect(ferritin.locator('td.gutter')).toContainText('%')
  await expect(ferritin.locator('td.gutter')).toContainText('Beyond usual variation')
  const [l, r] = await Promise.all([ferritin.locator('td.side-left.c-result').boundingBox(), ferritin.locator('td.side-right.c-result').boundingBox()])
  expect(Math.abs(l!.y - r!.y)).toBeLessThan(1)
  // A worse change (toward the lower edge) has the filled arrow.
  await expect(ferritin.locator('.change-arrow')).toHaveText('▼')
  await expect(ferritin.locator('.cmp-change')).toHaveAttribute('data-quality', 'worse')

  // Screenshots: 1440, narrow, 200% zoom.
  await ferritin.click()
  await expect(ferritin).toHaveAttribute('aria-selected', 'true')
  await settleForScreenshot(app, page)
  await page.evaluate(() => {
    ;(document.activeElement as HTMLElement | null)?.blur()
    document.querySelector('.app-main')?.scrollIntoView()
    window.scrollTo(0, 0)
  })
  await page.mouse.move(2, 2)
  await page.waitForTimeout(150)
  await page.screenshot({ path: resolve(SHOTS, 'stage4-compare-1440.png') })
  await noSidewaysOverflow()
  await setContentSize(app, 800, 1000)
  await page.waitForTimeout(400)
  await ferritin.evaluate((el) => el.scrollIntoView({ block: 'center' }))
  await page.screenshot({ path: resolve(SHOTS, 'stage4-compare-narrow.png') })
  await noSidewaysOverflow()
  await setContentSize(app, 1440, 1000)
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(2))
  await page.waitForTimeout(500)
  await ferritin.evaluate((el) => el.scrollIntoView({ block: 'center' }))
  await page.waitForTimeout(150)
  const png = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString('base64'))
  writeFileSync(resolve(SHOTS, 'stage4-compare-zoom200.png'), Buffer.from(png, 'base64'))
  await noSidewaysOverflow()
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(1))
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setIgnoreMouseEvents(false))
  await page.waitForTimeout(200)

  // Swap: the later report moves to the left; the change still reads earlier -> later.
  await page.getByRole('button', { name: 'Swap the two reports' }).click()
  await expect(leftDate()).toHaveText('28 Nov 2026')
  await expect(rightDate()).toHaveText('12 May 2026')
  await expect(row('Ferritin').locator('td.side-left.c-result')).toContainText('38')
  await expect(row('Ferritin').locator('td.gutter')).toContainText('−23')
  await page.getByRole('button', { name: 'Swap the two reports' }).click()
  await expect(leftDate()).toHaveText('12 May 2026')

  // Pick another report: the first demo report has no LDL.
  await page.getByLabel('Report on the left').selectOption({ label: '18 Jun 2024 — Laboratoire Al-Manara' })
  await expect(leftDate()).toHaveText('18 Jun 2024')
  await expect(rightDate()).toHaveText('28 Nov 2026')
  const ldl = row('LDL')
  await expect(ldl.locator('td.side-left')).toContainText('not measured on this report')
  await expect(ldl.locator('td.gutter')).toContainText('New on this report')
  await expect(ldl.locator('td.side-right.c-result')).toContainText('142')

  // Open source page for the selected row: either the page viewer or a plain reason.
  await row('Ferritin').click()
  await page.locator('.cmp-foot.side-right').getByRole('button', { name: 'Open source page' }).click()
  const viewer = page.getByRole('dialog', { name: /Source page/ })
  const note = page.locator('.cmp-foot.side-right .cmp-foot-note')
  await expect(viewer.or(note)).toBeVisible()
  if (await viewer.isVisible()) await page.keyboard.press('Escape')

  // On LDL the left report has nothing, so its source button is off.
  await ldl.click()
  await expect(page.locator('.cmp-foot.side-left').getByRole('button', { name: 'Open source page' })).toBeDisabled()

  // Keyboard: arrows move the selection across both panels; Enter opens the test's history.
  await row('Haemoglobin').click()
  const first = await page.locator('tr.cmp-row[aria-selected="true"]').getAttribute('data-key')
  await page.keyboard.press('ArrowDown')
  const sel = page.locator('tr.cmp-row[aria-selected="true"]')
  await expect(sel).toHaveCount(1)
  const second = await sel.getAttribute('data-key')
  expect(second).not.toBe(first)
  await expect(sel).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(new RegExp(`#/history/${encodeURIComponent(second!)}$`))

  expect(errors).toEqual([])
})
