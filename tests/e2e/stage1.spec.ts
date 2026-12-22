import { expect, test, type Locator, type Page } from '@playwright/test'
import { resolve } from 'node:path'
import { dropFiles, launch, setContentSize, settleForScreenshot, type Launched } from './helpers'

// Stage 1 end to end through the real UI of the built app: import two text PDFs (drop, no system dialog),
// review and confirm them, block a duplicate, glucose history across units, source page, AI summary
// (deterministic stand-in) and the wrong-patient warning. Screenshots go to docs/screenshots/stage1-*.png.
const ROOT = resolve(__dirname, '../..')
const sample = (name: string): string => resolve(ROOT, 'samples/tune', name)
const T01 = sample('t01-qadisha-en-text.pdf')
const T04 = sample('t04-zeitoun-fr-text-si.pdf')
const T10 = sample('t10-hillside-en-family.pdf')
const SHOTS = resolve(ROOT, 'docs/screenshots')

let L: Launched
test.beforeEach(async ({}, info) => {
  L = await launch(info.title, { HEALTHLINE_AI_STANDIN: '1' })
})
test.afterEach(async () => {
  await L.app.close()
})

/** Saves a wide and a narrow screenshot of the current screen. */
async function shots(name: string, focus?: Locator): Promise<void> {
  const { app, page } = L
  for (const [w, suffix] of [
    [1440, '1440'],
    [900, 'narrow']
  ] as const) {
    await setContentSize(app, w, 1000)
    await page.waitForTimeout(400)
    if (focus) await focus.evaluate((el) => el.scrollIntoView({ block: 'center' }))
    await settleForScreenshot(app, page)
    await page.screenshot({ path: resolve(SHOTS, `stage1-${name}-${suffix}.png`) })
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setIgnoreMouseEvents(false))
  }
  await setContentSize(app, 1440, 1000)
  await page.waitForTimeout(200)
}

async function waitImportFinished(page: Page): Promise<void> {
  await expect(page.getByRole('dialog', { name: 'Import finished' })).toBeVisible({ timeout: 30_000 })
}

/** Accepts every row still waiting (clear rows in one go, flagged rows one by one). */
async function acceptAll(page: Page): Promise<void> {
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
}

/** Accepts everything, then confirms; answers the patient question when asked. */
async function acceptAllAndConfirm(page: Page): Promise<void> {
  await acceptAll(page)
  await page.getByRole('button', { name: 'Confirm report' }).click()
  const patient = page.getByRole('alertdialog', { name: 'Is this report yours?' })
  if (await patient.isVisible().catch(() => false)) await patient.getByRole('button', { name: /confirm report/ }).click()
  await expect(page.locator('.review')).toHaveCount(0)
}

