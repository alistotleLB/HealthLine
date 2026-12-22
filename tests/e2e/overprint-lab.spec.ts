import { expect, test, type Locator } from '@playwright/test'
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { SEMEN_PAGES, overprintLabPdf } from '../support/overprint-lab'
import { dropFiles, launch, setContentSize, settleForScreenshot, type Launched } from './helpers'

// A lab that draws its ranges twice, leaves its flag and unit columns unnamed, prints "." for no unit, prints some
// ranges as levels and microscopy results as ranges of counts (tests/support/overprint-lab.ts, invented data).
// Imported through the real UI of the built app; screenshots go to docs/screenshots/import-overprint-*.png.
const ROOT = resolve(__dirname, '../..')
const SHOTS = resolve(ROOT, 'docs/screenshots')

let L: Launched
test.beforeEach(async ({}, info) => {
  L = await launch(info.title)
})
test.afterEach(async () => {
  await L.app.close()
})

async function shot(name: string, focus?: Locator, width = 1440): Promise<void> {
  const { app, page } = L
  await setContentSize(app, width, 1000)
  await page.waitForTimeout(400)
  if (focus) await focus.evaluate((el) => el.scrollIntoView({ block: 'center' }))
  await settleForScreenshot(app, page)
  await page.screenshot({ path: resolve(SHOTS, `import-overprint-${name}.png`) })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setIgnoreMouseEvents(false))
  await setContentSize(app, 1440, 1000)
}

test('a report with overprinted ranges, levels and ranges of counts reads cleanly', async () => {
  test.setTimeout(180_000)
  const { app, page, errors } = L
  await setContentSize(app, 1440, 1000)
  const dir = resolve(ROOT, '.test-data', `overprint-${process.pid}`)
  mkdirSync(dir, { recursive: true })
  const file = resolve(dir, 'cedar-overprint-lab.pdf')
  writeFileSync(file, overprintLabPdf())

  await dropFiles(page, [file])
  const create = page.getByRole('dialog', { name: 'Create a profile first' })
  await create.getByLabel('Name').fill('Karim Nassar')
  await create.getByLabel('Date of birth').fill('1980-02-11')
  await create.getByLabel('Male', { exact: true }).check()
  await create.getByRole('button', { name: 'Create profile' }).click()
  const dlg = page.getByRole('dialog', { name: 'Import finished' })
  await expect(dlg).toBeVisible({ timeout: 30_000 })
  await dlg.getByRole('button', { name: /^Review cedar-overprint-lab\.pdf/ }).click()
  await expect(page.locator('.source-sheet canvas').first()).toBeVisible()

  const rows = page.locator('table.review-table tbody tr')
  // Every printed row is there, word results included.
  await expect(rows.filter({ hasText: 'Leukocyte esterase' }).or(rows.filter({ hasText: 'Leuk. Esterase' })).first()).toBeVisible()
  await expect(rows.filter({ hasText: 'Mucus' }).first()).toBeVisible()
  // No range was read twice, no flag sits in a unit, nothing is "Couldn't read".
  await expect(page.locator('table.review-table')).not.toContainText('40 - 6540 - 65')
  await expect(page.locator('table.review-table')).not.toContainText("Couldn't read")
  await shot('review-top')
  await shot('review-levels', rows.filter({ hasText: 'printed “Chol. T”' }).first())
  await shot('review-urine', rows.filter({ hasText: 'printed “RBC”' }).first())
  await shot('review-urine-narrow', rows.filter({ hasText: 'printed “RBC”' }).first(), 900)

  // The date: this lab prints "Date:" without saying it is the collection date, so HealthLine asks, offering it.
  await page.getByRole('button', { name: 'Choose the date' }).click()
  await page.getByRole('dialog').getByRole('button', { name: /14 March 2021|14 Mar 2021/ }).click()
  // HDL's levels: the lab printed no flag on 47 below "Desirable: >=60", so the range is typed from the page.
  const hdl = rows.filter({ hasText: 'printed “HDL Chol.”' }).first()
  await hdl.locator('[data-field="ref"]').click()
  await page.keyboard.press('Enter')
  const box = page.locator('table.review-table input:focus, table.review-table textarea:focus').first()
  await box.fill('> 40')
  await box.press('Enter')

  const clear = page.getByRole('button', { name: /Accept all clear rows/ })
  if (await clear.isEnabled()) {
    await clear.click()
    await expect(clear).toBeDisabled()
  }
  const rowAccept = page.locator('table.review-table').getByRole('button', { name: /^Accept / })
  for (let n = await rowAccept.count(); n > 0; n = await rowAccept.count()) {
    await rowAccept.first().click()
    await expect(rowAccept).toHaveCount(n - 1)
  }
  await page.getByRole('button', { name: 'Confirm report' }).click()
  const patient = page.getByRole('alertdialog', { name: 'Is this report yours?' })
  if (await patient.isVisible().catch(() => false)) await patient.getByRole('button', { name: /confirm report/ }).click()
  await expect(page.locator('.review')).toHaveCount(0)

  // Latest: the ranges of counts, with a bracket on the range bar, and "Partly high" for 2 - 4 against 0 - 3.
  await page.evaluate(() => (window.location.hash = '#/'))
  const latest = page.locator('table.results tbody tr')
  const wbc = latest.filter({ hasText: 'Urine white cells' }).first()
  await expect(wbc).toContainText('2 - 4')
  await expect(wbc).toContainText('Partly high')
  await expect(wbc.locator('[data-marker="span"]')).toHaveCount(1)
  const rbc = latest.filter({ hasText: 'Urine red cells' }).first()
  await expect(rbc).toContainText('In range')
  await rbc.click()
  await shot('latest-urine', rbc)
  await wbc.click()
  await expect(page.locator('.value-box')).toContainText('Partly high')
  await shot('latest-urine-wbc', page.locator('.value-box'))
  await shot('latest-urine-narrow', wbc, 900)
  const lymph = latest.filter({ hasText: 'Lymphocytes, %' }).first()
  await expect(lymph).toContainText('High')
  expect(errors).toEqual([])
})

