import { expect, test } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { dropFiles, launch, openDemo, setContentSize, settleForScreenshot, type Launched } from './helpers'

// README screenshots of the built app (demo profile "Karim H." and synthetic samples only), saved into docs/img/.
// Not part of the normal suite: run with `npm run readme-shots` (sets README_SHOTS=1 and builds first).
const ROOT = resolve(__dirname, '../..')
const OUT = resolve(ROOT, 'docs/img')
const W = 1440
const H = 900

async function settle(L: Launched): Promise<void> {
  const { app, page } = L
  await page.evaluate(() => document.fonts.ready)
  await settleForScreenshot(app, page)
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  await page.waitForTimeout(250)
}

async function shot(L: Launched, name: string, clip?: { x: number; y: number; width: number; height: number }): Promise<void> {
  await settle(L)
  await L.page.screenshot({ path: resolve(OUT, name), ...(clip ? { clip } : {}) })
  await L.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setIgnoreMouseEvents(false))
}

test.describe('README screenshots', () => {
  test.skip(process.env.README_SHOTS !== '1', 'Run with npm run readme-shots')
  test.beforeAll(() => mkdirSync(OUT, { recursive: true }))

  test('demo profile screens', async () => {
    test.setTimeout(240_000)
    const L = await launch('readme-shots-demo', { HEALTHLINE_AI_STANDIN: '1', HEALTHLINE_TODAY: '2026-12-13' })
    const { app, page } = L
    try {
      await setContentSize(app, W, H)
      await openDemo(page)

      // 1. Latest, Ferritin selected.
      await page.locator('table.results tbody tr').filter({ hasText: 'Ferritin' }).click()
      await expect(page.locator('aside.side .side-verdict')).toBeVisible()
      await shot(L, '01-latest-results.png')

      // 3. Ferritin's full history.
      await page.locator('aside.side').getByRole('button', { name: 'Open full history' }).click()
      await expect(page.locator('.history h1')).toHaveText('Ferritin')
      await expect(page.locator('table.history-table tbody tr').first()).toBeVisible()
      await page.evaluate(() => window.scrollTo(0, 0))
      await shot(L, '03-test-history.png')

      // 4. Compare two reports, Ferritin selected.
      await page.getByRole('button', { name: 'Latest results' }).click()
      await page.getByRole('link', { name: 'Compare with 12 May 2026' }).click()
      await expect(page.getByRole('heading', { name: 'Compare two reports' })).toBeVisible()
      const ferritin = page.locator('tr.cmp-row').filter({ has: page.locator('th.c-test', { hasText: 'Ferritin' }) })
      await ferritin.click()
      await expect(ferritin).toHaveAttribute('aria-selected', 'true')
      await page.evaluate(() => window.scrollTo(0, 0))
      await shot(L, '04-compare-reports.png')

      // 5. Timeline.
      await page.getByRole('link', { name: 'Timeline' }).click()
      await expect(page.getByRole('heading', { name: 'Timeline', level: 1 })).toBeVisible()
      await expect(page.locator('.tl-table tbody tr').first()).toHaveClass(/is-selected/)
      await shot(L, '05-timeline.png')

      // 6. Ask my records: one question, its answer with dated chips and the table.
      await page.getByRole('link', { name: 'Ask my records' }).click()
      await expect(page.getByRole('heading', { name: 'Ask my records' })).toBeVisible()
      await page.getByRole('button', { name: 'Which tests were flagged more than once?' }).click()
      const turn = page.locator('.ask-turn').first()
      await expect(turn.locator('.ask-answer')).toContainText('outside the lab range', { timeout: 30_000 })
      await expect(turn.locator('.ask-table tbody tr').first()).toBeVisible()
      // The model-name line ("stand-in, <date>") sits inside the answer box, between the chips and the table:
      // frame the title, the question and the answer's sentences and chips, and stop just above that line.
      await page.evaluate(() => window.scrollTo(0, 0))
      const title = await page.locator('.ask-title').boundingBox()
      const thread = await turn.boundingBox()
      const modelLine = await turn.getByText(/^stand-in,/).boundingBox()
      if (!title || !thread || !modelLine) throw new Error('Ask screen layout not found')
      const top = Math.round(title.y - 28)
      await shot(L, '06-ask-my-records.png', {
        x: Math.round(thread.x - 24),
        y: top,
        width: Math.round(thread.width + 48),
        height: Math.round(modelLine.y - 6 - top)
      })

      // 7. Prepare visit report with a natural question.
      await page.evaluate(() => (window.location.hash = '#/visit'))
      await expect(page.getByRole('heading', { name: 'Before your next visit' })).toBeVisible()
      await page.getByRole('button', { name: 'Add a question' }).last().click()
      await page.getByRole('textbox', { name: 'Question' }).fill('Should I recheck my vitamin D sooner?')
      await page.getByRole('button', { name: 'Save', exact: true }).click()
      await expect(page.locator('.visit-question')).toHaveCount(1)
      await page.getByRole('button', { name: 'Prepare visit report' }).click()
      await expect(page.getByRole('heading', { name: 'Prepare visit report' })).toBeVisible()
      await expect(page.locator('.vr-page-count')).toHaveText(/^Page 1 of \d+$/, { timeout: 30_000 })
      await expect(page.locator('canvas.vr-paper')).toBeVisible()
      await expect(page.locator('canvas.vr-paper')).not.toHaveClass(/is-updating/, { timeout: 30_000 })
      await page.waitForTimeout(300)
      await shot(L, '07-visit-report.png')

      // 8. Documents library.
      await page.getByRole('link', { name: 'Documents' }).click()
      await expect(page.getByRole('heading', { name: 'Documents', level: 1 })).toBeVisible()
      await expect(page.locator('.doc-thumb img')).toHaveCount(4)
      // A synthetic blood test on its shelf too, so no shelf is empty.
      await dropFiles(page, [resolve(ROOT, 'samples/tune/t01-qadisha-en-text.pdf')], '[data-doc-kind="blood_test"]')
      const add = page.getByRole('dialog', { name: 'Add a document' })
      await expect(add.getByLabel('Date on the document')).toHaveValue('2025-02-14', { timeout: 15_000 })
      await add.getByLabel('Title').fill('Blood tests')
      await add.getByLabel(/From/).fill('Qadisha Ridge Laboratories')
      await add.getByRole('button', { name: 'Add document' }).click()
      await expect(add).toBeHidden()
      const drawer = page.getByRole('complementary', { name: 'Document: Blood tests' })
      await expect(drawer).toContainText('Text read: you can search it.', { timeout: 30_000 })
      await drawer.getByRole('button', { name: 'Close the document' }).click()
      await page.getByRole('button', { name: 'Dismiss message' }).click()
      await expect(page.locator('.doc-thumb img')).toHaveCount(5)
      await page.evaluate(() => window.scrollTo(0, 0))
      await page.waitForFunction(() => [...document.querySelectorAll<HTMLImageElement>('.doc-thumb img')].every((i) => i.complete && i.naturalWidth > 0))
      await shot(L, '08-documents.png')
    } finally {
      await app.close()
    }
  })

  test('review a report', async () => {
    test.setTimeout(180_000)
    const L = await launch('readme-shots-review', { HEALTHLINE_AI_STANDIN: '1' })
    const { app, page } = L
    try {
      await setContentSize(app, W, H)
      // The sample report's own (invented) patient, so the review has no "may not be yours" notice. Short name like
      // the demo's "Karim H.": the header has only ~55 px to spare at 1440 and the profile button doesn't shorten
      // long names, so "Rami Haddad" pushes the header actions onto a second row.
      await page.getByRole('button', { name: /open the demo profile/i }).waitFor()
      await page.evaluate(async () => {
        const p = await window.healthline.profiles.create({ name: 'Rami H.', dateOfBirth: '1984-03-12', sex: 'male' })
        await window.healthline.profiles.setActive(p.id)
      })
      await page.reload()
      await page.waitForLoadState('domcontentloaded')
      await dropFiles(page, [resolve(ROOT, 'samples/tune/t01-qadisha-en-text.pdf')])
      const dlg = page.getByRole('dialog', { name: 'Import finished' })
      await expect(dlg).toBeVisible({ timeout: 30_000 })
      await dlg.getByRole('button', { name: 'Review t01-qadisha-en-text.pdf' }).click()
      await expect(page.locator('.review h1')).toContainText('Qadisha')
      await expect(page.locator('.source-sheet canvas')).toBeVisible()

      // Every clear row accepted (so no "Can't confirm yet" box), one value selected and outlined on the page.
      const clear = page.getByRole('button', { name: /Accept all clear rows/ })
      await clear.click()
      await expect(clear).toBeDisabled()
      const row = page.locator('table.review-table tbody tr').filter({ hasText: 'Glucose, fasting' })
      await row.locator('[data-field="value"]').click()
      await expect(row).toHaveClass(/is-selected/)
      await expect(page.locator('.review-source .source-outline')).toBeVisible()
      await expect(page.locator('.review .notice').filter({ hasText: /may not be/ })).toHaveCount(0)
      expect(await page.locator('.app-header').evaluate((h) => h.getBoundingClientRect().height), 'header on one row').toBeLessThan(70)
      await page.evaluate(() => window.scrollTo(0, 0))
      await shot(L, '02-check-a-report.png')
    } finally {
      await app.close()
    }
  })
})