test('Stage 1: import, review, history, source page and AI summary', async () => {
  test.setTimeout(180_000)
  const { app, page, errors } = L
  await setContentSize(app, 1440, 1000)
  await expect(page.getByRole('heading', { level: 1 })).toContainText(/No reports/)

  // Drop two reports with no profile yet: the app asks for one first, then imports.
  await dropFiles(page, [T01, T04])
  const create = page.getByRole('dialog', { name: 'Create a profile first' })
  await expect(create).toBeVisible()
  await create.getByLabel('Name').fill('Rami Haddad')
  await create.getByLabel('Date of birth').fill('1984-03-12')
  await create.getByLabel('Male', { exact: true }).check()
  await create.getByRole('button', { name: 'Create profile' }).click()
  await waitImportFinished(page)
  const dlg = page.getByRole('dialog', { name: 'Import finished' })
  await expect(dlg.locator('.import-item[data-state="imported"]')).toHaveCount(2)
  await shots('import-dialog')

  // Review t01: select a row, its box is outlined on the page.
  await dlg.getByRole('button', { name: 'Review t01-qadisha-en-text.pdf' }).click()
  await expect(page.locator('.review h1')).toContainText('Qadisha')
  await expect(page.locator('.source-sheet canvas').first()).toBeVisible()
  const glucoseRow = page.locator('table.review-table tbody tr').filter({ hasText: 'Glucose, fasting' })
  await glucoseRow.locator('[data-field="value"]').click()
  await expect(glucoseRow).toHaveClass(/is-selected/)
  const outline = page.locator('.review-source .source-outline')
  await expect(outline).toBeVisible()
  const box = await outline.boundingBox()
  expect(box && box.width > 5 && box.height > 3).toBeTruthy()
  await shots('review')
  await acceptAllAndConfirm(page)

  // Review t04 from the waiting list: answer the ambiguous date first.
  await page.getByRole('button', { name: /^Review the report of/ }).first().click()
  await expect(page.locator('.review h1')).toContainText('Zeitoun')
  await expect(page.getByRole('button', { name: 'Confirm report' })).toBeDisabled()
  await page.getByRole('button', { name: 'Choose the date' }).click()
  const dateDlg = page.getByRole('dialog', { name: /^Which date is 04\/05\/2025/ })
  await expect(dateDlg).toBeVisible()
  await shots('date-dialog')
  // The date box: a date after today is refused in plain words; the dialog stays open.
  await dateDlg.getByLabel('Or type the date').fill('2099-05-04')
  await dateDlg.getByRole('button', { name: 'Use this date' }).click()
  await expect(dateDlg.locator('.field-error')).toContainText('not after today')
  await dateDlg.getByRole('button', { name: /4 May 2025/ }).click()
  await expect(dateDlg).toHaveCount(0)
  await expect(page.locator('.review .notice')).toContainText('4 May 2025')
  await acceptAllAndConfirm(page)

  // The same file again is blocked as a duplicate.
  await dropFiles(page, [T01])
  await waitImportFinished(page)
  await expect(page.getByRole('dialog', { name: 'Import finished' }).locator('.import-item[data-state="duplicate_file"]')).toHaveCount(1)
  await page.getByRole('dialog', { name: 'Import finished' }).getByRole('button', { name: 'Close' }).click()

  // Glucose history: mg/dL and mmol/L results in one series.
  await page.evaluate(() => (window.location.hash = '#/history/glucose-fasting'))
  await expect(page.locator('.history h1')).toContainText('Glucose, fasting')
  const points = page.locator('svg.history-chart .hp')
  await expect(points).toHaveCount(2)
  const rows = page.locator('table.history-table tbody tr')
  await expect(rows).toHaveCount(2)
  const unitSelect = page.locator('.unit-switch select')
  await expect(unitSelect).toHaveValue('mg/dL')
  await expect(rows.filter({ hasText: 'Zeitoun' }).locator('.value')).toHaveText('101')
  await expect(rows.filter({ hasText: 'Qadisha' }).locator('.value')).toHaveText('98')
  await unitSelect.selectOption('mmol/L')
  await expect(rows.filter({ hasText: 'Qadisha' }).locator('.value')).toHaveText('5.4')
  await expect(rows.filter({ hasText: 'Zeitoun' }).locator('.value')).toHaveText('5.6')
  await expect(points).toHaveCount(2)

  // A chart point opens its source page with the row outlined.
  await points.first().locator('circle').first().click() // the dot's hit area (the group also holds the date label)
  await expect(page.getByRole('button', { name: 'Open source page' })).toBeEnabled()
  await shots('history')
  await page.getByRole('button', { name: 'Open source page' }).click()
  const viewer = page.getByRole('dialog', { name: /^Source page:/ })
  await expect(viewer).toBeVisible()
  await expect(viewer.locator('canvas')).toBeVisible()
  await expect(viewer.locator('.source-outline')).toBeVisible()
  await shots('page-viewer')
  await page.keyboard.press('Escape')
  await expect(viewer).toHaveCount(0)
  await unitSelect.selectOption('mg/dL')

  // AI summary (stand-in model) of the latest report, citing results from both reports.
  await page.evaluate(() => (window.location.hash = '#/'))
  const ai = page.locator('section.ai-box')
  await ai.getByRole('button', { name: 'Write summary' }).click()
  await expect(ai.locator('.ai-claims')).toContainText('Compared with 14 Feb 2025', { timeout: 30_000 })
  await expect(ai).toContainText('AI-generated')
  // A change claim links to both reports' results.
  await expect(ai.locator('.ai-source').filter({ hasText: /14 Feb 2025 and 4 May 2025/ }).first()).toBeVisible()
  await shots('ai-panel', ai)

  // A family member's report: the app warns before adding it.
  await dropFiles(page, [T10])
  await waitImportFinished(page)
  await page.getByRole('dialog', { name: 'Import finished' }).getByRole('button', { name: 'Review t10-hillside-en-family.pdf' }).click()
  await expect(page.locator('.review .notice').filter({ hasText: /patient|name|born/i })).toBeVisible()
  await acceptAll(page)
  await page.getByRole('button', { name: 'Confirm report' }).click()
  const patient = page.getByRole('alertdialog', { name: 'Is this report yours?' })
  await expect(patient).toBeVisible()
  await expect(patient).toContainText('Nour Haddad')
  // 1.3.0: the printed birth date (25/09/1987) shows as a date, not "1 Jan 0".
  await expect(patient).toContainText('born 25 Sep 1987')
  await patient.getByRole('button', { name: 'Cancel' }).click()
  await expect(patient).toHaveCount(0)

  expect(errors).toEqual([])
})
