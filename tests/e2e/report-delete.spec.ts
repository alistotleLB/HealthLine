import { expect, test, type Page } from '@playwright/test'
import { resolve } from 'node:path'
import { launch, setContentSize, settleForScreenshot, type Launched } from './helpers'

// A27 and A28 through the real UI of the built app: a report picked in the open-file picker (stubbed, so no system
// dialog appears; main reads the file only when the import reaches it), confirmed, then deleted from its Review
// page through the app's own dialog; the same file then imports again. Screenshot: docs/screenshots/delete-report-dialog-1440.png.
const ROOT = resolve(__dirname, '../..')
const T01 = resolve(ROOT, 'samples/tune', 't01-qadisha-en-text.pdf')
const SHOTS = resolve(ROOT, 'docs/screenshots')

let L: Launched
test.beforeEach(async ({}, info) => {
  L = await launch(info.title)
})
test.afterEach(async () => {
  await L.app.close()
})

async function pickAndImport(page: Page): Promise<void> {
  await L.app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [path] })) as never
  }, T01)
  await page.getByRole('button', { name: 'Import reports' }).last().click()
  await expect(page.getByRole('dialog', { name: 'Import finished' })).toBeVisible({ timeout: 30_000 })
}

test('A27: a confirmed report is deleted through the app dialog, then the same file imports again', async () => {
  test.setTimeout(120_000)
  const { app, page, errors } = L
  await setContentSize(app, 1440, 1000)
  await page.evaluate(async () => {
    const api = (window as unknown as { healthline: { profiles: { create(p: unknown): Promise<{ id: string }>; setActive(id: string): Promise<void> } } }).healthline
    const p = await api.profiles.create({ name: 'Rami Haddad', dateOfBirth: '1984-03-12', sex: 'male' })
    await api.profiles.setActive(p.id)
  })
  await page.reload()

  // Picked (not dropped): main reads the file by its picked id.
  await pickAndImport(page)
  const dlg = page.getByRole('dialog', { name: 'Import finished' })
  await expect(dlg.locator('.import-item[data-state="imported"]')).toHaveCount(1)
  await dlg.getByRole('button', { name: 'Review t01-qadisha-en-text.pdf' }).click()
  await expect(page.locator('.review h1')).toContainText('Qadisha')
  const reviewUrl = page.url()
  const clear = page.getByRole('button', { name: /Accept all clear rows/ })
  if (await clear.isEnabled()) await clear.click()
  const rowAccept = page.locator('table.review-table').getByRole('button', { name: /^Accept / })
  for (let n = await rowAccept.count(); n > 0; n = await rowAccept.count()) {
    await rowAccept.first().click()
    await expect(rowAccept).toHaveCount(n - 1)
  }
  await page.getByRole('button', { name: 'Confirm report' }).click()
  await expect(page.locator('.review')).toHaveCount(0)
  await expect(page.locator('table.results tbody tr').first()).toBeVisible()

  // The confirmed report's Review page offers Delete report (no Discard), confirmed in the app's own dialog.
  await page.goto(reviewUrl)
  await expect(page.locator('.review h1')).toContainText('Qadisha')
  await expect(page.getByRole('button', { name: 'Discard report' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Delete report' }).click()
  const confirm = page.getByRole('alertdialog', { name: 'Delete this report?' })
  await expect(confirm).toBeVisible()
  await expect(confirm).toContainText(/results from this report and the stored file t01-qadisha-en-text\.pdf will be deleted from Rami Haddad's records\. You can import the file again afterwards\. This can't be undone\./)
  await settleForScreenshot(app, page)
  await page.screenshot({ path: resolve(SHOTS, 'delete-report-dialog-1440.png') })
  await setContentSize(app, 900, 1000)
  await page.waitForTimeout(400)
  await page.screenshot({ path: resolve(SHOTS, 'delete-report-dialog-narrow.png') })
  await setContentSize(app, 1440, 1000)
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setIgnoreMouseEvents(false))
  await confirm.getByRole('button', { name: 'Delete report' }).click()
  await expect(page.getByText('Report deleted.')).toBeVisible()
  await expect(page.locator('table.results')).toHaveCount(0)

  // The same file is no longer refused as a duplicate.
  await pickAndImport(page)
  await expect(page.getByRole('dialog', { name: 'Import finished' }).locator('.import-item[data-state="imported"]')).toHaveCount(1)
  expect(errors).toEqual([])
})