test('the same lab’s semen analysis reads without unread rows', async () => {
  test.setTimeout(120_000)
  const { app, page, errors } = L
  await setContentSize(app, 1440, 1000)
  const dir = resolve(ROOT, '.test-data', `overprint-semen-${process.pid}`)
  mkdirSync(dir, { recursive: true })
  const file = resolve(dir, 'cedar-semen.pdf')
  writeFileSync(file, overprintLabPdf(SEMEN_PAGES))
  await dropFiles(page, [file])
  const create = page.getByRole('dialog', { name: 'Create a profile first' })
  await create.getByLabel('Name').fill('Karim Nassar')
  await create.getByLabel('Date of birth').fill('1980-02-11')
  await create.getByLabel('Male', { exact: true }).check()
  await create.getByRole('button', { name: 'Create profile' }).click()
  const dlg = page.getByRole('dialog', { name: 'Import finished' })
  await expect(dlg).toBeVisible({ timeout: 30_000 })
  await dlg.getByRole('button', { name: /^Review cedar-semen\.pdf/ }).click()
  await expect(page.locator('.source-sheet canvas').first()).toBeVisible()
  const table = page.locator('table.review-table')
  await expect(table).not.toContainText("Couldn't read")
  await expect(table).not.toContainText('Examination Time')
  await expect(table).toContainText('White, opaque')
  const rows = table.locator('tbody tr')
  await shot('semen-review-top', rows.filter({ hasText: 'printed “Appearance”' }).first())
  await shot('semen-review-cells', rows.filter({ hasText: 'printed “WBC”' }).first())
  await shot('semen-review-notes', rows.filter({ hasText: 'printed “Normal Forms”' }).first())
  expect(errors).toEqual([])
})
