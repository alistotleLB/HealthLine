import { expect, test } from '@playwright/test'
import { writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { launch, openDemo, setContentSize, settleForScreenshot, type Launched } from './helpers'

// Stage 6 part 6: retest reminders inside the app (Ali N-024), direction A "Strip on Latest" (N-028).
// Through the real UI of the built app on the demo profile (reminders: LDL every 6 months, Vitamin D every 3 months,
// Ferritin on 5 Jan 2027), with HealthLine's today set to 10 Feb 2027 so Ferritin is overdue and Vitamin D due soon.
// Screenshots go to docs/screenshots/stage6-reminders-*.png.
const ROOT = resolve(__dirname, '../..')
const SHOTS = resolve(ROOT, 'docs/screenshots')

let L: Launched
test.beforeEach(async ({}, info) => {
  L = await launch(info.title, { HEALTHLINE_TODAY: '2027-02-10' })
})
test.afterEach(async () => {
  await L.app.close()
})

test('Stage 6: retest reminders on Latest: strip, row tag, side column editor and the list', async () => {
  test.setTimeout(120_000)
  const { app, page, errors } = L
  await setContentSize(app, 1440, 1000)
  await openDemo(page)

  // The strip names what is due, overdue first.
  const strip = page.getByRole('region', { name: 'Retests due' })
  await expect(strip).toContainText('2 tests due: Ferritin overdue by 36 days · Vitamin D, 25-OH due 28 Feb 2027')

  // The row tag sits under the test name; the lab-flag column keeps the lab's own flag (N-028).
  const ferritin = page.locator('tr[data-row-id]').filter({ hasText: 'Ferritin' })
  await expect(ferritin.locator('th .due-tag')).toHaveText('Retest overdue')
  await expect(ferritin.locator('td').last()).toHaveText('In range')
  await expect(page.locator('table.results td').filter({ hasText: /Overdue|Due soon|Retest/ })).toHaveCount(0)
  await expect(page.locator('tr[data-row-id]').filter({ hasText: 'Vitamin D' }).locator('.due-tag')).toHaveText('Retest due soon')
  await expect(page.locator('tr[data-row-id]').filter({ hasText: 'LDL cholesterol' }).locator('.due-tag')).toHaveCount(0)

  // LDL has a reminder: the side column row says so; opening it shows the rule and the next due date.
  await page.locator('tr[data-row-id]').filter({ hasText: 'LDL cholesterol' }).click()
  const row = page.getByRole('button', { name: /Retest reminder/ })
  await expect(row).toContainText('Every 6 months · Due 28 May 2027')
  await row.click()
  const editor = page.getByRole('group', { name: /Retest reminder/ })
  await expect(editor.getByRole('radio', { name: 'Every' })).toBeChecked()
  await expect(editor.getByRole('spinbutton', { name: 'Number of months' })).toHaveValue('6')
  await expect(editor).toContainText('Next due: 28 May 2027')
  await expect(editor).toContainText('Counts from the latest result, on 28 Nov 2026.')
  // The next due date follows the typing.
  await editor.getByRole('spinbutton', { name: 'Number of months' }).fill('3')
  await expect(editor).toContainText('Next due: 28 Feb 2027')
  await editor.getByRole('spinbutton', { name: 'Number of months' }).fill('6')
  await expect(editor).toContainText('Next due: 28 May 2027')
  await settleForScreenshot(app, page)
  // The editor opened in view (the side column is taller than the window).
  const box = await editor.boundingBox()
  expect(box && box.y + box.height).toBeLessThanOrEqual(1000)
  await page.screenshot({ path: join(SHOTS, 'stage6-reminders-1440.png'), fullPage: true })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setIgnoreMouseEvents(false))
  // Escape closes without saving and puts focus back on the row.
  await page.keyboard.press('Escape')
  await expect(editor).toHaveCount(0)
  await expect(row).toBeFocused()

  // HbA1c has none: set one on a date, after a refused empty month count.
  await page.locator('tr[data-row-id]').filter({ hasText: 'HbA1c' }).click()
  await expect(row).toContainText('Not set')
  await row.click()
  await editor.getByRole('spinbutton', { name: 'Number of months' }).fill('0')
  await editor.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(editor.getByRole('alert')).toHaveText('Type a whole number of months from 1 to 60.')
  await expect(editor.getByRole('spinbutton', { name: 'Number of months' })).toHaveAttribute('aria-invalid', 'true')
  await editor.getByLabel('Retest date').fill('2027-02-20')
  await expect(editor.getByRole('radio', { name: 'On a date' })).toBeChecked()
  await expect(editor).toContainText('Next due: 20 Feb 2027')
  await editor.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.locator('.side .reminder-saved')).toHaveText('Reminder saved: HbA1c, on 20 Feb 2027.')
  await expect(row).toContainText('On 20 Feb 2027')
  await expect(row).not.toContainText('Due 20 Feb 2027')
  await expect(strip).toContainText('3 tests due: Ferritin overdue by 36 days · HbA1c due 20 Feb 2027 · Vitamin D, 25-OH due 28 Feb 2027')
  await expect(page.locator('tr[data-row-id]').filter({ hasText: 'HbA1c' }).locator('.due-tag')).toHaveText('Retest due soon')
  await expect(page.locator('.next-retest')).toContainText('Next retest: Ferritin, overdue by 36 days.')

  // The list: every reminder, due first; change or remove each in place.
  await strip.getByRole('button', { name: 'See reminders' }).click()
  const dialog = page.getByRole('dialog', { name: 'Retest reminders' })
  const items = dialog.locator('.reminder-item')
  await expect(items).toHaveCount(4)
  await expect(items.locator('.reminder-item-name')).toHaveText(['Ferritin', 'HbA1c', 'Vitamin D, 25-OH', 'LDL cholesterol'])
  await expect(items.nth(0)).toContainText('On 5 Jan 2027 · latest result 28 Nov 2026')
  await expect(items.nth(0)).toContainText('Dr Saliba asked for a recheck')
  await expect(items.nth(0).locator('.reminder-state')).toHaveText('Overdue by 36 days')
  await expect(items.nth(3).locator('.reminder-state')).toHaveText('Due 28 May 2027')
  await settleForScreenshot(app, page)
  await page.screenshot({ path: join(SHOTS, 'stage6-reminders-list-1440.png') })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setIgnoreMouseEvents(false))

  // Escape in an open editor closes only the editor, not the list.
  await dialog.getByRole('button', { name: 'Change the reminder for Ferritin' }).click()
  const vEditor = dialog.getByRole('group', { name: /Retest reminder/ })
  await expect(vEditor.getByRole('radio', { name: 'On a date' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(vEditor).toHaveCount(0)
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Change the reminder for Ferritin' })).toBeFocused()

  // Change Vitamin D to every 6 months: it moves to "later" and leaves the strip.
  await dialog.getByRole('button', { name: 'Change the reminder for Vitamin D, 25-OH' }).click()
  await vEditor.getByRole('spinbutton', { name: 'Number of months' }).fill('6')
  await expect(vEditor).toContainText('Next due: 28 May 2027')
  await vEditor.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(dialog.locator('.reminder-saved')).toHaveText('Reminder saved: Vitamin D, 25-OH, every 6 months.')
  await expect(strip).toContainText('2 tests due: Ferritin overdue by 36 days · HbA1c due 20 Feb 2027')

  // Narrow window and 200% zoom with the list open: nothing clipped sideways.
  await setContentSize(app, 900, 1000)
  await page.waitForTimeout(300)
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
  await dialog.getByRole('button', { name: 'Close' }).click()
  await page.locator('tr[data-row-id]').filter({ hasText: 'HbA1c' }).click()
  await row.click()
  await settleForScreenshot(app, page)
  await page.screenshot({ path: join(SHOTS, 'stage6-reminders-narrow.png') })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setIgnoreMouseEvents(false))
  await page.keyboard.press('Escape')

  await setContentSize(app, 1440, 1000)
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(2))
  await page.waitForTimeout(500)
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
  await strip.scrollIntoViewIfNeeded()
  const png = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString('base64'))
  writeFileSync(join(SHOTS, 'stage6-reminders-zoom200.png'), Buffer.from(png, 'base64'))
  // The side column editor at 200%.
  await row.scrollIntoViewIfNeeded()
  await row.click()
  await editor.scrollIntoViewIfNeeded()
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
  const png2 = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString('base64'))
  writeFileSync(join(SHOTS, 'stage6-reminders-zoom200-editor.png'), Buffer.from(png2, 'base64'))
  await page.keyboard.press('Escape')
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(1))

  // Remove every reminder from the list: the strip goes, and the list says how to add one.
  await page.locator('.next-retest').getByRole('button', { name: 'See reminders' }).click()
  for (let n = 4; n > 0; n--) {
    await expect(items).toHaveCount(n)
    await items.first().getByRole('button', { name: /Change the reminder/ }).click()
    await dialog.getByRole('button', { name: 'Remove reminder' }).click()
  }
  await expect(dialog).toContainText('No retest reminders. To add one, select a test on Latest, then choose Retest reminder beside it.')
  // Focus never falls out of the open list: the last removal leaves it on the status line.
  await expect(dialog.locator('.reminder-saved')).toBeFocused()
  await expect(strip).toHaveCount(0)
  await expect(page.locator('table.results .due-tag')).toHaveCount(0)
  await settleForScreenshot(app, page)
  await page.screenshot({ path: join(SHOTS, 'stage6-reminders-empty-list.png') })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setIgnoreMouseEvents(false))
  await dialog.getByRole('button', { name: 'Close' }).click()
  await expect(page.locator('.next-retest')).toHaveCount(0)
  // The "See reminders" link that opened the list is gone; focus lands on the side column's reminder row.
  await expect(row).toBeFocused()
  await expect(row).toContainText('Not set')
  await settleForScreenshot(app, page)
  await page.screenshot({ path: join(SHOTS, 'stage6-reminders-empty-1440.png') })

  expect(errors).toEqual([])
})
