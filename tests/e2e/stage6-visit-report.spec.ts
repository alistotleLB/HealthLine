import { expect, test, type ElectronApplication } from '@playwright/test'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { launch, openDemo, setContentSize, settleForScreenshot, type Launched } from './helpers'

// Stage 6 part 5: Prepare visit report (Ali N-028, direction A). Through the real UI of the built app on the demo
// profile: the checklist, the live PDF preview, the empty state, and saving a PDF whose text is then read back.
// The native save dialog is answered by the test (its function is replaced in the main process; no app switch).
// Screenshots go to docs/screenshots/stage6-visit-report-*.png.
const ROOT = resolve(__dirname, '../..')
const SHOTS = resolve(ROOT, 'docs/screenshots')

let L: Launched
test.beforeEach(async ({}, info) => {
  L = await launch(info.title, { HEALTHLINE_TODAY: '2026-12-13' })
})
test.afterEach(async () => {
  await L.app.close()
})

/** The next save dialog answers with this path. */
async function answerSaveDialog(app: ElectronApplication, path: string): Promise<void> {
  await app.evaluate(({ dialog }, p) => {
    dialog.showSaveDialog = (async () => ({ canceled: false, filePath: p })) as typeof dialog.showSaveDialog
  }, path)
}

async function pdfText(path: string): Promise<{ pages: string[]; raw: string }> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const bytes = readFileSync(path)
  const doc = await pdfjs.getDocument({ data: new Uint8Array(bytes) }).promise
  const pages: string[] = []
  for (let i = 1; i <= doc.numPages; i++) {
    const content = await (await doc.getPage(i)).getTextContent()
    pages.push(content.items.map((it) => ('str' in it ? it.str : '')).join(' ').replace(/\s+/g, ' '))
  }
  await doc.loadingTask.destroy()
  return { pages, raw: bytes.toString('latin1') }
}

