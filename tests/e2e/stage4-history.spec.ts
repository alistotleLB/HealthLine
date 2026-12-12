import { expect, test } from '@playwright/test'
import { resolve } from 'node:path'
import { launch, openDemo, setContentSize, settleForScreenshot, type Launched } from './helpers'

// Stage 4 on the history screen and the Latest side column, through the real UI of the built app (demo profile):
// change verdict and baseline in the side column, the Change column, a personal target set and cleared in the
// app's own dialog, and HealthLine's calculated eGFR series. Screenshots go to docs/screenshots/stage4-*.png.
const SHOTS = resolve(__dirname, '../../docs/screenshots')

let L: Launched
test.beforeEach(async ({}, info) => {
  L = await launch(info.title, { HEALTHLINE_AI_STANDIN: '1' })
})
test.afterEach(async () => {
  await L.app.close()
})

test('Stage 4: verdict and baseline, Change column, target range, calculated series', async () => {
  test.setTimeout(120_000)
  const { app, page, errors } = L
  await setContentSize(app, 1440, 1000)
  await openDemo(page)

  // 1. Latest side column: ferritin's last change (61 -> 38) is beyond usual variation; baseline line below.
  await page.locator('table.results tbody tr').filter({ hasText: 'Ferritin' }).click()
  const side = page.locator('aside.side')
  await expect(side.locator('.side-verdict.is-beyond')).toContainText(/variation/i)
  await expect(side.locator('.side-verdict .caption')).not.toBeEmpty()
  await expect(side.locator('.side-baseline')).toContainText(/^Since your first result on .+: .+ · \d+ results over \d+ months?$/)
  await settleForScreenshot(app, page)
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  await page.screenshot({ path: resolve(SHOTS, 'stage4-latest-side-1440.png') })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setIgnoreMouseEvents(false))

  // 2. Ferritin's history: Change column with the verdict word.
  await side.getByRole('button', { name: 'Open full history' }).click()
  await expect(page.locator('.history h1')).toHaveText('Ferritin')
  const table = page.locator('table.history-table')
  await expect(table.locator('thead')).toContainText('Change')
  await expect(table.locator('tbody tr').first()).toContainText('Beyond usual variation')
  await expect(table.locator('tbody tr').first()).toContainText('%')

  // 3. Set a target range in the app's own dialog; a bad number is explained in plain words.
  await page.getByRole('button', { name: 'Set target range' }).click()
  const dlg = page.getByRole('dialog', { name: 'Set your target range' })
  await expect(dlg).toBeVisible()
  await dlg.getByLabel('Lower limit').fill('abc')
  await dlg.getByRole('button', { name: 'Save target' }).click()
  await expect(dlg.getByRole('alert')).toContainText('Type the lower limit as a number')
  await dlg.getByLabel('Lower limit').fill('50')
  await dlg.getByLabel('Upper limit').fill('150')
  await dlg.getByLabel(/Who gave it/).fill('Dr Haddad, 2026')
  await dlg.getByRole('button', { name: 'Save target' }).click()
  await expect(dlg).toHaveCount(0)
  const line = page.locator('.target-line')
  await expect(line).toContainText('Your target: 50 to 150')
  await expect(line).toContainText('Dr Haddad, 2026')
  await expect(page.locator('.history-chart .target-band')).toHaveCount(1)
  await expect(page.locator('.history-chart .target-label')).toHaveText('Your target')

  for (const [w, name] of [
    [1440, 'stage4-history-1440.png'],
    [900, 'stage4-history-narrow.png']
  ] as const) {
    await setContentSize(app, w, 1000)
    await page.waitForTimeout(400)
    await settleForScreenshot(app, page)
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    await page.screenshot({ path: resolve(SHOTS, name) })
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setIgnoreMouseEvents(false))
  }
  await setContentSize(app, 1440, 1000)

  // 4. Clear it again.
  await page.getByRole('button', { name: 'Change target' }).click()
  const dlg2 = page.getByRole('dialog', { name: 'Change your target range' })
  await dlg2.getByRole('button', { name: 'Clear target' }).click()
  await expect(dlg2).toHaveCount(0)
  await expect(line).toContainText('No personal target range')
  await expect(page.locator('.history-chart .target-band')).toHaveCount(0)

  // 5. The calculated eGFR row opens HealthLine's calculated series, which says so.
  await page.getByRole('button', { name: 'Latest results' }).click()
  await page.locator('table.results tbody tr').filter({ hasText: 'eGFR' }).click()
  await side.getByRole('button', { name: 'Open full history' }).click()
  await expect.poll(() => page.evaluate(() => decodeURIComponent(window.location.hash))).toMatch(/^#\/history\/calc:/)
  await expect(page.locator('.calc-line')).toContainText('Calculated by HealthLine with')
  await expect(page.locator('aside.side .facts')).toContainText(/By HealthLine from \d+ lab results?/)
  await page.screenshot({ path: test.info().outputPath('calc-history.png') })
  // The calculated series' unit choice is stored under its own "calc:" key (it used to be refused).
  const saved = await page.evaluate(async () => {
    const key = decodeURIComponent(window.location.hash.replace('#/history/', ''))
    const profileId = (await window.healthline.profiles.getActive())?.id ?? ''
    const v = await window.healthline.history.test(profileId, key)
    await window.healthline.history.setDisplayUnit(profileId, key, v.displayUnit)
    return (await window.healthline.history.test(profileId, key)).displayUnit === v.displayUnit
  })
  expect(saved).toBe(true)

  expect(errors).toEqual([])
})
