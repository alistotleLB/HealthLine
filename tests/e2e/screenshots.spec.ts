import { test } from '@playwright/test'
import { writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { launch, openDemo, setContentSize, settleForScreenshot } from './helpers'

// Saves the Stage 0 screenshots of the built app into docs/screenshots/.
// Run alone with: npx playwright test -g screenshots
const OUT = resolve(__dirname, '../../docs/screenshots')
const shot = (name: string): string => join(OUT, name)

test.describe('screenshots', () => {
  test('screenshots of the built app', async () => {
    const { app, page } = await launch('screenshots')
    try {
      await setContentSize(app, 1440, 1000)
      await page.waitForTimeout(300)
      await page.evaluate(() => document.fonts.ready)
      await settleForScreenshot(app, page)
      await page.screenshot({ path: shot('stage0-empty-1440.png') })

      await openDemo(page)
      await page.locator('table.results tbody tr').filter({ hasText: 'Ferritin' }).click()
      await settleForScreenshot(app, page)
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
      await page.waitForTimeout(200)
      await page.screenshot({ path: shot('stage0-latest-1440.png') })

      await setContentSize(app, 900, 1000)
      await page.waitForTimeout(300)
      await page.screenshot({ path: shot('stage0-latest-narrow.png') })

      await setContentSize(app, 1440, 1000)
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(2))
      await page.mouse.move(2, 2) // nothing under the test mouse once the page is zoomed
      await page.waitForTimeout(400)
      // page.screenshot would save CSS pixels (720x500); capture the real window instead.
      const png = await app.evaluate(async ({ BrowserWindow }) =>
        (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString('base64')
      )
      writeFileSync(shot('stage0-latest-zoom200.png'), Buffer.from(png, 'base64'))
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(1))

      await page.goto(page.url().replace(/#.*$/, '') + '#/style-tile')
      await page.waitForTimeout(400)
      await page.screenshot({ path: shot('stage0-style-tile-1440.png'), fullPage: true })
    } finally {
      await app.close()
    }
  })
})