test('Stage 6: prepare a visit report, preview it and save it as a PDF', async () => {
  test.setTimeout(150_000)
  const { app, page, errors } = L
  const outDir = join(ROOT, '.test-data', `visit-pdf-${process.pid}-${Date.now()}`)
  mkdirSync(outDir, { recursive: true })
  await setContentSize(app, 1440, 1000)
  await openDemo(page)

  // A question to carry into the report, typed on Before your visit (with characters that need escaping).
  await page.evaluate(() => (window.location.hash = '#/visit'))
  await expect(page.getByRole('heading', { name: 'Before your next visit' })).toBeVisible()
  await page.getByRole('button', { name: 'Add a question' }).last().click()
  await page.getByRole('textbox', { name: 'Question' }).fill('Is my LDL of 142 a reason to start treatment <now> & not later?')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.locator('.visit-question')).toHaveCount(1)
  await settleForScreenshot(app, page)
  await page.screenshot({ path: join(SHOTS, 'stage6-visit-report-entry-1440.png'), clip: { x: 0, y: 0, width: 1440, height: 420 } })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setIgnoreMouseEvents(false))

  await page.getByRole('button', { name: 'Prepare visit report' }).click()
  await expect(page.getByRole('heading', { name: 'Prepare visit report' })).toBeVisible()
  await expect(page.getByRole('button', { name: '12 months' })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('.vr-range-button')).toHaveText('13 Dec 2025 – 13 Dec 2026')
  await expect(page.locator('.vr-visit-note')).toHaveText('Last visit: Dr Saliba, 3 Dec 2026')
  // No AI wording on the demo: HealthLine's own sentences, nothing tagged.
  await expect(page.locator('.vr-ai')).toHaveCount(0)

  // The preview is the PDF itself.
  const pager = page.locator('.vr-page-count')
  await expect(pager).toHaveText(/^Page 1 of \d+$/, { timeout: 30_000 })
  await expect(page.locator('canvas.vr-paper').first()).toBeVisible()
  const keyCount = await page.locator('#vr-findings-list .vr-item').count()
  expect(keyCount).toBeGreaterThan(0)
  await expect(page.locator('section[aria-labelledby="vr-questions"] .vr-item')).toContainText('Is my LDL of 142')

  // Results: flagged tests ticked; untick one that is ticked and tick one that is not.
  const tests = page.locator('#vr-tests-list .vr-item')
  const firstOff = tests.filter({ has: page.locator('input:not(:checked)') }).first()
  const offName = (await firstOff.locator('.vr-item-text').innerText()).replace(/Calculated$/, '').trim()
  await firstOff.locator('input').check()
  const ldl = tests.filter({ hasText: 'LDL' })
  await expect(ldl.locator('input')).toBeChecked()

  await settleForScreenshot(app, page)
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  await expect(page.locator('canvas.vr-paper').first()).not.toHaveClass(/is-updating/, { timeout: 30_000 })
  await page.waitForTimeout(300)
  await page.screenshot({ path: join(SHOTS, 'stage6-visit-report-1440.png') })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setIgnoreMouseEvents(false))


  // Save: the dialog answers with a path; the screen says what was saved.
  const first = join(outDir, 'Visit report 12 months.pdf')
  await answerSaveDialog(app, first)
  await page.getByRole('button', { name: 'Save as PDF' }).click()
  await expect(page.locator('.vr-saved')).toContainText('Saved Visit report 12 months.pdf', { timeout: 30_000 })
  expect(existsSync(first)).toBe(true)
  const one = await pdfText(first)
  writeFileSync(join(ROOT, '.test-data', 'last-visit-report.pdf'), readFileSync(first))
  const all = one.pages.join(' ')
  expect(all).toContain('Visit report')
  expect(all).toContain('Date range: 13 Dec 2025 – 13 Dec 2026')
  expect(all).toContain('Prepared 13 Dec 2026 with HealthLine')
  expect(all).toContain('Key changes')
  expect(all).toMatch(/LDL cholesterol .*142 mg\/dL/)
  expect(all).toContain(offName)
  expect(all).toContain('Medicine changes')
  expect(all).toContain('Vitamin D3 · Dose changed: 1000 IU daily → 2000 IU daily')
  expect(all).toContain('1. Is my LDL of 142 a reason to start treatment <now> & not later?')
  expect(all).toContain('Values as reported by the lab. Calculated values marked. This report does not diagnose.')
  expect(one.pages[0]).toContain(`Page 1 of ${one.pages.length}`)
  expect(all).not.toContain('Earlier results') // two report dates in 12 months: one table
  expect(one.raw).toMatch(/\/BaseFont\s*\/[A-Z]{6}\+Inter/) // the app's face is embedded

  // All dates: five reports, so the oldest go into an "Earlier results" table on the page.
  await page.getByRole('button', { name: 'All', exact: true }).click()
  await expect(page.locator('.vr-range-button')).toHaveText(/– 13 Dec 2026$/)
  // Over-long: every test, every date. Tables break between rows and repeat their header on the next page.
  await page.getByRole('checkbox', { name: 'Include all results' }).check()
  const names = await page.locator('#vr-tests-list .vr-item .vr-item-text').allInnerTexts()
  const second = join(outDir, 'Visit report all')
  await answerSaveDialog(app, second)
  await page.getByRole('button', { name: 'Save as PDF' }).click()
  await expect(page.locator('.vr-saved')).toContainText('Saved Visit report all.pdf', { timeout: 30_000 })
  const two = await pdfText(`${second}.pdf`)
  writeFileSync(join(ROOT, '.test-data', 'last-visit-report-all.pdf'), readFileSync(`${second}.pdf`))
  expect(two.pages.join(' ')).toContain('Earlier results')
  for (const n of names) expect(two.pages.join(' ')).toContain(n.replace(/Calculated$/, '').trim())
  for (const p of two.pages.slice(1)) if (/\d+ (mg|ng|g)\/(dL|mL)/.test(p)) expect(p).toMatch(/^.*Test .*Lab range Flag/)

  // Every page is in one scrolling column; the counter follows the scroll and the arrows jump.
  const total = two.pages.length
  expect(total).toBeGreaterThan(1)
  await expect(pager).toHaveText(new RegExp(`of ${total}$`), { timeout: 30_000 })
  await expect(page.locator('canvas.vr-paper').first()).not.toHaveClass(/is-updating/, { timeout: 30_000 })
  await expect(page.locator('canvas.vr-paper')).toHaveCount(total)
  const area = page.locator('.vr-paper-area')
  await area.evaluate((el) => el.scrollTo({ top: el.scrollHeight }))
  await expect(pager).toHaveText(`Page ${total} of ${total}`)
  await expect(page.locator('canvas.vr-paper').last()).toBeInViewport()
  await page.getByRole('button', { name: 'Previous page' }).click()
  await expect(pager).toHaveText(`Page ${total - 1} of ${total}`)
  await expect(page.locator('canvas.vr-paper').nth(total - 2)).toBeInViewport()
  await area.evaluate((el) => {
    const second = el.querySelectorAll<HTMLElement>('canvas.vr-paper')[1]
    el.scrollTo({ top: second.offsetTop - el.clientHeight / 2 })
  })
  await settleForScreenshot(app, page)
  await page.screenshot({ path: join(SHOTS, 'stage6-visit-report-between-pages-1440.png') })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setIgnoreMouseEvents(false))
  await area.evaluate((el) => el.scrollTo({ top: 0 }))
  await expect(pager).toHaveText(`Page 1 of ${total}`)
  // Narrow window: the window scrolls instead of the column, and the counter still follows.
  await setContentSize(app, 900, 1000)
  await page.waitForTimeout(400)
  await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight }))
  await expect(pager).toHaveText(`Page ${total} of ${total}`)
  await page.getByRole('button', { name: 'Previous page' }).click()
  await expect(pager).toHaveText(`Page ${total - 1} of ${total}`)
  await expect(page.locator('canvas.vr-paper').nth(total - 2)).toBeInViewport()
  await settleForScreenshot(app, page)
  await page.screenshot({ path: join(SHOTS, 'stage6-visit-report-pages-narrow.png') })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setIgnoreMouseEvents(false))
  await page.evaluate(() => window.scrollTo({ top: 0 }))
  await setContentSize(app, 1440, 1000)
  await page.waitForTimeout(400)

  // Since last visit (3 Dec 2026): nothing new but the question.
  await page.getByRole('button', { name: 'Since last visit' }).click()
  await expect(page.locator('#vr-tests-list')).toContainText('No confirmed results in this range.')
  await expect(page.locator('#vr-findings-list')).toContainText('Nothing stands out in this range.')

  // Empty: nothing ticked, so nothing to save.
  await page.getByRole('checkbox', { name: 'Include all your questions' }).uncheck()
  await expect(page.getByRole('button', { name: 'Save as PDF' })).toBeDisabled()
  await expect(page.locator('.vr-status-row')).toContainText('Tick at least one item to save a report.')
  await settleForScreenshot(app, page)
  await expect(page.locator('canvas.vr-paper').first()).not.toHaveClass(/is-updating/, { timeout: 30_000 })
  await page.screenshot({ path: join(SHOTS, 'stage6-visit-report-empty-1440.png') })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setIgnoreMouseEvents(false))

  // Narrow window: one column, nothing clipped sideways.
  await page.getByRole('button', { name: '12 months' }).click()
  await setContentSize(app, 900, 1000)
  await page.waitForTimeout(400)
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(overflow).toBeLessThanOrEqual(0)
  await settleForScreenshot(app, page)
  await expect(page.locator('canvas.vr-paper').first()).not.toHaveClass(/is-updating/, { timeout: 30_000 })
  await page.screenshot({ path: join(SHOTS, 'stage6-visit-report-narrow.png') })

  // 200% zoom at 1440: the real window, not CSS pixels.
  await setContentSize(app, 1440, 1000)
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(2))
  await page.waitForTimeout(500)
  const zoomOverflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(zoomOverflow).toBeLessThanOrEqual(0)
  const png = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString('base64'))
  writeFileSync(join(SHOTS, 'stage6-visit-report-zoom200.png'), Buffer.from(png, 'base64'))
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(1))

  expect(errors).toEqual([])
})
